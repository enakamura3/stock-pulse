package asset

import (
	"regexp"
	"strings"
)

const (
	SectorETFIndexBroad     = "ETF — Índice Amplo"
	SectorETFInternational  = "ETF — Internacional"
	SectorETFFixedIncome    = "ETF — Renda Fixa"
	SectorETFFixedIncomeInt = "ETF — Renda Fixa Internacional"
	SectorETFCrypto         = "ETF — Cripto"
	SectorCrypto            = "Cripto"
	SectorFiagro            = "Fiagro"
	SectorFIInfra           = "FI-Infra"
)

var (
	investidor10FIIRe      = regexp.MustCompile(`(?i)tipo\s+(?:de\s+)?(Fundo\s+[^.,]+?)\s+e\s+do\s+segmento\s+([^.,]+)`)
	cryptoETFNameRe        = regexp.MustCompile(`(?i)(crypto|cripto|bitcoin|ethereum)`)
	fixedIncomeETFNameRe   = regexp.MustCompile(`(?i)(ima-b|imab|irf-m|renda fixa|fixed income|tesouro|selic|cdi|bond|treasury|treasuries|t-bill|tbill|deb[eê]nt)`)
	internationalETFNameRe = regexp.MustCompile(`(?i)(s&p|sp500|nasdaq|dow jones|russell|msci|global|world|internacional|international|china|europa|europe|\beua\b|\bu\.s\b|\busa?\b|\busd\b|united states|american|\bnyse\b|japan|jap[aã]o|\basia\b|ásia|dollar|d[oó]lar|total stock market|developed|emerging)`)

	// CanonicalSectors define a lista oficial de setores/segmentos permitidos para classificação.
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
		SectorFiagro,
		SectorFIInfra,
		// ETFs & Cripto
		SectorETFIndexBroad,
		SectorETFInternational,
		SectorETFFixedIncome,
		SectorETFFixedIncomeInt,
		SectorETFCrypto,
		SectorCrypto,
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

// ClassifyETFSector classifica ETFs em categorias canônicas temáticas com base apenas na descrição/índice do nome.
func ClassifyETFSector(name string) string {
	lower := strings.ToLower(strings.TrimSpace(name))
	isCrypto := cryptoETFNameRe.MatchString(lower)
	isFixedIncome := fixedIncomeETFNameRe.MatchString(lower)
	isInternational := internationalETFNameRe.MatchString(lower)

	switch {
	case isCrypto:
		return SectorETFCrypto
	case isFixedIncome && isInternational:
		return SectorETFFixedIncomeInt
	case isFixedIncome:
		return SectorETFFixedIncome
	case isInternational:
		return SectorETFInternational
	default:
		return SectorETFIndexBroad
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

// ExtractInvestidor10FIISector extrai tipo (Papel/Tijolo/FoF/Híbrido/FI-Infra/Fiagro) e segmento do HTML do Investidor10.
func ExtractInvestidor10FIISector(html string) string {
	matches := investidor10FIIRe.FindStringSubmatch(html)
	if len(matches) >= 3 {
		return NormalizeFIISector(matches[1], matches[2])
	}
	lower := strings.ToLower(html)
	switch {
	case strings.Contains(lower, "fi-infra"):
		return SectorFIInfra
	case strings.Contains(lower, "fiagro") || strings.Contains(lower, "cad prod agro"):
		return SectorFiagro
	default:
		return ""
	}
}
