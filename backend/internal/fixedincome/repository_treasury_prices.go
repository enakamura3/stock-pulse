package fixedincome

import (
	"context"
	"fmt"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/database"
)

// TreasuryPriceRepository define as operações opcionais de histórico de PU e backfill de taxas do Tesouro Direto.
type TreasuryPriceRepository interface {
	GetAllTreasuryAssets(ctx context.Context) ([]TreasuryAssetInfo, error)
	SaveTreasuryPrices(ctx context.Context, prices []TreasuryPriceRecord) error
	GetTreasuryPricesByPortfolio(ctx context.Context, portfolioID string) ([]TreasuryPriceRecord, error)
	BackfillZeroTreasuryContractedRates(ctx context.Context) (int64, error)
}

func (r *repository) GetAllTreasuryAssets(ctx context.Context) ([]TreasuryAssetInfo, error) {
	query := `
		SELECT ta.id, a.ticker, ta.treasury_type, ta.maturity_date, ta.has_coupons
		FROM treasury_assets ta
		JOIN asset a ON ta.id = a.id
	`
	rows, err := database.GetDB(ctx, r.db).Query(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var assets []TreasuryAssetInfo
	for rows.Next() {
		var a TreasuryAssetInfo
		if err := rows.Scan(&a.ID, &a.Ticker, &a.TreasuryType, &a.MaturityDate, &a.HasCoupons); err != nil {
			return nil, err
		}
		assets = append(assets, a)
	}
	return assets, nil
}

func (r *repository) SaveTreasuryPrices(ctx context.Context, prices []TreasuryPriceRecord) error {
	if len(prices) == 0 {
		return nil
	}

	query := `
		INSERT INTO treasury_prices (asset_id, price_date, yield_rate, selling_price, redemption_price)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (asset_id, price_date) DO UPDATE
		SET yield_rate = EXCLUDED.yield_rate,
		    selling_price = EXCLUDED.selling_price,
		    redemption_price = EXCLUDED.redemption_price
		WHERE ABS(treasury_prices.yield_rate - EXCLUDED.yield_rate) >= 0.0001
		   OR ABS(treasury_prices.selling_price - EXCLUDED.selling_price) >= 0.0001
		   OR ABS(treasury_prices.redemption_price - EXCLUDED.redemption_price) >= 0.0001
	`
	tx, err := database.GetDB(ctx, r.db).Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	for _, p := range prices {
		if _, err := tx.Exec(ctx, query, p.AssetID, p.PriceDate, p.YieldRate, p.SellingPrice, p.RedemptionPrice); err != nil {
			return fmt.Errorf("failed to save treasury price: %w", err)
		}
	}
	return tx.Commit(ctx)
}

func (r *repository) GetTreasuryPricesByPortfolio(ctx context.Context, portfolioID string) ([]TreasuryPriceRecord, error) {
	query := `
		SELECT p.asset_id, a.ticker, p.price_date, p.yield_rate, p.selling_price, p.redemption_price
		FROM treasury_prices p
		JOIN asset a ON p.asset_id = a.id
		WHERE p.asset_id IN (
			SELECT DISTINCT asset_id FROM treasury_transactions WHERE portfolio_id = $1
		)
		ORDER BY p.price_date ASC
	`
	rows, err := database.GetDB(ctx, r.db).Query(ctx, query, portfolioID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var prices []TreasuryPriceRecord
	for rows.Next() {
		var p TreasuryPriceRecord
		if err := rows.Scan(&p.AssetID, &p.Ticker, &p.PriceDate, &p.YieldRate, &p.SellingPrice, &p.RedemptionPrice); err != nil {
			return nil, err
		}
		prices = append(prices, p)
	}
	return prices, nil
}

func (r *repository) BackfillZeroTreasuryContractedRates(ctx context.Context) (int64, error) {
	query := `
		UPDATE treasury_transactions t
		SET contracted_rate = sub.yield_rate,
		    updated_at = NOW()
		FROM (
			SELECT t2.id,
			       (
			           SELECT p.yield_rate
			           FROM treasury_prices p
			           WHERE p.asset_id = t2.asset_id
			             AND p.price_date <= t2.transaction_date
			             AND p.price_date >= t2.transaction_date - INTERVAL '7 days'
			             AND p.yield_rate >= 0
			           ORDER BY p.price_date DESC
			           LIMIT 1
			       ) AS yield_rate
			FROM treasury_transactions t2
			WHERE t2.contracted_rate < 0.0001
		) sub
		WHERE t.id = sub.id
		  AND sub.yield_rate IS NOT NULL
		  AND ABS(t.contracted_rate - sub.yield_rate) >= 0.0001
	`
	tag, err := database.GetDB(ctx, r.db).Exec(ctx, query)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}
