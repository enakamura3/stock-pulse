package market

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
)

var (
	investidor10FIIRe   = regexp.MustCompile(`(?i)tipo\s+(?:de\s+)?(Fundo\s+[^.,]+?)\s+e\s+do\s+segmento\s+([^.,]+)`)
	investidor10SetorRe = regexp.MustCompile(`(?is)<span[^>]*class="title"[^>]*>\s*Setor\s*</span>.*?<span[^>]*class="value"[^>]*>\s*([^<]+?)\s*</span>`)

	// CanonicalSectors define a lista oficial de setores/segmentos permitidos para cadastro manual no admin.
	CanonicalSectors = []string{
		// Ações & BDRs
		"Tecnologia",
		"Financeiro",
		"Petróleo e Gás",
		"Utilidades Públicas",
		"Materiais Básicos",
		"Saúde",
		"Consumo Básico",
		"Consumo Discricionário",
		"Comunicação",
		"Indústria",
		"Imobiliário",
		// FIIs, Fiagro & FI-Infra
		"FII Tijolo — Logística",
		"FII Tijolo — Shoppings",
		"FII Tijolo — Lajes",
		"FII Tijolo — Híbrido",
		"FII Tijolo — Educacional",
		"FII Tijolo — Varejo",
		"FII Tijolo — Residencial",
		"FII Tijolo — Agências",
		"FII Papel — Recebíveis",
		"FII Papel — Híbrido",
		"FII de Fundos",
		"FII Híbrido",
		"FII Desenvolvimento",
		"Fiagro",
		"FI-Infra",
		// ETFs & Cripto
		"ETF — Índice Amplo",
		"ETF — Internacional",
		"ETF — Renda Fixa",
		"ETF — Cripto",
		"Cripto",
	}

	canonicalSectorSet = buildCanonicalSectorSet()

	// sectorAliasMap normaliza setores em inglês (Yahoo/Finviz) e português (Fundamentus/B3)
	// para uma taxonomia única em PT-BR, evitando duplicidade na agregação setorial.
	sectorAliasMap = map[string]string{
		"technology":                         "Tecnologia",
		"tecnologia":                         "Tecnologia",
		"programas e serviços":               "Tecnologia",
		"computadores e equipamentos":        "Tecnologia",
		"financial":                          "Financeiro",
		"financial services":                 "Financeiro",
		"intermediários financeiros":         "Financeiro",
		"bancos":                             "Financeiro",
		"previdência e seguros":              "Financeiro",
		"seguros":                            "Financeiro",
		"serviços financeiros diversos":      "Financeiro",
		"energy":                             "Petróleo e Gás",
		"petróleo, gás e biocombustíveis":    "Petróleo e Gás",
		"petróleo e gás":                     "Petróleo e Gás",
		"utilities":                          "Utilidades Públicas",
		"utilidade pública":                  "Utilidades Públicas",
		"energia elétrica":                   "Utilidades Públicas",
		"água e saneamento":                  "Utilidades Públicas",
		"gás":                                "Utilidades Públicas",
		"basic materials":                    "Materiais Básicos",
		"materiais básicos":                  "Materiais Básicos",
		"mineração":                          "Materiais Básicos",
		"siderurgia e metalurgia":            "Materiais Básicos",
		"madeira e papel":                    "Materiais Básicos",
		"químicos":                           "Materiais Básicos",
		"healthcare":                         "Saúde",
		"saúde":                              "Saúde",
		"medicamentos e outros produtos":     "Saúde",
		"serviços médico - hospitalares":     "Saúde",
		"consumer defensive":                 "Consumo Básico",
		"consumer staples":                   "Consumo Básico",
		"consumo não cíclico":                "Consumo Básico",
		"alimentos processados":              "Consumo Básico",
		"bebidas":                            "Consumo Básico",
		"produtos de uso pessoal":            "Consumo Básico",
		"consumer cyclical":                  "Consumo Discricionário",
		"consumer discretionary":             "Consumo Discricionário",
		"consumo cíclico":                    "Consumo Discricionário",
		"comércio":                           "Consumo Discricionário",
		"tecidos, vestuário e calçados":      "Consumo Discricionário",
		"viagens e lazer":                    "Consumo Discricionário",
		"communication services":             "Comunicação",
		"telecomunicações":                   "Comunicação",
		"comunicações":                       "Comunicação",
		"mídia":                              "Comunicação",
		"industrials":                        "Indústria",
		"bens industriais":                   "Indústria",
		"construção e engenharia":            "Indústria",
		"máquinas e equipamentos":            "Indústria",
		"transporte":                         "Indústria",
		"material de transporte":             "Indústria",
		"real estate":                        "Imobiliário",
		"exploração de imóveis":              "Imobiliário",
		"imobiliário":                        "Imobiliário",
	}
)

// FIISectorScraper define contrato opcional para consulta de tipo e segmento real de FIIs.
type FIISectorScraper interface {
	FetchFIISector(ctx context.Context, ticker string) (string, error)
}

// EquitySectorScraper define contrato opcional para fallback de setor de ações BR e BDRs no Investidor10.
type EquitySectorScraper interface {
	FetchEquitySector(ctx context.Context, ticker, assetType string) (string, error)
}

// ClassifyETFSector classifica ETFs em categorias canônicas temáticas com base apenas na descrição/índice do nome do ativo.
func ClassifyETFSector(name string) string {
	lower := strings.ToLower(strings.TrimSpace(name))
	switch {
	case strings.Contains(lower, "crypto") || strings.Contains(lower, "cripto") ||
		strings.Contains(lower, "bitcoin") || strings.Contains(lower, "ethereum"):
		return "ETF — Cripto"
	case strings.Contains(lower, "ima-b") || strings.Contains(lower, "imab") || strings.Contains(lower, "irf-m") ||
		strings.Contains(lower, "renda fixa") || strings.Contains(lower, "fixed income") ||
		strings.Contains(lower, "tesouro") || strings.Contains(lower, "selic") || strings.Contains(lower, "cdi") ||
		strings.Contains(lower, "bond") || strings.Contains(lower, "treasury") ||
		strings.Contains(lower, "debênt") || strings.Contains(lower, "debent"):
		return "ETF — Renda Fixa"
	case strings.Contains(lower, "s&p") || strings.Contains(lower, "sp500") || strings.Contains(lower, "nasdaq") ||
		strings.Contains(lower, "dow jones") || strings.Contains(lower, "russell") || strings.Contains(lower, "msci") ||
		strings.Contains(lower, "global") || strings.Contains(lower, "world") ||
		strings.Contains(lower, "internacional") || strings.Contains(lower, "international") ||
		strings.Contains(lower, "china") || strings.Contains(lower, "europa") || strings.Contains(lower, "europe") ||
		strings.Contains(lower, "eua") || strings.Contains(lower, "total stock market") ||
		strings.Contains(lower, "developed") || strings.Contains(lower, "emerging"):
		return "ETF — Internacional"
	default:
		return "ETF — Índice Amplo"
	}
}

// NormalizeSector converte nomes brutos de setor (PT ou EN) para rótulos padronizados em PT-BR.
func NormalizeSector(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if canonical, ok := sectorAliasMap[strings.ToLower(trimmed)]; ok {
		return canonical
	}
	return trimmed
}

func buildCanonicalSectorSet() map[string]bool {
	set := make(map[string]bool, len(CanonicalSectors))
	for _, s := range CanonicalSectors {
		set[s] = true
	}
	return set
}

// IsValidSector valida se o setor informado está na lista canônica (ou vazio para limpar classificação).
func IsValidSector(sector string) bool {
	if sector == "" {
		return true
	}
	return canonicalSectorSet[sector]
}

// NormalizeFIISector formata tipo (Papel/Tijolo/FoF/Híbrido/Desenvolvimento) e segmento de um FII em um rótulo conciso.
func NormalizeFIISector(fundType, segment string) string {
	lowerType := strings.ToLower(strings.TrimSpace(fundType))
	var label string
	switch {
	case strings.Contains(lowerType, "tijolo"):
		label = "FII Tijolo"
	case strings.Contains(lowerType, "papel"):
		label = "FII Papel"
	case strings.Contains(lowerType, "fundos") || strings.Contains(lowerType, "fof"):
		return "FII de Fundos"
	case strings.Contains(lowerType, "desenvol"):
		return "FII Desenvolvimento"
	case strings.Contains(lowerType, "híbrido") || strings.Contains(lowerType, "hibrido") || strings.Contains(lowerType, "misto"):
		label = "FII Híbrido"
	default:
		label = "FII"
	}

	seg := strings.TrimSpace(segment)
	lowerSeg := strings.ToLower(seg)
	switch {
	case strings.Contains(lowerSeg, "logíst") || strings.Contains(lowerSeg, "logist") || strings.Contains(lowerSeg, "galp"):
		return label + " — Logística"
	case strings.Contains(lowerSeg, "shopping"):
		return label + " — Shoppings"
	case strings.Contains(lowerSeg, "laje") || strings.Contains(lowerSeg, "escrit"):
		return label + " — Lajes"
	case strings.Contains(lowerSeg, "títulos") || strings.Contains(lowerSeg, "titulos") || strings.Contains(lowerSeg, "receb"):
		return label + " — Recebíveis"
	case strings.Contains(lowerSeg, "híbrido") || strings.Contains(lowerSeg, "hibrido") || strings.Contains(lowerSeg, "misto"):
		if label == "FII Híbrido" {
			return label
		}
		return label + " — Híbrido"
	case seg != "":
		return label + " — " + seg
	default:
		return label
	}
}

// ExtractInvestidor10FIISector extrai tipo (Papel/Tijolo/FoF/Híbrido/FI-Infra/Fiagro) e segmento da página HTML do Investidor10.
func ExtractInvestidor10FIISector(html string) string {
	matches := investidor10FIIRe.FindStringSubmatch(html)
	if len(matches) >= 3 {
		return NormalizeFIISector(matches[1], matches[2])
	}
	lower := strings.ToLower(html)
	switch {
	case strings.Contains(lower, "fi-infra"):
		return "FI-Infra"
	case strings.Contains(lower, "fiagro") || strings.Contains(lower, "cad prod agro"):
		return "Fiagro"
	default:
		return ""
	}
}

// FetchFIISector consulta o Investidor10 para obter tipo (Tijolo/Papel) e segmento real do FII.
func (s *Scraper) FetchFIISector(ctx context.Context, ticker string) (string, error) {
	body, err := s.fetchInvestidor10Page(ctx, "fiis", ticker)
	if err != nil {
		return "", err
	}
	return ExtractInvestidor10FIISector(body), nil
}

// FetchEquitySector consulta o Investidor10 (/bdrs/ ou /acoes/) como fallback para setor de BDRs e ações BR.
func (s *Scraper) FetchEquitySector(ctx context.Context, ticker, assetType string) (string, error) {
	path := "acoes"
	if strings.ToUpper(strings.TrimSpace(assetType)) == "BDR" {
		path = "bdrs"
	}
	body, err := s.fetchInvestidor10Page(ctx, path, ticker)
	if err != nil {
		return "", err
	}
	return NormalizeSector(extractRegex(investidor10SetorRe, body)), nil
}

func (s *Scraper) fetchInvestidor10Page(ctx context.Context, category, ticker string) (string, error) {
	clean := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(ticker), ".SA"))
	clean = strings.TrimSuffix(clean, ".sa")
	clean = strings.TrimSpace(clean)
	if clean == "" {
		return "", fmt.Errorf("ticker inválido para consulta no investidor10")
	}

	reqURL := fmt.Sprintf("%s/%s/%s/", strings.TrimSuffix(s.investidor10BaseURL, "/"), category, url.PathEscape(clean))
	req, err := http.NewRequestWithContext(ctx, "GET", reqURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	req.Header.Set("Accept-Language", "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7")

	resp, err := s.client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("investidor10 retornou status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	return string(body), nil
}
