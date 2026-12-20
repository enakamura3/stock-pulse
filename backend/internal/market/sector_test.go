package market

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

func TestNormalizeSector(t *testing.T) {
	assert.Equal(t, "", NormalizeSector("   "))
	assert.Equal(t, "Financeiro", NormalizeSector("Financial Services"))
	assert.Equal(t, "Financeiro", NormalizeSector("Intermediários Financeiros"))
	assert.Equal(t, "Financeiro", NormalizeSector("Financial"))
	assert.Equal(t, "Tecnologia", NormalizeSector("Technology"))
	assert.Equal(t, "Petróleo e Gás", NormalizeSector("Energy"))
	assert.Equal(t, "Petróleo e Gás", NormalizeSector("Petróleo, Gás e Biocombustíveis"))
	assert.Equal(t, "Utilidades Públicas", NormalizeSector("Utilities"))
	assert.Equal(t, "Utilidades Públicas", NormalizeSector("Energia Elétrica"))
	assert.Equal(t, "Materiais Básicos", NormalizeSector("Basic Materials"))
	assert.Equal(t, "Saúde", NormalizeSector("Healthcare"))
	assert.Equal(t, "Consumo Básico", NormalizeSector("Consumer Defensive"))
	assert.Equal(t, "Consumo Discricionário", NormalizeSector("Consumer Cyclical"))
	assert.Equal(t, "Comunicação", NormalizeSector("Communication Services"))
	assert.Equal(t, "Indústria", NormalizeSector("Industrials"))
	assert.Equal(t, "Imobiliário", NormalizeSector("Real Estate"))
	assert.Equal(t, "Setor Customizado", NormalizeSector("  Setor Customizado  "))
}

func TestIsValidSector(t *testing.T) {
	assert.True(t, IsValidSector(""))
	assert.True(t, IsValidSector("Financeiro"))
	assert.True(t, IsValidSector("FII Tijolo — Logística"))
	assert.True(t, IsValidSector("FII Híbrido"))
	assert.True(t, IsValidSector("FI-Infra"))
	assert.True(t, IsValidSector("ETF — Índice Amplo"))
	assert.False(t, IsValidSector("Setor Inventado"))
	assert.False(t, IsValidSector("financeiro"))
}

func TestNormalizeFIISector(t *testing.T) {
	assert.Equal(t, "FII Tijolo — Logística", NormalizeFIISector("Fundo de Tijolo", "Logístico / Indústria / Galpões"))
	assert.Equal(t, "FII Tijolo — Shoppings", NormalizeFIISector("Fundo de Tijolo", "Shoppings / Varejo"))
	assert.Equal(t, "FII Tijolo — Lajes", NormalizeFIISector("Fundo de Tijolo", "Lajes Corporativas"))
	assert.Equal(t, "FII Papel — Recebíveis", NormalizeFIISector("Fundo de Papel", "Títulos e Valores Mobiliários"))
	assert.Equal(t, "FII Papel — Híbrido", NormalizeFIISector("Fundo de Papel", "Híbrido"))
	assert.Equal(t, "FII de Fundos", NormalizeFIISector("Fundo de Fundos", "Títulos e Valores Mobiliários"))
	assert.Equal(t, "FII Desenvolvimento", NormalizeFIISector("Fundo de Desenvolvimento", "Residencial"))
	assert.Equal(t, "FII Híbrido", NormalizeFIISector("Fundo Misto", "Híbrido"))
	assert.Equal(t, "FII Híbrido — Educacional", NormalizeFIISector("Fundo Híbrido", "Educacional"))
	assert.Equal(t, "FII", NormalizeFIISector("Outro", ""))
}

func TestExtractInvestidor10FIISector(t *testing.T) {
	html := `O ABCD11 é um fundo imobiliário do tipo Fundo de Papel e do segmento Títulos e Valores Mobiliários.`
	assert.Equal(t, "FII Papel — Recebíveis", ExtractInvestidor10FIISector(html))
	assert.Equal(t, "FII Híbrido", ExtractInvestidor10FIISector(`tipo Fundo Misto e do segmento Híbrido.`))
	assert.Equal(t, "FI-Infra", ExtractInvestidor10FIISector(`Fundo Incentivado FIC FI-Infra - FII.`))
	assert.Equal(t, "Fiagro", ExtractInvestidor10FIISector(`Fdo Inv Nas Cad Prod Agro - FII.`))
	assert.Equal(t, "", ExtractInvestidor10FIISector("<html>sem match</html>"))
}

func TestScraper_FetchFIISector(t *testing.T) {
	s := NewScraper()

	t.Run("Empty ticker", func(t *testing.T) {
		_, err := s.FetchFIISector(context.Background(), "  .SA ")
		assert.Error(t, err)
	})

	t.Run("Success", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			assert.Equal(t, "/fiis/abcd11/", r.URL.Path)
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`tipo Fundo de Tijolo e do segmento Logístico / Galpões.`))
		}))
		defer srv.Close()

		s.investidor10BaseURL = srv.URL
		sec, err := s.FetchFIISector(context.Background(), "ABCD11.SA")
		assert.NoError(t, err)
		assert.Equal(t, "FII Tijolo — Logística", sec)
	})

	t.Run("Status error", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusNotFound)
		}))
		defer srv.Close()

		s.investidor10BaseURL = srv.URL
		_, err := s.FetchFIISector(context.Background(), "ABCD11.SA")
		assert.Error(t, err)
	})

	t.Run("Request build error", func(t *testing.T) {
		s.investidor10BaseURL = "://invalid-url"
		_, err := s.FetchFIISector(context.Background(), "ABCD11")
		assert.Error(t, err)
	})

	t.Run("Network error", func(t *testing.T) {
		s.investidor10BaseURL = "https://investidor10.com.br"
		old := s.client.Transport
		defer func() { s.client.Transport = old }()
		s.client.Transport = &errorTransport{err: errors.New("network fail")}
		_, err := s.FetchFIISector(context.Background(), "ABCD11")
		assert.Error(t, err)
	})

	t.Run("Body read error", func(t *testing.T) {
		old := s.client.Transport
		defer func() { s.client.Transport = old }()
		s.client.Transport = RoundTripFunc(func(req *http.Request) *http.Response {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(&errReader{err: errors.New("read fail")}),
			}
		})
		_, err := s.FetchFIISector(context.Background(), "ABCD11")
		assert.Error(t, err)
	})
}

type mockFIIScraper struct {
	mock.Mock
}

func (m *mockFIIScraper) GetFundamentals(ctx context.Context, ticker string) (*Fundamentals, error) {
	args := m.Called(ctx, ticker)
	if args.Get(0) == nil {
		return nil, args.Error(1)
	}
	return args.Get(0).(*Fundamentals), args.Error(1)
}

func (m *mockFIIScraper) FetchFIISector(ctx context.Context, ticker string) (string, error) {
	args := m.Called(ctx, ticker)
	return args.String(0), args.Error(1)
}

func TestService_ResolveAssetSector(t *testing.T) {
	t.Run("Empty ticker and ignored asset types", func(t *testing.T) {
		s, _, _, _ := setupServiceTest()
		sec, err := s.ResolveAssetSector(context.Background(), "  ", "STOCK_BR")
		assert.NoError(t, err)
		assert.Equal(t, "", sec)

		for _, at := range []string{"ETF_BR", "ETF_US", "CRYPTO", "TREASURY", "FIXED_INCOME"} {
			sec, err = s.ResolveAssetSector(context.Background(), "TEST11.SA", at)
			assert.NoError(t, err)
			assert.Equal(t, "", sec)
		}
	})

	t.Run("FII uses Investidor10 scraper and FIAGRO falls back", func(t *testing.T) {
		s, _, _, rmock := setupServiceTest()
		ms := new(mockFIIScraper)
		ms.On("FetchFIISector", mock.Anything, "ABCD11.SA").Return("FII Papel — Recebíveis", nil).Once()
		ms.On("FetchFIISector", mock.Anything, "AGRO11.SA").Return("", errors.New("not found")).Once()
		ms.On("FetchFIISector", mock.Anything, "NONE11.SA").Return("", nil).Once()
		s.scraper = ms

		rmock.ExpectGet("sector:miss:v1:ABCD11.SA").RedisNil()
		sec, err := s.ResolveAssetSector(context.Background(), "ABCD11.SA", "FII")
		assert.NoError(t, err)
		assert.Equal(t, "FII Papel — Recebíveis", sec)

		rmock.ExpectGet("sector:miss:v1:AGRO11.SA").RedisNil()
		sec, err = s.ResolveAssetSector(context.Background(), "AGRO11.SA", "FIAGRO")
		assert.NoError(t, err)
		assert.Equal(t, "Fiagro", sec)

		rmock.ExpectGet("sector:miss:v1:NONE11.SA").RedisNil()
		rmock.ExpectSet("sector:miss:v1:NONE11.SA", "1", sectorMissCacheTTL).SetVal("OK")
		sec, err = s.ResolveAssetSector(context.Background(), "NONE11.SA", "FII")
		assert.NoError(t, err)
		assert.Equal(t, "", sec)

		// Cache hit de ausência evita nova consulta externa
		rmock.ExpectGet("sector:miss:v1:NONE11.SA").SetVal("1")
		sec, err = s.ResolveAssetSector(context.Background(), "NONE11.SA", "FII")
		assert.NoError(t, err)
		assert.Equal(t, "", sec)
		ms.AssertExpectations(t)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Stock/BDR resolves via Yahoo Finance search first", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()
		rmock.ExpectGet("sector:miss:v1:AAPL34.SA").RedisNil()
		mp.On("SearchAssets", mock.Anything, "AAPL34.SA").Return([]SearchResult{
			{Ticker: "OTHER.SA", Sector: "Energy"},
			{Ticker: "AAPL34.SA", Sector: "Technology"},
		}, nil).Once()

		sec, err := s.ResolveAssetSector(context.Background(), "AAPL34", "BDR")
		assert.NoError(t, err)
		assert.Equal(t, "Tecnologia", sec)
		mp.AssertExpectations(t)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Stock falls back to fundamentals scraper when Yahoo misses", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()
		rmock.ExpectGet("sector:miss:v1:PETR4.SA").RedisNil()
		mp.On("SearchAssets", mock.Anything, "PETR4.SA").Return([]SearchResult{}, nil).Once()
		cached := Fundamentals{Ticker: "PETR4.SA", Sector: "Petróleo, Gás e Biocombustíveis"}
		b, _ := json.Marshal(cached)
		rmock.ExpectGet("fundamentals:v3:PETR4.SA").SetVal(string(b))

		sec, err := s.ResolveAssetSector(context.Background(), "PETR4.SA", "STOCK_BR")
		assert.NoError(t, err)
		assert.Equal(t, "Petróleo e Gás", sec)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Returns error when Yahoo and fundamentals both fail", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()
		ms := new(mockFIIScraper)
		ms.On("GetFundamentals", mock.Anything, "FAIL.SA").Return((*Fundamentals)(nil), errors.New("scrape fail")).Once()
		s.scraper = ms
		rmock.ExpectGet("sector:miss:v1:FAIL.SA").RedisNil()
		mp.On("SearchAssets", mock.Anything, "FAIL.SA").Return(([]SearchResult)(nil), errors.New("yahoo fail")).Once()
		rmock.ExpectGet("fundamentals:v3:FAIL.SA").SetErr(errors.New("miss"))
		rmock.ExpectSet("sector:miss:v1:FAIL.SA", "1", sectorMissCacheTTL).SetVal("OK")

		sec, err := s.ResolveAssetSector(context.Background(), "FAIL.SA", "STOCK_BR")
		assert.Error(t, err)
		assert.Equal(t, "", sec)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})
}
