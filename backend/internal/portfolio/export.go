package portfolio

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/onigiri/stock-pulse/backend/internal/auth"
	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/onigiri/stock-pulse/backend/internal/httputils"
	"github.com/onigiri/stock-pulse/backend/internal/middleware"
)

type zipArchiveWriter interface {
	Create(name string) (io.Writer, error)
	Close() error
}

var newZipWriter = func(w io.Writer) zipArchiveWriter {
	return zip.NewWriter(w)
}

var openZipFile = func(f *zip.File) (io.ReadCloser, error) {
	return f.Open()
}

type memoryMultipartFile struct {
	*bytes.Reader
}

func (m *memoryMultipartFile) Close() error { return nil }

// PortfolioRestoreResult agrega o resultado da restauração de um backup ZIP.
type PortfolioRestoreResult struct {
	RV       *BulkImportResult             `json:"rv,omitempty"`
	FI       *fixedincome.BulkImportResult `json:"fi,omitempty"`
	Treasury *fixedincome.BulkImportResult `json:"treasury,omitempty"`
}

// ExportPortfolio gera e baixa um ZIP com o backup completo em CSV (RV, RF e Tesouro Direto).
func (h *Handler) ExportPortfolio(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return
	}

	portfolioID := chi.URLParam(r, "id")
	if portfolioID == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "ID da carteira é obrigatório")
		return
	}

	ctx := r.Context()

	// Anti-IDOR: Garantir que a carteira pertence ao usuário
	p, _, err := h.service.GetPortfolioDetails(ctx, portfolioID, userID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusForbidden, "Carteira não encontrada ou sem acesso")
		return
	}

	// 1. Buscar transações de Renda Variável
	rvTxs, err := h.service.GetPortfolioTransactions(ctx, portfolioID, userID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao buscar transações de renda variável")
		return
	}

	// 2. Buscar transações e ativos de Renda Fixa
	fiSvc := h.service.GetFixedIncomeService()
	fiTxs, err := fiSvc.GetRawTransactions(ctx, portfolioID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao buscar transações de renda fixa")
		return
	}

	fiAssets, err := fiSvc.GetAssetsByPortfolio(ctx, portfolioID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao buscar ativos de renda fixa")
		return
	}

	// 3. Buscar CSV de Tesouro Direto
	tdCsvBytes, err := fiSvc.ExportTreasuryTransactions(ctx, portfolioID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao buscar transações de tesouro direto")
		return
	}

	// Mapear AssetID -> Asset (Renda Fixa)
	type fiAssetInfo struct {
		Institution string
		AssetType   string
		DebtType    string
		Indexer     string
		Rate        string
		Maturity    string
	}
	fiAssetMap := make(map[string]fiAssetInfo)
	for _, a := range fiAssets {
		maturity := ""
		if !a.MaturityDate.IsZero() {
			maturity = a.MaturityDate.Format("2006-01-02")
		}

		fiAssetMap[a.ID] = fiAssetInfo{
			Institution: a.Institution,
			AssetType:   a.Type,
			DebtType:    a.DebtType,
			Indexer:     a.Indexer,
			Rate:        fmt.Sprintf("%.2f", a.Rate),
			Maturity:    maturity,
		}
	}

	// Criar buffer do ZIP
	buf := new(bytes.Buffer)
	zipWriter := newZipWriter(buf)

	// --- CSV Renda Variável ---
	rvFile, err := zipWriter.Create("renda_variavel.csv")
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao criar arquivo ZIP")
		return
	}
	rvWriter := csv.NewWriter(rvFile)
	rvWriter.Comma = ';'

	_ = rvWriter.Write([]string{"Date", "Ticker", "Type", "Quantity", "UnitPrice", "ExchangeRate", "Fee"})
	for _, tx := range rvTxs {
		_ = rvWriter.Write([]string{
			tx.ExecutedAt.Format("2006-01-02"),
			tx.Ticker,
			tx.Type,
			fmt.Sprintf("%.6f", tx.Quantity),
			fmt.Sprintf("%.6f", tx.UnitPrice),
			fmt.Sprintf("%.4f", tx.ExchangeRate),
			fmt.Sprintf("%.6f", tx.Fee),
		})
	}
	rvWriter.Flush()

	// --- CSV Renda Fixa (formato lossless com 9 colunas) ---
	fiFile, err := zipWriter.Create("renda_fixa.csv")
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao criar arquivo ZIP")
		return
	}
	fiWriter := csv.NewWriter(fiFile)
	fiWriter.Comma = ';'

	_ = fiWriter.Write([]string{"Date", "Institution", "AssetType", "DebtType", "Type", "Value", "Indexer", "Rate", "MaturityDate"})
	for _, tx := range fiTxs {
		info := fiAssetMap[tx.AssetID]
		_ = fiWriter.Write([]string{
			tx.Date.Format("2006-01-02"),
			info.Institution,
			info.AssetType,
			info.DebtType,
			tx.Type,
			fmt.Sprintf("%.2f", tx.Amount),
			info.Indexer,
			info.Rate,
			info.Maturity,
		})
	}
	fiWriter.Flush()

	// --- CSV Tesouro Direto ---
	tdFile, err := zipWriter.Create("tesouro_direto.csv")
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao criar arquivo ZIP")
		return
	}
	_, _ = tdFile.Write(tdCsvBytes)

	// Fechar ZIP
	err = zipWriter.Close()
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao finalizar ZIP")
		return
	}

	safeName := strings.NewReplacer("\"", "", "\r", "", "\n", "").Replace(p.Name)
	filename := fmt.Sprintf("stock-pulse-backup-%s.zip", safeName)
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	_, _ = w.Write(buf.Bytes())
}

// ImportPortfolio restaura um backup ZIP contendo renda_variavel.csv, renda_fixa.csv e/ou tesouro_direto.csv.
func (h *Handler) ImportPortfolio(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return
	}

	portfolioID := chi.URLParam(r, "id")
	if portfolioID == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "ID da carteira é obrigatório")
		return
	}

	ctx := ctxOrDefault(r)
	if _, _, err := h.service.GetPortfolioDetails(ctx, portfolioID, userID); err != nil {
		httputils.RespondWithError(w, http.StatusForbidden, "Carteira não encontrada ou sem acesso")
		return
	}

	if err := r.ParseMultipartForm(15 << 20); err != nil {
		if middleware.IsMaxBytesError(err) {
			httputils.RespondWithError(w, http.StatusRequestEntityTooLarge, "Arquivo excede o limite máximo permitido de 15MB")
			return
		}
		httputils.RespondWithError(w, http.StatusBadRequest, "Falha ao processar arquivo")
		return
	}

	file, _, err := r.FormFile("file")
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, "Arquivo ausente ou inválido")
		return
	}
	defer file.Close()

	rawBytes, _ := io.ReadAll(io.LimitReader(file, 15<<20))
	zipReader, err := zip.NewReader(bytes.NewReader(rawBytes), int64(len(rawBytes)))
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, "Arquivo ZIP inválido")
		return
	}

	fiSvc := h.service.GetFixedIncomeService()
	result := PortfolioRestoreResult{}
	importedAny := false

	for _, f := range zipReader.File {
		baseName := filepath.Base(f.Name)
		if baseName != "renda_variavel.csv" && baseName != "renda_fixa.csv" && baseName != "tesouro_direto.csv" {
			continue
		}

		rc, err := openZipFile(f)
		if err != nil {
			httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao ler arquivo do ZIP")
			return
		}
		entryBytes, _ := io.ReadAll(io.LimitReader(rc, 15<<20))
		_ = rc.Close()

		memFile := &memoryMultipartFile{Reader: bytes.NewReader(entryBytes)}
		importedAny = true

		switch baseName {
		case "renda_variavel.csv":
			res, err := h.service.BulkAddTransactions(ctx, userID, portfolioID, memFile)
			if err != nil {
				result.RV = &BulkImportResult{Errors: []string{err.Error()}}
			} else {
				result.RV = res
			}
		case "renda_fixa.csv":
			res, err := fiSvc.BulkAddTransactions(ctx, portfolioID, memFile)
			if err != nil {
				result.FI = &fixedincome.BulkImportResult{Errors: []string{err.Error()}}
			} else {
				result.FI = res
			}
		case "tesouro_direto.csv":
			res, err := fiSvc.BulkAddTreasuryTransactions(ctx, portfolioID, memFile)
			if err != nil {
				result.Treasury = &fixedincome.BulkImportResult{Errors: []string{err.Error()}}
			} else {
				result.Treasury = res
			}
		}
	}

	if !importedAny {
		httputils.RespondWithError(w, http.StatusBadRequest, "ZIP não contém arquivos de backup válidos")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, result)
}
