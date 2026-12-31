package market

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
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

func TestClassifyETFSector(t *testing.T) {
	assert.Equal(t, "ETF — Cripto", ClassifyETFSector("Nasdaq Crypto Index ETF"))
	assert.Equal(t, "ETF — Renda Fixa Internacional", ClassifyETFSector("US Treasury Bond ETF"))
	assert.Equal(t, "ETF — Renda Fixa", ClassifyETFSector("It Now IMA-B Fundo de Índice"))
	assert.Equal(t, "ETF — Internacional", ClassifyETFSector("iShares S&P 500 FIC"))
	assert.Equal(t, "ETF — Internacional", ClassifyETFSector("US Equity High Income Index ETF"))
	assert.Equal(t, "ETF — Internacional", ClassifyETFSector("U.S. Dividend Index Fund"))
	assert.Equal(t, "ETF — Internacional", ClassifyETFSector("USA Large Cap ETF"))
	assert.Equal(t, "ETF — Internacional", ClassifyETFSector("United States Tech ETF"))
	assert.Equal(t, "ETF — Internacional", ClassifyETFSector("American Growth ETF"))
	assert.Equal(t, "ETF — Internacional", ClassifyETFSector("NYSE Composite ETF"))
	assert.Equal(t, "ETF — Internacional", ClassifyETFSector("Fundo de Índice Japão"))
	assert.Equal(t, "ETF — Internacional", ClassifyETFSector("ETF ÁSIA Pacific"))
	assert.Equal(t, "ETF — Índice Amplo", ClassifyETFSector("iShares Ibovespa Fundo de Índice"))
	assert.Equal(t, "ETF — Índice Amplo", ClassifyETFSector("Fundo de Indústria Local"))
	assert.Equal(t, "ETF — Índice Amplo", ClassifyETFSector("ETF Custódia Plus Exclusivo"))
	// Não deve classificar por fragmentos de ticker (ex.: sem termos descritivos cai no padrão)
	assert.Equal(t, "ETF — Índice Amplo", ClassifyETFSector("Fundo IVVB Genérico"))
}

func TestScraper_FetchEquitySector(t *testing.T) {
	s := NewScraper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/bdrs/aapl34/":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`<span class="title">Setor</span><span class="value">Tecnologia</span>`))
		case "/acoes/itub4/":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`<span class="title">Setor</span><span class="value">Financeiro</span>`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	s.investidor10BaseURL = srv.URL

	sec, err := s.FetchEquitySector(context.Background(), "AAPL34F.SA", "BDR")
	assert.NoError(t, err)
	assert.Equal(t, "Tecnologia", sec)

	sec, err = s.FetchEquitySector(context.Background(), "ITUB4.SA", "STOCK_BR")
	assert.NoError(t, err)
	assert.Equal(t, "Financeiro", sec)

	_, err = s.FetchEquitySector(context.Background(), "MISS3.SA", "STOCK_BR")
	assert.Error(t, err)
}

func (m *mockFIIScraper) FetchFIISector(ctx context.Context, ticker string) (string, error) {
	args := m.Called(ctx, ticker)
	return args.String(0), args.Error(1)
}

func (m *mockFIIScraper) FetchEquitySector(ctx context.Context, ticker, assetType string) (string, error) {
	args := m.Called(ctx, ticker, assetType)
	return args.String(0), args.Error(1)
}

func (m *mockFIIScraper) DetectB3Category(ctx context.Context, ticker string) (string, string, error) {
	args := m.Called(ctx, ticker)
	return args.String(0), args.String(1), args.Error(2)
}

func TestScraper_DetectB3Category(t *testing.T) {
	s := NewScraper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/etfs/etfx11/":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`<html>ETFX11 Index ETF</html>`))
		case "/fiis/fiix11/":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`<html>FIIX11 tipo de Fundo de Tijolo e do segmento Logística.</html>`))
		case "/acoes/unit11/":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`<html>UNIT11 <span class="title">Setor</span><span class="value">Energia Elétrica</span></html>`))
		case "/etfs/redr11/":
			http.Redirect(w, r, "/fiis/redr11/", http.StatusFound)
		case "/fiis/redr11/":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`<html>REDR11 tipo de Fundo de Papel e do segmento Recebíveis.</html>`))
		case "/etfs/soft11/", "/fiis/soft11/", "/acoes/soft11/":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`<html>pagina generica sem codigo</html>`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	s.investidor10BaseURL = srv.URL

	_, _, err := s.DetectB3Category(context.Background(), "  ")
	assert.Error(t, err)

	cat, sec, err := s.DetectB3Category(context.Background(), "ETFX11F.SA")
	assert.NoError(t, err)
	assert.Equal(t, "etfs", cat)
	assert.Equal(t, "", sec)

	cat, sec, err = s.DetectB3Category(context.Background(), "FIIX11F")
	assert.NoError(t, err)
	assert.Equal(t, "fiis", cat)
	assert.Equal(t, "FII Tijolo — Logística", sec)

	cat, sec, err = s.DetectB3Category(context.Background(), "UNIT11")
	assert.NoError(t, err)
	assert.Equal(t, "acoes", cat)
	assert.Equal(t, "Utilidades Públicas", sec)

	cat, sec, err = s.DetectB3Category(context.Background(), "REDR11")
	assert.NoError(t, err)
	assert.Equal(t, "fiis", cat)
	assert.Equal(t, "FII Papel — Recebíveis", sec)

	cat, sec, err = s.DetectB3Category(context.Background(), "SOFT11")
	assert.NoError(t, err)
	assert.Equal(t, "", cat)
	assert.Equal(t, "", sec)

	cat, sec, err = s.DetectB3Category(context.Background(), "MISS11")
	assert.Error(t, err)
	assert.Equal(t, "", cat)
	assert.Equal(t, "", sec)
}

func TestService_ClassifyAsset(t *testing.T) {
	s, mp, _, rmock := setupServiceTest()
	ms := new(mockFIIScraper)
	s.scraper = ms

	// 1. Ambiguous B3 code 11 discovered dynamically via Investidor10 as ETF
	ms.On("DetectB3Category", mock.Anything, "ETFX11").Return("etfs", "", nil).Once()
	got, err := s.ClassifyAsset(context.Background(), asset.Asset{
		ID:       "a1",
		Ticker:   "ETFX11",
		Name:     "ETFX11",
		Currency: "USD",
	}, &Quote{
		Name:           "US Treasury Bond Fund",
		Currency:       "BRL",
		Exchange:       "SAO",
		InstrumentType: "EQUITY",
	})
	assert.NoError(t, err)
	assert.Equal(t, asset.TypeETFBR, got.AssetType)
	assert.Equal(t, asset.SectorETFFixedIncomeInt, got.Sector)
	assert.Equal(t, "BRL", got.Currency)
	assert.Equal(t, "US Treasury Bond Fund", got.Name)

	// 2. Non-ETF asset with empty ExternalSector falls back to RefreshAssetSector
	mp.On("SearchAssets", mock.Anything, "A3BC3").Return([]SearchResult{
		{Ticker: "A3BC3", Sector: "Financial Services"},
	}, nil).Once()
	rmock.ExpectDel("sector:miss:v1:A3BC3").SetVal(1)
	gotStock, err := s.ClassifyAsset(context.Background(), asset.Asset{
		ID:       "a2",
		Ticker:   "A3BC3",
		Name:     "B3 Example",
		Currency: "USD",
	}, &Quote{
		Currency:       "BRL",
		Exchange:       "SAO",
		InstrumentType: "EQUITY",
	})
	assert.NoError(t, err)
	assert.Equal(t, asset.TypeStockBR, gotStock.AssetType)
	assert.Equal(t, "Financeiro", gotStock.Sector)
	assert.Equal(t, "BRL", gotStock.Currency)

	ms.AssertExpectations(t)
	mp.AssertExpectations(t)
	assert.NoError(t, rmock.ExpectationsWereMet())
}

func TestService_ResolveAssetSector(t *testing.T) {
	t.Run("Empty ticker, ignored types, crypto and ETF classification", func(t *testing.T) {
		s, _, _, _ := setupServiceTest()
		sec, err := s.ResolveAssetSector(context.Background(), "  ", "STOCK_BR")
		assert.NoError(t, err)
		assert.Equal(t, "", sec)

		for _, at := range []string{"TREASURY", "FIXED_INCOME", "CURRENCY"} {
			sec, err = s.ResolveAssetSector(context.Background(), "TEST.SA", at)
			assert.NoError(t, err)
			assert.Equal(t, "", sec)
		}

		sec, err = s.RefreshAssetSector(context.Background(), "BTC-USD", "Bitcoin USD", "CRYPTO")
		assert.NoError(t, err)
		assert.Equal(t, "Cripto", sec)

		sec, err = s.ResolveAssetSector(context.Background(), "ABCD11.SA", "ETF_BR")
		assert.NoError(t, err)
		assert.Equal(t, "", sec)

		sec, err = s.RefreshAssetSector(context.Background(), "ABCD11.SA", "iShares S&P 500", "ETF_BR")
		assert.NoError(t, err)
		assert.Equal(t, "ETF — Internacional", sec)
	})

	t.Run("FII uses Investidor10 scraper and FIAGRO falls back", func(t *testing.T) {
		s, _, _, rmock := setupServiceTest()
		ms := new(mockFIIScraper)
		ms.On("FetchFIISector", mock.Anything, "ABCD11").Return("FII Papel — Recebíveis", nil).Once()
		ms.On("FetchFIISector", mock.Anything, "AGRO11").Return("", errors.New("not found")).Once()
		ms.On("FetchFIISector", mock.Anything, "NONE11").Return("", nil).Once()
		s.scraper = ms

		rmock.ExpectGet("sector:miss:v1:ABCD11").RedisNil()
		sec, err := s.ResolveAssetSector(context.Background(), "ABCD11.SA", "FII")
		assert.NoError(t, err)
		assert.Equal(t, "FII Papel — Recebíveis", sec)

		rmock.ExpectGet("sector:miss:v1:AGRO11").RedisNil()
		sec, err = s.ResolveAssetSector(context.Background(), "AGRO11", "FIAGRO")
		assert.NoError(t, err)
		assert.Equal(t, "Fiagro", sec)

		rmock.ExpectGet("sector:miss:v1:NONE11").RedisNil()
		rmock.ExpectSet("sector:miss:v1:NONE11", "1", sectorMissCacheTTL).SetVal("OK")
		sec, err = s.ResolveAssetSector(context.Background(), "NONE11", "FII")
		assert.NoError(t, err)
		assert.Equal(t, "", sec)

		// Cache hit de ausência evita nova consulta externa
		rmock.ExpectGet("sector:miss:v1:NONE11").SetVal("1")
		sec, err = s.ResolveAssetSector(context.Background(), "NONE11", "FII")
		assert.NoError(t, err)
		assert.Equal(t, "", sec)
		ms.AssertExpectations(t)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Stock/BDR resolves via Yahoo Finance search first", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()
		rmock.ExpectGet("sector:miss:v1:AAPL34").RedisNil()
		mp.On("SearchAssets", mock.Anything, "AAPL34").Return([]SearchResult{
			{Ticker: "OTHER", Sector: "Energy"},
			{Ticker: "AAPL34", Sector: "Technology"},
		}, nil).Once()

		sec, err := s.ResolveAssetSector(context.Background(), "AAPL34", "BDR")
		assert.NoError(t, err)
		assert.Equal(t, "Tecnologia", sec)
		mp.AssertExpectations(t)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Stock falls back to fundamentals scraper when Yahoo misses", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()
		rmock.ExpectGet("sector:miss:v1:PETR4").RedisNil()
		mp.On("SearchAssets", mock.Anything, "PETR4").Return([]SearchResult{}, nil).Once()
		cached := Fundamentals{Ticker: "PETR4", Sector: "Petróleo, Gás e Biocombustíveis"}
		b, _ := json.Marshal(cached)
		rmock.ExpectGet("fundamentals:v4:PETR4").SetVal(string(b))

		sec, err := s.ResolveAssetSector(context.Background(), "PETR4", "STOCK_BR")
		assert.NoError(t, err)
		assert.Equal(t, "Petróleo e Gás", sec)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})

	t.Run("Returns error when Yahoo and fundamentals both fail and falls back to Investidor10 for BDR", func(t *testing.T) {
		s, mp, _, rmock := setupServiceTest()
		ms := new(mockFIIScraper)
		ms.On("GetFundamentals", mock.Anything, "FAIL").Return((*Fundamentals)(nil), errors.New("scrape fail")).Once()
		ms.On("FetchEquitySector", mock.Anything, "FAIL", "STOCK_BR").Return("", errors.New("i10 fail")).Once()
		s.scraper = ms
		rmock.ExpectGet("sector:miss:v1:FAIL").RedisNil()
		mp.On("SearchAssets", mock.Anything, "FAIL").Return(([]SearchResult)(nil), errors.New("yahoo fail")).Once()
		rmock.ExpectGet("fundamentals:v4:FAIL").SetErr(errors.New("miss"))
		rmock.ExpectSet("sector:miss:v1:FAIL", "1", sectorMissCacheTTL).SetVal("OK")

		sec, err := s.ResolveAssetSector(context.Background(), "FAIL", "STOCK_BR")
		assert.Error(t, err)
		assert.Equal(t, "", sec)

		// RefreshAssetSector bypasses miss cache, uses Investidor10 fallback for BDR and deletes miss key
		ms.On("FetchEquitySector", mock.Anything, "ABCD34", "BDR").Return("Tecnologia", nil).Once()
		mp.On("SearchAssets", mock.Anything, "ABCD34").Return([]SearchResult{}, nil).Once()
		emptyFund, _ := json.Marshal(Fundamentals{Ticker: "ABCD34", Sector: ""})
		rmock.ExpectGet("fundamentals:v4:ABCD34").SetVal(string(emptyFund))
		rmock.ExpectDel("sector:miss:v1:ABCD34").SetVal(1)

		sec, err = s.RefreshAssetSector(context.Background(), "ABCD34", "ABCD BDR", "BDR")
		assert.NoError(t, err)
		assert.Equal(t, "Tecnologia", sec)
		assert.NoError(t, rmock.ExpectationsWereMet())
	})
}
