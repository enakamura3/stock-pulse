package portfolio

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/market"
)

// SectorRefresher define o contrato opcional para reavaliação periódica de setor/segmento econômico.
type SectorRefresher interface {
	RefreshAssetSector(ctx context.Context, ticker, name, assetType string) (string, error)
}

// DailyWorker gerencia Goroutines em segundo plano para capturar snapshots de fechamento de mercado
// e manter categoria e setor dos ativos sempre atualizados.
type DailyWorker struct {
	repo            PortfolioRepository
	marketProvider  market.QuoteProvider
	sectorRefresher SectorRefresher
}

var loadLocation = time.LoadLocation

// NewDailyWorker cria uma nova instância do DailyWorker.
func NewDailyWorker(repo PortfolioRepository, marketProvider market.QuoteProvider) *DailyWorker {
	return &DailyWorker{
		repo:           repo,
		marketProvider: marketProvider,
	}
}

// WithSectorRefresher injeta o resolvedor de setor para reavaliação periódica dos ativos.
func (w *DailyWorker) WithSectorRefresher(sr SectorRefresher) *DailyWorker {
	w.sectorRefresher = sr
	return w
}

func (w *DailyWorker) syncAssetClassification(ctx context.Context, asset AssetMetadata, quoteName string) {
	upperType := strings.ToUpper(strings.TrimSpace(asset.AssetType))
	upperTicker := strings.ToUpper(strings.TrimSpace(asset.Ticker))
	if upperType == "CURRENCY" || upperType == "TREASURY" || upperType == "FIXED_INCOME" || strings.HasSuffix(upperTicker, "=X") {
		return
	}

	effectiveName := strings.TrimSpace(asset.Name)
	if qn := strings.TrimSpace(quoteName); qn != "" && (effectiveName == "" || len(qn) > len(effectiveName)) {
		effectiveName = qn
	}

	effectiveType := upperType
	newType := determineAssetType(upperTicker, effectiveName, asset.Currency)
	if newType != effectiveType {
		if err := w.repo.UpdateAssetType(ctx, asset.ID, newType); err != nil {
			slog.Warn("Erro ao atualizar categoria do ativo no DailyWorker", "ticker", asset.Ticker, "new_type", newType, "error", err)
		} else {
			slog.Info("Categoria do ativo atualizada pelo DailyWorker", "ticker", asset.Ticker, "old_type", effectiveType, "new_type", newType)
			effectiveType = newType
		}
	}

	if w.sectorRefresher == nil {
		return
	}

	newSector, err := w.sectorRefresher.RefreshAssetSector(ctx, upperTicker, effectiveName, effectiveType)
	if err != nil {
		slog.Warn("Erro ao reavaliar setor do ativo no DailyWorker", "ticker", asset.Ticker, "error", err)
		return
	}
	if newSector != "" && newSector != asset.Sector {
		if err := w.repo.UpdateAssetSector(ctx, asset.ID, newSector); err != nil {
			slog.Warn("Erro ao atualizar setor do ativo no DailyWorker", "ticker", asset.Ticker, "new_sector", newSector, "error", err)
		} else {
			slog.Info("Setor do ativo atualizado pelo DailyWorker", "ticker", asset.Ticker, "old_sector", asset.Sector, "new_sector", newSector)
		}
	}
}

func (w *DailyWorker) Run(ctx context.Context) {
	slog.Info("Executando varredura agendada de cotações de fechamento...")

	// Recupera todos os ativos cadastrados com metadados completos (categoria e setor)
	assets, err := w.repo.GetAllAssetsMetadata(ctx)
	if err != nil {
		slog.Error("Erro ao recuperar ativos no banco para atualização diária", "error", err)
		return
	}

	if len(assets) == 0 {
		slog.Warn("Nenhum ativo cadastrado na base para atualização diária.")
		return
	}

	slog.Info("Sincronizando preços diários de ativos em lote", "count", len(assets))

	loc, err := loadLocation("America/Sao_Paulo")
	if err != nil {
		loc = time.FixedZone("BRT", -3*60*60)
	}
	now := time.Now().In(loc)
	// Normaliza a data (DATE) zerando as frações de hora para conformidade PostgreSQL
	priceDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)

	for _, asset := range assets {
		// Pausa leve para evitar ser rate-limited pelas APIs do Yahoo Finance
		select {
		case <-ctx.Done():
			return
		case <-time.After(350 * time.Millisecond):
		}

		quote, err := w.marketProvider.GetQuote(ctx, asset.Ticker)
		if err != nil {
			slog.Error("Erro ao obter cotação diária do provedor de mercado", "ticker", asset.Ticker, "error", err)
			continue
		}

		if quote == nil || quote.Price <= 1e-6 {
			slog.Warn("Cotação inválida ou nula recebida para o ativo", "ticker", asset.Ticker)
			continue
		}

		prices := []DailyPrice{
			{
				AssetID:    asset.ID,
				PriceDate:  priceDate,
				ClosePrice: quote.Price,
			},
		}

		err = w.repo.SaveDailyPrices(ctx, asset.ID, prices)
		if err != nil {
			slog.Error("Erro ao salvar preço diário consolidado", "ticker", asset.Ticker, "error", err)
		} else {
			slog.Info("SUCESSO: Ativo diário atualizado", "ticker", asset.Ticker, "price", quote.Price, "currency", asset.Currency)
		}

		w.syncAssetClassification(ctx, asset, quote.Name)
	}

	slog.Info("Varredura diária concluída.")
}
