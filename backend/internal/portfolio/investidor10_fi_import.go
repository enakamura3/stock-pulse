package portfolio

import (
	"context"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
)

var i10PctRegex = regexp.MustCompile(`([0-9]+(?:[.,][0-9]+)?)\s*%`)

type mappedI10FIEntry struct {
	asset       fixedincome.Asset
	tx          fixedincome.Transaction
	isDuplicate bool
}

type treasuryRateEnricher interface {
	ResolveTreasuryBuyRates(ctx context.Context, queries []fixedincome.TreasuryRateQuery) map[string]float64
	SyncTreasuryPrices(ctx context.Context)
}

type mappedI10TreasuryEntry struct {
	req         fixedincome.TreasuryTxRequest
	isDuplicate bool
}

func classifyInvestidor10Domain(typeInv string) string {
	lower := strings.ToLower(strings.TrimSpace(typeInv))
	if strings.Contains(lower, "tesouro") {
		return "TREASURY"
	}
	switch lower {
	case "cdb", "lci", "lca", "lc", "cri", "cra", "rdb", "lf", "debenture", "debênture", "debentures", "debêntures", "renda fixa":
		return "FI"
	default:
		return "RV"
	}
}

func normalizeI10FIType(typeInv string) string {
	upper := strings.ToUpper(strings.TrimSpace(typeInv))
	if strings.HasPrefix(upper, "DEB") {
		return "DEBENTURE"
	}
	return upper
}

func parseI10Date(raw string) (time.Time, error) {
	trimmed := strings.TrimSpace(raw)
	if t, err := time.Parse("02/01/2006", trimmed); err == nil {
		return t.UTC(), nil
	}
	t, err := time.Parse("2006-01-02", trimmed)
	if err != nil {
		return time.Time{}, err
	}
	return t.UTC(), nil
}

func parseI10FITxType(rawType string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(rawType)) {
	case "compra":
		return "SUBSCRIPTION", true
	case "venda":
		return "REDEMPTION", true
	default:
		return "", false
	}
}

func parseI10RatePct(text string) (float64, bool) {
	matches := i10PctRegex.FindStringSubmatch(text)
	if len(matches) < 2 {
		return 0, false
	}
	normalized := strings.ReplaceAll(matches[1], ",", ".")
	val, err := strconv.ParseFloat(normalized, 64)
	if err != nil {
		return 0, false
	}
	return val, true
}

func parseInvestidor10FIDescription(desc string) (institution, debtType, indexer string, rate float64, ok bool) {
	trimmed := strings.TrimSpace(desc)
	parts := strings.Split(trimmed, " - ")
	if len(parts) >= 2 {
		institution = strings.TrimSpace(parts[1])
	} else {
		institution = trimmed
	}

	upper := strings.ToUpper(trimmed)
	parsedRate, hasRate := parseI10RatePct(trimmed)

	switch {
	case strings.Contains(upper, "IPCA"):
		return institution, "HIBRIDO", "IPCA", parsedRate, hasRate
	case strings.Contains(upper, "SELIC"):
		if !hasRate {
			return institution, "POS", "SELIC", 100.0, true
		}
		return institution, "POS", "SELIC", parsedRate, true
	case strings.Contains(upper, "CDI"):
		return institution, "POS", "CDI", parsedRate, hasRate
	case strings.Contains(upper, "PREFIX") || strings.Contains(upper, "PRE-FIX") || strings.Contains(upper, "PRÉ-FIX"):
		return institution, "PRE", "PRE", parsedRate, hasRate
	default:
		return institution, "POS", "CDI", 0, false
	}
}

func inferTreasuryType(ticker string) string {
	upper := strings.ToUpper(ticker)
	if strings.Contains(upper, "SELIC") || strings.Contains(upper, "LFT") {
		return "SELIC"
	}
	if strings.Contains(upper, "PREFIXADO") || strings.Contains(upper, "LTN") || strings.Contains(upper, "NTN-F") {
		return "PREFIXADO"
	}
	if strings.Contains(upper, "IPCA") || strings.Contains(upper, "NTN-B") || strings.Contains(upper, "RENDA+") || strings.Contains(upper, "EDUCA+") {
		return "IPCA+"
	}
	return "SELIC"
}

func extractYearFromI10Ticker(ticker string) int {
	for _, word := range strings.Fields(ticker) {
		if len(word) == 4 {
			if y, err := strconv.Atoi(word); err == nil && y >= 2000 && y <= 2100 {
				return y
			}
		}
	}
	return 0
}

func i10FISortRank(txType string) int {
	if txType == "REDEMPTION" {
		return 1
	}
	return 0
}

func (s *Service) mapAndClassifyInvestidor10FIEntries(
	portfolioID string,
	entries []i10Entry,
	existingAssets []fixedincome.Asset,
	existingTxs []fixedincome.Transaction,
) ([]mappedI10FIEntry, []string, []string) {
	var mapped []mappedI10FIEntry
	errs := []string{}
	var warnings []string
	warnedUnparsed := make(map[string]bool)

	for idx, entry := range entries {
		rowNum := idx + 1
		desc := strings.TrimSpace(entry.Ticker)
		if desc == "" {
			errs = append(errs, fmt.Sprintf("Renda Fixa %d: descrição/emissor ausente", rowNum))
			continue
		}

		txType, ok := parseI10FITxType(entry.Type)
		if !ok {
			errs = append(errs, fmt.Sprintf("Renda Fixa %d (%s): tipo '%s' não suportado", rowNum, desc, entry.Type))
			continue
		}

		execTime, err := parseI10Date(entry.Date)
		if err != nil {
			errs = append(errs, fmt.Sprintf("Renda Fixa %d (%s): data '%s' inválida", rowNum, desc, entry.Date))
			continue
		}

		amount := float64(entry.TotalRaw)
		if amount <= 1e-6 {
			amount = float64(entry.Qty) * float64(entry.PriceRaw)
		}
		if amount <= 1e-6 {
			errs = append(errs, fmt.Sprintf("Renda Fixa %d (%s): valor inválido", rowNum, desc))
			continue
		}

		maturityDate, matErr := parseI10Date(entry.DueDate)
		if matErr != nil {
			maturityDate = execTime.AddDate(2, 0, 0)
		}

		assetType := normalizeI10FIType(entry.TypeInvestment)
		institution, debtType, indexer, rate, parsedOk := parseInvestidor10FIDescription(desc)
		if !parsedOk && !warnedUnparsed[desc] {
			warnedUnparsed[desc] = true
			warnings = append(warnings, fmt.Sprintf("Aviso (%s): indexador/taxa não identificados na descrição; cadastrado com taxa 0%% para ajuste manual na aba Renda Fixa", desc))
		}

		mapped = append(mapped, mappedI10FIEntry{
			asset: fixedincome.Asset{
				PortfolioID:  portfolioID,
				Institution:  institution,
				Type:         assetType,
				DebtType:     debtType,
				Indexer:      indexer,
				Rate:         rate,
				MaturityDate: maturityDate,
			},
			tx: fixedincome.Transaction{
				Type:   txType,
				Amount: amount,
				Date:   execTime,
			},
		})
	}

	sort.SliceStable(mapped, func(i, j int) bool {
		if mapped[i].tx.Date.Equal(mapped[j].tx.Date) {
			return i10FISortRank(mapped[i].tx.Type) < i10FISortRank(mapped[j].tx.Type)
		}
		return mapped[i].tx.Date.Before(mapped[j].tx.Date)
	})

	usedExisting := make([]bool, len(existingTxs))
	for i := range mapped {
		item := &mapped[i]
		var targetAsset *fixedincome.Asset
		for j := range existingAssets {
			a := &existingAssets[j]
			if strings.EqualFold(a.Institution, item.asset.Institution) &&
				(a.Type == "" || strings.EqualFold(a.Type, item.asset.Type)) &&
				strings.EqualFold(a.Indexer, item.asset.Indexer) &&
				math.Abs(a.Rate-item.asset.Rate) < 1e-6 {
				targetAsset = a
				break
			}
		}
		if targetAsset == nil {
			continue
		}
		item.tx.AssetID = targetAsset.ID
		dateKey := item.tx.Date.Format("2006-01-02")
		for j, existing := range existingTxs {
			if usedExisting[j] {
				continue
			}
			if existing.AssetID == targetAsset.ID &&
				existing.Date.Format("2006-01-02") == dateKey &&
				strings.EqualFold(existing.Type, item.tx.Type) &&
				math.Abs(existing.Amount-item.tx.Amount) < 1e-6 {
				usedExisting[j] = true
				item.isDuplicate = true
				break
			}
		}
	}

	return mapped, errs, warnings
}

func (s *Service) mapAndClassifyInvestidor10TreasuryEntries(
	entries []i10Entry,
	existingTxs []fixedincome.TreasuryTxRequest,
) ([]mappedI10TreasuryEntry, []string, []string) {
	var mapped []mappedI10TreasuryEntry
	errs := []string{}
	var warnings []string

	for idx, entry := range entries {
		rowNum := idx + 1
		ticker := strings.TrimSpace(entry.Ticker)
		if ticker == "" {
			errs = append(errs, fmt.Sprintf("Tesouro Direto %d: título ausente", rowNum))
			continue
		}

		txType, ok := parseI10FITxType(entry.Type)
		if !ok {
			errs = append(errs, fmt.Sprintf("Tesouro Direto %d (%s): tipo '%s' não suportado", rowNum, ticker, entry.Type))
			continue
		}

		execTime, err := parseI10Date(entry.Date)
		if err != nil {
			errs = append(errs, fmt.Sprintf("Tesouro Direto %d (%s): data '%s' inválida", rowNum, ticker, entry.Date))
			continue
		}

		qty := float64(entry.Qty)
		unitPrice := float64(entry.PriceRaw)
		if qty <= 1e-6 || unitPrice <= 1e-6 {
			errs = append(errs, fmt.Sprintf("Tesouro Direto %d (%s): quantidade ou preço inválido", rowNum, ticker))
			continue
		}

		maturityDate, matErr := parseI10Date(entry.DueDate)
		var maturityStr string
		if matErr == nil {
			maturityStr = maturityDate.Format("2006-01-02")
		} else if year := extractYearFromI10Ticker(ticker); year > 0 {
			maturityStr = fmt.Sprintf("%04d-01-01", year)
		} else {
			maturityStr = execTime.AddDate(2, 0, 0).Format("2006-01-02")
		}

		upperTicker := strings.ToUpper(ticker)
		mapped = append(mapped, mappedI10TreasuryEntry{
			req: fixedincome.TreasuryTxRequest{
				Ticker:          ticker,
				TreasuryType:    inferTreasuryType(ticker),
				MaturityDate:    maturityStr,
				HasCoupons:      strings.Contains(upperTicker, "JUROS"),
				Type:            txType,
				Quantity:        qty,
				UnitPrice:       unitPrice,
				ContractedRate:  0,
				TransactionDate: execTime.Format("2006-01-02"),
			},
		})
	}

	sort.SliceStable(mapped, func(i, j int) bool {
		if mapped[i].req.TransactionDate == mapped[j].req.TransactionDate {
			return i10FISortRank(mapped[i].req.Type) < i10FISortRank(mapped[j].req.Type)
		}
		return mapped[i].req.TransactionDate < mapped[j].req.TransactionDate
	})

	usedExisting := make([]bool, len(existingTxs))
	for i := range mapped {
		req := mapped[i].req
		for j, existing := range existingTxs {
			if usedExisting[j] {
				continue
			}
			if existing.TransactionDate == req.TransactionDate &&
				strings.EqualFold(existing.Ticker, req.Ticker) &&
				existing.Type == req.Type &&
				math.Abs(existing.Quantity-req.Quantity) < 1e-6 &&
				math.Abs(existing.UnitPrice-req.UnitPrice) < 1e-6 {
				usedExisting[j] = true
				mapped[i].isDuplicate = true
				break
			}
		}
	}

	return mapped, errs, warnings
}

func (s *Service) enrichInvestidor10TreasuryRates(ctx context.Context, mapped []mappedI10TreasuryEntry) []string {
	var queries []fixedincome.TreasuryRateQuery
	for i := range mapped {
		if mapped[i].isDuplicate {
			continue
		}
		r := mapped[i].req
		queries = append(queries, fixedincome.TreasuryRateQuery{
			Key:             strconv.Itoa(i),
			Ticker:          r.Ticker,
			TreasuryType:    r.TreasuryType,
			HasCoupons:      r.HasCoupons,
			MaturityDate:    r.MaturityDate,
			TransactionDate: r.TransactionDate,
		})
	}
	if len(queries) == 0 {
		return nil
	}

	if enricher, ok := s.fiService.(treasuryRateEnricher); ok {
		rates := enricher.ResolveTreasuryBuyRates(ctx, queries)
		for i := range mapped {
			if rate, found := rates[strconv.Itoa(i)]; found && rate >= 0 {
				mapped[i].req.ContractedRate = rate
			}
		}
	}

	missing := 0
	for _, item := range mapped {
		if !item.isDuplicate && item.req.ContractedRate < 1e-6 {
			missing++
		}
	}
	if missing > 0 {
		return []string{fmt.Sprintf("Aviso (Tesouro Direto): %d título(s) sem taxa contratada disponível no Tesouro Transparente; importados com taxa 0%% para ajuste manual na aba Tesouro Direto.", missing)}
	}
	return nil
}

func (s *Service) importInvestidor10FIEntries(
	ctx context.Context,
	portfolioID string,
	fiMapped []mappedI10FIEntry,
	existingAssets []fixedincome.Asset,
	res *BulkImportResult,
) {
	assets := append([]fixedincome.Asset(nil), existingAssets...)
	backfillDates := make(map[string]time.Time)

	for _, item := range fiMapped {
		if item.isDuplicate {
			res.Skipped++
			continue
		}

		assetID := item.tx.AssetID
		targetAsset := item.asset
		if assetID == "" {
			for j := range assets {
				a := &assets[j]
				if strings.EqualFold(a.Institution, targetAsset.Institution) &&
					(a.Type == "" || strings.EqualFold(a.Type, targetAsset.Type)) &&
					strings.EqualFold(a.Indexer, targetAsset.Indexer) &&
					math.Abs(a.Rate-targetAsset.Rate) < 1e-6 {
					assetID = a.ID
					targetAsset = *a
					break
				}
			}
		}
		if assetID == "" {
			newAsset := &fixedincome.Asset{
				ID:           uuid.New().String(),
				PortfolioID:  portfolioID,
				Institution:  targetAsset.Institution,
				Type:         targetAsset.Type,
				DebtType:     targetAsset.DebtType,
				Indexer:      targetAsset.Indexer,
				Rate:         targetAsset.Rate,
				MaturityDate: targetAsset.MaturityDate,
				CreatedAt:    time.Now(),
				UpdatedAt:    time.Now(),
			}
			created, err := s.fiService.CreateAsset(ctx, newAsset)
			if err != nil {
				res.Errors = append(res.Errors, fmt.Sprintf("Renda Fixa (%s): %s", targetAsset.Institution, err.Error()))
				continue
			}
			assetID = created.ID
			targetAsset = *created
			assets = append(assets, *created)
		}

		tx := &fixedincome.Transaction{
			ID:        uuid.New().String(),
			AssetID:   assetID,
			Type:      item.tx.Type,
			Amount:    item.tx.Amount,
			Date:      item.tx.Date,
			CreatedAt: time.Now(),
		}
		if _, err := s.fiService.CreateTransaction(ctx, tx); err != nil {
			res.Errors = append(res.Errors, fmt.Sprintf("Renda Fixa (%s): %s", targetAsset.Institution, err.Error()))
			continue
		}

		if tx.Type == "SUBSCRIPTION" && (targetAsset.DebtType == "POS" || targetAsset.DebtType == "HIBRIDO") {
			if prev, exists := backfillDates[targetAsset.Indexer]; !exists || tx.Date.Before(prev) {
				backfillDates[targetAsset.Indexer] = tx.Date
			}
		}

		res.Success++
	}

	for indexer, earliest := range backfillDates {
		go s.fiService.TriggerBackfill(context.Background(), indexer, earliest)
	}
}

func (s *Service) importInvestidor10TreasuryEntries(
	ctx context.Context,
	portfolioID string,
	treasuryMapped []mappedI10TreasuryEntry,
	res *BulkImportResult,
) {
	importedAny := false
	for _, item := range treasuryMapped {
		if item.isDuplicate {
			res.Skipped++
			continue
		}
		reqCopy := item.req
		if _, err := s.fiService.CreateTreasuryTransaction(ctx, portfolioID, &reqCopy); err != nil {
			res.Errors = append(res.Errors, fmt.Sprintf("Tesouro (%s %s): %s", reqCopy.Ticker, reqCopy.TransactionDate, err.Error()))
			continue
		}
		importedAny = true
		res.Success++
	}
	if importedAny {
		if enricher, ok := s.fiService.(treasuryRateEnricher); ok {
			go enricher.SyncTreasuryPrices(context.Background())
		}
	}
}
