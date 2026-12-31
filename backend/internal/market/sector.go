package market

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
)

var (
	investidor10SetorRe = regexp.MustCompile(`(?is)<span[^>]*class="title"[^>]*>\s*Setor\s*</span>.*?<span[^>]*class="value"[^>]*>\s*([^<]+?)\s*</span>`)

	// CanonicalSectors reexporta a lista oficial de setores/segmentos do pacote de domínio asset.
	CanonicalSectors = asset.CanonicalSectors
)

// FIISectorScraper define contrato opcional para consulta de tipo e segmento real de FIIs.
type FIISectorScraper interface {
	FetchFIISector(ctx context.Context, ticker string) (string, error)
}

// EquitySectorScraper define contrato opcional para fallback de setor de ações BR e BDRs no Investidor10.
type EquitySectorScraper interface {
	FetchEquitySector(ctx context.Context, ticker, assetType string) (string, error)
}

// B3CategoryScraper define contrato opcional para descoberta dinâmica da categoria real
// de ativos B3 ambíguos (código 11: ETF, FII, FIAGRO, FI-Infra ou Unit).
type B3CategoryScraper interface {
	DetectB3Category(ctx context.Context, ticker string) (category, sector string, err error)
}

// ClassifyETFSector classifica ETFs em categorias canônicas temáticas com base na descrição/índice do nome.
func ClassifyETFSector(name string) string {
	return asset.ClassifyETFSector(name)
}

// NormalizeSector converte nomes brutos de setor (PT ou EN) para rótulos padronizados em PT-BR.
func NormalizeSector(raw string) string {
	return asset.NormalizeSector(raw)
}

// IsValidSector valida se o setor informado está na lista canônica (ou vazio para limpar classificação).
func IsValidSector(sector string) bool {
	return asset.IsValidSector(sector)
}

// NormalizeFIISector formata tipo (Papel/Tijolo/FoF/Híbrido/Desenvolvimento) e segmento de um FII em um rótulo conciso.
func NormalizeFIISector(fundType, segment string) string {
	return asset.NormalizeFIISector(fundType, segment)
}

// ExtractInvestidor10FIISector extrai tipo (Papel/Tijolo/FoF/Híbrido/FI-Infra/Fiagro) e segmento da página HTML do Investidor10.
func ExtractInvestidor10FIISector(html string) string {
	return asset.ExtractInvestidor10FIISector(html)
}

// DetectB3Category consulta dinamicamente as rotas do Investidor10 para identificar
// a categoria real e o setor/segmento de um ticker B3 de código 11.
func (s *Scraper) DetectB3Category(ctx context.Context, ticker string) (string, string, error) {
	lookup := strings.ToLower(asset.StripB3FractionalSuffix(ticker))
	if lookup == "" {
		return "", "", fmt.Errorf("ticker inválido para detecção de categoria")
	}

	var lastErr error
	for _, cat := range []string{"etfs", "fiis", "acoes"} {
		body, err := s.fetchInvestidor10Page(ctx, cat, lookup)
		if err != nil {
			lastErr = err
			continue
		}
		if !strings.Contains(strings.ToLower(body), lookup) {
			continue
		}

		var sector string
		if cat == "fiis" {
			sector = asset.ExtractInvestidor10FIISector(body)
		} else if cat == "acoes" {
			sector = asset.NormalizeSector(extractRegex(investidor10SetorRe, body))
		}
		return cat, sector, nil
	}

	return "", "", lastErr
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
	if strings.ToUpper(strings.TrimSpace(assetType)) == asset.TypeBDR {
		path = "bdrs"
	}
	body, err := s.fetchInvestidor10Page(ctx, path, ticker)
	if err != nil {
		return "", err
	}
	return NormalizeSector(extractRegex(investidor10SetorRe, body)), nil
}

func (s *Scraper) fetchInvestidor10Page(ctx context.Context, category, ticker string) (string, error) {
	clean := strings.ToLower(asset.StripB3FractionalSuffix(ticker))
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

	if resp.Request != nil && resp.Request.URL != nil {
		expectedPrefix := "/" + strings.ToLower(strings.Trim(category, "/")) + "/"
		if !strings.HasPrefix(strings.ToLower(resp.Request.URL.Path), expectedPrefix) {
			return "", fmt.Errorf("investidor10 redirecionou fora da categoria %s para %s", category, resp.Request.URL.Path)
		}
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	return string(body), nil
}
