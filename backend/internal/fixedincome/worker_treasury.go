package fixedincome

import (
	"context"
	"log/slog"
)

// TreasuryPricesWorker sincroniza preços unitários (PU) e taxas diárias do Tesouro Transparente
// e preenche automaticamente contracted_rate zeradas de lançamentos importados.
type TreasuryPricesWorker struct {
	repo   TreasuryPriceRepository
	client TesouroClient
}

func NewTreasuryPricesWorker(repo TreasuryPriceRepository, client TesouroClient) *TreasuryPricesWorker {
	return &TreasuryPricesWorker{
		repo:   repo,
		client: client,
	}
}

func (w *TreasuryPricesWorker) SyncPrices(ctx context.Context) {
	assets, err := w.repo.GetAllTreasuryAssets(ctx)
	if err != nil {
		slog.ErrorContext(ctx, "TreasuryPricesWorker: falha ao listar ativos do Tesouro", slog.Any("error", err))
		return
	}
	if len(assets) == 0 {
		return
	}

	records, err := w.client.FetchPricesForAssets(ctx, assets)
	if err != nil {
		slog.ErrorContext(ctx, "TreasuryPricesWorker: falha ao consultar CSV do Tesouro Transparente", slog.Any("error", err))
		return
	}

	if err := w.repo.SaveTreasuryPrices(ctx, records); err != nil {
		slog.ErrorContext(ctx, "TreasuryPricesWorker: falha ao salvar preços do Tesouro", slog.Any("error", err))
		return
	}

	updated, err := w.repo.BackfillZeroTreasuryContractedRates(ctx)
	if err != nil {
		slog.ErrorContext(ctx, "TreasuryPricesWorker: falha ao atualizar taxas contratadas zeradas", slog.Any("error", err))
		return
	}

	slog.InfoContext(ctx, "TreasuryPricesWorker: preços e taxas do Tesouro sincronizados",
		slog.Int("assets", len(assets)),
		slog.Int("prices", len(records)),
		slog.Int64("rates_backfilled", updated),
	)
}
