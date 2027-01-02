package csvutil

import (
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
)

// ReadRecords lê todas as linhas de um CSV tentando delimitador ';' e fazendo fallback automático para ','.
func ReadRecords(r io.ReadSeeker) ([][]string, error) {
	reader := csv.NewReader(r)
	reader.Comma = ';'
	reader.FieldsPerRecord = -1
	records, err := reader.ReadAll()
	if err != nil {
		if _, seekErr := r.Seek(0, io.SeekStart); seekErr == nil {
			reader = csv.NewReader(r)
			reader.Comma = ','
			reader.FieldsPerRecord = -1
			records, err = reader.ReadAll()
		}
		if err != nil {
			return nil, fmt.Errorf("erro ao ler arquivo CSV: %w", err)
		}
	} else if len(records) > 0 && len(records[0]) == 1 && strings.Contains(records[0][0], ",") {
		if _, seekErr := r.Seek(0, io.SeekStart); seekErr == nil {
			reader = csv.NewReader(r)
			reader.Comma = ','
			reader.FieldsPerRecord = -1
			if r2, err2 := reader.ReadAll(); err2 == nil {
				records = r2
			}
		}
	}

	if len(records) == 0 {
		return nil, errors.New("arquivo CSV vazio")
	}
	return records, nil
}

// ParseFloat converte strings numéricas nos formatos BR ("R$ 1.000,50", "35,50") e US ("1,000.50", "35.50", "110%").
func ParseFloat(s string) (float64, error) {
	clean := strings.TrimSpace(s)
	clean = strings.ReplaceAll(clean, "US$", "")
	clean = strings.ReplaceAll(clean, "R$", "")
	clean = strings.ReplaceAll(clean, "$", "")
	clean = strings.ReplaceAll(clean, "%", "")
	clean = strings.ReplaceAll(clean, "\u00a0", "")
	clean = strings.ReplaceAll(clean, " ", "")

	lastComma := strings.LastIndex(clean, ",")
	lastDot := strings.LastIndex(clean, ".")
	if lastComma >= 0 && lastDot >= 0 {
		if lastComma > lastDot {
			clean = strings.ReplaceAll(clean, ".", "")
			clean = strings.ReplaceAll(clean, ",", ".")
		} else {
			clean = strings.ReplaceAll(clean, ",", "")
		}
	} else if lastComma >= 0 {
		clean = strings.ReplaceAll(clean, ",", ".")
	}

	return strconv.ParseFloat(clean, 64)
}

// ParseDate interpreta datas nos formatos "2006-01-02" ou "02/01/2006" normalizadas em UTC.
func ParseDate(s string) (time.Time, error) {
	trimmed := strings.TrimSpace(s)
	if t, err := time.Parse("2006-01-02", trimmed); err == nil {
		return t.UTC(), nil
	}
	t, err := time.Parse("02/01/2006", trimmed)
	if err != nil {
		return time.Time{}, err
	}
	return t.UTC(), nil
}
