package main

import (
	"context"
	"fmt"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/go-chi/chi/v5"
	chiMiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/onigiri/stock-pulse/backend/internal/alert"
	"github.com/onigiri/stock-pulse/backend/internal/assetcatalog"
	"github.com/onigiri/stock-pulse/backend/internal/auth"
	"github.com/onigiri/stock-pulse/backend/internal/config"
	"github.com/onigiri/stock-pulse/backend/internal/database"
	"github.com/onigiri/stock-pulse/backend/internal/dividend"
	"github.com/onigiri/stock-pulse/backend/internal/docs"

	"github.com/onigiri/stock-pulse/backend/internal/fixedincome"
	"github.com/onigiri/stock-pulse/backend/internal/history"
	"github.com/onigiri/stock-pulse/backend/internal/market"
	customMiddleware "github.com/onigiri/stock-pulse/backend/internal/middleware"
	"github.com/onigiri/stock-pulse/backend/internal/portfolio"
	"github.com/onigiri/stock-pulse/backend/internal/telegram"
	"github.com/onigiri/stock-pulse/backend/internal/watchlist"
	"github.com/onigiri/stock-pulse/backend/internal/websocket"
	"github.com/onigiri/stock-pulse/backend/internal/worker"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/redis/go-redis/v9"
)

func main() {
	if err := config.Load(); err != nil {
		log.Fatalf("Erro de configuração inicial (Fail-Fast): %v", err)
	}

	// Inicialização do Logger Estruturado JSON (slog) - Fase 4
	logLevelStr := config.Envs.LogLevel
	var level slog.Level
	switch strings.ToLower(logLevelStr) {
	case "debug":
		level = slog.LevelDebug
	case "info":
		level = slog.LevelInfo
	case "warn", "warning":
		level = slog.LevelWarn
	case "error":
		level = slog.LevelError
	default:
		level = slog.LevelWarn // Opção 1B (Padrão Silencioso)
	}

	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level: level,
	}))
	slog.SetDefault(logger)

	// Inicialização do Banco de Dados
	dbPool, err := database.NewPool()
	if err != nil {
		log.Fatalf("Falha ao conectar no banco de dados: %v", err)
	}
	defer dbPool.Close()

	// Inicialização do Redis (Cache & Session)
	redisURL := config.Envs.RedisURL
	if redisURL == "" {
		redisURL = "localhost:6379" // Fallback local de dev
	}
	rdb := redis.NewClient(&redis.Options{
		Addr:     redisURL,
		Password: config.Envs.RedisPassword,
	})
	redisCtx, redisCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer redisCancel()
	if err := rdb.Ping(redisCtx).Err(); err != nil {
		log.Fatalf("Falha ao conectar no Redis: %v", err)
	}
	defer rdb.Close()

	// Configuração de Segredos
	jwtSecret := config.Envs.JWTSecret
	if jwtSecret == "" {
		log.Fatal("Variável de ambiente JWT_SECRET é obrigatória e não foi configurada.")
	}

	if config.Envs.TrustedProxies != "" {
		customMiddleware.SetTrustedProxies(strings.Split(config.Envs.TrustedProxies, ","))
	}

	// Inicialização de Camadas de Autenticação
	authRepo := auth.NewRepository(dbPool)
	authService := auth.NewService(authRepo, rdb, jwtSecret)
	authHandler := auth.NewHandler(authService)

	// Inicialização de Camadas de Market Data
	var marketProvider market.QuoteProvider
	if os.Getenv("MOCK_EXTERNAL_APIS") == "true" {
		marketProvider = market.NewMockProvider()
		fmt.Println("Aviso: Inicializando Market Data usando MockProvider (MOCK_EXTERNAL_APIS=true)")
	} else {
		fmt.Println("Aviso: Inicializando Yahoo Finance Provider (MOCK_EXTERNAL_APIS=false)")
		marketProvider = market.NewYahooFinanceProvider()
	}
	marketService := market.NewService(marketProvider, rdb)
	marketHandler := market.NewHandler(marketService)

	// Inicialização do Catálogo Global de Ativos (DRY: compartilhado entre portfolio, watchlist e alert)
	portfolioRepo := portfolio.NewRepository(dbPool)
	assetCatalog := assetcatalog.NewService(portfolioRepo, marketProvider, marketService)

	// Inicialização de Camadas de Watchlist
	watchlistRepo := watchlist.NewRepository(dbPool)
	watchlistService := watchlist.NewService(watchlistRepo, marketService, assetCatalog)
	watchlistHandler := watchlist.NewHandler(watchlistService)

	// Inicialização de Camadas de Renda Fixa (Fase 5)
	fiRepo := fixedincome.NewRepository(dbPool)
	fiBcbClient := fixedincome.NewBCBClient()
	fiAnbimaClient := fixedincome.NewAnbimaClient()
	fiTesouroClient := fixedincome.NewTesouroClient()
	fiService := fixedincome.NewService(fiRepo, fiBcbClient)
	if setter, ok := fiService.(interface {
		WithTesouroClient(fixedincome.TesouroClient) fixedincome.Service
	}); ok {
		fiService = setter.WithTesouroClient(fiTesouroClient)
	}
	fiHandler := fixedincome.NewHandler(fiService, fiRepo)

	// Configuração do Registro Dinâmico de Índices (Gateways com Fallback)
	bcbProvider := fixedincome.NewBCBProvider(fiBcbClient)
	brapiProvider := fixedincome.NewBrapiProvider()
	yahooProvider := fixedincome.NewYahooFinanceIndexProvider()
	indexRegistry := fixedincome.NewIndexRegistry()
	indexRegistry.Register(fixedincome.IndexerConfig{Name: "CDI", PrimaryProvider: bcbProvider})
	indexRegistry.Register(fixedincome.IndexerConfig{Name: "SELIC", PrimaryProvider: bcbProvider})
	indexRegistry.Register(fixedincome.IndexerConfig{Name: "IPCA", PrimaryProvider: bcbProvider})
	indexRegistry.Register(fixedincome.IndexerConfig{Name: "IFIX", PrimaryProvider: brapiProvider, FallbackProvider: yahooProvider})
	indexRegistry.Register(fixedincome.IndexerConfig{Name: "IBOV", PrimaryProvider: brapiProvider, FallbackProvider: yahooProvider})
	indexRegistry.Register(fixedincome.IndexerConfig{Name: "SP500", PrimaryProvider: yahooProvider})
	indexRegistry.Register(fixedincome.IndexerConfig{Name: "SP500TR", PrimaryProvider: yahooProvider})
	indexRegistry.Register(fixedincome.IndexerConfig{Name: "IDIV", PrimaryProvider: yahooProvider})
	indexRegistry.Register(fixedincome.IndexerConfig{Name: "USDBRL", PrimaryProvider: yahooProvider})

	fiWorker := fixedincome.NewWorker(fiRepo, indexRegistry)
	fiAnbimaWorker := fixedincome.NewAnbimaHolidayWorker(fiRepo, fiAnbimaClient)
	var fiTreasuryWorker *fixedincome.TreasuryPricesWorker
	if pr, ok := fiRepo.(fixedincome.TreasuryPriceRepository); ok {
		fiTreasuryWorker = fixedincome.NewTreasuryPricesWorker(pr, fiTesouroClient)
	}

	// Inicialização de Camadas de Portfólio & Daily Worker
	uow := database.NewUnitOfWork(dbPool)
	portfolioService := portfolio.NewService(portfolioRepo, marketService, marketProvider, fiService, uow)
	dividendGateway := dividend.NewDefaultGateway(rdb, config.Envs.RedisTTLDividends)
	portfolioService.WithAssetEnsurer(assetCatalog).WithDividendProvider(dividendGateway).WithCache(rdb)
	portfolioHandler := portfolio.NewHandler(portfolioService)
	portfolioWorker := portfolio.NewDailyWorker(portfolioRepo, marketProvider).WithAssetClassifier(marketService)
	dividendWorker := portfolio.NewDividendWorker(portfolioRepo, dividendGateway)

	// Inicialização das Camadas da Fase 3 (Alertas & Tempo Real)

	wsHub := websocket.NewHub(marketService)
	wsHandler := websocket.NewHandler(wsHub)

	alertRepo := alert.NewRepository(dbPool)
	alertService := alert.NewService(alertRepo, assetCatalog)
	alertHandler := alert.NewHandler(alertService)

	historyService := history.NewService(portfolioService, fiService)
	historyHandler := history.NewHandler(historyService, fiRepo)

	// Telegram Bot
	telegramRepo := telegram.NewRepository(dbPool)
	telegramService := telegram.NewService(telegramRepo, rdb)
	telegramHandlers := telegram.NewHandlers(telegramService, portfolioService, marketService, fiService, alertService, watchlistService)
	telegramBot, err := telegram.NewBotRunner(config.Envs.TelegramBotToken, telegramHandlers)
	if err != nil {
		slog.Error("Failed to start telegram bot", "err", err)
	}
	botUsername := ""
	var alertTgProvider alert.TelegramProvider
	if telegramBot != nil {
		botUsername = telegramBot.GetUsername()
		alertTgProvider = telegramBot
		dividendWorker.WithNotifier(portfolioService, telegramBot, portfolio.NewRedisDividendDeduplicator(rdb))
	}
	telegramHttpHandler := telegram.NewHTTPHandler(telegramService, botUsername)

	alertWorker := alert.NewAlertWorker(alertRepo, marketService, alertTgProvider)

	// Inicialização da Documentação API Swagger (Fase 4)
	docsHandler := docs.NewHandler("docs/openapi.yaml")

	workerCtx, workerCancel := context.WithCancel(context.Background())
	defer workerCancel()
	workerManager := worker.NewManager()
	getInterval := func(envKey string, defaultInterval time.Duration) time.Duration {
		if val := os.Getenv(envKey); val != "" {
			if d, err := time.ParseDuration(val); err == nil {
				return d
			}
		}
		return defaultInterval
	}

	workerManager.Register(worker.NewWorker("DividendWorker", "Sincroniza proventos (dividendos, JCP, rendimentos) com fontes externas", getInterval("DIVIDEND_WORKER_INTERVAL", 6*time.Hour), dividendWorker.SyncAllDividends))
	workerManager.Register(worker.NewWorker("DailyWorker", "Atualiza cotações, categoria, setor e performance diária de todos os ativos", getInterval("DAILY_WORKER_INTERVAL", 6*time.Hour), portfolioWorker.Run))
	workerManager.Register(worker.NewWorker("FixedIncomeWorker", "Sincroniza taxas e séries históricas de índices de renda fixa (CDI, SELIC, IPCA, etc.)", getInterval("FI_WORKER_INTERVAL", 6*time.Hour), fiWorker.SyncRates))
	workerManager.Register(worker.NewWorker("AnbimaHolidayWorker", "Sincroniza a tabela de feriados nacionais da ANBIMA para cálculos de dias úteis", getInterval("ANBIMA_WORKER_INTERVAL", 6*time.Hour), fiAnbimaWorker.SyncHolidays))
	if fiTreasuryWorker != nil {
		workerManager.Register(worker.NewWorker("TreasuryPricesWorker", "Sincroniza preços unitários (PU) e taxas diárias do Tesouro Transparente e preenche taxas zeradas", getInterval("TREASURY_WORKER_INTERVAL", 6*time.Hour), fiTreasuryWorker.SyncPrices))
	}
	workerManager.Register(worker.NewWorker("AlertWorker", "Verifica os alertas de preços ativos e dispara notificações de push/Telegram", alertWorker.Interval(), alertWorker.CheckActiveAlerts))
	if telegramBot != nil {
		dailyDigestWorker := telegram.NewDailyDigestWorker(telegramRepo, telegramService, portfolioService, fiService, telegramBot, rdb)
		workerManager.Register(worker.NewWorker("DailyDigestWorker", "Envia resumo diário de fechamento de mercado para usuários com Telegram", getInterval("DAILY_DIGEST_INTERVAL", 15*time.Minute), dailyDigestWorker.ProcessDailyDigests))
	}

	workerManager.StartAll(workerCtx)
	workerHandler := worker.NewHandler(workerManager)

	go wsHub.Start(workerCtx)
	if telegramBot != nil {
		go func() {
			if err := telegramBot.StartWithLeaderElection(workerCtx, rdb); err != nil && err != context.Canceled {
				slog.Error("Erro no Leader Election do Bot do Telegram", "error", err)
			}
		}()
	}

	// Configuração das Rotas (Chi)
	r := chi.NewRouter()
	r.Use(customMiddleware.SecurityHeaders())                                                                              // Headers defensivos de segurança (MIME sniffing, clickjacking, referrer)
	r.Use(customMiddleware.CORS())                                                                                         // CORS seguro com credenciais
	r.Use(customMiddleware.Metrics())                                                                                      // Coleta de métricas Prometheus (Fase 4)
	r.Use(customMiddleware.RequestSizeLimit(customMiddleware.DefaultMaxJSONBytes, customMiddleware.DefaultMaxMultipartBytes)) // Proteção DoS: 1MB JSON, 15MB Multipart
	r.Use(chiMiddleware.Logger)
	r.Use(chiMiddleware.Recoverer)

	// Exposição de Métricas Prometheus (Fase 4)
	r.Handle("/metrics", promhttp.Handler())

	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		err := dbPool.Ping(r.Context())
		if err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			w.Write([]byte("Database is down"))
			return
		}
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("OK - Database Connected"))
	})

	// Rotas da API v1
	r.Route("/api/v1", func(r chi.Router) {
		// Documentação interativa da API (Fase 4)
		r.Get("/swagger", docsHandler.ServeUI)
		r.Get("/swagger/openapi.yaml", docsHandler.ServeYAML)

		r.Route("/auth", func(r chi.Router) {
			r.With(customMiddleware.RateLimitAuthRegister(rdb)).Post("/register", authHandler.Register)
			r.With(customMiddleware.RateLimitAuthLogin(rdb)).Post("/login", authHandler.Login)
			r.Post("/logout", authHandler.Logout)
			r.With(customMiddleware.RateLimitAuthRefresh(rdb)).Post("/refresh", authHandler.Refresh)
			r.With(customMiddleware.AuthRequired([]byte(jwtSecret), rdb)).Get("/me", authHandler.Me)
		})

		// Rotas Protegidas (Exige Sessão)
		r.Group(func(r chi.Router) {
			r.Use(customMiddleware.AuthRequired([]byte(jwtSecret), rdb))

			// Gestão de Usuário
			r.Route("/user", func(r chi.Router) {
				r.Put("/profile", authHandler.UpdateProfile)
				r.Put("/password", authHandler.UpdatePassword)
				r.Delete("/", authHandler.DeleteUser)
			})

			// Cotações, Busca e Benchmarks
			r.Get("/quotes/{ticker}", marketHandler.GetQuote)
			r.Get("/quotes/{ticker}/history", marketHandler.GetQuoteHistory)
			r.Get("/quotes/{ticker}/fundamentals", marketHandler.GetQuoteFundamentals)
			r.Get("/assets/search", marketHandler.Search)
			r.Get("/assets/{ticker}", portfolioHandler.GetAssetMetadata)
			r.Get("/assets/{ticker}/dividends", portfolioHandler.GetAssetDividends)
			r.Get("/assets/{ticker}/custody", portfolioHandler.GetTickerCustody)
			r.Get("/market/benchmarks", marketHandler.GetBenchmarks)
			r.With(customMiddleware.RateLimitMarketInvalidate(rdb)).Post("/market/quotes/invalidate", marketHandler.InvalidateCache)

			// Favoritos / Watchlists
			r.Get("/watchlists", watchlistHandler.GetWatchlists)
			r.Post("/watchlists", watchlistHandler.CreateWatchlist)
			r.Get("/watchlists/{id}", watchlistHandler.GetWatchlist)
			r.Delete("/watchlists/{id}", watchlistHandler.DeleteWatchlist)
			r.Post("/watchlists/{id}/items", watchlistHandler.AddAsset)
			r.Delete("/watchlists/{id}/items/{ticker}", watchlistHandler.RemoveAsset)

			// Carteiras / Portfólios
			r.Get("/portfolios", portfolioHandler.GetPortfolios)
			r.Post("/portfolios", portfolioHandler.CreatePortfolio)
			r.Get("/portfolios/{id}", portfolioHandler.GetPortfolio)
			r.Put("/portfolios/{id}/default", portfolioHandler.SetDefaultPortfolio)
			r.Delete("/portfolios/{id}", portfolioHandler.DeletePortfolio)
			r.Get("/portfolios/{id}/transactions", portfolioHandler.GetTransactions)
			r.Post("/portfolios/{id}/transactions", portfolioHandler.AddTransaction)
			r.Post("/portfolios/{id}/conversions", portfolioHandler.ConvertAsset)
			r.Post("/portfolios/{id}/transactions/bulk", portfolioHandler.BulkImportTransactions)
			r.Put("/portfolios/{id}/transactions/{txId}", portfolioHandler.UpdateTransaction)
			r.Delete("/portfolios/{id}/transactions/{txId}", portfolioHandler.DeleteTransaction)
			r.Get("/portfolios/{id}/performance", portfolioHandler.GetPerformance)
			r.Get("/portfolios/{id}/dividends", portfolioHandler.GetDividends)
			r.Get("/portfolios/{id}/projection-assumptions", portfolioHandler.GetProjectionAssumptions)
			r.Get("/portfolios/{id}/market-insights", portfolioHandler.GetMarketInsights)
			r.Get("/portfolios/{id}/tax-preview", portfolioHandler.GetTaxPreview)
			r.Get("/portfolios/{id}/export", portfolioHandler.ExportPortfolio)
			r.Post("/portfolios/{id}/import", portfolioHandler.ImportPortfolio)
			r.Post("/portfolios/{id}/import/investidor10/preview", portfolioHandler.PreviewInvestidor10Import)
			r.Post("/portfolios/{id}/import/investidor10", portfolioHandler.ImportInvestidor10)

			// Renda Fixa
			fiHandler.RegisterRoutes(r)
			historyHandler.RegisterRoutes(r)

			// Conexão WebSocket em Tempo Real (Fase 3)
			r.Get("/ws", wsHandler.ServeWS)

			// Gestão de Alertas (Fase 3)
			r.Get("/alerts", alertHandler.GetAlerts)
			r.Post("/alerts", alertHandler.CreateAlert)
			r.Delete("/alerts/{id}", alertHandler.DeleteAlert)
			r.Put("/alerts/{id}/toggle", alertHandler.ToggleAlert)

			// Integração Telegram
			r.Route("/telegram", func(r chi.Router) {
				r.Get("/status", telegramHttpHandler.GetTelegramStatus)
				r.With(customMiddleware.RateLimitTelegramLink(rdb)).Post("/link", telegramHttpHandler.GenerateLinkToken)
				r.Delete("/link", telegramHttpHandler.UnlinkTelegram)
			})
		})

		// Workers / System Management (Protegido por ADMIN_API_KEY ou Sessão ADMIN)
		r.Route("/workers", func(r chi.Router) {
			r.Use(customMiddleware.RequireAdmin(config.Envs.AdminAPIKey, []byte(config.Envs.JWTSecret), rdb))
			workerHandler.RegisterRoutes(r)
		})

		// Catálogo Global de Ativos (Protegido por ADMIN_API_KEY ou Sessão ADMIN)
		r.Route("/admin/assets", func(r chi.Router) {
			r.Use(customMiddleware.RequireAdmin(config.Envs.AdminAPIKey, []byte(config.Envs.JWTSecret), rdb))
			r.Get("/", portfolioHandler.ListAssetsAdmin)
			r.Patch("/{id}", portfolioHandler.UpdateAssetTypeAdmin)
		})

		// Gestão de Usuários (Protegido por ADMIN_API_KEY ou Sessão ADMIN)
		r.Route("/admin/users", func(r chi.Router) {
			r.Use(customMiddleware.RequireAdmin(config.Envs.AdminAPIKey, []byte(config.Envs.JWTSecret), rdb))
			r.Get("/", authHandler.ListUsersAdmin)
			r.Patch("/{id}/role", authHandler.UpdateUserRoleAdmin)
		})
	})

	// Configuração do Servidor HTTP
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	server := &http.Server{
		Addr:         ":" + port,
		Handler:      r,
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 30 * time.Second,
		IdleTimeout:  120 * time.Second,
	}

	// Graceful Shutdown (RNF09)
	go func() {
		fmt.Printf("Servidor stock-pulse rodando na porta %s\n", port)
		if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("Erro crítico no servidor: %v\n", err)
		}
	}()

	// Aguarda sinal de interrupção (SIGINT/SIGTERM)
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	fmt.Println("Sinal de desligamento recebido. Encerrando servidor com Graceful Shutdown...")
	workerCancel() // Encerra workers em background e o leader election do Telegram bot imediatamente

	if telegramBot != nil {
		telegramBot.Stop()
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	if err := server.Shutdown(ctx); err != nil {
		log.Printf("Erro durante o Graceful Shutdown do servidor HTTP: %v", err)
	}

	fmt.Println("Servidor encerrado com segurança.")
}
