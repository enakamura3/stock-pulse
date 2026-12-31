package asset

import (
	"regexp"
	"strings"
)

const (
	TypeStockBR = "STOCK_BR"
	TypeFII     = "FII"
	TypeFIAGRO  = "FIAGRO"
	TypeETFBR   = "ETF_BR"
	TypeBDR     = "BDR"
	TypeStockUS = "STOCK_US"
	TypeETFUS   = "ETF_US"
	TypeCrypto  = "CRYPTO"
)

var (
	b3TickerRe       = regexp.MustCompile(`^[A-Z][A-Z0-9]{3}[0-9]{1,2}F?$`)
	cryptoPairRe     = regexp.MustCompile(`^[A-Z0-9]{2,10}-[A-Z]{3,4}$`)
	etfUSFallbackRe  = regexp.MustCompile(`(?i)\b(?:etf|index fund)\b`)
	etfBRFallbackRe  = regexp.MustCompile(`(?i)(?:^|[^a-z])etf(?:[^a-z]|$)|(?:^|[^a-z])(?:fdo\.?|fundo)\s+(?:de\s+|inv\.?\s+)?[ií]nd(?:ice|\.)?(?:[^a-z\x{00c0}-\x{00ff}]|$)|(?:^|[^a-z])[ií]ndice(?:[^a-z]|$)`)
	fiagroFallbackRe = regexp.MustCompile(`(?i)\bfiagro\b|\bcad(?:eias?)?\s+prod(?:utivas?)?\s+agro\b|\bagro\b`)
	fiiFallbackRe    = regexp.MustCompile(`(?i)\bfii\b|\bfi-?infra\b|\bfundo\b|\bfdo\b|\bimob`)
)

// Asset representa a entidade de domínio de um ativo negociável (tabela asset).
type Asset struct {
	ID        string `json:"id"`
	Ticker    string `json:"ticker"`
	Name      string `json:"name"`
	AssetType string `json:"asset_type"`
	Sector    string `json:"sector"`
	Currency  string `json:"currency"`
}

// ClassificationInput reúne metadados externos já coletados para classificar um ativo sem I/O.
type ClassificationInput struct {
	Name             string
	Currency         string
	Exchange         string
	InstrumentType   string
	ExternalCategory string // "etfs", "fiis", "acoes", "bdrs"
	ExternalSector   string
}

// CleanTicker normaliza um ticker para o formato canônico interno (maiúsculo, sem espaços e sem sufixo .SA).
func CleanTicker(ticker string) string {
	t := strings.ToUpper(strings.TrimSpace(ticker))
	return strings.TrimSuffix(t, ".SA")
}

// IsB3Ticker verifica se o ticker segue a estrutura oficial da B3:
// 1 letra + 3 caracteres alfanuméricos + 1 ou 2 dígitos (opcionalmente com F de lote fracionário).
func IsB3Ticker(ticker string) bool {
	return b3TickerRe.MatchString(CleanTicker(ticker))
}

// StripB3FractionalSuffix remove o sufixo 'F' de lote fracionário apenas para tickers B3 válidos.
func StripB3FractionalSuffix(ticker string) string {
	t := CleanTicker(ticker)
	if IsB3Ticker(t) && strings.HasSuffix(t, "F") {
		return strings.TrimSuffix(t, "F")
	}
	return t
}

// B3NumericSuffix extrai o código numérico de classe de um ticker B3 válido (ex.: 3, 4, 11, 32, 34, 39).
func B3NumericSuffix(ticker string) (int, bool) {
	t := StripB3FractionalSuffix(ticker)
	if !IsB3Ticker(t) {
		return 0, false
	}
	suffix := 0
	for i := 4; i < len(t); i++ {
		suffix = suffix*10 + int(t[i]-'0')
	}
	return suffix, true
}

// IsB3 indica se o ativo é negociado na B3 (por padrão de ticker ou moeda BRL).
func (a Asset) IsB3() bool {
	return IsB3Ticker(a.Ticker) || strings.ToUpper(strings.TrimSpace(a.Currency)) == "BRL"
}

// LookupTicker retorna o símbolo sem .SA e sem sufixo fracionário 'F' para consultas em fontes B3.
func (a Asset) LookupTicker() string {
	return StripB3FractionalSuffix(a.Ticker)
}

// B3NumericSuffix extrai o sufixo numérico de classe do ativo quando for um ticker B3 válido.
func (a Asset) B3NumericSuffix() (int, bool) {
	return B3NumericSuffix(a.Ticker)
}

// Classify aplica as regras puras de classificação sobre o ativo usando os metadados informados.
func (a *Asset) Classify(in ClassificationInput) {
	if a == nil {
		return
	}
	effectiveName := strings.TrimSpace(in.Name)
	if effectiveName == "" {
		effectiveName = strings.TrimSpace(a.Name)
	}
	effectiveCurrency := strings.TrimSpace(in.Currency)
	if effectiveCurrency == "" {
		effectiveCurrency = strings.TrimSpace(a.Currency)
	}

	resolved := in
	resolved.Name = effectiveName
	resolved.Currency = effectiveCurrency

	a.AssetType = DetermineType(a.Ticker, resolved)
	if effectiveCurrency != "" {
		a.Currency = strings.ToUpper(effectiveCurrency)
	}
	if shouldUpdateName(a.Name, a.Ticker, effectiveName) {
		a.Name = effectiveName
	}

	switch a.AssetType {
	case TypeCrypto:
		a.Sector = SectorCrypto
	case TypeETFBR, TypeETFUS:
		if effectiveName != "" {
			a.Sector = ClassifyETFSector(effectiveName)
		}
	case TypeFIAGRO:
		if sec := NormalizeSector(in.ExternalSector); sec != "" {
			a.Sector = sec
		} else {
			a.Sector = SectorFiagro
		}
	default:
		if sec := NormalizeSector(in.ExternalSector); sec != "" {
			a.Sector = sec
		}
	}
}

func shouldUpdateName(currentName, ticker, candidate string) bool {
	cand := strings.TrimSpace(candidate)
	if cand == "" {
		return false
	}
	curr := strings.TrimSpace(currentName)
	return curr == "" || strings.EqualFold(curr, CleanTicker(ticker))
}

// DetermineType define a categoria oficial do ativo priorizando metadados estruturais do provedor
// e regras oficiais da B3, usando heurísticas mínimas apenas como fallback.
func DetermineType(ticker string, in ClassificationInput) string {
	clean := CleanTicker(ticker)
	upperCurrency := strings.ToUpper(strings.TrimSpace(in.Currency))
	upperExchange := strings.ToUpper(strings.TrimSpace(in.Exchange))
	upperInstr := strings.ToUpper(strings.TrimSpace(in.InstrumentType))
	lowerExtCat := strings.ToLower(strings.TrimSpace(in.ExternalCategory))
	lowerName := strings.ToLower(strings.TrimSpace(in.Name))

	if upperInstr == "CRYPTOCURRENCY" || upperCurrency == "CRYPTO" {
		return TypeCrypto
	}
	if upperInstr == "" && cryptoPairRe.MatchString(clean) {
		return TypeCrypto
	}

	isBR := upperCurrency == "BRL" || upperExchange == "SAO" || upperExchange == "BVMF" || IsB3Ticker(clean)
	if !isBR {
		if upperInstr == "ETF" || upperInstr == "MUTUALFUND" {
			return TypeETFUS
		}
		if upperInstr == "EQUITY" {
			return TypeStockUS
		}
		if etfUSFallbackRe.MatchString(lowerName) {
			return TypeETFUS
		}
		return TypeStockUS
	}

	suffix, hasSuffix := B3NumericSuffix(clean)
	if hasSuffix && suffix >= 31 && suffix <= 39 {
		return TypeBDR
	}

	if hasSuffix && suffix == 11 {
		if upperInstr == "ETF" || upperInstr == "MUTUALFUND" {
			return TypeETFBR
		}
		switch lowerExtCat {
		case "etfs":
			return TypeETFBR
		case "fiis":
			return classifyFund11(lowerName, in.ExternalSector)
		case "acoes":
			return TypeStockBR
		}
		return classifyAmbiguous11ByName(lowerName, in.ExternalSector)
	}

	return TypeStockBR
}

func classifyFund11(lowerName, externalSector string) string {
	lowerSector := strings.ToLower(strings.TrimSpace(externalSector))
	if strings.Contains(lowerSector, "fiagro") || fiagroFallbackRe.MatchString(lowerName) {
		return TypeFIAGRO
	}
	return TypeFII
}

func classifyAmbiguous11ByName(lowerName, externalSector string) string {
	if etfBRFallbackRe.MatchString(lowerName) {
		return TypeETFBR
	}
	lowerSector := strings.ToLower(strings.TrimSpace(externalSector))
	if strings.Contains(lowerSector, "fiagro") || fiagroFallbackRe.MatchString(lowerName) {
		return TypeFIAGRO
	}
	if strings.HasPrefix(lowerSector, "fii") || strings.Contains(lowerSector, "fi-infra") || fiiFallbackRe.MatchString(lowerName) {
		return TypeFII
	}
	return TypeStockBR
}
