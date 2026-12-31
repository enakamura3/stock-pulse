package portfolio

import (
	"context"
	"fmt"
	"math"
	"mime/multipart"
	"strings"

	"github.com/onigiri/stock-pulse/backend/internal/csvutil"
	"github.com/onigiri/stock-pulse/backend/internal/market"
)

type BulkImportResult struct {
	Success  int      `json:"success"`
	Skipped  int      `json:"skipped"`
	Errors   []string `json:"errors"`
	Warnings []string `json:"warnings,omitempty"`
}

func (s *Service) BulkAddTransactions(ctx context.Context, userID, portfolioID string, file multipart.File) (*BulkImportResult, error) {
	// Anti-IDOR: Valida se a carteira pertence ao usuário logado
	_, err := s.repo.GetPortfolioByID(ctx, portfolioID, userID)
	if err != nil {
		return nil, fmt.Errorf("carteira não encontrada ou acesso não autorizado")
	}

	records, err := csvutil.ReadRecords(file)
	if err != nil {
		return nil, err
	}

	// Remove cabeçalho se existir
	firstCol := strings.ToLower(strings.TrimSpace(records[0][0]))
	if firstCol == "date" || firstCol == "data" {
		records = records[1:]
	}

	result := &BulkImportResult{}
	existingTxs, _ := s.repo.GetTransactionsByPortfolioID(ctx, portfolioID, userID)
	usedExisting := make([]bool, len(existingTxs))

	for i, row := range records {
		lineNum := i + 2 // +1 for 0-index, +1 because we skipped header (usually)
		if len(row) < 5 {
			result.Errors = append(result.Errors, fmt.Sprintf("Linha %d: formato inválido, esperado ao menos 5 colunas", lineNum))
			continue
		}

		dateStr := strings.TrimSpace(row[0])
		ticker := market.CleanTicker(row[1])
		txType := strings.ToUpper(strings.TrimSpace(row[2]))
		qtyStr := strings.TrimSpace(row[3])
		priceStr := strings.TrimSpace(row[4])

		if ticker == "" || txType == "" || dateStr == "" {
			result.Errors = append(result.Errors, fmt.Sprintf("Linha %d: ticker, tipo e data são obrigatórios", lineNum))
			continue
		}

		if txType != "BUY" && txType != "SELL" && txType != "SPLIT" && txType != "REVERSE_SPLIT" && txType != "BONUS" && txType != "CONVERSION_OUT" && txType != "CONVERSION_IN" {
			result.Errors = append(result.Errors, fmt.Sprintf("Linha %d: tipo '%s' inválido", lineNum, txType))
			continue
		}

		qty, err := csvutil.ParseFloat(qtyStr)
		if err != nil || qty <= 1e-6 {
			result.Errors = append(result.Errors, fmt.Sprintf("Linha %d: quantidade '%s' inválida", lineNum, qtyStr))
			continue
		}

		price, err := csvutil.ParseFloat(priceStr)
		if err != nil || price < -1e-6 || (price <= 1e-6 && (txType == "BUY" || txType == "SELL" || txType == "CONVERSION_IN")) {
			result.Errors = append(result.Errors, fmt.Sprintf("Linha %d: preço '%s' inválido", lineNum, priceStr))
			continue
		}

		execTime, err := csvutil.ParseDate(dateStr)
		if err != nil {
			result.Errors = append(result.Errors, fmt.Sprintf("Linha %d: data '%s' inválida (use AAAA-MM-DD)", lineNum, dateStr))
			continue
		}

		exchangeRate := 0.0
		if len(row) >= 6 {
			erStr := strings.TrimSpace(row[5])
			if erStr != "" {
				if parsedER, err := csvutil.ParseFloat(erStr); err == nil {
					exchangeRate = parsedER
				}
			}
		}

		fee := 0.0
		if len(row) >= 7 {
			feeStr := strings.TrimSpace(row[6])
			if feeStr != "" {
				if parsedFee, err := csvutil.ParseFloat(feeStr); err == nil && parsedFee >= -1e-6 {
					fee = parsedFee
				}
			}
		}

		// Deduplicação multiconjunto contra transações já existentes no banco
		txDateKey := execTime.Format("2006-01-02")
		isDuplicate := false
		for j, e := range existingTxs {
			if usedExisting[j] {
				continue
			}
			if market.CleanTicker(e.Ticker) == ticker &&
				e.Type == txType &&
				e.ExecutedAt.Format("2006-01-02") == txDateKey &&
				math.Abs(e.Quantity-qty) < 1e-6 &&
				math.Abs(e.UnitPrice-price) < 1e-6 &&
				math.Abs(e.Fee-fee) < 1e-6 {
				usedExisting[j] = true
				isDuplicate = true
				break
			}
		}
		if isDuplicate {
			result.Skipped++
			continue
		}

		tx := &Transaction{
			PortfolioID:  portfolioID,
			Ticker:       ticker,
			Type:         txType,
			Quantity:     qty,
			UnitPrice:    price,
			Fee:          fee,
			ExchangeRate: exchangeRate,
			ExecutedAt:   execTime.UTC(),
		}

		_, err = s.AddTransaction(ctx, userID, tx)
		if err != nil {
			result.Errors = append(result.Errors, fmt.Sprintf("Linha %d: erro ao processar (%s)", lineNum, err.Error()))
			continue
		}

		result.Success++
	}

	return result, nil
}
