package portfolio

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/market"
)

// AssetClassifier define o contrato opcional para classificação completa de ativos via fontes externas.
type AssetClassifier interface {
	ClassifyAsset(ctx context.Context, current asset.Asset, quote *market.Quote) (asset.Asset, error)
}

type assetMetadataUpdater interface {
	UpdateAssetCurrency(ctx context.Context, assetID, currency string) error
	UpdateAssetName(ctx context.Context, assetID, name string) error
}

// DailyWorker gerencia Goroutines em segundo plano para capturar snapshots de fechamento de mercado
// e manter categoria, setor, moeda e nome dos ativos sempre atualizados.
type DailyWorker struct {
	repo            PortfolioRepository
	marketProvider  market.QuoteProvider
	assetClassifier AssetClassifier
}

var loadLocation = time.LoadLocation

// NewDailyWorker cria uma nova instância do DailyWorker.
func NewDailyWorker(repo PortfolioRepository, marketProvider market.QuoteProvider) *DailyWorker {
	return &DailyWorker{
		repo:           repo,
		marketProvider: marketProvider,
	}
}

// WithAssetClassifier injeta o classificador de ativos para reavaliação periódica de categoria e setor.
func (w *DailyWorker) WithAssetClassifier(ac AssetClassifier) *DailyWorker {
	w.assetClassifier = ac
	return w
}

func (w *DailyWorker) syncAssetClassification(ctx context.Context, current AssetMetadata, quote *market.Quote) {
	upperType := strings.ToUpper(strings.TrimSpace(current.AssetType))
	upperTicker := strings.ToUpper(strings.TrimSpace(current.Ticker))
	if upperType == "CURRENCY" || upperType == "TREASURY" || upperType == "FIXED_INCOME" || strings.HasSuffix(upperTicker, "=X") {
		return
	}

	classified := current
	if w.assetClassifier != nil {
		res, err := w.assetClassifier.ClassifyAsset(ctx, current, quote)
		if err != nil {
			slog.Warn("Erro ao reavaliar classificação do ativo no DailyWorker", "ticker", current.Ticker, "error", err)
			classified = classifyPureAsset(current, quote)
		} else {
			classified = res
		}
	} else {
		classified = classifyPureAsset(current, quote)
	}

	if classified.AssetType != "" && classified.AssetType != upperType {
		if err := w.repo.UpdateAssetType(ctx, current.ID, classified.AssetType); err != nil {
			slog.Warn("Erro ao atualizar categoria do ativo no DailyWorker", "ticker", current.Ticker, "new_type", classified.AssetType, "error", err)
		} else {
			slog.Info("Categoria do ativo atualizada pelo DailyWorker", "ticker", current.Ticker, "old_type", upperType, "new_type", classified.AssetType)
		}
	}

	if classified.Sector != "" && classified.Sector != current.Sector {
		if err := w.repo.UpdateAssetSector(ctx, current.ID, classified.Sector); err != nil {
			slog.Warn("Erro ao atualizar setor do ativo no DailyWorker", "ticker", current.Ticker, "new_sector", classified.Sector, "error", err)
		} else {
			slog.Info("Setor do ativo atualizado pelo DailyWorker", "ticker", current.Ticker, "old_sector", current.Sector, "new_sector", classified.Sector)
		}
	}

	if updater, ok := w.repo.(assetMetadataUpdater); ok {
		if classified.Currency != "" && !strings.EqualFold(classified.Currency, strings.TrimSpace(current.Currency)) {
			if err := updater.UpdateAssetCurrency(ctx, current.ID, strings.ToUpper(strings.TrimSpace(classified.Currency))); err != nil {
				slog.Warn("Erro ao atualizar moeda do ativo no DailyWorker", "ticker", current.Ticker, "new_currency", classified.Currency, "error", err)
			}
		}
		if classified.Name != "" && classified.Name != current.Name {
			if err := updater.UpdateAssetName(ctx, current.ID, classified.Name); err != nil {
				slog.Warn("Erro ao atualizar nome do ativo no DailyWorker", "ticker", current.Ticker, "new_name", classified.Name, "error", err)
			}
		}
	}
}

func classifyPureAsset(current AssetMetadata, quote *market.Quote) asset.Asset {
	in := asset.ClassificationInput{
		Name:     current.Name,
		Currency: current.Currency,
	}
	if quote != nil {
		if qn := strings.TrimSpace(quote.Name); qn != "" && (strings.TrimSpace(in.Name) == "" || len(qn) > len(strings.TrimSpace(in.Name))) {
			in.Name = qn
		}
		if qc := strings.TrimSpace(quote.Currency); qc != "" {
			in.Currency = qc
		}
		in.Exchange = quote.Exchange
		in.InstrumentType = quote.InstrumentType
	}
	out := current
	out.Classify(in)
	return out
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

	for _, a := range assets {
		// Pausa leve para evitar ser rate-limited pelas APIs do Yahoo Finance
		select {
		case <-ctx.Done():
			return
		case <-time.After(350 * time.Millisecond):
		}

		quote, err := w.marketProvider.GetQuote(ctx, a.Ticker)
		if err != nil {
			slog.Error("Erro ao obter cotação diária do provedor de mercado", "ticker", a.Ticker, "error", err)
			continue
		}

		if quote == nil || quote.Price <= 1e-6 {
			slog.Warn("Cotação inválida ou nula recebida para o ativo", "ticker", a.Ticker)
			continue
		}

		prices := []DailyPrice{
			{
				AssetID:    a.ID,
				PriceDate:  priceDate,
				ClosePrice: quote.Price,
			},
		}

		err = w.repo.SaveDailyPrices(ctx, a.ID, prices)
		if err != nil {
			slog.Error("Erro ao salvar preço diário consolidado", "ticker", a.Ticker, "error", err)
		} else {
			slog.Info("SUCESSO: Ativo diário atualizado", "ticker", a.Ticker, "price", quote.Price, "currency", a.Currency)
		}

		w.syncAssetClassification(ctx, a, quote)
	}

	slog.Info("Varredura diária concluída.")
}
