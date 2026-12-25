package portfolio

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/onigiri/stock-pulse/backend/internal/auth"
	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
)

type mockFIService struct {
	fixedincome.Service
	mock.Mock
}

func (m *mockFIService) GetRawTransactions(ctx context.Context, portfolioID string) ([]fixedincome.Transaction, error) {
	args := m.Called(ctx, portfolioID)
	if args.Get(0) != nil {
		return args.Get(0).([]fixedincome.Transaction), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockFIService) GetAssetsByPortfolio(ctx context.Context, portfolioID string) ([]fixedincome.Asset, error) {
	args := m.Called(ctx, portfolioID)
	if args.Get(0) != nil {
		return args.Get(0).([]fixedincome.Asset), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockFIService) ExportTreasuryTransactions(ctx context.Context, portfolioID string) ([]byte, error) {
	args := m.Called(ctx, portfolioID)
	if args.Get(0) != nil {
		return args.Get(0).([]byte), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockFIService) BulkAddTransactions(ctx context.Context, portfolioID string, file multipart.File) (*fixedincome.BulkImportResult, error) {
	args := m.Called(ctx, portfolioID, file)
	if args.Get(0) != nil {
		return args.Get(0).(*fixedincome.BulkImportResult), args.Error(1)
	}
	return nil, args.Error(1)
}

func (m *mockFIService) BulkAddTreasuryTransactions(ctx context.Context, portfolioID string, file multipart.File) (*fixedincome.BulkImportResult, error) {
	args := m.Called(ctx, portfolioID, file)
	if args.Get(0) != nil {
		return args.Get(0).(*fixedincome.BulkImportResult), args.Error(1)
	}
	return nil, args.Error(1)
}

func TestExportPortfolio(t *testing.T) {
	t.Run("Unauthorized - Missing UserID", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/1/export", nil)
		rec := httptest.NewRecorder()
		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusUnauthorized, rec.Code)
	})

	t.Run("Missing Portfolio ID", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios//export", nil)
		ctx := context.WithValue(req.Context(), auth.UserIDKey, "user-123")
		rctx := chi.NewRouteContext()
		ctx = context.WithValue(ctx, chi.RouteCtxKey, rctx)
		req = req.WithContext(ctx)
		rec := httptest.NewRecorder()

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("Portfolio Details Error / Forbidden", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return((*Portfolio)(nil), ([]Position)(nil), errors.New("not found"))

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusForbidden, rec.Code)
	})

	t.Run("RV Transactions Error", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return(&Portfolio{ID: "p1", Name: "MyPortfolio"}, ([]Position)(nil), nil)
		mockSvc.On("GetPortfolioTransactions", mock.Anything, "p1", "user-123").Return(([]Transaction)(nil), errors.New("err"))

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusInternalServerError, rec.Code)
	})

	t.Run("FI Service Raw Transactions Error", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		fiSvc := new(mockFIService)

		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return(&Portfolio{ID: "p1", Name: "MyPortfolio"}, ([]Position)(nil), nil)
		mockSvc.On("GetPortfolioTransactions", mock.Anything, "p1", "user-123").Return([]Transaction{}, nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		fiSvc.On("GetRawTransactions", mock.Anything, "p1").Return(([]fixedincome.Transaction)(nil), errors.New("fi err"))

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusInternalServerError, rec.Code)
	})

	t.Run("FI Service Assets Error", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		fiSvc := new(mockFIService)

		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return(&Portfolio{ID: "p1", Name: "MyPortfolio"}, ([]Position)(nil), nil)
		mockSvc.On("GetPortfolioTransactions", mock.Anything, "p1", "user-123").Return([]Transaction{}, nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		fiSvc.On("GetRawTransactions", mock.Anything, "p1").Return([]fixedincome.Transaction{}, nil)
		fiSvc.On("GetAssetsByPortfolio", mock.Anything, "p1").Return(([]fixedincome.Asset)(nil), errors.New("fi asset err"))

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusInternalServerError, rec.Code)
	})

	t.Run("Treasury Export Error", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		fiSvc := new(mockFIService)

		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return(&Portfolio{ID: "p1", Name: "MyPortfolio"}, ([]Position)(nil), nil)
		mockSvc.On("GetPortfolioTransactions", mock.Anything, "p1", "user-123").Return([]Transaction{}, nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		fiSvc.On("GetRawTransactions", mock.Anything, "p1").Return([]fixedincome.Transaction{}, nil)
		fiSvc.On("GetAssetsByPortfolio", mock.Anything, "p1").Return([]fixedincome.Asset{}, nil)
		fiSvc.On("ExportTreasuryTransactions", mock.Anything, "p1").Return(([]byte)(nil), errors.New("td err"))

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusInternalServerError, rec.Code)
	})

	t.Run("Success Export", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		fiSvc := new(mockFIService)

		rvTxs := []Transaction{
			{
				ID:           "tx1",
				Ticker:       "PETR4",
				Type:         "BUY",
				Quantity:     100,
				UnitPrice:    30.50,
				ExchangeRate: 1.0,
				Fee:          0.0,
				ExecutedAt:   time.Now(),
			},
		}

		fiAssets := []fixedincome.Asset{
			{
				ID:           "asset1",
				Institution:  "Banco X",
				Type:         "LCA",
				DebtType:     "POS",
				Rate:         95.0,
				Indexer:      "CDI",
				MaturityDate: time.Now().Add(365 * 24 * time.Hour),
			},
			{
				ID:           "asset2",
				Institution:  "Banco Y",
				Type:         "CDB",
				DebtType:     "PRE",
				Rate:         12.5,
				Indexer:      "PRE",
				MaturityDate: time.Time{},
			},
		}

		fiTxs := []fixedincome.Transaction{
			{
				ID:      "fitx1",
				AssetID: "asset1",
				Type:    "SUBSCRIPTION",
				Amount:  1000.0,
				Date:    time.Now(),
			},
			{
				ID:      "fitx2",
				AssetID: "asset2",
				Type:    "SUBSCRIPTION",
				Amount:  2000.0,
				Date:    time.Now(),
			},
		}

		tdCSV := []byte("Date;Ticker;Type;Quantity;UnitPrice;ContractedRate;TreasuryType;MaturityDate;HasCoupons\n2026-01-10;Tesouro Selic 2029;SUBSCRIPTION;1.000000;14000.0000;0.0500;SELIC;2029-01-01;false\n")

		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return(&Portfolio{ID: "p1", Name: `My"Portfolio`}, ([]Position)(nil), nil)
		mockSvc.On("GetPortfolioTransactions", mock.Anything, "p1", "user-123").Return(rvTxs, nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		fiSvc.On("GetRawTransactions", mock.Anything, "p1").Return(fiTxs, nil)
		fiSvc.On("GetAssetsByPortfolio", mock.Anything, "p1").Return(fiAssets, nil)
		fiSvc.On("ExportTreasuryTransactions", mock.Anything, "p1").Return(tdCSV, nil)

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusOK, rec.Code)
		assert.Equal(t, "application/zip", rec.Header().Get("Content-Type"))
		assert.Contains(t, rec.Header().Get("Content-Disposition"), `filename="stock-pulse-backup-MyPortfolio.zip"`)

		zipReader, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
		assert.NoError(t, err)
		assert.Len(t, zipReader.File, 3)

		var fiContent, tdContent string
		for _, f := range zipReader.File {
			rc, err := f.Open()
			assert.NoError(t, err)
			data, _ := io.ReadAll(rc)
			_ = rc.Close()
			if f.Name == "renda_fixa.csv" {
				fiContent = string(data)
			}
			if f.Name == "tesouro_direto.csv" {
				tdContent = string(data)
			}
		}
		assert.Contains(t, fiContent, "Date;Institution;AssetType;DebtType;Type;Value;Indexer;Rate;MaturityDate")
		assert.Contains(t, fiContent, "Banco X;LCA;POS;SUBSCRIPTION;1000.00;CDI;95.00")
		assert.Contains(t, tdContent, "Tesouro Selic 2029")
	})

	t.Run("Zip Create RV Error", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		fiSvc := new(mockFIService)
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return(&Portfolio{ID: "p1", Name: "MyPortfolio"}, ([]Position)(nil), nil)
		mockSvc.On("GetPortfolioTransactions", mock.Anything, "p1", "user-123").Return([]Transaction{}, nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		fiSvc.On("GetRawTransactions", mock.Anything, "p1").Return([]fixedincome.Transaction{}, nil)
		fiSvc.On("GetAssetsByPortfolio", mock.Anything, "p1").Return([]fixedincome.Asset{}, nil)
		fiSvc.On("ExportTreasuryTransactions", mock.Anything, "p1").Return([]byte{}, nil)

		origZip := newZipWriter
		defer func() { newZipWriter = origZip }()
		newZipWriter = func(w io.Writer) zipArchiveWriter {
			return &mockCustomZipWriter{createErrOn: "renda_variavel.csv"}
		}

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusInternalServerError, rec.Code)
		assert.Contains(t, rec.Body.String(), "Erro ao criar arquivo ZIP")
	})

	t.Run("Zip Create RF Error", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		fiSvc := new(mockFIService)
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return(&Portfolio{ID: "p1", Name: "MyPortfolio"}, ([]Position)(nil), nil)
		mockSvc.On("GetPortfolioTransactions", mock.Anything, "p1", "user-123").Return([]Transaction{}, nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		fiSvc.On("GetRawTransactions", mock.Anything, "p1").Return([]fixedincome.Transaction{}, nil)
		fiSvc.On("GetAssetsByPortfolio", mock.Anything, "p1").Return([]fixedincome.Asset{}, nil)
		fiSvc.On("ExportTreasuryTransactions", mock.Anything, "p1").Return([]byte{}, nil)

		origZip := newZipWriter
		defer func() { newZipWriter = origZip }()
		newZipWriter = func(w io.Writer) zipArchiveWriter {
			return &mockCustomZipWriter{createErrOn: "renda_fixa.csv"}
		}

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusInternalServerError, rec.Code)
		assert.Contains(t, rec.Body.String(), "Erro ao criar arquivo ZIP")
	})

	t.Run("Zip Create TD Error", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		fiSvc := new(mockFIService)
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return(&Portfolio{ID: "p1", Name: "MyPortfolio"}, ([]Position)(nil), nil)
		mockSvc.On("GetPortfolioTransactions", mock.Anything, "p1", "user-123").Return([]Transaction{}, nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		fiSvc.On("GetRawTransactions", mock.Anything, "p1").Return([]fixedincome.Transaction{}, nil)
		fiSvc.On("GetAssetsByPortfolio", mock.Anything, "p1").Return([]fixedincome.Asset{}, nil)
		fiSvc.On("ExportTreasuryTransactions", mock.Anything, "p1").Return([]byte{}, nil)

		origZip := newZipWriter
		defer func() { newZipWriter = origZip }()
		newZipWriter = func(w io.Writer) zipArchiveWriter {
			return &mockCustomZipWriter{createErrOn: "tesouro_direto.csv"}
		}

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusInternalServerError, rec.Code)
		assert.Contains(t, rec.Body.String(), "Erro ao criar arquivo ZIP")
	})

	t.Run("Zip Close Error", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		req := httptest.NewRequest("GET", "/portfolios/p1/export", nil)
		req = reqWithUserAndParams(req, "user-123", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()

		fiSvc := new(mockFIService)
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "user-123").Return(&Portfolio{ID: "p1", Name: "MyPortfolio"}, ([]Position)(nil), nil)
		mockSvc.On("GetPortfolioTransactions", mock.Anything, "p1", "user-123").Return([]Transaction{}, nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		fiSvc.On("GetRawTransactions", mock.Anything, "p1").Return([]fixedincome.Transaction{}, nil)
		fiSvc.On("GetAssetsByPortfolio", mock.Anything, "p1").Return([]fixedincome.Asset{}, nil)
		fiSvc.On("ExportTreasuryTransactions", mock.Anything, "p1").Return([]byte{}, nil)

		origZip := newZipWriter
		defer func() { newZipWriter = origZip }()
		newZipWriter = func(w io.Writer) zipArchiveWriter {
			return &mockCustomZipWriter{closeErr: errors.New("close failure")}
		}

		h.ExportPortfolio(rec, req)
		assert.Equal(t, http.StatusInternalServerError, rec.Code)
		assert.Contains(t, rec.Body.String(), "Erro ao finalizar ZIP")
	})
}

func buildTestZipMultipart(t *testing.T, fieldName string, files map[string]string) (*bytes.Buffer, string) {
	t.Helper()
	zipBuf := new(bytes.Buffer)
	zw := zip.NewWriter(zipBuf)
	for name, content := range files {
		w, err := zw.Create(name)
		assert.NoError(t, err)
		_, _ = w.Write([]byte(content))
	}
	assert.NoError(t, zw.Close())

	body := new(bytes.Buffer)
	mw := multipart.NewWriter(body)
	part, err := mw.CreateFormFile(fieldName, "backup.zip")
	assert.NoError(t, err)
	_, _ = part.Write(zipBuf.Bytes())
	assert.NoError(t, mw.Close())
	return body, mw.FormDataContentType()
}

func TestImportPortfolio(t *testing.T) {
	t.Run("Unauthorized", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := httptest.NewRequest("POST", "/portfolios/p1/import", nil)
		rec := httptest.NewRecorder()
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusUnauthorized, rec.Code)
	})

	t.Run("Missing Portfolio ID", func(t *testing.T) {
		h, _ := setupHandlerTest()
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios//import", nil), "u1", map[string]string{"id": ""})
		rec := httptest.NewRecorder()
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("Forbidden", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "u1").Return((*Portfolio)(nil), ([]Position)(nil), errors.New("denied"))
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios/p1/import", nil), "u1", map[string]string{"id": "p1"})
		rec := httptest.NewRecorder()
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusForbidden, rec.Code)
	})

	t.Run("Payload Too Large", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, ([]Position)(nil), nil)
		body, ct := buildTestZipMultipart(t, "file", map[string]string{"renda_variavel.csv": "date;ticker\n"})
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios/p1/import", body), "u1", map[string]string{"id": "p1"})
		req.Header.Set("Content-Type", ct)
		rec := httptest.NewRecorder()
		req.Body = http.MaxBytesReader(rec, req.Body, 10)
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusRequestEntityTooLarge, rec.Code)
	})

	t.Run("Invalid Multipart", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, ([]Position)(nil), nil)
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios/p1/import", bytes.NewBufferString("bad")), "u1", map[string]string{"id": "p1"})
		req.Header.Set("Content-Type", "multipart/form-data; boundary=bad")
		rec := httptest.NewRecorder()
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("Missing File Field", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, ([]Position)(nil), nil)
		body, ct := buildTestZipMultipart(t, "wrong", map[string]string{"renda_variavel.csv": "data"})
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios/p1/import", body), "u1", map[string]string{"id": "p1"})
		req.Header.Set("Content-Type", ct)
		rec := httptest.NewRecorder()
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("Invalid ZIP", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, ([]Position)(nil), nil)
		body := new(bytes.Buffer)
		mw := multipart.NewWriter(body)
		part, _ := mw.CreateFormFile("file", "bad.zip")
		_, _ = part.Write([]byte("not a zip"))
		_ = mw.Close()
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios/p1/import", body), "u1", map[string]string{"id": "p1"})
		req.Header.Set("Content-Type", mw.FormDataContentType())
		rec := httptest.NewRecorder()
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
	})

	t.Run("ZIP Without Backup CSVs", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		fiSvc := new(mockFIService)
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, ([]Position)(nil), nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		body, ct := buildTestZipMultipart(t, "file", map[string]string{"readme.txt": "hello"})
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios/p1/import", body), "u1", map[string]string{"id": "p1"})
		req.Header.Set("Content-Type", ct)
		rec := httptest.NewRecorder()
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusBadRequest, rec.Code)
		assert.Contains(t, rec.Body.String(), "ZIP não contém arquivos de backup válidos")
	})

	t.Run("Open Zip Entry Error", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		fiSvc := new(mockFIService)
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, ([]Position)(nil), nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		body, ct := buildTestZipMultipart(t, "file", map[string]string{"renda_variavel.csv": "date;ticker\n"})
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios/p1/import", body), "u1", map[string]string{"id": "p1"})
		req.Header.Set("Content-Type", ct)
		rec := httptest.NewRecorder()

		origOpen := openZipFile
		defer func() { openZipFile = origOpen }()
		openZipFile = func(f *zip.File) (io.ReadCloser, error) {
			return nil, errors.New("open err")
		}

		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusInternalServerError, rec.Code)
	})

	t.Run("Success Restore All Three CSVs", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		fiSvc := new(mockFIService)
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, ([]Position)(nil), nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		mockSvc.On("BulkAddTransactions", mock.Anything, "u1", "p1", mock.Anything).Return(&BulkImportResult{Success: 2, Skipped: 1}, nil).Once()
		fiSvc.On("BulkAddTransactions", mock.Anything, "p1", mock.Anything).Return(&fixedincome.BulkImportResult{Success: 1, Skipped: 0}, nil).Once()
		fiSvc.On("BulkAddTreasuryTransactions", mock.Anything, "p1", mock.Anything).Return(&fixedincome.BulkImportResult{Success: 3, Skipped: 2}, nil).Once()

		body, ct := buildTestZipMultipart(t, "file", map[string]string{
			"renda_variavel.csv": "Date;Ticker\n",
			"renda_fixa.csv":     "Date;Institution\n",
			"tesouro_direto.csv": "Date;Ticker\n",
		})
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios/p1/import", body), "u1", map[string]string{"id": "p1"})
		req.Header.Set("Content-Type", ct)
		rec := httptest.NewRecorder()
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusOK, rec.Code)
		assert.Contains(t, rec.Body.String(), `"success":2`)
		assert.Contains(t, rec.Body.String(), `"skipped":1`)
		assert.Contains(t, rec.Body.String(), `"success":3`)
	})

	t.Run("Captures Service Errors Per Section", func(t *testing.T) {
		h, mockSvc := setupHandlerTest()
		fiSvc := new(mockFIService)
		mockSvc.On("GetPortfolioDetails", mock.Anything, "p1", "u1").Return(&Portfolio{ID: "p1"}, ([]Position)(nil), nil)
		mockSvc.On("GetFixedIncomeService").Return(fiSvc)
		mockSvc.On("BulkAddTransactions", mock.Anything, "u1", "p1", mock.Anything).Return((*BulkImportResult)(nil), errors.New("rv err")).Once()
		fiSvc.On("BulkAddTransactions", mock.Anything, "p1", mock.Anything).Return((*fixedincome.BulkImportResult)(nil), errors.New("fi err")).Once()
		fiSvc.On("BulkAddTreasuryTransactions", mock.Anything, "p1", mock.Anything).Return((*fixedincome.BulkImportResult)(nil), errors.New("td err")).Once()

		body, ct := buildTestZipMultipart(t, "file", map[string]string{
			"renda_variavel.csv": "bad",
			"renda_fixa.csv":     "bad",
			"tesouro_direto.csv": "bad",
		})
		req := reqWithUserAndParams(httptest.NewRequest("POST", "/portfolios/p1/import", body), "u1", map[string]string{"id": "p1"})
		req.Header.Set("Content-Type", ct)
		rec := httptest.NewRecorder()
		h.ImportPortfolio(rec, req)
		assert.Equal(t, http.StatusOK, rec.Code)
		assert.Contains(t, rec.Body.String(), "rv err")
		assert.Contains(t, rec.Body.String(), "fi err")
		assert.Contains(t, rec.Body.String(), "td err")
	})
}

type mockCustomZipWriter struct {
	createErrOn string
	closeErr    error
}

func (m *mockCustomZipWriter) Create(name string) (io.Writer, error) {
	if m.createErrOn == name || m.createErrOn == "*" {
		return nil, errors.New("zip create error")
	}
	return new(bytes.Buffer), nil
}

func (m *mockCustomZipWriter) Close() error {
	return m.closeErr
}
