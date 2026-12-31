package portfolio

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"mime/multipart"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/auth"
	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/onigiri/stock-pulse/backend/internal/httputils"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	"github.com/onigiri/stock-pulse/backend/internal/middleware"
)

// PortfolioService define as operações que o Handler espera.
type PortfolioService interface {
	CreatePortfolio(ctx context.Context, userID, name, baseCurrency string) (*Portfolio, error)
	GetPortfolios(ctx context.Context, userID string) ([]Portfolio, error)
	GetPortfolioDetails(ctx context.Context, portfolioID, userID string) (*Portfolio, []Position, error)
	SetDefaultPortfolio(ctx context.Context, portfolioID, userID string) error
	AddTransaction(ctx context.Context, userID string, tx *Transaction) (*Transaction, error)
	UpdateTransaction(ctx context.Context, userID, portfolioID, txID string, tx *Transaction) error
	ConvertAsset(ctx context.Context, userID, portfolioID string, req ConversionRequest) (*ConversionResult, error)
	BulkAddTransactions(ctx context.Context, userID, portfolioID string, file multipart.File) (*BulkImportResult, error)
	PreviewInvestidor10Import(ctx context.Context, userID, portfolioID string, req Investidor10ImportRequest) (*Investidor10PreviewResult, error)
	ImportInvestidor10Portfolio(ctx context.Context, userID, portfolioID string, req Investidor10ImportRequest) (*BulkImportResult, error)
	DeleteTransaction(ctx context.Context, txID, portfolioID, userID string) error
	DeletePortfolio(ctx context.Context, id, userID string) error
	GetPortfolioPerformance(ctx context.Context, portfolioID, userID, period string, filterTickers []string) ([]PerformancePoint, error)
	GetPortfolioDividends(ctx context.Context, portfolioID, userID string) ([]CalculatedDividend, error)
	GetAssetMetadata(ctx context.Context, ticker string) (*AssetMetadata, error)
	GetAssetDividends(ctx context.Context, ticker string) ([]AssetDividendItem, error)
	GetTickerCustody(ctx context.Context, userID, ticker string) (*TickerCustodyResponse, error)
	GetProjectionAssumptions(ctx context.Context, userID, portfolioID, asOfStr string) (*ProjectionAssumptionsResponse, error)
	GetPortfolioMarketInsights(ctx context.Context, userID, portfolioID string) (*PortfolioMarketInsightsResponse, error)
	ListAssetsAdmin(ctx context.Context) ([]AssetMetadata, error)
	UpdateAssetTypeAdmin(ctx context.Context, assetID, assetType string) error
	UpdateAssetSectorAdmin(ctx context.Context, assetID, sector string) error

	// Utilizado especificamente pelo Handler para recuperar transações puras
	GetPortfolioTransactions(ctx context.Context, portfolioID, userID string) ([]Transaction, error)
	GetFixedIncomeService() fixedincome.Service
}

// Removido do handler.go
// Handler expõe endpoints HTTP seguros para o módulo de Portfólios.
type Handler struct {
	service PortfolioService
}

// NewHandler cria uma nova instância de Handler.
func NewHandler(service PortfolioService) *Handler {
	return &Handler{service: service}
}

type portfolioPayload struct {
	Name         string `json:"name"`
	BaseCurrency string `json:"base_currency"`
}

var validAssetTypes = map[string]bool{
	"STOCK_BR": true,
	"FII":      true,
	"FIAGRO":   true,
	"ETF_BR":   true,
	"BDR":      true,
	"STOCK_US": true,
	"ETF_US":   true,
	"CRYPTO":   true,
}

type transactionPayload struct {
	Ticker       string  `json:"ticker"`
	AssetType    string  `json:"asset_type,omitempty"`
	Type         string  `json:"type"` // "BUY", "SELL", "SPLIT", "REVERSE_SPLIT", "BONUS", "CONVERSION_OUT", "CONVERSION_IN"
	Quantity     float64 `json:"quantity"`
	UnitPrice    float64 `json:"unit_price"`
	Fee          float64 `json:"fee"`
	ExchangeRate float64 `json:"exchange_rate"`
	ExecutedAt   string  `json:"executed_at"` // formato "YYYY-MM-DD"
}

type conversionPayload struct {
	SourceTicker       string  `json:"source_ticker"`
	SourceQuantity     float64 `json:"source_quantity"`
	SourceUnitPrice    float64 `json:"source_unit_price"`
	TargetTicker       string  `json:"target_ticker"`
	TargetAssetType    string  `json:"target_asset_type,omitempty"`
	TargetQuantity     float64 `json:"target_quantity"`
	TargetUnitPrice    float64 `json:"target_unit_price"`
	TargetExchangeRate float64 `json:"exchange_rate"`
	ExecutedAt         string  `json:"executed_at"`
}

var validTxTypes = map[string]bool{
	"BUY":            true,
	"SELL":           true,
	"SPLIT":          true,
	"REVERSE_SPLIT":  true,
	"BONUS":          true,
	"CONVERSION_OUT": true,
	"CONVERSION_IN":  true,
}

func validateTransactionPayload(payload *transactionPayload) (time.Time, float64, error) {
	payload.AssetType = strings.ToUpper(strings.TrimSpace(payload.AssetType))
	if payload.AssetType != "" && !validAssetTypes[payload.AssetType] {
		return time.Time{}, 0, errors.New("Tipo de ativo inválido")
	}

	payload.Type = strings.ToUpper(strings.TrimSpace(payload.Type))
	if !validTxTypes[payload.Type] {
		return time.Time{}, 0, errors.New("Tipo de transação deve ser BUY, SELL, SPLIT, REVERSE_SPLIT, BONUS, CONVERSION_OUT ou CONVERSION_IN")
	}

	requiresPositivePrice := payload.Type == "BUY" || payload.Type == "SELL" || payload.Type == "CONVERSION_IN"
	if payload.Quantity <= 0 || (requiresPositivePrice && payload.UnitPrice <= 0) || payload.UnitPrice < 0 {
		return time.Time{}, 0, errors.New("Quantidade deve ser maior que zero (e preço unitário também, exceto para splits, bônus e saída por conversão)")
	}

	if payload.Fee < 0 {
		return time.Time{}, 0, errors.New("Taxa/Corretagem não pode ser negativa")
	}

	fee := payload.Fee
	if payload.Type != "BUY" && payload.Type != "SELL" {
		fee = 0
	}

	execTime, err := parseExecutedAt(payload.ExecutedAt)
	if err != nil {
		return time.Time{}, 0, err
	}
	return execTime, fee, nil
}

// GetPortfolios lista todos os portfólios do usuário (cria "Principal" se vazio).
func (h *Handler) GetPortfolios(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return
	}

	lists, err := h.service.GetPortfolios(r.Context(), userID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao recuperar carteiras")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, lists)
}

// CreatePortfolio cria uma nova carteira para o usuário.
func (h *Handler) CreatePortfolio(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return
	}

	var payload portfolioPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		if middleware.IsMaxBytesError(err) {
			httputils.RespondWithError(w, http.StatusRequestEntityTooLarge, "Corpo da requisição excede o limite máximo permitido (1MB)")
			return
		}
		httputils.RespondWithError(w, http.StatusBadRequest, "Payload inválido")
		return
	}

	p, err := h.service.CreatePortfolio(ctxOrDefault(r), userID, payload.Name, payload.BaseCurrency)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusCreated, p)
}

// SetDefaultPortfolio define uma carteira como padrão para o usuário.
func (h *Handler) SetDefaultPortfolio(w http.ResponseWriter, r *http.Request) {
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

	err := h.service.SetDefaultPortfolio(r.Context(), portfolioID, userID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, map[string]string{"message": "Carteira definida como padrão com sucesso"})
}

// GetPortfolio retorna o consolidado detalhado (posições e lucratividade) de uma carteira.
func (h *Handler) GetPortfolio(w http.ResponseWriter, r *http.Request) {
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

	p, positions, err := h.service.GetPortfolioDetails(r.Context(), portfolioID, userID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusNotFound, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, map[string]interface{}{
		"portfolio": p,
		"positions": positions,
	})
}

// DeletePortfolio apaga uma carteira.
func (h *Handler) DeletePortfolio(w http.ResponseWriter, r *http.Request) {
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

	err := h.service.DeletePortfolio(r.Context(), portfolioID, userID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, map[string]string{"message": "Carteira excluída com sucesso"})
}

// GetTransactions lista todas as transações cadastradas na carteira.
func (h *Handler) GetTransactions(w http.ResponseWriter, r *http.Request) {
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

	txs, err := h.service.GetPortfolioTransactions(r.Context(), portfolioID, userID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao recuperar transações")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, txs)
}

func parseExecutedAt(dateStr string) (time.Time, error) {
	trimmed := strings.TrimSpace(dateStr)
	if trimmed == "" {
		return time.Now().UTC(), nil
	}
	execTime, err := time.Parse("2006-01-02", trimmed)
	if err != nil {
		execTime, err = time.Parse(time.RFC3339, trimmed)
		if err != nil {
			return time.Time{}, errors.New("Data de execução inválida")
		}
	}
	if execTime.After(time.Now().Add(24 * time.Hour)) {
		return time.Time{}, errors.New("Data de execução não pode ser futura")
	}
	return execTime.UTC(), nil
}

// AddTransaction registra uma nova operação de compra/venda.
func (h *Handler) AddTransaction(w http.ResponseWriter, r *http.Request) {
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

	var payload transactionPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		if middleware.IsMaxBytesError(err) {
			httputils.RespondWithError(w, http.StatusRequestEntityTooLarge, "Corpo da requisição excede o limite máximo permitido (1MB)")
			return
		}
		httputils.RespondWithError(w, http.StatusBadRequest, "Payload inválido")
		return
	}

	execTime, fee, err := validateTransactionPayload(&payload)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	// A taxa de câmbio agora pode ser 0 ou nula para que o service a busque automaticamente
	rate := payload.ExchangeRate

	tx := &Transaction{
		PortfolioID:  portfolioID,
		Ticker:       payload.Ticker,
		AssetType:    payload.AssetType,
		Type:         payload.Type,
		Quantity:     payload.Quantity,
		UnitPrice:    payload.UnitPrice,
		Fee:          fee,
		ExchangeRate: rate,
		ExecutedAt:   execTime.UTC(),
	}

	savedTx, err := h.service.AddTransaction(r.Context(), userID, tx)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusCreated, savedTx)
}

// ConvertAsset registra atomicamente uma conversão/incorporação societária entre dois ativos.
func (h *Handler) ConvertAsset(w http.ResponseWriter, r *http.Request) {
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

	var payload conversionPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		if middleware.IsMaxBytesError(err) {
			httputils.RespondWithError(w, http.StatusRequestEntityTooLarge, "Corpo da requisição excede o limite máximo permitido (1MB)")
			return
		}
		httputils.RespondWithError(w, http.StatusBadRequest, "Payload inválido")
		return
	}

	payload.SourceTicker = market.CleanTicker(payload.SourceTicker)
	payload.TargetTicker = market.CleanTicker(payload.TargetTicker)
	payload.TargetAssetType = strings.ToUpper(strings.TrimSpace(payload.TargetAssetType))
	if payload.TargetAssetType != "" && !validAssetTypes[payload.TargetAssetType] {
		httputils.RespondWithError(w, http.StatusBadRequest, "Tipo de ativo inválido")
		return
	}
	if payload.SourceTicker == "" || payload.TargetTicker == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "Tickers de origem e destino são obrigatórios")
		return
	}
	if payload.SourceQuantity <= 0 || payload.TargetQuantity <= 0 || payload.TargetUnitPrice <= 0 {
		httputils.RespondWithError(w, http.StatusBadRequest, "Quantidades e preço de aquisição do ativo de destino devem ser maiores que zero")
		return
	}
	if payload.SourceUnitPrice < 0 || payload.TargetExchangeRate < 0 {
		httputils.RespondWithError(w, http.StatusBadRequest, "Preço de saída e câmbio não podem ser negativos")
		return
	}

	execTime, err := parseExecutedAt(payload.ExecutedAt)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	res, err := h.service.ConvertAsset(ctxOrDefault(r), userID, portfolioID, ConversionRequest{
		SourceTicker:       payload.SourceTicker,
		SourceQuantity:     payload.SourceQuantity,
		SourceUnitPrice:    payload.SourceUnitPrice,
		TargetTicker:       payload.TargetTicker,
		TargetAssetType:    payload.TargetAssetType,
		TargetQuantity:     payload.TargetQuantity,
		TargetUnitPrice:    payload.TargetUnitPrice,
		TargetExchangeRate: payload.TargetExchangeRate,
		ExecutedAt:         execTime.UTC(),
	})
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusCreated, res)
}

// DeleteTransaction remove uma operação financeira cadastrada.
func (h *Handler) DeleteTransaction(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return
	}

	portfolioID := chi.URLParam(r, "id")
	txID := chi.URLParam(r, "txId")
	if portfolioID == "" || txID == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "ID da carteira e ID da transação são obrigatórios")
		return
	}

	err := h.service.DeleteTransaction(r.Context(), txID, portfolioID, userID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, map[string]string{"message": "Transação removida com sucesso"})
}

// GetPerformance retorna a evolução patrimonial diária consolidada (LOCF).
func (h *Handler) GetPerformance(w http.ResponseWriter, r *http.Request) {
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

	period := r.URL.Query().Get("period")
	if period == "" {
		period = "ALL"
	}

	tickersParam := r.URL.Query().Get("tickers")
	var filterTickers []string
	if tickersParam != "" {
		filterTickers = strings.Split(tickersParam, ",")
	}

	points, err := h.service.GetPortfolioPerformance(r.Context(), portfolioID, userID, period, filterTickers)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, points)
}

func ctxOrDefault(r *http.Request) context.Context {
	if r == nil {
		return context.Background()
	}
	return r.Context()
}

func (h *Handler) UpdateTransaction(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Usuário não autenticado")
		return
	}

	portfolioID := chi.URLParam(r, "id")
	txID := chi.URLParam(r, "txId")
	if portfolioID == "" || txID == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "ID da carteira e da transação são obrigatórios")
		return
	}

	var payload transactionPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		if middleware.IsMaxBytesError(err) {
			httputils.RespondWithError(w, http.StatusRequestEntityTooLarge, "Corpo da requisição excede o limite máximo permitido (1MB)")
			return
		}
		httputils.RespondWithError(w, http.StatusBadRequest, "Payload inválido")
		return
	}

	execTime, fee, err := validateTransactionPayload(&payload)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	rate := payload.ExchangeRate

	tx := &Transaction{
		Ticker:       payload.Ticker,
		AssetType:    payload.AssetType,
		Type:         payload.Type,
		Quantity:     payload.Quantity,
		UnitPrice:    payload.UnitPrice,
		Fee:          fee,
		ExchangeRate: rate,
		ExecutedAt:   execTime.UTC(),
	}

	if err := h.service.UpdateTransaction(ctxOrDefault(r), userID, portfolioID, txID, tx); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "saldo insuficiente") {
			httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
			return
		}
		slog.Error("falha ao atualizar transação", "user_id", userID, "portfolio_id", portfolioID, "tx_id", txID, "error", err)
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao atualizar transação")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, map[string]string{"message": "Transação atualizada com sucesso"})
}

// GetAssetMetadata retorna os metadados cadastrados do ativo (ID, tipo, moeda) pelo ticker.
func (h *Handler) GetAssetMetadata(w http.ResponseWriter, r *http.Request) {
	ticker := chi.URLParam(r, "ticker")
	ticker = market.CleanTicker(ticker)
	if ticker == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "Ticker é obrigatório")
		return
	}

	meta, err := h.service.GetAssetMetadata(r.Context(), ticker)
	if err != nil {
		httputils.RespondWithError(w, http.StatusNotFound, "Ativo não encontrado")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, meta)
}

// GetAssetDividends retorna o histórico de proventos pagos no mercado para um ticker.
func (h *Handler) GetAssetDividends(w http.ResponseWriter, r *http.Request) {
	ticker := strings.TrimSpace(chi.URLParam(r, "ticker"))
	if ticker == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "Ticker é obrigatório")
		return
	}

	divs, err := h.service.GetAssetDividends(ctxOrDefault(r), ticker)
	if err != nil {
		slog.Error("falha ao buscar proventos do ativo", "ticker", ticker, "error", err)
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao recuperar proventos do ativo")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, divs)
}

// GetTickerCustody retorna a posição consolidada e por carteira do usuário autenticado em um ativo específico.
func (h *Handler) GetTickerCustody(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return
	}

	ticker := strings.TrimSpace(chi.URLParam(r, "ticker"))
	if ticker == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "Ticker é obrigatório")
		return
	}

	custody, err := h.service.GetTickerCustody(ctxOrDefault(r), userID, ticker)
	if err != nil {
		slog.Error("falha ao recuperar custódia do ativo", "user_id", userID, "ticker", ticker, "error", err)
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao recuperar custódia do ativo")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, custody)
}

// GetProjectionAssumptions retorna médias históricas de 5 e 10 anos (macro e DY da carteira) para projeções.
func (h *Handler) GetProjectionAssumptions(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return
	}

	portfolioID := strings.TrimSpace(chi.URLParam(r, "id"))
	if portfolioID == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "ID da carteira é obrigatório")
		return
	}

	asOfStr := strings.TrimSpace(r.URL.Query().Get("as_of"))
	if asOfStr != "" {
		if _, err := time.Parse("2006-01-02", asOfStr); err != nil {
			httputils.RespondWithError(w, http.StatusBadRequest, "Parâmetro as_of inválido (use YYYY-MM-DD)")
			return
		}
	}

	res, err := h.service.GetProjectionAssumptions(ctxOrDefault(r), userID, portfolioID, asOfStr)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, res)
}

// GetMarketInsights retorna faixa de 52 semanas e correlação real entre os ativos da carteira.
func (h *Handler) GetMarketInsights(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return
	}

	portfolioID := strings.TrimSpace(chi.URLParam(r, "id"))
	if portfolioID == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "ID da carteira é obrigatório")
		return
	}

	res, err := h.service.GetPortfolioMarketInsights(ctxOrDefault(r), userID, portfolioID)
	if err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, err.Error())
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, res)
}

// BulkImportTransactions processa um arquivo CSV contendo múltiplas transações.
func (h *Handler) BulkImportTransactions(w http.ResponseWriter, r *http.Request) {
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

	res, err := h.service.BulkAddTransactions(ctxOrDefault(r), userID, portfolioID, file)
	if err != nil {
		httputils.RespondWithJSON(w, http.StatusBadRequest, map[string]interface{}{
			"error":   "Erro durante a importação",
			"details": err.Error(),
		})
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, res)
}

func (h *Handler) parseInvestidor10Request(w http.ResponseWriter, r *http.Request) (string, string, Investidor10ImportRequest, bool) {
	userID, ok := r.Context().Value(auth.UserIDKey).(string)
	if !ok || userID == "" {
		httputils.RespondWithError(w, http.StatusUnauthorized, "Não autorizado")
		return "", "", Investidor10ImportRequest{}, false
	}

	portfolioID := chi.URLParam(r, "id")
	if portfolioID == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "ID da carteira é obrigatório")
		return "", "", Investidor10ImportRequest{}, false
	}

	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	var req Investidor10ImportRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		httputils.RespondWithError(w, http.StatusBadRequest, "Payload JSON inválido")
		return "", "", Investidor10ImportRequest{}, false
	}
	if strings.TrimSpace(req.URL) == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "Informe o link restrito da carteira do Investidor10")
		return "", "", Investidor10ImportRequest{}, false
	}

	return userID, portfolioID, req, true
}

// PreviewInvestidor10Import pré-visualiza os lançamentos obtidos de um link restrito do Investidor10.
func (h *Handler) PreviewInvestidor10Import(w http.ResponseWriter, r *http.Request) {
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(2 * time.Minute))
	userID, portfolioID, req, ok := h.parseInvestidor10Request(w, r)
	if !ok {
		return
	}

	res, err := h.service.PreviewInvestidor10Import(ctxOrDefault(r), userID, portfolioID, req)
	if err != nil {
		httputils.RespondWithJSON(w, http.StatusBadRequest, map[string]interface{}{
			"error":   "Erro ao pré-visualizar importação do Investidor10",
			"details": err.Error(),
		})
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, res)
}

// ImportInvestidor10 importa os lançamentos de um link restrito do Investidor10 para a carteira.
func (h *Handler) ImportInvestidor10(w http.ResponseWriter, r *http.Request) {
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(2 * time.Minute))
	userID, portfolioID, req, ok := h.parseInvestidor10Request(w, r)
	if !ok {
		return
	}

	res, err := h.service.ImportInvestidor10Portfolio(ctxOrDefault(r), userID, portfolioID, req)
	if err != nil {
		httputils.RespondWithJSON(w, http.StatusBadRequest, map[string]interface{}{
			"error":   "Erro ao importar carteira do Investidor10",
			"details": err.Error(),
		})
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, res)
}

// GetDividends calcula e retorna o histórico de proventos pagos baseando-se no histórico de transações.
func (h *Handler) GetDividends(w http.ResponseWriter, r *http.Request) {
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

	divs, err := h.service.GetPortfolioDividends(r.Context(), portfolioID, userID)
	if err != nil {
		slog.Error("falha ao recuperar dividendos da carteira", "portfolio_id", portfolioID, "user_id", userID, "error", err)
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao recuperar dividendos")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, divs)
}

type updateAssetTypePayload struct {
	AssetType string  `json:"asset_type"`
	Sector    *string `json:"sector"`
}

// ListAssetsAdmin lista todos os ativos cadastrados no catálogo global para administração.
func (h *Handler) ListAssetsAdmin(w http.ResponseWriter, r *http.Request) {
	assets, err := h.service.ListAssetsAdmin(ctxOrDefault(r))
	if err != nil {
		slog.Error("falha ao listar ativos no catálogo admin", "error", err)
		httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao listar ativos")
		return
	}

	httputils.RespondWithJSON(w, http.StatusOK, assets)
}

// UpdateAssetTypeAdmin altera a categoria e/ou setor de um ativo do catálogo global (requer permissão admin).
func (h *Handler) UpdateAssetTypeAdmin(w http.ResponseWriter, r *http.Request) {
	assetID := strings.TrimSpace(chi.URLParam(r, "id"))
	if assetID == "" {
		httputils.RespondWithError(w, http.StatusBadRequest, "ID do ativo é obrigatório")
		return
	}

	var payload updateAssetTypePayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		if middleware.IsMaxBytesError(err) {
			httputils.RespondWithError(w, http.StatusRequestEntityTooLarge, "Corpo da requisição excede o limite máximo permitido (1MB)")
			return
		}
		httputils.RespondWithError(w, http.StatusBadRequest, "Payload inválido")
		return
	}

	assetType := strings.ToUpper(strings.TrimSpace(payload.AssetType))
	if assetType == "" && payload.Sector == nil {
		httputils.RespondWithError(w, http.StatusBadRequest, "Informe asset_type ou sector para atualizar")
		return
	}

	resp := map[string]string{
		"message":  "Ativo atualizado com sucesso",
		"asset_id": assetID,
	}

	if assetType != "" {
		if !validAssetTypes[assetType] {
			httputils.RespondWithError(w, http.StatusBadRequest, "Tipo de ativo inválido")
			return
		}
		if err := h.service.UpdateAssetTypeAdmin(ctxOrDefault(r), assetID, assetType); err != nil {
			slog.Error("falha ao atualizar categoria do ativo via admin", "asset_id", assetID, "asset_type", assetType, "error", err)
			httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao atualizar categoria do ativo")
			return
		}
		resp["asset_type"] = assetType
	}

	if payload.Sector != nil {
		sector := strings.TrimSpace(*payload.Sector)
		if !asset.IsValidSector(sector) {
			httputils.RespondWithError(w, http.StatusBadRequest, "Setor inválido")
			return
		}
		if err := h.service.UpdateAssetSectorAdmin(ctxOrDefault(r), assetID, sector); err != nil {
			slog.Error("falha ao atualizar setor do ativo via admin", "asset_id", assetID, "sector", sector, "error", err)
			httputils.RespondWithError(w, http.StatusInternalServerError, "Erro ao atualizar setor do ativo")
			return
		}
		resp["sector"] = sector
	}

	httputils.RespondWithJSON(w, http.StatusOK, resp)
}

