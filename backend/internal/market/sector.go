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
	investidor10FIIRe = regexp.MustCompile(`(?i)tipo\s+(?:de\s+)?(Fundo\s+de\s+[^.,]+?)\s+e\s+do\s+segmento\s+([^.,]+)`)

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

// NormalizeFIISector formata tipo (Papel/Tijolo/FoF) e segmento de um FII em um rótulo conciso.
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
	case strings.Contains(lowerType, "híbrido") || strings.Contains(lowerType, "hibrido"):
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
	case strings.Contains(lowerSeg, "híbrido") || strings.Contains(lowerSeg, "hibrido"):
		return label + " — Híbrido"
	case seg != "":
		return label + " — " + seg
	default:
		return label
	}
}

// ExtractInvestidor10FIISector extrai tipo (Papel/Tijolo/FoF) e segmento da página HTML do Investidor10.
func ExtractInvestidor10FIISector(html string) string {
	matches := investidor10FIIRe.FindStringSubmatch(html)
	if len(matches) < 3 {
		return ""
	}
	return NormalizeFIISector(matches[1], matches[2])
}

// FetchFIISector consulta o Investidor10 para obter tipo (Tijolo/Papel) e segmento real do FII.
func (s *Scraper) FetchFIISector(ctx context.Context, ticker string) (string, error) {
	clean := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(ticker), ".SA"))
	clean = strings.TrimSuffix(clean, ".sa")
	clean = strings.TrimSpace(clean)
	if clean == "" {
		return "", fmt.Errorf("ticker inválido para setor de FII")
	}

	reqURL := fmt.Sprintf("%s/fiis/%s/", strings.TrimSuffix(s.investidor10BaseURL, "/"), url.PathEscape(clean))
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
	return ExtractInvestidor10FIISector(string(body)), nil
}
