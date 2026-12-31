package fixedincome

import (
	"context"
	"fmt"
	"mime/multipart"
	"sort"
	"strings"
	"time"

	"github.com/onigiri/stock-pulse/backend/internal/history"
)

type Service interface {
	GetUnifiedTransactions(ctx context.Context, portfolioID, userID string) ([]history.UnifiedTransaction, error)
	CreateAsset(ctx context.Context, asset *Asset) (*Asset, error)
	GetPortfolioPositions(ctx context.Context, portfolioID string) ([]Position, error)
	GetPortfolioPerformance(ctx context.Context, portfolioID string, period string) ([]PerformancePoint, error)
	GetAssetPosition(ctx context.Context, assetID string) (*Position, error)
	CreateTransaction(ctx context.Context, tx *Transaction) (*Transaction, error)
	UpdateTransaction(ctx context.Context, portfolioID, txID string, tx *Transaction, maturityDate *time.Time) error
	DeleteTransaction(ctx context.Context, portfolioID, txID string) error
	TriggerBackfill(ctx context.Context, indexer string, startDate time.Time)
	CalculateMonthlyYields(ctx context.Context, portfolioID string) ([]MonthlyYield, error)
	BulkAddTransactions(ctx context.Context, portfolioID string, file multipart.File) (*BulkImportResult, error)
	GetRawTransactions(ctx context.Context, portfolioID string) ([]Transaction, error)
	GetAssetsByPortfolio(ctx context.Context, portfolioID string) ([]Asset, error)

	GetTreasuryPositions(ctx context.Context, portfolioID string) ([]TreasuryPosition, error)
	GetTreasuryTransactions(ctx context.Context, portfolioID string) ([]TreasuryTxRequest, error)
	CreateTreasuryTransaction(ctx context.Context, portfolioID string, req *TreasuryTxRequest) (interface{}, error)
	UpdateTreasuryTransaction(ctx context.Context, portfolioID, txID string, req *TreasuryTxRequest) error
	DeleteTreasuryTransaction(ctx context.Context, portfolioID, txID string) error
	GetTreasuryPerformance(ctx context.Context, portfolioID string) ([]TreasuryPerfPoint, error)
	GetIndexRates(ctx context.Context, indexer string, startDate, endDate time.Time) ([]IndexRate, error)
	GetTreasuryMonthlyYields(ctx context.Context, portfolioID string) ([]MonthlyYield, error)
	BulkAddTreasuryTransactions(ctx context.Context, portfolioID string, file multipart.File) (*BulkImportResult, error)
	ExportTreasuryTransactions(ctx context.Context, portfolioID string) ([]byte, error)
	GetAnbimaHolidays(ctx context.Context) (map[string]bool, error)
}

type service struct {
	repo          Repository
	bcbClient     BCBClient
	tesouroClient TesouroClient
}

func NewService(repo Repository, bcbClient BCBClient) Service {
	return &service{
		repo:      repo,
		bcbClient: bcbClient,
	}
}

// WithTesouroClient injeta o cliente público oficial do Tesouro Transparente.
func (s *service) WithTesouroClient(client TesouroClient) Service {
	s.tesouroClient = client
	return s
}

// ResolveTreasuryBuyRates consulta em lote as taxas de compra históricas (Taxa Compra Manha).
func (s *service) ResolveTreasuryBuyRates(ctx context.Context, queries []TreasuryRateQuery) map[string]float64 {
	if s.tesouroClient == nil || len(queries) == 0 {
		return map[string]float64{}
	}
	rates, err := s.tesouroClient.ResolveBuyRates(ctx, queries)
	if err != nil {
		return map[string]float64{}
	}
	return rates
}

// SyncTreasuryPrices dispara a sincronização de preços diários e backfill de taxas zeradas.
func (s *service) SyncTreasuryPrices(ctx context.Context) {
	if s.tesouroClient == nil {
		return
	}
	pr, ok := s.repo.(TreasuryPriceRepository)
	if !ok {
		return
	}
	NewTreasuryPricesWorker(pr, s.tesouroClient).SyncPrices(ctx)
}

func (s *service) CreateAsset(ctx context.Context, asset *Asset) (*Asset, error) {
	created, err := s.repo.CreateAsset(ctx, asset)
	if err != nil {
		return nil, err
	}
	return created, nil
}

func (s *service) CreateTransaction(ctx context.Context, tx *Transaction) (*Transaction, error) {
	created, err := s.repo.CreateTransaction(ctx, tx)
	if err != nil {
		return nil, err
	}

	// Trigger backfill se for aplicação antiga (APLICACAO)
	if created.Type == "APLICACAO" {
		asset, err := s.repo.GetAssetByID(ctx, tx.AssetID)
		if err == nil && (asset.DebtType == "POS" || asset.DebtType == "HIBRIDO") {
			go s.TriggerBackfill(context.Background(), asset.Indexer, tx.Date)
		}
	}

	return created, nil
}

func (s *service) UpdateTransaction(ctx context.Context, portfolioID, txID string, tx *Transaction, maturityDate *time.Time) error {
	// 1. Obter a transação
	existingTx, err := s.repo.GetTransactionByID(ctx, txID)
	if err != nil {
		return fmt.Errorf("transaction not found: %w", err)
	}

	// 2. Anti-IDOR: verificar se o ativo da transação pertence ao portfolio informado
	asset, err := s.repo.GetAssetByID(ctx, existingTx.AssetID)
	if err != nil {
		return fmt.Errorf("failed to get asset: %w", err)
	}
	if asset.PortfolioID != portfolioID {
		return fmt.Errorf("unauthorized: transaction does not belong to the portfolio")
	}

	// 3. Atualizar (Type, Amount, Date)
	existingTx.Type = tx.Type
	existingTx.Amount = tx.Amount
	existingTx.Date = tx.Date

	err = s.repo.UpdateTransaction(ctx, txID, existingTx)
	if err != nil {
		return err
	}

	if maturityDate != nil && !maturityDate.Equal(asset.MaturityDate) {
		asset.MaturityDate = *maturityDate
		err = s.repo.UpdateAsset(ctx, asset)
		if err != nil {
			return err
		}
	}

	return nil
}

func (s *service) DeleteTransaction(ctx context.Context, portfolioID, txID string) error {
	// 1. Obter a transação
	existingTx, err := s.repo.GetTransactionByID(ctx, txID)
	if err != nil {
		return fmt.Errorf("transaction not found: %w", err)
	}

	// 2. Anti-IDOR: verificar se o ativo da transação pertence ao portfolio informado
	asset, err := s.repo.GetAssetByID(ctx, existingTx.AssetID)
	if err != nil {
		return fmt.Errorf("failed to get asset: %w", err)
	}
	if asset.PortfolioID != portfolioID {
		return fmt.Errorf("unauthorized: transaction does not belong to the portfolio")
	}

	// 3. Excluir
	return s.repo.DeleteTransaction(ctx, txID)
}

func (s *service) TriggerBackfill(ctx context.Context, indexer string, startDate time.Time) {
	if s.bcbClient == nil {
		return
	}
	// Pega até a data atual
	endDate := time.Now()

	latest, _ := s.repo.GetLatestIndexRate(ctx, indexer)
	if latest != nil && latest.Date.After(endDate.AddDate(0, 0, -2)) {
		// Se já temos dado do penultimo dia, e a startDate for mais recente que o histórico?
		// Vamos puxar do startDate até endDate pra garantir
		_ = latest
	}

	rates, err := s.bcbClient.FetchRates(ctx, indexer, startDate, endDate)
	if err == nil && len(rates) > 0 {
		_ = s.repo.SaveIndexRates(ctx, rates)
	}
}

func (s *service) loadHolidays(ctx context.Context) map[string]bool {
	holidays, err := s.repo.GetAnbimaHolidays(ctx)
	if err != nil || holidays == nil {
		return map[string]bool{}
	}
	return holidays
}

type assetAccrualResult struct {
	position       *Position
	dailyNet       map[string]float64
	dailyInv       map[string]float64
	monthlyGross   map[string]float64
	monthlyLastDay map[string]time.Time
}

func simulateAssetAccrual(asset Asset, txs []Transaction, indexRates map[string]float64, holidays map[string]bool, today time.Time) assetAccrualResult {
	startDate := txs[0].Date
	dailyNet := make(map[string]float64)
	dailyInv := make(map[string]float64)
	monthlyGross := make(map[string]float64)
	monthlyLastDay := make(map[string]time.Time)

	limitDate := today
	isMatured := false
	if !asset.MaturityDate.IsZero() && today.After(asset.MaturityDate) {
		limitDate = asset.MaturityDate
		isMatured = true
	}

	daysToMaturity := int(asset.MaturityDate.Sub(today).Hours() / 24)
	if daysToMaturity < 0 {
		daysToMaturity = 0
	}

	isTaxExempt := asset.IsTaxExempt()
	var totalInvested, grossValue, currentQty float64
	currDate := startDate
	txIndex := 0

	for !currDate.After(limitDate) {
		for txIndex < len(txs) && (txs[txIndex].Date.Before(currDate) || txs[txIndex].Date.Equal(currDate)) {
			tx := txs[txIndex]
			if tx.Type == "SUBSCRIPTION" {
				totalInvested += tx.Amount
				grossValue += tx.Amount
				currentQty += tx.Amount
			} else if tx.Type == "REDEMPTION" {
				if grossValue > 0 {
					withdrawalRatio := tx.Amount / grossValue
					if withdrawalRatio > 1 {
						withdrawalRatio = 1
					}
					totalInvested -= totalInvested * withdrawalRatio
					grossValue -= tx.Amount
					currentQty -= tx.Amount
				}
			}
			txIndex++
		}

		if currentQty <= 0 {
			grossValue = 0
			totalInvested = 0
		} else {
			monthStr := currDate.Format("2006-01")
			monthlyLastDay[monthStr] = currDate
			dailyFactor := asset.DailyAccrualFactor(currDate, indexRates, holidays)
			monthlyGross[monthStr] += grossValue * (dailyFactor - 1)
			grossValue *= dailyFactor
		}

		dateStr := currDate.Format("2006-01-02")
		daysHeldOnDay := int(currDate.Sub(startDate).Hours() / 24)
		netOnDay, _ := CalculateNetValue(grossValue, totalInvested, daysHeldOnDay, isTaxExempt)
		dailyInv[dateStr] = totalInvested
		dailyNet[dateStr] = netOnDay

		currDate = currDate.AddDate(0, 0, 1)
	}

	daysHeld := int(limitDate.Sub(startDate).Hours() / 24)
	netValue, taxes := CalculateNetValue(grossValue, totalInvested, daysHeld, isTaxExempt)

	netReturnPercent := 0.0
	if totalInvested > 0 {
		netReturnPercent = ((netValue / totalInvested) - 1) * 100
	}

	return assetAccrualResult{
		position: &Position{
			Asset:            asset,
			StartDate:        startDate,
			TotalInvested:    totalInvested,
			GrossValue:       grossValue,
			NetValue:         netValue,
			NetReturnPercent: netReturnPercent,
			IsMatured:        isMatured,
			DaysToMaturity:   daysToMaturity,
			TaxesCalculated:  taxes,
		},
		dailyNet:       dailyNet,
		dailyInv:       dailyInv,
		monthlyGross:   monthlyGross,
		monthlyLastDay: monthlyLastDay,
	}
}

func (s *service) loadAssetAccrual(ctx context.Context, asset Asset, holidays map[string]bool) (*assetAccrualResult, error) {
	txs, err := s.repo.GetTransactionsByAsset(ctx, asset.ID)
	if err != nil || len(txs) == 0 {
		return nil, err
	}

	sort.Slice(txs, func(i, j int) bool {
		return txs[i].Date.Before(txs[j].Date)
	})

	today := time.Now()
	limitDate := today
	if !asset.MaturityDate.IsZero() && today.After(asset.MaturityDate) {
		limitDate = asset.MaturityDate
	}

	var indexRates map[string]float64
	if asset.DebtType == "POS" || asset.DebtType == "HIBRIDO" {
		indexRates = make(map[string]float64)
		rates, _ := s.repo.GetIndexRates(ctx, asset.Indexer, txs[0].Date, limitDate)
		for _, r := range rates {
			indexRates[r.Date.Format("2006-01-02")] = r.Rate
		}
	}

	res := simulateAssetAccrual(asset, txs, indexRates, holidays, today)
	return &res, nil
}

func (s *service) computePortfolioBenchmarks(ctx context.Context, startDate, endDate time.Time, dates []string) []BenchmarkSeriesPoint {
	lookbackStart := startDate.AddDate(0, -2, 0)
	ratesByIndexer := make(map[string][]IndexRate)
	for _, idxName := range []string{"CDI", "IPCA", "IFIX", "IBOV", "SP500", "SP500TR", "IDIV", "USDBRL"} {
		if rates, errIdx := s.repo.GetIndexRates(ctx, idxName, lookbackStart, endDate); errIdx == nil {
			ratesByIndexer[idxName] = rates
		}
	}
	return ComputeBenchmarkSeries(dates, "BRL", ratesByIndexer, nil)
}

func (s *service) GetPortfolioPositions(ctx context.Context, portfolioID string) ([]Position, error) {
	assets, err := s.repo.GetAssetsByPortfolio(ctx, portfolioID)
	if err != nil {
		return nil, err
	}

	holidays := s.loadHolidays(ctx)
	var positions []Position
	for _, asset := range assets {
		pos, _, _, err := s.getAssetPositionWithHistoryAndHolidays(ctx, asset.ID, holidays)
		if err == nil && pos != nil && pos.TotalInvested > 0 {
			positions = append(positions, *pos)
		}
	}
	return positions, nil
}

func (s *service) GetAssetPosition(ctx context.Context, assetID string) (*Position, error) {
	pos, _, _, err := s.getAssetPositionWithHistory(ctx, assetID)
	return pos, err
}

func (s *service) getAssetPositionWithHistory(ctx context.Context, assetID string) (*Position, map[string]float64, map[string]float64, error) {
	return s.getAssetPositionWithHistoryAndHolidays(ctx, assetID, s.loadHolidays(ctx))
}

func (s *service) getAssetPositionWithHistoryAndHolidays(ctx context.Context, assetID string, holidays map[string]bool) (*Position, map[string]float64, map[string]float64, error) {
	asset, err := s.repo.GetAssetByID(ctx, assetID)
	if err != nil {
		return nil, nil, nil, err
	}

	accrual, err := s.loadAssetAccrual(ctx, *asset, holidays)
	if err != nil || accrual == nil {
		return nil, nil, nil, err
	}

	return accrual.position, accrual.dailyNet, accrual.dailyInv, nil
}

// GetPortfolioPerformance constrói a série histórica consolidada de todos os ativos de Renda Fixa.
func (s *service) GetPortfolioPerformance(ctx context.Context, portfolioID string, period string) ([]PerformancePoint, error) {
	assets, err := s.repo.GetAssetsByPortfolio(ctx, portfolioID)
	if err != nil {
		return nil, err
	}
	if len(assets) == 0 {
		return []PerformancePoint{}, nil
	}

	dailyValues := make(map[string]float64)
	dailyInvested := make(map[string]float64)

	earliestDate := time.Now()
	for _, a := range assets {
		txs, _ := s.repo.GetTransactionsByAsset(ctx, a.ID)
		if len(txs) > 0 && txs[0].Date.Before(earliestDate) {
			earliestDate = txs[0].Date
		}
	}

	endDate := time.Now()
	var startDate time.Time
	switch strings.ToUpper(period) {
	case "1M":
		startDate = endDate.AddDate(0, -1, 0)
	case "3M":
		startDate = endDate.AddDate(0, -3, 0)
	case "6M":
		startDate = endDate.AddDate(0, -6, 0)
	case "1Y":
		startDate = endDate.AddDate(-1, 0, 0)
	default:
		startDate = earliestDate
	}

	if startDate.After(earliestDate) {
		startDate = earliestDate
	}

	holidays := s.loadHolidays(ctx)
	for _, a := range assets {
		pos, histNet, histInv, err := s.getAssetPositionWithHistoryAndHolidays(ctx, a.ID, holidays)
		if err == nil && pos != nil {
			for dateStr, netVal := range histNet {
				dailyValues[dateStr] += netVal
				dailyInvested[dateStr] += histInv[dateStr]
			}
		}
	}

	var points []PerformancePoint
	currDate := startDate

	for !currDate.After(endDate) {
		dateStr := currDate.Format("2006-01-02")
		val := dailyValues[dateStr]
		inv := dailyInvested[dateStr]

		if val == 0 && inv == 0 && len(points) > 0 {
			val = points[len(points)-1].Value
			inv = points[len(points)-1].TotalInvested
		}

		points = append(points, PerformancePoint{
			Date:          dateStr,
			Value:         val,
			TotalInvested: inv,
		})
		currDate = currDate.AddDate(0, 0, 1)
	}

	if len(points) > 0 {
		dates := make([]string, len(points))
		for i, pt := range points {
			dates[i] = pt.Date
		}
		benchSeries := s.computePortfolioBenchmarks(ctx, startDate, endDate, dates)
		for i, b := range benchSeries {
			points[i].CdiReturnPct = b.CdiReturnPct
			points[i].IpcaReturnPct = b.IpcaReturnPct
			points[i].IfixReturnPct = b.IfixReturnPct
			points[i].IbovReturnPct = b.IbovReturnPct
			points[i].Sp500ReturnPct = b.Sp500ReturnPct
			points[i].Sp500TrReturnPct = b.Sp500TrReturnPct
			points[i].IdivReturnPct = b.IdivReturnPct
			points[i].UsdReturnPct = b.UsdReturnPct
		}
	}

	return points, nil
}

func (s *service) GetRawTransactions(ctx context.Context, portfolioID string) ([]Transaction, error) {
	return s.repo.GetTransactionsByPortfolio(ctx, portfolioID)
}

func (s *service) GetAssetsByPortfolio(ctx context.Context, portfolioID string) ([]Asset, error) {
	return s.repo.GetAssetsByPortfolio(ctx, portfolioID)
}

func (s *service) GetUnifiedTransactions(ctx context.Context, portfolioID, userID string) ([]history.UnifiedTransaction, error) {
	if err := s.repo.ValidatePortfolioOwnership(ctx, portfolioID, userID); err != nil {
		return nil, err
	}

	// Need to fetch transactions AND their assets to get the asset name.
	txs, err := s.repo.GetTransactionsByPortfolio(ctx, portfolioID)
	if err != nil {
		return nil, err
	}

	assets, err := s.repo.GetAssetsByPortfolio(ctx, portfolioID)
	if err != nil {
		return nil, err
	}

	assetMap := make(map[string]Asset)
	for _, a := range assets {
		assetMap[a.ID] = a
	}

	var unified []history.UnifiedTransaction
	for _, tx := range txs {
		asset, ok := assetMap[tx.AssetID]
		if !ok {
			continue // Should not happen with foreign keys, but just in case
		}

		rateStr := fmt.Sprintf("%.2f%% %s", asset.Rate, asset.Indexer)
		if asset.DebtType == "PREFIXADO" {
			rateStr = fmt.Sprintf("%.2f%% a.a.", asset.Rate)
		} else if asset.DebtType == "HIBRIDO" {
			rateStr = fmt.Sprintf("%s + %.2f%%", asset.Indexer, asset.Rate)
		}

		assetName := fmt.Sprintf("%s %s - %s", asset.Type, rateStr, asset.Institution)

		unified = append(unified, history.UnifiedTransaction{
			ID:           tx.ID,
			PortfolioID:  portfolioID,
			Module:       "RF",
			Date:         tx.Date,
			AssetName:    assetName,
			AssetType:    asset.Type,
			Type:         tx.Type,
			Quantity:     nil,
			UnitPrice:    nil,
			ExchangeRate: nil,
			TotalValue:   tx.Amount,
			Currency:     "BRL",
			MaturityDate: &asset.MaturityDate,
		})
	}

	// Fetch Treasury Direct transactions
	treasuryTxs, err := s.repo.GetTreasuryTransactionsList(ctx, portfolioID)
	if err != nil {
		return nil, err
	}

	for _, tx := range treasuryTxs {
		txDate, err := time.Parse("2006-01-02", tx.TransactionDate)
		if err != nil {
			txDate = time.Now()
		}

		var matDate *time.Time
		if tx.MaturityDate != "" {
			tParsed, err := time.Parse("2006-01-02", tx.MaturityDate)
			if err == nil {
				matDate = &tParsed
			}
		}

		qVal := tx.Quantity
		uVal := tx.UnitPrice

		unified = append(unified, history.UnifiedTransaction{
			ID:           tx.ID,
			PortfolioID:  portfolioID,
			Module:       "RF",
			Date:         txDate,
			AssetName:    tx.Ticker,
			AssetType:    "TESOURO",
			Type:         tx.Type,
			Quantity:     &qVal,
			UnitPrice:    &uVal,
			ExchangeRate: nil,
			TotalValue:   qVal * uVal,
			Currency:     "BRL",
			MaturityDate: matDate,
		})
	}

	return unified, nil
}

func (s *service) CalculateMonthlyYields(ctx context.Context, portfolioID string) ([]MonthlyYield, error) {
	assets, err := s.repo.GetAssetsByPortfolio(ctx, portfolioID)
	if err != nil {
		return nil, err
	}

	holidays := s.loadHolidays(ctx)
	var allYields []MonthlyYield

	for _, asset := range assets {
		yields, err := s.calculateAssetMonthlyYieldsWithHolidays(ctx, asset, holidays)
		if err == nil {
			allYields = append(allYields, yields...)
		}
	}

	return allYields, nil
}

func (s *service) calculateAssetMonthlyYields(ctx context.Context, asset Asset) ([]MonthlyYield, error) {
	return s.calculateAssetMonthlyYieldsWithHolidays(ctx, asset, s.loadHolidays(ctx))
}

func (s *service) calculateAssetMonthlyYieldsWithHolidays(ctx context.Context, asset Asset, holidays map[string]bool) ([]MonthlyYield, error) {
	accrual, err := s.loadAssetAccrual(ctx, asset, holidays)
	if err != nil || accrual == nil {
		return nil, err
	}

	var yields []MonthlyYield
	assetName := asset.DisplayName()
	isTaxExempt := asset.IsTaxExempt()
	startDate := accrual.position.StartDate

	for monthStr, grossYield := range accrual.monthlyGross {
		if grossYield <= 0 {
			continue
		}

		lastDay := accrual.monthlyLastDay[monthStr]
		daysHeld := int(lastDay.Sub(startDate).Hours() / 24)

		netYield := grossYield
		if !isTaxExempt {
			netYield = grossYield * (1 - IRRate(daysHeld))
		}

		yields = append(yields, MonthlyYield{
			AssetID:     asset.ID,
			AssetName:   assetName,
			AssetType:   asset.Type,
			Month:       monthStr,
			GrossAmount: grossYield,
			NetAmount:   netYield,
			IsAccrued:   true,
		})
	}

	return yields, nil
}

func (s *service) GetAnbimaHolidays(ctx context.Context) (map[string]bool, error) {
	return s.repo.GetAnbimaHolidays(ctx)
}

