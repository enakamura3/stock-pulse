package asset

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestTickerHelpersAndMethods(t *testing.T) {
	assert.Equal(t, "PETR4", CleanTicker(" petr4.sa "))
	assert.Equal(t, "A3BC3", CleanTicker("a3bc3.sa"))

	assert.True(t, IsB3Ticker("PETR4"))
	assert.True(t, IsB3Ticker("VALE3F"))
	assert.True(t, IsB3Ticker("A3BC3"))
	assert.True(t, IsB3Ticker("G2XY33"))
	assert.True(t, IsB3Ticker("ABCD34F.SA"))
	assert.True(t, IsB3Ticker("WXYZ11F"))
	assert.False(t, IsB3Ticker("12345"))
	assert.False(t, IsB3Ticker("AAPL"))
	assert.False(t, IsB3Ticker("XXXX-B"))
	assert.False(t, IsB3Ticker("BTC-USD"))
	assert.False(t, IsB3Ticker("ABCD123"))
	assert.False(t, IsB3Ticker("ABCD1X"))
	assert.False(t, IsB3Ticker(""))

	assert.Equal(t, "ABCD34", StripB3FractionalSuffix("ABCD34F.SA"))
	assert.Equal(t, "WXYZ11", StripB3FractionalSuffix("WXYZ11F"))
	assert.Equal(t, "AAPL", StripB3FractionalSuffix("AAPL"))

	suffix, ok := B3NumericSuffix("G2XY33F.SA")
	assert.True(t, ok)
	assert.Equal(t, 33, suffix)

	suffix, ok = B3NumericSuffix("A3BC3")
	assert.True(t, ok)
	assert.Equal(t, 3, suffix)

	suffix, ok = B3NumericSuffix("AAPL")
	assert.False(t, ok)
	assert.Equal(t, 0, suffix)

	a := Asset{Ticker: "ABCD34F.SA", Currency: "BRL"}
	assert.True(t, a.IsB3())
	assert.Equal(t, "ABCD34", a.LookupTicker())
	suffix, ok = a.B3NumericSuffix()
	assert.True(t, ok)
	assert.Equal(t, 34, suffix)

	us := Asset{Ticker: "AAPL", Currency: "USD"}
	assert.False(t, us.IsB3())
}

func TestDetermineType(t *testing.T) {
	tests := []struct {
		name     string
		ticker   string
		in       ClassificationInput
		expected string
	}{
		{"crypto instrument type", "TOKEN", ClassificationInput{InstrumentType: "CRYPTOCURRENCY", Currency: "USD"}, TypeCrypto},
		{"crypto currency", "SOL", ClassificationInput{Currency: "CRYPTO"}, TypeCrypto},
		{"crypto pair fallback", "BTC-USD", ClassificationInput{Currency: "USD"}, TypeCrypto},
		{"hyphenated US class B share with EQUITY", "XXXX-B", ClassificationInput{Currency: "USD", InstrumentType: "EQUITY"}, TypeStockUS},
		{"hyphenated US class B share fallback", "XXXX-B", ClassificationInput{Currency: "USD"}, TypeStockUS},
		{"preferred US share fallback", "YYYY-PB", ClassificationInput{Currency: "USD"}, TypeStockUS},
		{"US ETF by instrument type", "SPY", ClassificationInput{Name: "SPDR S&P 500 Trust", Currency: "USD", InstrumentType: "ETF"}, TypeETFUS},
		{"US REIT with Trust in name", "REIT", ClassificationInput{Name: "Example Realty Trust, Inc.", Currency: "USD"}, TypeStockUS},
		{"US bank with Trust in name", "BANK", ClassificationInput{Name: "Example Trust Corporation", Currency: "USD", InstrumentType: "EQUITY"}, TypeStockUS},
		{"US index fund fallback", "INDX", ClassificationInput{Name: "Example Index Fund", Currency: "USD"}, TypeETFUS},
		{"US stock fallback", "AAPL", ClassificationInput{Name: "Apple Inc.", Currency: "USD"}, TypeStockUS},
		{"foreign exchange equity in EUR", "DEUT", ClassificationInput{Name: "Example Corp", Currency: "EUR", Exchange: "FRA"}, TypeStockUS},
		{"invalid numeric ticker", "12345", ClassificationInput{}, TypeStockUS},
		{"B3 stock with digit in root", "A3BC3", ClassificationInput{}, TypeStockBR},
		{"B3 fractional stock with digit in root", "A3BC3F", ClassificationInput{}, TypeStockBR},
		{"B3 BDR 31", "ABCD31", ClassificationInput{Currency: "BRL"}, TypeBDR},
		{"B3 BDR 32", "ABCD32", ClassificationInput{Currency: "BRL"}, TypeBDR},
		{"B3 BDR 33 with digit in root", "G2XY33", ClassificationInput{}, TypeBDR},
		{"B3 fractional BDR 34F", "ABCD34F", ClassificationInput{Currency: "BRL"}, TypeBDR},
		{"B3 BDR 35", "ABCD35", ClassificationInput{Currency: "BRL"}, TypeBDR},
		{"B3 BDR 39", "ABCD39", ClassificationInput{Currency: "BRL"}, TypeBDR},
		{"B3 11 ETF by instrument type", "ABCD11F", ClassificationInput{Currency: "BRL", InstrumentType: "ETF"}, TypeETFBR},
		{"B3 11 ETF by external category", "ABCD11", ClassificationInput{Currency: "BRL", ExternalCategory: "etfs"}, TypeETFBR},
		{"B3 11 FII by external category", "WXYZ11F", ClassificationInput{Currency: "BRL", ExternalCategory: "fiis", ExternalSector: "FII Tijolo — Logística"}, TypeFII},
		{"B3 11 FIAGRO by external category", "AGRO11", ClassificationInput{Currency: "BRL", ExternalCategory: "fiis", ExternalSector: "Fiagro"}, TypeFIAGRO},
		{"B3 11 Unit by external category", "UNIT11", ClassificationInput{Currency: "BRL", ExternalCategory: "acoes"}, TypeStockBR},
		{"B3 11 ETF agro beats fiagro fallback", "ABCD11", ClassificationInput{Currency: "BRL", Name: "ETF Agro Brasil"}, TypeETFBR},
		{"B3 11 Fdo Ind fallback", "ABCD11", ClassificationInput{Currency: "BRL", Name: "Fdo Ind Local"}, TypeETFBR},
		{"B3 11 Fundo de Índice fallback", "ABCD11", ClassificationInput{Currency: "BRL", Name: "Fundo de Índice Local"}, TypeETFBR},
		{"B3 11 FIAGRO fallback", "AGRO11", ClassificationInput{Currency: "BRL", Name: "Agro Investimento"}, TypeFIAGRO},
		{"B3 11 FI-Infra fallback", "INFR11", ClassificationInput{Currency: "BRL", Name: "FI-Infra Debêntures"}, TypeFII},
		{"B3 11 Fundo de Indústria Local fallback is not ETF", "ABCD11", ClassificationInput{Currency: "BRL", Name: "Fundo de Indústria Local"}, TypeFII},
		{"B3 11 Unit fallback", "UNIT11", ClassificationInput{Currency: "BRL", Name: "Energia S.A."}, TypeStockBR},
		{"BR exchange override", "BRXX", ClassificationInput{Exchange: "SAO"}, TypeStockBR},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.expected, DetermineType(tt.ticker, tt.in))
		})
	}
}

func TestAssetClassify(t *testing.T) {
	var nilAsset *Asset
	nilAsset.Classify(ClassificationInput{Name: "Ignored"})

	crypto := Asset{Ticker: "BTC-USD", Name: "BTC-USD", Currency: "USD"}
	crypto.Classify(ClassificationInput{Name: "Bitcoin USD", Currency: "USD", InstrumentType: "CRYPTOCURRENCY"})
	assert.Equal(t, TypeCrypto, crypto.AssetType)
	assert.Equal(t, SectorCrypto, crypto.Sector)
	assert.Equal(t, "Bitcoin USD", crypto.Name)

	etf := Asset{Ticker: "ABCD11", Name: "ABCD11", Currency: "USD"}
	etf.Classify(ClassificationInput{Name: "US Treasury Bond ETF", Currency: "BRL", InstrumentType: "ETF"})
	assert.Equal(t, TypeETFBR, etf.AssetType)
	assert.Equal(t, SectorETFFixedIncomeInt, etf.Sector)
	assert.Equal(t, "BRL", etf.Currency)
	assert.Equal(t, "US Treasury Bond ETF", etf.Name)

	fiagro := Asset{Ticker: "AGRO11", Name: "Agro Fund", Currency: "BRL"}
	fiagro.Classify(ClassificationInput{ExternalCategory: "fiis", ExternalSector: "Fiagro"})
	assert.Equal(t, TypeFIAGRO, fiagro.AssetType)
	assert.Equal(t, SectorFiagro, fiagro.Sector)

	fiagroDefault := Asset{Ticker: "AGRO11", Name: "Agro Investimento", Currency: "BRL"}
	fiagroDefault.Classify(ClassificationInput{})
	assert.Equal(t, TypeFIAGRO, fiagroDefault.AssetType)
	assert.Equal(t, SectorFiagro, fiagroDefault.Sector)

	stock := Asset{Ticker: "A3BC3", Name: "Long Existing Name", Currency: "USD"}
	stock.Classify(ClassificationInput{Name: "Short", Currency: "BRL", ExternalSector: "Financial Services"})
	assert.Equal(t, TypeStockBR, stock.AssetType)
	assert.Equal(t, "Financeiro", stock.Sector)
	assert.Equal(t, "BRL", stock.Currency)
	assert.Equal(t, "Long Existing Name", stock.Name)

	empty := Asset{Ticker: "EMPTY", Name: "", Currency: "USD"}
	empty.Classify(ClassificationInput{})
	assert.Equal(t, TypeStockUS, empty.AssetType)
	assert.Equal(t, "", empty.Sector)

	etfNoName := Asset{Ticker: "ABCD11", Currency: "BRL"}
	etfNoName.Classify(ClassificationInput{InstrumentType: "ETF"})
	assert.Equal(t, TypeETFBR, etfNoName.AssetType)
	assert.Equal(t, "", etfNoName.Sector)
}

func TestSectorHelpers(t *testing.T) {
	assert.Equal(t, SectorETFCrypto, ClassifyETFSector("Nasdaq Crypto Index ETF"))
	assert.Equal(t, SectorETFFixedIncomeInt, ClassifyETFSector("US Treasury Bond ETF"))
	assert.Equal(t, SectorETFFixedIncomeInt, ClassifyETFSector("Global Bond Index ETF"))
	assert.Equal(t, SectorETFFixedIncome, ClassifyETFSector("It Now IMA-B Fundo de Índice"))
	assert.Equal(t, SectorETFInternational, ClassifyETFSector("iShares S&P 500 FIC"))
	assert.Equal(t, SectorETFInternational, ClassifyETFSector("US Equity High Income Index ETF"))
	assert.Equal(t, SectorETFInternational, ClassifyETFSector("ETF DÓLAR Index"))
	assert.Equal(t, SectorETFInternational, ClassifyETFSector("ETF ÁSIA Pacific"))
	assert.Equal(t, SectorETFInternational, ClassifyETFSector("Fundo de Índice Japão"))
	assert.Equal(t, SectorETFIndexBroad, ClassifyETFSector("iShares Ibovespa Fundo de Índice"))
	assert.Equal(t, SectorETFIndexBroad, ClassifyETFSector("Fundo de Indústria Local"))

	assert.Equal(t, "", NormalizeSector("  "))
	assert.Equal(t, "Tecnologia", NormalizeSector("Technology"))
	assert.Equal(t, "Custom", NormalizeSector("Custom"))

	assert.True(t, IsValidSector(""))
	assert.True(t, IsValidSector(SectorETFFixedIncomeInt))
	assert.False(t, IsValidSector("Inexistente"))

	assert.Equal(t, "FII Tijolo — Logística", NormalizeFIISector("Fundo de Tijolo", "Galpões Logísticos"))
	assert.Equal(t, "FII Papel — Recebíveis", NormalizeFIISector("Fundo de Papel", "Títulos e Valores Mobiliários"))
	assert.Equal(t, "FII de Fundos", NormalizeFIISector("Fundo de Fundos", "FoF"))
	assert.Equal(t, "FII Desenvolvimento", NormalizeFIISector("Desenvolvimento", "Residencial"))
	assert.Equal(t, "FII Híbrido", NormalizeFIISector("Fundo Híbrido", "Misto"))
	assert.Equal(t, "FII Tijolo — Híbrido", NormalizeFIISector("Tijolo", "Híbrido"))
	assert.Equal(t, "FII Tijolo — Shoppings", NormalizeFIISector("Tijolo", "Shoppings"))
	assert.Equal(t, "FII Tijolo — Lajes", NormalizeFIISector("Tijolo", "Lajes Corporativas"))
	assert.Equal(t, "FII — Outros", NormalizeFIISector("Outro", "Outros"))
	assert.Equal(t, "FII", NormalizeFIISector("Outro", ""))

	assert.Equal(t, "FII Tijolo — Logística", ExtractInvestidor10FIISector("tipo de Fundo de Tijolo e do segmento Logística."))
	assert.Equal(t, SectorFIInfra, ExtractInvestidor10FIISector("classificado como FI-Infra incentivado"))
	assert.Equal(t, SectorFiagro, ExtractInvestidor10FIISector("Cad Prod Agro"))
	assert.Equal(t, "", ExtractInvestidor10FIISector("<html>sem dados</html>"))
}
