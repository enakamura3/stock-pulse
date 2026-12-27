# stock-pulse 📈

O **stock-pulse** é uma plataforma abrangente de gestão de carteiras e monitoramento financeiro. O sistema apresenta uma arquitetura moderna composta por um backend robusto em Golang e um frontend moderno em Next.js, orquestrados via Docker Compose. Ele fornece cotações em tempo real via WebSockets, rastreamento de listas de favoritos (watchlists), processamento e projeção de renda fixa e Tesouro Direto, pipeline multi-fonte de proventos, scraping de dados fundamentais, sistemas de alertas de preço e resumo diário de fechamento automatizados via bot bidirecional do Telegram.

---

## 📑 Índice de Navegação
- [🚀 Funcionalidades Core (Core Features)](#funcionalidades-core-core-features)
- [🛠️ Stack Tecnológica](#stack-tecnológica)
  - [Backend (Golang 1.25)](#backend-golang-125)
  - [Frontend (Next.js 14)](#frontend-nextjs-14)
  - [Infraestrutura e DevOps](#infraestrutura-e-devops)
- [📡 Integração com Provedores de Dados](#integração-com-provedores-de-dados)
- [💱 Arquitetura Multimoeda, Taxas e Câmbio](#arquitetura-multimoeda-taxas-e-câmbio)
- [📦 Especificação de Importação e Exportação CSV](#especificação-de-importação-e-exportação-csv)
  - [Renda Variável (`transactions/bulk`)](#1-renda-variável-transactionsbulk)
  - [Renda Fixa (`fixed-income/bulk`)](#2-renda-fixa-fixed-incomebulk)
  - [Backup Completo e Restauração da Carteira (`.zip`)](#3-backup-completo-e-restauração-da-carteira-zip)
  - [Tesouro Direto (`treasury/bulk` e `treasury/export`)](#4-tesouro-direto-treasurybulk-e-treasuryexport)
  - [Importação via Link Restrito do Investidor10](#5-importação-via-link-restrito-do-investidor10)
- [📊 Arquitetura Global e Modelagem de Dados](#arquitetura-global-e-modelagem-de-dados)
- [🔍 Detalhamento de Módulos Core](#detalhamento-de-módulos-core)
  - [1. Autenticação, Segurança e RBAC (Auth)](#1-autenticação-segurança-e-rbac-auth)
  - [2. Inserção de Transações, Conversões e Auto-Cura (Transactions, Bulk Import & Backfill)](#2-inserção-de-transações-conversões-e-auto-cura-transactions-bulk-import--backfill)
  - [3. Scraping e Motor de Avaliação (Fundamentals & Valuation)](#3-scraping-e-motor-de-avaliação-fundamentals--valuation)
  - [4. Módulo de Proventos (`internal/dividend` & Yields)](#4-módulo-de-proventos-internaldividend--yields)
  - [5. Trabalhadores em Segundo Plano (Background Workers)](#5-trabalhadores-em-segundo-plano-background-workers)
  - [6. Integração com Bot do Telegram (Telegram Bot)](#6-integração-com-bot-do-telegram-telegram-bot)
- [📂 Arquitetura do Repositório (Monorepo Layout)](#arquitetura-do-repositório-monorepo-layout)
- [⚙️ Configuração e Desenvolvimento Local](#configuração-e-desenvolvimento-local)
- [🏗️ Migrações de Banco de Dados](#migrações-de-banco-de-dados)
- [🧪 Testes Automatizados e Cobertura](#testes-automatizados-e-cobertura)
- [🏠 Deploy Automático no Homelab (GHCR)](#deploy-automático-no-homelab-ghcr)
- [☁️ Arquitetura de Implantação Cloud Free-Tier](#arquitetura-de-implantação-cloud-free-tier)
- [⚖️ Licença (License)](#licença-license)

---

## 🚀 Funcionalidades Core (Core Features)

- **Streaming de Dados em Tempo Real:** Conexões via WebSockets (`internal/websocket`) garantem atualizações instantâneas dos preços dos ativos no painel do usuário sem a necessidade de recarregar a página.
- **Gestão de Carteiras Modular:** Acompanhe rentabilidade, histórico de transações e preço médio de ativos nacionais (B3) e internacionais em múltiplas carteiras, com suporte à definição de carteira padrão (`is_default`) e página dedicada de detalhe do ativo (`/dashboard/assets/[ticker]`). A interface é organizada em **7 abas especializadas** com atalhos de teclado (`[1-7]`): **Ativos** (Renda Variável), **Renda Fixa**, **Tesouro Direto**, **Operações**, **Proventos**, **Análise** (com *Visão Completa* e **4 sub-abas temáticas**: *Patrimônio & Projeções*, *Independência (FIRE)*, *Alocação, Risco & Macro* e *Renda, Valuation & Impostos*, cobrindo projeções/backtest 5a/10a, score de saúde, cadência de aportes, desempenho por ativo vs. CDI, origem do patrimônio/XIRR, planejamento FIRE, estresse macro, correlação real, ciclo 52 semanas/prêmio de risco, radar de preço-teto, payback/YoC e exposição setorial) e **Diário de Bordo**. Suporta edição nativa de transações, taxas operacionais (`fee`), desdobramentos (`SPLIT`), grupamentos (`REVERSE_SPLIT`), bonificações (`BONUS`), conversões societárias atômicas (`CONVERSION_OUT` / `CONVERSION_IN` via `UnitOfWork`), importação em lote via CSV, importação via link restrito do Investidor10 (com pré-visualização) e exportação/restauração completa em `.zip`.
- **Mecanismo de Renda Fixa & Tesouro Direto:** Módulo isolado (`internal/fixedincome`) para acompanhamento de renda fixa (CDBs, LCI, LCA, Tesouro Direto) com evolução de juros compostos, `IndexRegistry` multi-provedor (`CDI`, `SELIC`, `IPCA`, `IFIX`, `IBOV`, `SP500`, `SP500TR`, `IDIV`, `USDBRL`) e calendário oficial de feriados da ANBIMA (`DU/252`). O `treasury_service.go` gerencia exclusivamente as aplicações e resgates do Tesouro Direto com controle de lotes FIFO (`treasury_depletions`), cálculo de IOF, IR regressivo e taxa B3, priorizando o **PU diário real de resgate** (`treasury_prices.redemption_price`, sincronizado do CSV oficial do Tesouro Transparente via `TreasuryPricesWorker`, com fallback para a curva da taxa contratada/SELIC), além de endpoints dedicados de exportação e importação em `.csv`.
- **Motor Financeiro e Precisão Matemática (`calculator`):** Domínio isolado (`internal/calculator`) que executa cálculos de preço médio, ajustes retroativos por splits/grupamentos/bonificações/conversões, TWRR, múltiplos fundamentalistas e comparações financeiras com tolerância a ponto flutuante (`FinancialEpsilon = 1e-6`).
- **Pipeline Centralizado de Proventos (`internal/dividend`):** Toda coleta, normalização, deduplicação, validação e resolução de proventos é centralizada no pacote `internal/dividend`. O `dividend.Gateway` orquestra rotas sequenciais de fallback entre **Investidor10** (fonte primária universal), **Fundamentus**, **B3** e **StockAnalysis**, aplicando o pipeline `Normalize -> Deduplicate -> Validate -> Resolve` com *fuzzy matching* de R$ 0,10 e *Skip Pattern* (`< 1e-6`) para evitar duplicatas e escritas desnecessárias no banco.
- **Filtros Inteligentes no Histórico de Operações (Smart Fallback):** O histórico de transações utiliza inicialização dinâmica de filtros: prioriza mês/ano atuais quando há movimentações e faz fallback gracioso para o ano corrente ou para a visão global ("Todos"), impedindo a exibição acidental de tabelas vazias.
- **Arquitetura Frontend Desacoplada:** Gerenciamento de estado global no frontend via `PortfolioContext` para eliminar *prop-drilling* em views e modais, aliado ao cliente HTTP `apiFetch` centralizado para controle padronizado de requisições e renovação transparente de sessão.
- **Múltiplas Watchlists:** Permite criar listas personalizadas para acompanhar diferentes estratégias de investimento (`internal/watchlist`).
- **Bot do Telegram Integrado:** Bot interativo bidirecional sob *Leader Election* no Redis (`StartWithLeaderElection`), com **14 comandos nativos** (além do `/start` usado no pareamento), lançamento rápido em linha única (`/operacao`) e assistente conversacional FSM de 5 etapas mantido no Redis. Também envia notificações automáticas de proventos pagos no dia (`"Caiu na conta!"`), alertas de preço e resumo diário de fechamento da **carteira padrão** (`DailyDigestWorker` às 19:00 BRT em dias úteis).
- **Scraping, Setores e Motores de Valuation (P/L, P/VP, Yield):** Cálculo dinâmico dos preços teto intrínsecos de Benjamin Graham e Décio Bazin. Indicadores fundamentais são obtidos via web scraping (Fundamentus para ativos da B3 e Finviz para o mercado global), enquanto a classificação setorial/segmento é resolvida em PT-BR (Investidor10 para FIIs — Tijolo/Papel/FoF — e Yahoo Finance Search para ações BR/US e BDRs, com fallback nos scrapers) e persistida em `asset.sector` com edição manual no painel admin. Os tickers são mantidos sem sufixo `.SA` no domínio e banco de dados; `.SA` é adicionado apenas internamente ao consultar o Yahoo Finance.
- **Livro de Registro de Transações Unificado (Ledger):** O módulo `internal/history` consolida operações de Renda Variável, Renda Fixa e Tesouro Direto em uma visão unificada, combinada no painel de Diário de Bordo com métricas de impacto diário de cada ativo.
- **Alertas de Preços Assíncronos:** Trabalhadores em segundo plano monitoram os preços dos ativos configurados pelos usuários a cada 1 minuto, disparando notificações imediatas via bot do Telegram quando os limites configurados são atingidos.
- **Segurança Robusta, RBAC e Hardening:** Autenticação baseada em cookies `HttpOnly` e `Secure` (`SameSite=Lax`) contendo JWTs de curta duração combinada com **Refresh Token Rotation (RTR)** atômico via Lua Script no Redis com *Grace Period* de 30s e detecção de *Replay Attack*. Inclui hashing Argon2id com semáforo de concorrência e mitigação contra *timing attacks*, invalidação imediata de credenciais pós-troca de senha/exclusão de conta, controle de acesso baseado em papéis (`USER` / `ADMIN` + `ADMIN_API_KEY`), *Rate Limiting* distribuído via Redis, `RequestSizeLimit` (1 MB JSON / 15 MB Multipart), `SecurityHeaders` e políticas estritas de CORS.
- **Documentação OpenAPI e Observabilidade Completa:** Swagger UI interativo exposto em `/api/v1/swagger` (`internal/docs`), além de integração com Prometheus, Grafana, Loki e Promtail para exportação de métricas e agregação centralizada de logs JSON (`slog`).

---

## 🛠️ Stack Tecnológica

### Backend (Golang 1.25)
- **Arquitetura de Domínio (DDD):** Separação clara de responsabilidades em pacotes isolados sob `backend/internal/`: `calculator` (motor matemático), `dividend` (gateway e pipeline de proventos), `portfolio` (carteiras, `dividend_service.go`, `performance_service.go`, `worker_dividend.go`), `fixedincome` (renda fixa e `treasury_service.go`), `market` (cotações, benchmarks e scraping de fundamentos), `history` (ledger unificado), `watchlist`, `auth`, `alert`, `telegram`, `websocket`, `worker`, `database` (`UnitOfWork`), `middleware`, `docs`, `httputils` e `config`.
- **Roteamento e HTTP:** `go-chi/chi/v5` com middlewares customizados de cabeçalhos defensivos, CORS, métricas Prometheus, limite de tamanho de requisição, autenticação JWT, RBAC administrativo e *rate limiting* via Redis.
- **Banco de Dados Relacional:** PostgreSQL 16 utilizando o pool de conexões do driver nativo `pgx/v5`.
- **Cache, Sessão e Locks Distribuídos:** Redis 7 através da biblioteca `go-redis/v9` (incluindo Lua Scripts para rotação de tokens, *rate limit* e *Leader Election* do bot do Telegram).
- **Segurança e Criptografia:** Hashing de senhas com **Argon2id** (concorrência limitada a 8 derivações simultâneas) em conformidade com recomendações do OWASP, JWTs assinados com HMAC-SHA256 (`iss`/`aud` validados) e Refresh Tokens opacos de 32 bytes.
- **Migrações:** `golang-migrate` (`migrate/migrate:v4.18.1`) para versionamento estrutural das 18 tabelas no PostgreSQL.
- **Provedores de Mercado e Dados:** Yahoo Finance API (cotações, autocomplete, histórico 10y, câmbio e índices), Investidor10 (proventos, segmento de FIIs e importação via link restrito), Fundamentus, API oficial da B3, Finviz, StockAnalysis, Banco Central do Brasil (BCB), BrasilAPI (feriados nacionais), Tesouro Transparente (CSV público de taxas e PUs diários do Tesouro Direto) e Brapi.
- **Otimização do `DividendWorker` (Skip Pattern):** O `DividendWorker` delega a conciliação para `dividend.Resolve` (`internal/dividend`): se valor bruto (`< 1e-6`), data de pagamento e tipo forem equivalentes ao registro existente no banco, o `UPDATE` é suprimido, evitando escritas desnecessárias no PostgreSQL.
- **Concorrência:** Uso de Goroutines e `sync.WaitGroup` para enriquecimento paralelo de carteiras, *auto-backfill* histórico assíncrono e execução coordenada de workers em background.

### Frontend (Next.js 14)
- **Framework:** React 18 escrito em TypeScript (App Router do Next.js 14).
- **Gerenciamento de Estado Global:** `PortfolioContext` e `AuthContext` centralizados para compartilhamento de estado e métodos entre abas e modais sem *prop drilling*.
- **Cliente HTTP e Sessão:** Wrapper `apiFetch` (`src/lib/api.ts`) com envio automático de credenciais e middleware Next.js utilizando **`jose`** para validação JWT na borda.
- **Arquitetura Modular de Componentes:** Páginas e views decompostas em subdiretórios especializados (`dashboard/`, `ui/`, `portfolio/analysis/`, `portfolio/daily-report/`, `portfolio/modals/`, `portfolio/transactions/`, `portfolio/treasury/`).
- **Estilização:** CSS nativo (Glassmorphism e suporte nativo a Tema Claro/Escuro via `ThemeProvider`).
- **Gráficos:** **Lightweight Charts** (TradingView) para a curva de evolução patrimonial e rentabilidade das carteiras (`PortfolioChart.tsx` em Renda Variável, Renda Fixa e Tesouro Direto) e **Recharts** para comparação com benchmarks, alocação estratégica em pizza, renda passiva e histórico mensal/anual de proventos.
- **Testes Unitários:** Vitest e React Testing Library.
- **Testes de Integração/E2E:** Playwright.

### Infraestrutura e DevOps
- **Orquestração:** Docker Compose (`docker-compose.yml` para desenvolvimento local com hot-reload, `docker-compose.prod.yml` com isolamento de portas, imagens multi-stage non-root e `docker-socket-proxy`, e `docker-compose.ghcr.yml` como override para imagens pré-compiladas do `ghcr.io`).
- **CI/CD & Auto-Deploy (Homelab):** GitHub Actions publica automaticamente `stock-pulse-backend` e `stock-pulse-frontend` no GitHub Container Registry (`ghcr.io`) após o CI na `master`; no homelab, um `systemd timer` executa `scripts/deploy-homelab.sh` (pull-based, com backup pré-migration e healthcheck).
- **Proxy Reverso:** Caddy 2 (compressão gzip/zstd, roteamento `/api/*` e frontend, cabeçalhos de segurança e bloqueio externo de `/metrics`).
- **Monitoramento:** Coleta de métricas e agregação de logs com Prometheus, Grafana, Loki e Promtail.

---

## 📡 Integração com Provedores de Dados

O sistema consulta APIs externas e realiza raspagem estruturada de dados (Web Scraping) para compor cotações, proventos, fundamentos e indexadores:

### 1. Yahoo Finance API (Cotações, Histórico, Setores e Câmbio)
- **Busca de Ativos e Setores:** `GET https://query1.finance.yahoo.com/v1/finance/search?q={query}` (autocomplete e fonte primária de `sector` para ações BR, ações US e BDRs).
- **Cotações e Histórico:** `GET https://query1.finance.yahoo.com/v8/finance/chart/{symbol}` (cotações intradiárias, série histórica de até `10y` para *backfill*, par cambial `BRL=X` para conversão histórica USD/BRL e índices `^GSPC` e fallback para `^BVSP`/`IFIX` — traduzido internamente para `IFIX.SA` no provedor Yahoo).

### 2. Investidor10 (Proventos, Segmento de FIIs e Importação de Carteira)
- **Histórico de Proventos (`internal/dividend`):** Fonte primária universal configurada no `dividend.Gateway` para ativos brasileiros (`STOCK_BR`, `FII`, `FIAGRO`, `ETF_BR`, `BDR`) e internacionais (`STOCK_US`, `ETF_US`), extraindo Data Com, Data de Pagamento, Valor Bruto e Tipo via `goquery`.
- **Tipo e Segmento de FIIs (`internal/market`):** Consulta `/fiis/{ticker}/` para extrair tipo real (**Tijolo / Papel / FII de Fundos / Híbrido**) e segmento (Logística, Shoppings, Lajes, Recebíveis, etc.).
- **Importação via Link Restrito (`internal/portfolio/investidor10_import.go`):** Consome os lançamentos públicos restritos (`/wallet/public/{id}/entries?h={hash}`), descobrindo dinamicamente os grupos disponíveis (`1..6`) e classificando cada item exclusivamente pelo campo `type_investment` (Renda Variável, Renda Fixa ou Tesouro Direto), sem persistir o link ou credenciais.

### 3. Fundamentus e B3 (Fundamentos B3 & Fallbacks de Proventos)
- **Fundamentos (`internal/market`):** Extração via regex (com decodificação ISO-8859-1 via `charmap.ISO8859_1`) de LPA, VPA, VP/Cota, Dividend Yield e fallback de `Setor` (ações) a partir de `/detalhes.php?papel={ticker}` no Fundamentus.
- **Fallbacks de Proventos (`internal/dividend`):**
  - **Fundamentus (1º Fallback BR):** Scraping HTML (com decodificação ISO-8859-1) em `proventos.php` e `fii_proventos.php`.
  - **B3 (2º Fallback BR):** API REST oficial da B3 (`GetListedCashDividends` / `GetListedFundDividends`) com payloads em Base64 e *rate limiting* interno (1 requisição a cada 2s).

### 4. Finviz e StockAnalysis (Mercado Internacional)
- **Fundamentos Globais (`internal/market`):** Scraping via regex em `https://finviz.com/quote.ashx?t={symbol}` para extrair EPS (ttm), Book/sh e Dividend %.
- **Fallback de Proventos US (`internal/dividend`):** Scraping via `goquery` em `stockanalysis.com/stocks/{ticker}/dividend/` e `/etf/{ticker}/dividend/` para `STOCK_US` e `ETF_US`. A Data Com (`CumDate`) é calculada recuando a `ExDivDate` para o dia útil imediatamente anterior (`PreviousBusinessDay`).

### 5. Banco Central (BCB), BrasilAPI (Feriados ANBIMA) e Brapi (Renda Fixa, Feriados e Índices)
- **BCB (`bcb_client.go` / `bcb_provider.go`):** Séries históricas oficiais de **CDI**, **SELIC** e **IPCA** para rentabilidade de renda fixa e comparação de benchmarks.
- **Brapi (`brapi_provider.go`):** Provedor primário de séries históricas dos benchmarks **IBOV** e **IFIX** (com fallback automático para Yahoo Finance).
- **BrasilAPI / Feriados (`anbima_client.go`):** O `AnbimaClient` consulta feriados nacionais via BrasilAPI (`https://brasilapi.com.br/api/feriados/v1/{year}`) e os persiste na tabela `anbima_holidays`, utilizada nos cálculos de dias úteis (`DU/252`) do Tesouro Direto e na supressão de resumos diários em feriados.

### 6. Tesouro Transparente (Taxas e Preços Unitários do Tesouro Direto)
- **CSV Oficial Público (`tesouro_client.go`):** Faz streaming de `precotaxatesourodireto.csv` (limite de 50 MB, timeout de 45s) para extrair `Taxa Compra Manha`, `PU Compra Manha` e `PU Venda Manha` de todos os tipos oficiais de títulos públicos (`Selic`, `Prefixado`, `IPCA+`, `Renda+`, `Educa+`, `IGPM+`, com ou sem juros semestrais).
- **Uso no Sistema:** Alimenta `treasury_prices` via `TreasuryPricesWorker` (com *Skip Pattern* quando os valores não mudam em `>= 0.0001`), preenche automaticamente `contracted_rate` durante a importação do Investidor10 e em backfill de registros zerados, e fornece o PU real de resgate (`redemption_price`) para posição e curva de performance do Tesouro Direto (com fallback para a curva teórica por `contracted_rate`/`SELIC`).

---

## 💱 Arquitetura Multimoeda, Taxas e Câmbio

Para suportar carteiras globais (por exemplo, carteira com moeda base `BRL` contendo ativos cotados em `USD`), o sistema aplica as seguintes regras de precificação e custo:

- **Custo da Transação (Moeda do Ativo):**
  - **Compras e Entradas (`BUY`, `CONVERSION_IN`, etc.):** $\text{TotalCost} = (\text{Quantidade} \times \text{Preço Unitário}) + \text{Taxa (Fee)}$
  - **Vendas e Saídas (`SELL`, `CONVERSION_OUT`):** $\text{TotalCost} = (\text{Quantidade} \times \text{Preço Unitário}) - \text{Taxa (Fee)}$
- **Taxa de Câmbio na Data da Operação (`ExchangeRate`):**
  - **Ativos na Mesma Moeda da Carteira:** A taxa de câmbio é travada em `1.0`.
  - **Ativos em Moeda Estrangeira:** Se o usuário não informar a taxa manualmente, o sistema recupera a cotação cambial histórica na data da transação (usando o par correspondente, ex: `USDBRL=X`, via consulta **LOCF** no banco e micro-backfill se necessário). O motor financeiro (`calculator.UpdatePositionOnTransaction`) converte o custo total da compra para a moeda base usando essa taxa histórica travada, protegendo o preço médio contra oscilações cambiais futuras.

---

## 📦 Especificação de Importação e Exportação CSV

### 1. Renda Variável (`transactions/bulk`)
Endpoint: `POST /api/v1/portfolios/{id}/transactions/bulk` (`multipart/form-data`, campo `file`).

- **Delimitador obrigatório:** ponto e vírgula (`;`).
- **Colunas:** 5 obrigatórias + 2 opcionais (se a primeira coluna do cabeçalho for `Date` ou `Data`, a linha é ignorada automaticamente):

  `Date;Ticker;Type;Quantity;UnitPrice;ExchangeRate;Fee`

| Coluna | Obrigatória | Descrição | Exemplo |
|---|---|---|---|
| `Date` | Sim | Data da operação em `YYYY-MM-DD` ou `DD/MM/YYYY` | `2025-01-15` |
| `Ticker` | Sim | Código de negociação do ativo | `PETR4` ou `AAPL` |
| `Type` | Sim | `BUY`, `SELL`, `BONUS`, `SPLIT`, `REVERSE_SPLIT`, `CONVERSION_IN`, `CONVERSION_OUT` | `BUY` |
| `Quantity` | Sim | Quantidade negociada ou fator do evento (`> 0`) | `100` |
| `UnitPrice` | Sim | Preço unitário na moeda do ativo (`> 0` para `BUY`, `SELL`, `CONVERSION_IN`; aceita `0` nos demais) | `35.00` |
| `ExchangeRate` | Não | Taxa de câmbio opcional; se omitida, usa a cotação histórica via LOCF | `5.00` |
| `Fee` | Não | Taxa/corretagem da operação (`>= 0`) | `4.50` |

### 2. Renda Fixa (`fixed-income/bulk`)
Endpoint: `POST /api/v1/portfolios/{portfolioID}/fixed-income/bulk` (`multipart/form-data`, campo `file`).

- **Delimitador:** ponto e vírgula (`;`) ou vírgula (`,`) com fallback automático.
- **Formatos aceitos** (cabeçalho iniciado por `Date`/`Data` ignorado automaticamente):
  - **7 colunas (legado):** `Date;AssetName;Type;Value;Indexer;Rate;MaturityDate`
  - **9 colunas (lossless do backup):** `Date;Institution;AssetType;DebtType;Type;Value;Indexer;Rate;MaturityDate`

### 3. Backup Completo e Restauração da Carteira (`.zip`)
- **Exportação:** `GET /api/v1/portfolios/{id}/export` — gera `stock-pulse-backup-{nome-da-carteira}.zip` contendo **três CSVs** delimitados por `;`:
  - `renda_variavel.csv` (`Date;Ticker;Type;Quantity;UnitPrice;ExchangeRate;Fee`)
  - `renda_fixa.csv` (`Date;Institution;AssetType;DebtType;Type;Value;Indexer;Rate;MaturityDate` — formato lossless de 9 colunas)
  - `tesouro_direto.csv` (`Date;Ticker;Type;Quantity;UnitPrice;ContractedRate;TreasuryType;MaturityDate;HasCoupons`)
- **Restauração:** `POST /api/v1/portfolios/{id}/import` (`multipart/form-data`, campo `file`, máx. 15 MB) — aceita o `.zip` e restaura `renda_variavel.csv`, `renda_fixa.csv` e/ou `tesouro_direto.csv`, retornando `PortfolioRestoreResult` (`rv`, `fi`, `treasury`).

### 4. Tesouro Direto (`treasury/bulk` e `treasury/export`)
A aba **Tesouro Direto** permite exportar e importar integralmente o histórico de aplicações e resgates via endpoints dedicados no backend:

- **Exportação:** `GET /api/v1/portfolios/{portfolioID}/treasury/export` — gera `tesouro-direto-{portfolioID}.csv` delimitado por `;`.
- **Importação em Lote:** `POST /api/v1/portfolios/{portfolioID}/treasury/bulk` — aceita arquivos delimitados por `;` ou `,` (fallback automático quando o arquivo usa vírgula).
- **Operação Individual:** `GET /api/v1/portfolios/{portfolioID}/treasury/transactions` e `POST /api/v1/portfolios/{portfolioID}/treasury/transactions`.

#### Ordem e Formato das Colunas

`Date;Ticker;Type;Quantity;UnitPrice;ContractedRate;TreasuryType;MaturityDate;HasCoupons`

| Coluna | Obrigatória na Importação | Tipo | Descrição | Exemplo |
|---|---|---|---|---|
| `Date` | Sim | date | Data da operação (`YYYY-MM-DD` ou `DD/MM/YYYY`) | `2024-01-15` |
| `Ticker` | Sim | string | Nome do título no Tesouro Nacional | `TESOURO SELIC 2027` |
| `Type` | Sim | string | `SUBSCRIPTION` (aceita `APLICACAO`, `COMPRA`, `BUY`) ou `REDEMPTION` (aceita `RESGATE`, `VENDA`, `SELL`) | `SUBSCRIPTION` |
| `Quantity` | Sim | float | Quantidade de frações negociadas (`> 1e-6`) | `1.0` |
| `UnitPrice` | Sim | float | Preço unitário na data da operação (`> 1e-6`) | `15000.00` |
| `ContractedRate` | Não | float | Taxa contratada (% a.a.). Padrão `0` se omitida | `0.10` |
| `TreasuryType` | Não | string | `SELIC`, `PREFIXADO` ou `IPCA+` (inferido do `Ticker` se omitido) | `SELIC` |
| `MaturityDate` | Não | date | Data de vencimento `YYYY-MM-DD` ou `DD/MM/YYYY` (inferida do ano no `Ticker` ou +2 anos se omitida) | `2027-03-01` |
| `HasCoupons` | Não | boolean | Se paga cupons semestrais (`true`/`sim`/`s`/`1`; inferido se omitido) | `false` |

### 5. Importação via Link Restrito do Investidor10
- **Pré-visualização:** `POST /api/v1/portfolios/{id}/import/investidor10/preview`
- **Execução:** `POST /api/v1/portfolios/{id}/import/investidor10`
- **Payload JSON:** `{ "url": "https://investidor10.com.br/wallet/public/123456/entries?h=...", "use_adjusted": false }` (nenhuma credencial ou link é persistido).
- **Comportamento:**
  - Percorre dinamicamente os grupos de lançamentos (`1..6`) e classifica cada registro exclusivamente pelo campo `type_investment` (**Renda Variável**, **Renda Fixa** e **Tesouro Direto**).
  - Interpreta eventos explícitos de `Desdobramento`/`Grupamento` (`SPLIT`/`REVERSE_SPLIT`) e, quando ausentes, reconstrói via Yahoo Finance (`events=splits`) com aviso explícito (`warnings`).
  - Faz fallback local controlado quando o Yahoo Finance retorna HTTP 404 para ativos deslistados/renomeados (1 aviso por ticker, sem backfill repetido).
  - Enriquece automaticamente a taxa contratada (`contracted_rate`) dos títulos do Tesouro Direto com o CSV oficial do Tesouro Transparente e dispara sincronização de PUs em background após a importação.
  - O resultado da pré-visualização retorna contagens separadas (`rv_new_count`, `fi_new_count`, `treasury_new_count`, `skipped_count`, `error_count`), além de `warnings`, `errors` e `sample`.

---

## 📊 Arquitetura Global e Modelagem de Dados

### 1. Diagrama de Blocos de Alto Nível
Ilustra a orquestração do Docker Compose, proxy reverso Caddy, camada de persistência, observabilidade e integrações externas:

```mermaid
graph TD
    Client["Navegador do Usuário"] -->|"HTTPS / WSS"| Caddy["Proxy Reverso Caddy"]
    Caddy -->|"/api/* (REST + WS)"| GoAPI["Backend API em Go"]
    Caddy -->|"/"| NextJS["Frontend Next.js"]
    
    subgraph "Camada de Dados"
        GoAPI -->|"Leitura/Escrita"| PG[("PostgreSQL 16")]
        GoAPI -->|"Sessão, Cache e Locks"| Redis[("Redis 7")]
    end

    subgraph "Observabilidade"
        Prometheus["Prometheus"] -->|"Scrape /metrics"| GoAPI
        Promtail["Promtail"] -->|"Logs Docker"| Loki["Loki"]
        Grafana["Grafana"] -->|"Métricas e Logs"| Prometheus
        Grafana -->|"Agregação de Logs"| Loki
    end
    
    subgraph "Integrações Externas"
        GoAPI -->|"Cotações, Histórico, Setores e Câmbio"| Yahoo["Yahoo Finance API"]
        GoAPI -->|"Proventos, Setor FII e Importação"| Investidor10["Investidor10"]
        GoAPI -->|"Fundamentos e Proventos BR"| Fundamentus["Fundamentus Scraper"]
        GoAPI -->|"Proventos Oficiais BR"| B3["B3 API"]
        GoAPI -->|"Fundamentos Globais"| Finviz["Finviz Scraper"]
        GoAPI -->|"Proventos US (Fallback)"| StockAnalysis["StockAnalysis Scraper"]
        GoAPI -->|"Taxas, Feriados e Índices"| RFExt["BCB / BrasilAPI / Brapi"]
        GoAPI -->|"PU e Taxas Tesouro"| Tesouro["Tesouro Transparente CSV"]
        GoAPI -->|"Bot, Alertas e Digest"| Telegram["Telegram Bot API"]
    end
```

### 2. Modelo de Banco de Dados (PostgreSQL Schema)
A plataforma gerencia a persistência relacional através de **18 tabelas** versionadas em `backend/migrations/`:

1. **`"user"`**
   - **Propósito:** Armazena as contas e papéis de acesso dos usuários cadastrados.
   - **Colunas Principais:** `id` (UUID, PK), `email` (VARCHAR, UNIQUE), `password_hash` (VARCHAR, Argon2id), `name` (VARCHAR), `role` (VARCHAR(20), `'USER'` ou `'ADMIN'`, padrão `'USER'`), `created_at`, `updated_at`.
2. **`portfolio`**
   - **Propósito:** Agrupa ativos e transações sob uma carteira pertencente a um usuário.
   - **Colunas Principais:** `id` (UUID, PK), `user_id` (UUID, FK -> `"user"`), `name` (VARCHAR), `base_currency` (VARCHAR, ex: `'BRL'`, `'USD'`), `is_default` (BOOLEAN), `created_at`.
   - **Constraints:** `UNIQUE (user_id, name)` e índice único parcial `UNIQUE (user_id) WHERE is_default = true`.
3. **`asset`**
   - **Propósito:** Cadastro global de ativos e instrumentos de mercado (ações, FIIs, ETFs, BDRs, criptomoedas, pares cambiais, títulos do Tesouro).
   - **Colunas Principais:** `id` (UUID, PK), `ticker` (VARCHAR, UNIQUE), `name` (VARCHAR), `asset_type` (VARCHAR, ex: `'STOCK_BR'`, `'FII'`, `'CURRENCY'`), `sector` (VARCHAR(120), setor/segmento econômico normalizado), `currency` (VARCHAR), `is_active` (BOOLEAN), `created_at`, `updated_at`.
4. **`asset_daily_price`**
   - **Propósito:** Série temporal histórica dos preços diários de fechamento dos ativos.
   - **Colunas Principais:** `id` (UUID, PK), `asset_id` (UUID, FK -> `asset`), `price_date` (DATE), `close_price` (DECIMAL(15,6)), `created_at`.
   - **Constraint:** `UNIQUE (asset_id, price_date)`.
5. **`asset_event`**
   - **Propósito:** Registra proventos (dividendos, JCP, rendimentos, amortizações) e eventos associados aos ativos.
   - **Colunas Principais:** `id` (UUID, PK), `asset_id` (UUID, FK -> `asset`), `type` (VARCHAR), `gross_amount` (DECIMAL(15,6)), `net_amount` (DECIMAL(15,6)), `split_factor` (DECIMAL(10,4)), `cum_date` (DATE — Data Com), `payment_date` (DATE), `created_at`, `updated_at`.
   - **Constraint:** `UNIQUE (asset_id, cum_date, type, gross_amount)` (`asset_event_unique_key`).
6. **`transaction`**
   - **Propósito:** Livro-razão de transações executadas em ativos de renda variável pertencentes a uma carteira.
   - **Colunas Principais:** `id` (UUID, PK), `portfolio_id` (UUID, FK -> `portfolio`), `asset_id` (UUID, FK -> `asset`), `type` (VARCHAR), `quantity` (DECIMAL(18,8)), `unit_price` (DECIMAL(15,6)), `total_cost` (DECIMAL(18,6)), `fee` (DECIMAL(15,6)), `exchange_rate` (DECIMAL(10,4)), `executed_at` (DATE), `created_at`.
7. **`watchlist`**
   - **Propósito:** Define listas de monitoramento personalizadas criadas pelos usuários.
   - **Colunas Principais:** `id` (UUID, PK), `user_id` (UUID, FK -> `"user"`), `name` (VARCHAR), `created_at`.
   - **Constraint:** `UNIQUE (user_id, name)`.
8. **`watchlist_item`**
   - **Propósito:** Relação muitos-para-muitos conectando ativos cadastrados a watchlists.
   - **Colunas Principais:** `id` (UUID, PK), `watchlist_id` (UUID, FK -> `watchlist`), `asset_id` (UUID, FK -> `asset`), `added_at`.
   - **Constraint:** `UNIQUE (watchlist_id, asset_id)`.
9. **`alert`**
   - **Propósito:** Registra limites de alertas de preço monitorados pelo `AlertWorker`.
   - **Colunas Principais:** `id` (UUID, PK), `user_id` (UUID, FK -> `"user"`), `asset_id` (UUID, FK -> `asset`), `target_price` (DECIMAL(15,6)), `condition` (VARCHAR, `'ABOVE'` / `'BELOW'`), `status` (VARCHAR, `'ACTIVE'` / `'TRIGGERED'`), `triggered_at` (TIMESTAMPTZ), `created_at`.
10. **`user_telegram_link`**
    - **Propósito:** Mapeamento seguro entre a conta do usuário e seu `chat_id` no Telegram.
    - **Colunas Principais:** `user_id` (UUID, PK, FK -> `"user"`), `telegram_chat_id` (BIGINT, UNIQUE), `created_at`.
11. **`fixed_income_assets`**
    - **Propósito:** Cadastro de títulos privados de renda fixa do portfólio (CDB, LCI, LCA, etc.).
    - **Colunas Principais:** `id` (UUID, PK), `portfolio_id` (UUID, FK -> `portfolio`), `institution` (VARCHAR), `type` (VARCHAR), `debt_type` (VARCHAR), `indexer` (VARCHAR, ex: `'CDI'`, `'SELIC'`, `'PRE'`), `rate` (NUMERIC(10,4)), `maturity_date` (DATE), `created_at`, `updated_at`.
12. **`fixed_income_transactions`**
    - **Propósito:** Histórico de aplicações e resgates associadas aos contratos de renda fixa.
    - **Colunas Principais:** `id` (UUID, PK), `asset_id` (UUID, FK -> `fixed_income_assets`), `type` (VARCHAR), `amount` (NUMERIC(15,4)), `date` (DATE), `created_at`.
13. **`index_rates`**
    - **Propósito:** Série temporal de taxas/cotações diárias de indexadores e benchmarks (`CDI`, `SELIC`, `IPCA`, `IFIX`, `IBOV`, `SP500`, `SP500TR`, `IDIV`, `USDBRL`).
    - **Colunas Principais:** `indexer` (VARCHAR), `date` (DATE), `rate` (NUMERIC(15,8)).
    - **Chave Primária:** `PRIMARY KEY (indexer, date)`.
14. **`anbima_holidays`**
    - **Propósito:** Feriados financeiros nacionais publicados pela ANBIMA para contagem de dias úteis (`DU/252`) e supressão de digest em feriados.
    - **Colunas Principais:** `holiday_date` (DATE, PK), `description` (VARCHAR), `created_at`.
15. **`treasury_assets`**
    - **Propósito:** Especialização de títulos públicos do Tesouro Direto (Class Table Inheritance sobre `asset`).
    - **Colunas Principais:** `id` (UUID, PK, FK -> `asset`), `treasury_type` (VARCHAR: `'SELIC'`, `'PREFIXADO'`, `'IPCA+'`), `maturity_date` (DATE), `has_coupons` (BOOLEAN), `created_at`, `updated_at`.
16. **`treasury_transactions`**
    - **Propósito:** Registro lote-a-lote de aplicações (`SUBSCRIPTION`) e resgates (`REDEMPTION`) do Tesouro Direto com controle de saldo restante para FIFO e tributos realizados.
    - **Colunas Principais:** `id` (UUID, PK), `portfolio_id` (UUID, FK -> `portfolio`), `asset_id` (UUID, FK -> `treasury_assets`), `type` (VARCHAR), `quantity` (NUMERIC(18,8)), `unit_price` (NUMERIC(15,6)), `contracted_rate` (NUMERIC(10,4)), `remaining_quantity` (NUMERIC(18,8)), `transaction_date` (DATE), `gross_amount`, `iof_tax`, `ir_tax`, `b3_fee`, `net_amount` (NUMERIC(15,2)), `created_at`, `updated_at`.
17. **`treasury_prices`**
    - **Propósito:** Série histórica diária de preços de venda, resgate, taxa e curva teórica de títulos do Tesouro Direto.
    - **Colunas Principais:** `id` (UUID, PK), `asset_id` (UUID, FK -> `treasury_assets`), `price_date` (DATE), `yield_rate` (NUMERIC(10,4)), `selling_price` (NUMERIC(15,6)), `redemption_price` (NUMERIC(15,6)), `theoretical_price` (NUMERIC(15,6)), `created_at`.
    - **Constraint:** `UNIQUE (asset_id, price_date)`.
18. **`treasury_depletions`**
    - **Propósito:** Tabela associativa que vincula cada resgate aos lotes de aplicação consumidos segundo ordem FIFO.
    - **Colunas Principais:** `id` (UUID, PK), `subscription_transaction_id` (UUID, FK -> `treasury_transactions`), `redemption_transaction_id` (UUID, FK -> `treasury_transactions`), `quantity` (NUMERIC(18,8)), `created_at`.

### 3. Registro de Chaves do Redis (Redis Key Registry)
A camada de cache, sessão, rate limiting e coordenação distribuída utiliza as seguintes chaves no Redis 7:

- **Autenticação, Sessão e Rate Limiting:**
  - **`refresh_token:<token>`** (`String` | TTL padrão: **12h**, `JWT_REFRESH_TOKEN_TTL`): Armazena o `user_id` vinculado ao Refresh Token ativo. Consumido e rotacionado atomicamente em `POST /api/v1/auth/refresh`.
  - **`rotated_token:<token>`** (`Hash` | TTL: `JWT_REFRESH_TOKEN_TTL`): Guarda `user_id`, `new_token` e `rotated_at` para permitir reuso idempotente dentro do **Grace Period** padrão de **30 segundos** (`JWT_REFRESH_GRACE_PERIOD`) e identificar *Replay Attacks* após essa janela. (`used_refresh_token:<token>` permanece suportada como fallback legado no Lua Script).
  - **`user_active_tokens:<userID>`** (`Set` | TTL: `JWT_REFRESH_TOKEN_TTL`): Conjunto dos Refresh Tokens ativos do usuário para revogação em massa em casos de *Replay Attack*, troca de senha ou exclusão de conta.
  - **`pwd_changed_at:<userID>`** e **`revoked_user:<userID>`** (`String` | TTL padrão: **15m**, `JWT_ACCESS_TOKEN_TTL`): Invalidação imediata de Access Tokens JWT já emitidos após troca de senha ou exclusão da conta.
  - **`rate_limit:*`** (`String` | TTL por janela): Contadores distribuídos por IP (`rate_limit:auth:login:*`, `rate_limit:auth:register:*`, `rate_limit:auth:refresh:*`, `rate_limit:telegram:link:*`), por usuário autenticado (`rate_limit:market:invalidate:*`) e por hash SHA-256 do e-mail (`rate_limit:auth:login:email:*`).
- **Mercado, Câmbio e Fundamentos:**
  - **`quote:<symbol>`** (`String` | TTL padrão: **5m**, `REDIS_TTL_QUOTES`): Cache JSON de cotações em tempo real do Yahoo Finance.
  - **`benchmarks:summary:v1`** (`String` | TTL: `REDIS_TTL_QUOTES`): Cache consolidado dos benchmarks (`^BVSP`, `^GSPC`, `BRL=X`, `IFIX`).
  - **`dividends:v2:<symbol>`** (`String` | TTL padrão: **1h**, `REDIS_TTL_DIVIDENDS`): Cache com os eventos de proventos processados pelo pipeline de `internal/dividend`.
  - **`fx:BRL=X:10y`** (`String` | TTL padrão: **1h**, `REDIS_TTL_EXCHANGE_RATES`): Mapa de taxas de câmbio históricas de 10 anos do par USD/BRL.
  - **`fundamentals:v3:<symbol>`** (`String` | TTL padrão: **1h**, `REDIS_TTL_FUNDAMENTALS`): Cache de indicadores fundamentais (EPS, BookValue, DividendYield, GrahamValue, BazinValue e `sector` normalizado).
  - **`history:v1:<symbol>:<range>`** (`String` | TTL fixo: **15m**): Cache da série histórica diária de cotações exibida na página de detalhe do ativo.
  - **`sector:miss:v1:<symbol>`** (`String` | TTL fixo: **6h**): Cache negativo indicando que nenhuma fonte retornou setor para o ativo, evitando consultas externas repetidas.
  - **`macro:assumptions:v1:<date>`** (`String` | TTL fixo: **24h**): Cache das premissas macro históricas (médias 5a/10a) usadas nas projeções da carteira.
- **Telegram e Workers:**
  - **`telegram_link:<token>`** (`String` | TTL: **10 minutos**): Token hexadecimal de uso único (`GetDel`) para vinculação segura do chat do Telegram à conta web.
  - **`telegram_active_portfolio:<chatID>`** (`String` | TTL: **365 dias**): UUID da carteira selecionada como ativa no bot do Telegram.
  - **`telegram_state:<chatID>`** (`String` | TTL: **1 hora**): Estado JSON da FSM conversacional (lançamento de operação ou criação de alerta).
  - **`lock:telegram_bot_poller`** (`String` | TTL: **30 segundos**, renovado a cada 10s): Lock de *Leader Election* garantindo apenas uma instância ativa fazendo *long polling* no Telegram.
  - **`notified_dividend:*`** e **`daily_digest_sent:*`** (`String` | TTL: **48 horas**): Chaves de deduplicação impedindo notificações duplicadas de proventos pagos e resumos diários no mesmo dia.

---

## 🔍 Detalhamento de Módulos Core

### 1. Autenticação, Segurança e RBAC (Auth)
A autenticação do stock-pulse é baseada em cookies seguros combinados com controle de rotação e revogação no Redis:
- **Hashing e Proteção contra Timing Attacks:** Senhas são derivadas com **Argon2id** (`m=64MB, t=1, p=4`), limitadas por um semáforo de no máximo **8 hashes simultâneos** (`argon2Semaphore`) para evitar exaustão de memória. Quando um e-mail não existe no login, o serviço compara contra um `dummyPasswordHash` Argon2id válido para equalizar o tempo de resposta.
- **Estrutura de Tokens:**
  - `AccessToken`: JWT (`HS256`, `iss="stock-pulse-api"`, `aud="stock-pulse-client"`) contendo `user_id`, `email` e `role`, com expiração padrão de **15 minutos** (`JWT_ACCESS_TOKEN_TTL`), enviado em cookie `HttpOnly`, `Secure` (fora de `development`) e `SameSite=Lax`.
  - `RefreshToken`: Token opaco aleatório de 32 bytes armazenado no Redis (`refresh_token:<token>`, padrão **12 horas**, `JWT_REFRESH_TOKEN_TTL`) e rastreado em `user_active_tokens:<userID>`.
- **Refresh Token Rotation (RTR) Atômico com Grace Period:**
  - A renovação em `POST /api/v1/auth/refresh` executa o Lua Script `rotateRefreshTokenScript` atomicamente no Redis.
  - O token consumido gera um novo `refresh_token` e grava metadados em `rotated_token:<oldToken>`. Caso abas paralelas no navegador reenviem o token antigo dentro da janela de tolerância de **30 segundos** (`JWT_REFRESH_GRACE_PERIOD`), o servidor retorna idempotentemente o `new_token` já emitido (`GRACE_PERIOD`).
  - Se um token rotacionado for reapresentado **após** o Grace Period (tentativa de *Replay Attack*), o script revoga imediatamente **todas as sessões ativas do usuário** (`user_active_tokens:<userID>`), limpa os cookies e retorna `401 Unauthorized`.
- **RBAC e Gestão de Conta:** Suporta papéis `USER` e `ADMIN` (o primeiro usuário cadastrado recebe `ADMIN` pela migração `000014`, ou via variável `ADMIN_EMAIL`), além de chave de serviço `ADMIN_API_KEY` (`X-Admin-Key`).
- **Rate Limiting e Hardening HTTP:** Limitadores por IP no Redis para registro (5/min), login (10/min + bloqueio por hash de e-mail após 5 falhas em 15m), refresh (30/min) e link do Telegram (10/min), além de `RequestSizeLimit` (1 MB JSON / 15 MB Multipart) e `SecurityHeaders`.

#### Endpoints de API:
- `POST /api/v1/auth/register` — Criação de conta de usuário.
- `POST /api/v1/auth/login` — Autenticação e injeção dos cookies de sessão.
- `POST /api/v1/auth/logout` — Revogação do refresh token e limpeza de cookies.
- `POST /api/v1/auth/refresh` — Renovação da sessão com RTR atômico e Grace Period.
- `GET /api/v1/auth/me` — Dados do usuário autenticado.
- `PUT /api/v1/user/profile` — Atualização de nome e e-mail do usuário.
- `PUT /api/v1/user/password` — Troca de senha com revogação de todas as sessões e access tokens (`pwd_changed_at`).
- `DELETE /api/v1/user/` — Exclusão da conta mediante confirmação da senha atual (`revoked_user`).
- `GET /api/v1/admin/users` e `PATCH /api/v1/admin/users/{id}/role` — Listagem e gestão de papéis (`RequireAdmin`).

#### Componentes de Código (Go):
- **Handlers:** `auth.Handler.Register`, `Login`, `Logout`, `Refresh`, `Me`, `UpdateProfile`, `UpdatePassword`, `DeleteUser`, `ListUsersAdmin`, `UpdateUserRoleAdmin`.
- **Services:** `auth.Service.Register`, `Login`, `RotateRefreshToken`, `RevokeRefreshToken`, `RevokeAllUserSessions`, `ValidateRefreshToken`, `GenerateAccessToken`, `UpdateProfile`, `UpdatePassword`, `DeleteUser`, `UpdateUserRole`.
- **Middlewares:** `middleware.AuthRequired`, `middleware.RequireAdmin`, `middleware.RateLimit*`, `middleware.RequestSizeLimit`, `middleware.SecurityHeaders`, `middleware.CORS`.

```mermaid
sequenceDiagram
    autonumber
    participant Cliente as "Navegador do Usuário"
    participant Handler as "auth.Handler"
    participant Service as "auth.Service"
    participant Repo as "auth.Repository"
    participant DB as "PostgreSQL (user)"
    participant Redis as "Redis (refresh/rotated/active)"

    Note over Cliente, DB: "Fluxo de Registro (POST /api/v1/auth/register)"
    Cliente->>Handler: Envia JSON (Nome, Email, Senha)
    Handler->>Service: Register(ctx, name, email, password)
    Service->>Repo: GetUserByEmail(ctx, email)
    Repo->>DB: SELECT FROM "user" WHERE email = $1
    DB-->>Repo: Não encontrado
    Note over Service: Hashing Argon2id (semáforo máx. 8)
    Service->>Repo: CreateUser(ctx, name, email, hash)
    Repo->>DB: INSERT INTO "user"
    DB-->>Repo: Usuário criado
    opt "email == ADMIN_EMAIL"
        Service->>Repo: UpdateUserRole(ctx, user.ID, "ADMIN")
    end
    Service-->>Handler: Usuário
    Handler-->>Cliente: Status 201 Created

    Note over Cliente, Redis: "Fluxo de Login (POST /api/v1/auth/login)"
    Cliente->>Handler: Envia JSON (Email, Senha)
    Handler->>Service: Login(ctx, email, password)
    Service->>Redis: loginEmailRateLimitScript (rate_limit:auth:login:email:<sha256>, máx. 5/15m)
    Service->>Repo: GetUserByEmail(ctx, email)
    Repo->>DB: SELECT FROM "user" WHERE email = $1
    DB-->>Repo: Usuário com PasswordHash
    Note over Service: Validação Argon2id (ou dummy hash se inexistente)
    Service->>Redis: DEL rate_limit:auth:login:email:<sha256>
    Service->>Service: GenerateAccessToken (JWT 15m) + GenerateRefreshToken (32 bytes)
    Service->>Redis: SET refresh_token:<token> (12h) + SADD user_active_tokens:<userID>
    Service-->>Handler: user, accessToken, refreshToken
    Handler-->>Cliente: Cookies HttpOnly + Status 200 OK

    Note over Cliente, Redis: "Fluxo de Refresh com RTR e Grace Period (POST /api/v1/auth/refresh)"
    Cliente->>Handler: Envia cookie refresh_token
    Handler->>Service: RotateRefreshToken(ctx, oldToken)
    Note over Service, Redis: Lua Script atômico (rotateRefreshTokenScript)
    alt "Token em rotated_token:<oldToken> dentro do Grace Period (30s)"
        Redis-->>Service: GRACE_PERIOD + userID + existingNewToken
        Service-->>Handler: userID, existingNewToken
        Handler->>Service: GetUserByID + GenerateAccessToken(user)
        Handler-->>Cliente: Atualiza cookies HttpOnly + Status 200 OK
    else "Token em rotated_token fora do Grace Period (Replay Attack)"
        Redis->>Redis: SMEMBERS + DEL user_active_tokens:<userID> e refresh_token:*
        Redis-->>Service: REPLAY_ATTACK
        Service-->>Handler: Erro de reutilização de token
        Handler-->>Cliente: Limpa cookies + Status 401 Unauthorized
    else "Token ativo válido"
        Redis->>Redis: DEL refresh_token:<oldToken> + SET refresh_token:<newToken> + HSET rotated_token:<oldToken>
        Redis-->>Service: ROTATED + userID + newRefreshToken
        Handler->>Service: GetUserByID + GenerateAccessToken(user)
        Handler-->>Cliente: Injeta novos cookies HttpOnly + Status 200 OK
    end
```

---

### 2. Inserção de Transações, Conversões e Auto-Cura (Transactions, Bulk Import & Backfill)
O gerenciamento do histórico de transações atua ativamente para garantir consistência cambial, saldo de custódia e séries históricas:
- **Inserção Individual e Edição:** `POST /api/v1/portfolios/{id}/transactions` e `PUT /api/v1/portfolios/{id}/transactions/{txId}` validam propriedade da carteira (anti-IDOR), saldo disponível para vendas/saídas (`validateSellQuantity`), calculam o `TotalCost` considerando taxas (`fee`) e resolvem o câmbio histórico automático.
- **Conversões Societárias Atômicas:** `POST /api/v1/portfolios/{id}/conversions` (`portfolio.Service.ConvertAsset`) registra atomicamente via `UnitOfWork` uma saída (`CONVERSION_OUT`) do ativo de origem e uma entrada (`CONVERSION_IN`) no ativo de destino, disparando o *backfill* histórico do ativo destino.
- **Importação em Massa via CSV:** `POST /api/v1/portfolios/{id}/transactions/bulk` (`portfolio.Service.BulkAddTransactions`) lê arquivos delimitados por `;` linha a linha e chama `s.AddTransaction` individualmente, retornando `BulkImportResult` (`Success`, `Skipped`, `Errors`).
- **Conversão de Câmbio LOCF (Last Observation Carried Forward):** Para ativos em moeda diferente da base da carteira, consulta no PostgreSQL a cotação cambial da data da operação ou a imediatamente anterior disponível:
  ```sql
  SELECT p.close_price 
  FROM asset_daily_price p 
  JOIN asset a ON p.asset_id = a.id 
  WHERE a.ticker = $1 AND p.price_date <= $2 
  ORDER BY p.price_date DESC LIMIT 1
  ```
- **Processo de Auto-Cura (Auto-Healing):**
  - **Micro-Backfills Síncronos (`BackfillGap`):** Se a taxa cambial estiver ausente localmente durante uma transação, a API executa `BackfillGap` sincronamente para o par cambial (ex: `USDBRL=X`) buscando cotações faltantes no Yahoo Finance.
  - **Preenchimento Histórico Assíncrono (`BackfillHistoricalPrices` / `BackfillGap`):** Em background (goroutine com timeout de **3 minutos**), verifica se há histórico recente nos últimos 7 dias ou se a transação é anterior à data local mais antiga (`GetOldestPriceDate`), preenchendo até **10 anos** (`range=10y`) de histórico de fechamento (e de `USDBRL=X` para ativos USD em carteiras BRL).

#### Endpoints de API:
- `GET /api/v1/portfolios` e `POST /api/v1/portfolios` — Lista e cria carteiras.
- `GET /api/v1/portfolios/{id}`, `PUT /api/v1/portfolios/{id}/default`, `DELETE /api/v1/portfolios/{id}` — Detalhes, definição de carteira padrão e remoção.
- `GET /api/v1/portfolios/{id}/transactions`, `POST /api/v1/portfolios/{id}/transactions`, `PUT /api/v1/portfolios/{id}/transactions/{txId}`, `DELETE /api/v1/portfolios/{id}/transactions/{txId}` — CRUD de transações de renda variável.
- `POST /api/v1/portfolios/{id}/conversions` — Conversão/incorporação societária atômica entre ativos.
- `POST /api/v1/portfolios/{id}/transactions/bulk` — Importação em lote via CSV (`;`).
- `GET /api/v1/portfolios/{id}/performance`, `GET /api/v1/portfolios/{id}/dividends`, `GET /api/v1/portfolios/{id}/projection-assumptions`, `GET /api/v1/portfolios/{id}/market-insights`, `GET /api/v1/portfolios/{id}/export`, `POST /api/v1/portfolios/{id}/import` — Rentabilidade com benchmarks, proventos calculados, premissas macro históricas (5a/10a), faixa de 52 semanas/correlação e exportação/restauração `.zip`.
- `POST /api/v1/portfolios/{id}/import/investidor10/preview` e `POST /api/v1/portfolios/{id}/import/investidor10` — Pré-visualização e importação de Renda Variável, Renda Fixa e Tesouro Direto via link restrito do Investidor10.
- `GET /api/v1/portfolios/{portfolioID}/fixed-income/{positions|performance|monthly-yields}`, `POST /api/v1/portfolios/{portfolioID}/fixed-income/{assets|bulk}`, `DELETE /api/v1/portfolios/{portfolioID}/fixed-income/assets/{assetID}`, `POST /api/v1/portfolios/{portfolioID}/fixed-income/assets/{assetID}/transactions`, `PUT`/`DELETE /api/v1/portfolios/{portfolioID}/fixed-income/transactions/{txID}` — Gestão de Renda Fixa privada.
- `GET /api/v1/portfolios/{portfolioID}/treasury/{positions|transactions|performance|monthly-yields|export}`, `POST /api/v1/portfolios/{portfolioID}/treasury/{transactions|bulk}`, `PUT`/`DELETE /api/v1/portfolios/{portfolioID}/treasury/transactions/{txID}` — Gestão completa do Tesouro Direto (FIFO).
- `GET /api/v1/portfolios/{portfolioID}/history/` — Ledger unificado (`internal/history`: Renda Variável, Renda Fixa e Tesouro Direto).
- `GET /api/v1/assets/search`, `GET /api/v1/assets/{ticker}`, `GET /api/v1/assets/{ticker}/dividends`, `GET /api/v1/assets/{ticker}/custody`, `GET /api/v1/quotes/{ticker}`, `GET /api/v1/quotes/{ticker}/history`, `GET /api/v1/quotes/{ticker}/fundamentals`, `GET /api/v1/market/benchmarks`, `POST /api/v1/market/quotes/invalidate` — Busca, metadados, proventos de mercado, custódia, cotações, histórico, fundamentos, benchmarks e invalidação de cache.
- `GET /api/v1/admin/assets` e `PATCH /api/v1/admin/assets/{id}` — Catálogo global e ajuste administrativo de categoria (`asset_type`) e/ou setor econômico (`sector`) (`RequireAdmin`).

#### Componentes de Código (Go & TypeScript):
- **Handlers (Go):** `portfolio.Handler`, `history.Handler`, `fixedincome.Handler`, `market.Handler`.
- **Services (Go):** `portfolio.Service` (`AddTransaction`, `UpdateTransaction`, `ConvertAsset`, `BulkAddTransactions`, `BackfillGap`, `BackfillHistoricalPrices`, `GetPortfolioDividends`, `GetPortfolioPerformance`), `history.Service`, `fixedincome.Service`.
- **Motor Financeiro (Go):** `calculator.UpdatePositionOnTransaction`, `calculator.DetermineAssetType`, `calculator.CalculatePositionMetrics`.
- **Frontend (TSX):** `TransactionHistory.tsx` e subcomponentes em `src/components/portfolio/transactions/` (`TransactionFilterBar.tsx`, `TransactionGroupList.tsx`).

#### Diagrama 1: Fluxo de Transação Individual (Single Transaction Flow)
```mermaid
sequenceDiagram
    autonumber
    participant Cliente as "Navegador do Usuário"
    participant Handler as "portfolio.Handler"
    participant Service as "portfolio.Service"
    participant Repo as "portfolio.Repository"
    participant DB as "PostgreSQL (asset, transaction, asset_daily_price)"
    participant Provider as "Yahoo Finance API"
    
    Cliente->>Handler: POST /api/v1/portfolios/{id}/transactions
    Handler->>Service: AddTransaction(ctx, userID, tx)
    
    Service->>Repo: GetPortfolioByID(ctx, portfolioID, userID)
    Repo->>DB: SELECT FROM portfolio WHERE id = $1
    DB-->>Repo: Carteira (Moeda Base: BRL)
    
    Service->>Repo: GetAssetMetadataByTicker(ctx, Ticker)
    alt "Ativo não existe no Banco"
        Repo->>DB: SELECT FROM asset WHERE ticker = $1
        DB-->>Repo: pgx.ErrNoRows
        Service->>Provider: GetQuote(ctx, Ticker)
        Provider-->>Service: Dados do Ativo (ex: AAPL, Moeda: USD)
        Service->>Repo: CreateAsset(ctx, ticker, nome, tipo, moeda)
        Repo->>DB: INSERT INTO asset
        DB-->>Repo: assetID
    else "Ativo Existe"
        DB-->>Repo: assetID, USD
    end
    
    Note over Service, DB: "Validação Cambial (Ativo USD vs Carteira BRL)"
    Service->>Repo: GetExchangeRateByDate(ctx, "USDBRL=X", dataTx)
    Repo->>DB: LOCF Query (busca cotação <= dataTx)
    
    alt "Taxa Não Encontrada"
        DB-->>Repo: Sem resultados
        Service->>Service: BackfillGap("USDBRL=X", dataTx) síncrono
        Service->>Provider: Busca histórico de USDBRL=X
        Provider-->>Service: Taxa de Câmbio
        Service->>Repo: SaveDailyPrices
        Repo->>DB: INSERT INTO asset_daily_price
        Service->>Repo: GetExchangeRateByDate (nova tentativa)
        DB-->>Repo: Taxa recuperada (ex: 5.0000)
    else "Taxa Encontrada"
        DB-->>Repo: Taxa de Câmbio (ex: 5.0000)
    end

    opt "Venda ou Saída (SELL / CONVERSION_OUT)"
        Service->>Repo: GetTransactionsByPortfolioID(ctx, portfolioID, userID)
        Note over Service: "validateSellQuantity valida saldo cronológico em custódia"
    end
    
    Note over Service: "Calcula TotalCost = (Qtd * Preço) +/- Fee"
    Service->>Repo: CreateTransaction(ctx, tx)
    Repo->>DB: INSERT INTO transaction
    DB-->>Repo: Transação salva
    
    rect rgb(200, 220, 255)
        Note over Service: "Goroutine de Auto-Cura (triggerAssetBackfillAsync, timeout 3m)"
        Service->>Repo: GetDailyPrices(bgCtx, assetID, ultimos_7_dias)
        alt "Já possui histórico nos últimos 7 dias"
            Service->>Repo: GetOldestPriceDate(bgCtx, assetID)
            opt "executedAt < oldestDate"
                Service->>Service: BackfillGap(bgCtx, ticker, executedAt)
                Service->>Provider: Busca cotações faltantes
                Provider-->>Service: Cotações diárias
                Service->>Repo: SaveDailyPrices
            end
        else "Sem histórico nos últimos 7 dias"
            Service->>Service: BackfillHistoricalPrices(bgCtx, assetID, ticker)
            Service->>Provider: Busca série histórica (range=10y)
            Provider-->>Service: Cotações diárias
            Service->>Repo: SaveDailyPrices
        end
        opt "Ativo USD em carteira BRL"
            Service->>Repo: Garante ativo USDBRL=X
            Service->>Service: BackfillHistoricalPrices(bgCtx, usdBrlID, "USDBRL=X")
        end
    end
    
    Service-->>Handler: Transação confirmada
    Handler-->>Cliente: Status 201 Created
```

#### Diagrama 2: Fluxo de Importação em Lote via CSV (Bulk Import Flow)
```mermaid
sequenceDiagram
    autonumber
    participant Cliente as "Navegador (CSV delimitado por ;)"
    participant Handler as "portfolio.Handler"
    participant Service as "portfolio.Service"
    participant Repo as "portfolio.Repository"
    participant DB as "PostgreSQL (portfolio, transaction)"
    
    Cliente->>Handler: POST /api/v1/portfolios/{id}/transactions/bulk
    Handler->>Service: BulkAddTransactions(ctx, userID, portfolioID, file)
    Service->>Repo: GetPortfolioByID(ctx, portfolioID, userID)
    Repo->>DB: SELECT FROM portfolio WHERE id = $1
    DB-->>Repo: Carteira
    Note over Service: Lê CSV (Comma=';') e ignora cabeçalho Date/Data
    
    loop "Para cada linha do CSV"
        Note over Service: Valida Date, Ticker, Type, Quantity, UnitPrice, ExchangeRate e Fee
        Service->>Service: AddTransaction(ctx, userID, tx)
        Service->>DB: INSERT INTO transaction + auto-backfill
        DB-->>Service: OK
    end
    
    Service-->>Handler: BulkImportResult (Success, Skipped, Errors)
    Handler-->>Cliente: Status 200 OK com BulkImportResult (Success, Skipped, Errors)
```
*Nota: Em Renda Fixa (`/fixed-income/bulk`) e Tesouro Direto (`/treasury/bulk`), erros parciais retornam status `206 Partial Content`.*

---

### 3. Scraping e Motor de Avaliação (Fundamentals & Valuation)
O sistema calcula dinamicamente indicadores fundamentalistas e preço justo sob premissas clássicas de valuation:
- **Busca Paralela de Fundamentos:** Ao carregar `GET /api/v1/portfolios/{id}`, `portfolio.Service.GetPortfolioDetails` dispara goroutines coordenadas via `sync.WaitGroup` para buscar cotações e indicadores fundamentalistas de cada ativo ativo da carteira.
- **Mecanismo de Scraping (`internal/market/scraper.go`):**
  - **Ativos B3:** `Scraper.ScrapeFundamentus` consulta `/detalhes.php?papel={ticker}` (com decodificação ISO-8859-1 via `charmap.ISO8859_1`) via regex para extrair **LPA**, **VPA** (com fallback para **VP/Cota**), **Div. Yield** e fallback de **Setor** (ações).
  - **Ativos Internacionais:** `Scraper.ScrapeFinviz` consulta `/quote.ashx?t={ticker}` (headers completos de navegador) via regex para extrair **EPS (ttm)**, **Book/sh**, **Dividend %** e fallback de **Setor**.
- **Resolução e Persistência de Setor (`internal/market/sector.go`):**
  - `ResolveAssetSector` consulta o **Investidor10** (`/fiis/{ticker}/`) para FIIs/FIAGROs (identificando tipo real *Tijolo / Papel / FoF / Híbrido* e segmento) e prioriza o setor estruturado do **Yahoo Finance Search** para ações BR/US e BDRs (com fallback nos scrapers).
  - `NormalizeSector` e `NormalizeFIISector` unificam rótulos PT/EN em uma taxonomia única em PT-BR (evitando duplicidade no alerta de concentração setorial).
  - `GetPortfolioDetails` persiste o resultado em `asset.sector` apenas quando vazio no banco (`AND sector <> $1`), preservando edições manuais via painel admin. Quando nenhuma fonte encontra setor, `sector:miss:v1:<ticker>` evita novas consultas externas por `6h`.
- **Fórmulas de Valuation Aplicadas:**
  - **Preço Justo de Benjamin Graham:**
    $$\text{Graham Value} = \sqrt{22.5 \times \text{LPA} \times \text{VPA}}$$
  - **Preço Teto de Décio Bazin:** Calculado em `market.Service.GetFundamentals` usando a cotação atual do ativo e taxa mínima exigida de 6% a.a.:
    $$\text{Bazin Value} = \frac{\text{Preço Atual} \times \left(\frac{\text{Dividend Yield}}{100}\right)}{0.06}$$
- **Múltiplos Calculados (`calculator.CalculateValuationRatios`):** P/VP e P/L calculados a partir do preço atual, Book Value e EPS.

#### Endpoints de API:
- `GET /api/v1/portfolios/{id}` — Retorna a carteira com posições consolidadas, cotações, Graham, Bazin, P/VP e P/L.
- `GET /api/v1/market/benchmarks` — Retorna resumo cacheado dos principais índices de mercado (`IBOV`, `SP500`, `USDBRL`, `IFIX`).

#### Componentes de Código (Go & TypeScript):
- **Motor Financeiro (Go):** `calculator.CalculateValuationRatios`, `calculator.DetermineAssetType`.
- **Market Data & Scraping (Go):** `market.Scraper` (`GetFundamentals`, `ScrapeFundamentus`, `ScrapeFinviz`, `FetchFIISector`), `market.Service` (`GetQuote`, `GetFundamentals`, `GetTickerHistory`, `GetTickerFundamentals`, `ResolveAssetSector`, `GetBenchmarks`, `InvalidateQuoteCache`).
- **Frontend (TSX):** `PortfolioAnalysis.tsx` e subcomponentes em `src/components/portfolio/analysis/`.

```mermaid
sequenceDiagram
    autonumber
    participant Cliente as "Navegador (Frontend)"
    participant PortfolioHandler as "portfolio.Handler"
    participant PortfolioSvc as "portfolio.Service"
    participant PortfolioRepo as "portfolio.Repository (PostgreSQL)"
    participant MarketSvc as "market.Service"
    participant Redis as "Redis (quote / fundamentals:v3:*)"
    participant Scraper as "market.Scraper"
    participant Fundamentus as "Fundamentus (B3)"
    participant Finviz as "Finviz (Global)"

    Cliente->>PortfolioHandler: GET /api/v1/portfolios/{id}
    PortfolioHandler->>PortfolioSvc: GetPortfolioDetails(ctx, portfolioID, userID)
    PortfolioSvc->>PortfolioRepo: GetPortfolioByID + GetTransactionsByPortfolioID
    PortfolioRepo-->>PortfolioSvc: Carteira e transações
    Note over PortfolioSvc: "Consolida posições cronológicas (calculator.UpdatePositionOnTransaction)"
    Note over PortfolioSvc: "sync.WaitGroup para busca concorrente por ativo ativo"
    
    par "Para cada posição ativa da carteira"
        PortfolioSvc->>MarketSvc: GetQuote(ctx, ticker) (+ câmbio se multimoeda)
        MarketSvc-->>PortfolioSvc: Cotação atual + métricas (CalculatePositionMetrics)
        PortfolioSvc->>MarketSvc: GetFundamentals(ctx, ticker)
        MarketSvc->>Redis: GET fundamentals:v3:<ticker>
        alt "Cache Hit"
            Redis-->>MarketSvc: JSON com fundamentos
        else "Cache Miss (TTL padrão 1h)"
            MarketSvc->>Scraper: GetFundamentals(ctx, ticker)
            alt "Ativo Nacional (B3)"
                Scraper->>Fundamentus: GET detalhes.php?papel=TICKER
                Fundamentus-->>Scraper: HTML bruto
                Note over Scraper: Regex extrai LPA, VPA (ou VP/Cota) e Div. Yield
            else "Ativo Global (Internacional)"
                Scraper->>Finviz: GET quote.ashx?t=TICKER
                Finviz-->>Scraper: HTML bruto
                Note over Scraper: Regex extrai EPS (ttm), Book/sh e Dividend %
            end
            Note over Scraper: Calcula Preço Justo de Graham
            MarketSvc->>MarketSvc: GetQuote(ctx, ticker) e calcula Preço Teto de Bazin
            MarketSvc->>Redis: SET fundamentals:v3:<ticker> (TTL 1h)
        end
        MarketSvc-->>PortfolioSvc: Fundamentos (GrahamValue, BazinValue, BookValue, EPS)
        Note over PortfolioSvc: "Calcula P/VP e P/L via calculator.CalculateValuationRatios"
    end
    
    PortfolioSvc-->>PortfolioHandler: Portfólio + Posições + Indicadores
    PortfolioHandler-->>Cliente: JSON consolidado
```

---

### 4. Módulo de Proventos (`internal/dividend` & Yields)

Toda a coleta, normalização, deduplicação, validação e resolução (Fuzzy Match) de proventos é centralizada exclusivamente no pacote `backend/internal/dividend`. A arquitetura utiliza um **Gateway multi-fonte com fallback sequencial por tipo de ativo** e cache no Redis (`dividends:v2:<ticker>`).

#### 4.1 Arquitetura do `dividend.Gateway` e Fontes de Dados

O `dividend.Gateway` (`backend/internal/dividend/gateway.go`) mantém uma cadeia ordenada de fontes por tipo de ativo. Ao ocorrer *cache miss*, ele consulta as fontes em ordem sequencial e interrompe assim que a primeira fonte produzir eventos válidos após o pipeline (`ProcessPipeline`).

| Fonte | Struct / Client | Método de Captura | Tipos Suportados |
|---|---|---|---|
| **Investidor10** | `Investidor10DividendSource` / `Investidor10Client` | Web scraping HTML (`goquery`) | `STOCK_BR`, `FII`, `FIAGRO`, `ETF_BR`, `BDR`, `STOCK_US`, `ETF_US` |
| **Fundamentus** | `FundamentusDividendSource` / `FundamentusClient` | Web scraping HTML (`goquery` + ISO-8859-1) | `STOCK_BR`, `FII`, `FIAGRO`, `ETF_BR`, `BDR` |
| **B3** | `B3DividendSource` / `B3Client` | API REST oficial B3 (JSON + Base64, rate limit 2s) | `STOCK_BR`, `FII`, `FIAGRO`, `ETF_BR`, `BDR` |
| **StockAnalysis** | `StockAnalysisDividendSource` / `StockAnalysisClient` | Web scraping HTML (`goquery`) | `STOCK_US`, `ETF_US` |

#### 4.2 Tabela de Roteamento por Tipo de Ativo

| Tipo de Ativo | 1ª Fonte (Primária) | 2ª Fonte (Fallback 1) | 3ª Fonte (Fallback 2) |
|---|---|---|---|
| **`STOCK_BR`** (Ações BR) | Investidor10 | Fundamentus | B3 |
| **`FII`** (Fundos Imobiliários) | Investidor10 | Fundamentus | B3 |
| **`FIAGRO`** (Fundos Agro) | Investidor10 | Fundamentus | B3 |
| **`ETF_BR`** (ETFs BR) | Investidor10 | Fundamentus | B3 |
| **`BDR`** (BDRs) | Investidor10 | Fundamentus | B3 |
| **`STOCK_US`** (Ações US) | Investidor10 | StockAnalysis | — |
| **`ETF_US`** (ETFs US) | Investidor10 | StockAnalysis | — |

#### 4.3 Modelo Canônico (`dividend.Event`) e Pipeline Único (`pipeline.go`)

```go
type Event struct {
	Date        time.Time `json:"date"`         // Data Com (cum_date)
	PaymentDate time.Time `json:"payment_date"` // Data de Pagamento
	Amount      float64   `json:"amount"`       // Valor bruto por cota/ação
	Type        string    `json:"type"`         // Dividendo | JCP | Rendimento | Amortização
}
```

O pipeline executa 4 etapas padronizadas:
1. **`Normalize`:** Traduz tipos brutos para `"Dividendo"`, `"JCP"`, `"Rendimento"` (padrão para FII/FIAGRO quando genérico) ou `"Amortização"`, e trunca `Date` e `PaymentDate` para `00:00:00 UTC`. Fontes baseadas em Ex-Date (como StockAnalysis) convertem para a Data Com usando `PreviousBusinessDay`.
2. **`Deduplicate`:** Remove registros duplicados dentro da lista do mesmo provedor (mesma `CumDate`, mesma `PaymentDate` e diferença de valor `< 1e-6`), preservando sempre o tipo específico (`"JCP"`, `"Rendimento"`, `"Amortização"`) sobre `"Dividendo"` genérico via `ResolveEventType`.
3. **`Validate`:** Exige `Date` (`cum_date`) preenchida, `PaymentDate` preenchida e `Amount > 1e-6` (proventos sem `PaymentDate` são descartados), ordenando por data decrescente.
4. **`Resolve` (Fuzzy Match contra o banco):** Executado pelo `DividendWorker` antes de persistir em `asset_event`, produzindo um `dividend.Plan` (`Inserts`, `Updates`, `Skips`).

```mermaid
sequenceDiagram
    autonumber
    participant Worker as "portfolio.DividendWorker"
    participant Gateway as "dividend.Gateway"
    participant Redis as "Redis (dividends:v2:*)"
    participant Primary as "Fonte Primária (Investidor10)"
    participant Fallback1 as "Fallback 1 (Fundamentus / StockAnalysis)"
    participant Fallback2 as "Fallback 2 (B3 — apenas rotas BR)"

    Worker->>Gateway: GetDividends(ctx, ticker, assetType)
    Gateway->>Redis: GET dividends:v2:<ticker>
    
    alt "Cache Hit (TTL padrão 1h)"
        Redis-->>Gateway: JSON []dividend.Event
        Gateway-->>Worker: Eventos em cache
    else "Cache Miss"
        Gateway->>Primary: GetDividends(ctx, ticker, assetType)
        alt "Retornou dados válidos após ProcessPipeline"
            Primary-->>Gateway: []dividend.Event
        else "Falhou ou vazio após Validate"
            Gateway->>Fallback1: GetDividends(ctx, ticker, assetType)
            alt "Retornou dados válidos"
                Fallback1-->>Gateway: []dividend.Event
            else "Falhou ou vazio (apenas rotas BR)"
                Gateway->>Fallback2: GetDividends(ctx, ticker, assetType)
                Fallback2-->>Gateway: []dividend.Event
            end
        end
        
        opt "len(validEvents) > 0"
            Gateway->>Redis: SET dividends:v2:<ticker> (TTL 1h)
        end
        Gateway-->>Worker: []dividend.Event consolidados
    end
```

#### 4.4 Persistência, Fuzzy Matching e Notificações (`DividendWorker`)

A cada **6 horas** (configurável via `DIVIDEND_WORKER_INTERVAL`), o `DividendWorker` (`portfolio/worker_dividend.go`) sincroniza todos os ativos cadastrados (com pausa de 2 segundos entre ativos) e executa `dividend.Resolve`:

```mermaid
flowchart TD
    A["Event retornado pelo Gateway"] --> B1{"1ª Passagem: Existe no BD não pareado com\nmesma cum_date, mesmo type e |diff| <= R$ 0,10?"}
    B1 -- "Sim" --> D["ResolveEventType(existing, incoming)"]
    B1 -- "Não" --> B2{"2ª Passagem: Existe no BD não pareado com\nmesma cum_date, mesma payment_date,\num lado Dividendo genérico e |diff| <= R$ 0,10?"}
    B2 -- "Não" --> F["INSERT / UPSERT novo registro em asset_event"]
    B2 -- "Sim" --> D
    D --> E{"|gross_amount diff| < 1e-6 E\npayment_date idêntica E\ntipo resolvido idêntico?"}
    E -- "Sim" --> G["SKIP — sem escrita no BD"]
    E -- "Não" --> H["UPDATE type, gross_amount, net_amount,\npayment_date e updated_at"]

    style G fill:#ffd60a,color:#000
    style F fill:#2d6a4f,color:#fff
    style H fill:#40916c,color:#fff
```

A chave de unicidade no PostgreSQL é `(asset_id, cum_date, type, gross_amount)`. Ao final da sincronização, `DividendWorker.NotifyPaidDividends` verifica carteiras vinculadas ao Telegram com proventos pagos na data corrente e dispara a notificação *"PROVENTO PAGO: Caiu na conta!"*, utilizando chaves `notified_dividend:*` no Redis (TTL 48h) para evitar envios duplicados.

#### 4.5 Cálculo de Proventos por Carteira e Regras Tributárias

O método `portfolio.Service.GetPortfolioDividends` (`portfolio/dividend_service.go`) lê diretamente os registros consolidados de `asset_event` (sem reexecutar deduplicação na leitura):
1. **Posição na Data Com:** Itera cronologicamente as transações (`BUY`, `SELL`, `SPLIT`, `REVERSE_SPLIT`, `BONUS`, `CONVERSION_IN`, `CONVERSION_OUT`) efetuadas até a `cum_date` (inclusive).
2. **Valor Bruto:** `grossAmount = quantity × event.GrossAmount`.
3. **Regras Tributárias:**

| Moeda | Tipo / Categoria | Alíquota | Cálculo |
|---|---|---|---|
| `BRL` | Dividendo (Ações) | **0%** | `net = gross` |
| `BRL` | Rendimento (FII/FIAGRO) | **0%** | `net = gross` |
| `BRL` | Amortização | **0%** | `net = gross` |
| `BRL` | JCP | **15%** | `net = gross × 0.85` |
| `BRL` | ETF na B3 (`ETF*`) | **15%** | `net = gross × 0.85` |
| `USD` | Qualquer tipo | **30%** | `net = gross × 0.70` |

4. **Conversão Cambial (USD -> BRL):**
   - Se a `PaymentDate` está definida e já ocorreu no passado: converte utilizando a taxa histórica `USDBRL=X` da **`PaymentDate`** (com fallback para a taxa spot).
   - Se o provento é futuro ou sem `PaymentDate`: utiliza o câmbio **spot atual** como projeção.

#### Componentes de Código (Go):
- **Gateway e Pipeline (`internal/dividend`):** `dividend.Gateway`, `dividend.Source`, `dividend.Event`, `dividend.AssetEvent`, `dividend.Plan`, `ProcessPipeline`, `Resolve`.
- **Fontes e Clients (`internal/dividend`):** `Investidor10DividendSource`/`Client`, `FundamentusDividendSource`/`Client`, `B3DividendSource`/`Client`, `StockAnalysisDividendSource`/`Client`.
- **Worker e Serviço (`internal/portfolio`):** `portfolio.DividendWorker` (`SyncAllDividends`, `NotifyPaidDividends`), `portfolio.Repository` (`UpsertAssetEvent`, `GetAssetEvents`, `GetAssetEventsByDate`, `UpdateAssetEventValueByID`), `portfolio.Service.GetPortfolioDividends`.

---

### 5. Trabalhadores em Segundo Plano (Background Workers)

A plataforma coordena **7 workers periódicos** através do `worker.Manager` (`backend/internal/worker/manager.go`), cujo estado é mantido em memória e protegido por `sync.Mutex`:

```go
type Worker struct {
	Name        string
	Description string
	Interval    time.Duration
	Job         Job

	lastRun time.Time
	nextRun time.Time
	status  string
	mu      sync.Mutex
	trigger chan struct{}
}
```
*Nota: Como os metadados de execução residem em memória, o reinício da aplicação reinicia os agendamentos.*

#### Endpoints Administrativos de Workers (Protegidos por `RequireAdmin`):
Exigem sessão com role `ADMIN` ou cabeçalho `X-Admin-Key` correspondente a `ADMIN_API_KEY`:
- `GET /api/v1/workers` — Lista nome, descrição, `status`, `interval`, `last_run` e `next_run` de todos os workers.
- `POST /api/v1/workers/{name}/trigger` — Dispara a execução imediata do worker e reinicia seu timer.

**Workers Registrados (`cmd/api/main.go`):**
- **`DividendWorker`** (Padrão: **`6h`** via `DIVIDEND_WORKER_INTERVAL`): Sincroniza proventos via `dividend.Gateway` + `dividend.Resolve` com pausa de 2s entre ativos e envia notificações de proventos pagos hoje via Telegram (`NotifyPaidDividends`).
- **`DailyWorker`** (Padrão: **`6h`** via `DAILY_WORKER_INTERVAL`): Atualiza preços diários de fechamento na tabela `asset_daily_price` com pausa de **350ms** entre ativos.
- **`FixedIncomeWorker`** (Padrão: **`6h`** via `FI_WORKER_INTERVAL`): Sincroniza séries históricas em `index_rates` usando o `IndexRegistry` para **`CDI`**, **`SELIC`**, **`IPCA`** (BCB), **`IFIX`**, **`IBOV`** (Brapi com fallback Yahoo), **`SP500`**, **`SP500TR`**, **`IDIV`** e **`USDBRL`** (Yahoo).
- **`AnbimaHolidayWorker`** (Padrão: **`6h`** via `ANBIMA_WORKER_INTERVAL`): Sincroniza feriados nacionais da BrasilAPI na tabela `anbima_holidays`.
- **`TreasuryPricesWorker`** (Padrão: **`6h`** via `TREASURY_WORKER_INTERVAL`): Baixa o CSV oficial do Tesouro Transparente quando há títulos em `treasury_assets`, persiste PUs/taxas em `treasury_prices` (com *Skip Pattern* para diferenças `< 0.0001`) e faz backfill de `contracted_rate` em registros zerados de `treasury_transactions`.
- **`AlertWorker`** (Padrão: **`1m`** via `ALERT_CHECK_INTERVAL`): Monitora alertas `ACTIVE` agrupando por ticker (evitando N+1), atualiza atomicamente para `TRIGGERED` no PostgreSQL *antes* do envio e notifica via Telegram em goroutine.
- **`DailyDigestWorker`** (Padrão: **`15m`** via `DAILY_DIGEST_INTERVAL`, ativo quando `TELEGRAM_BOT_TOKEN` está configurado): Envia o resumo diário de fechamento no Telegram às **19:00 BRT** (`TELEGRAM_DIGEST_HOUR`/`TELEGRAM_DIGEST_MINUTE`, com intervalo configurável via `TELEGRAM_DIGEST_PACING_MS`) apenas para a **carteira padrão** (`resolveDefaultPortfolio`) em dias úteis que não sejam feriados ANBIMA, consolidando patrimônio, variação diária, maiores altas/baixas, proventos e vencimentos próximos.

#### Tabelas de Banco Utilizadas:
- `asset`, `asset_daily_price`, `asset_event`, `alert`, `index_rates`, `anbima_holidays`, `treasury_assets`, `treasury_prices`, `treasury_transactions`, `user_telegram_link`.

```mermaid
sequenceDiagram
    autonumber
    participant Worker as "alert.AlertWorker"
    participant DB as "PostgreSQL (alert, asset, user, user_telegram_link)"
    participant Market as "market.Service"
    participant Telegram as "telegram.BotRunner"

    Note over Worker, Telegram: "Ciclo executado a cada 1 minuto (agrupado por ticker)"
    Worker->>DB: GetActiveAlerts(ctx) (JOIN asset, user e LEFT JOIN user_telegram_link WHERE status = 'ACTIVE')
    DB-->>Worker: Lista de Alertas Ativos
    
    loop "Para cada ticker único"
        Worker->>Market: GetQuote(ctx, ticker)
        Market-->>Worker: Preço Atual (ex: PETR4 = R$ 35.00)
        
        loop "Para cada alerta do ticker"
            Note over Worker: "Avalia condição (>= ou <= com tolerância 1e-6)"
            alt "Condição Atingida"
                Worker->>DB: MarkAlertTriggered(ctx, alert_id)
                alt "Atualização atômica bem-sucedida (era ACTIVE)"
                    DB-->>Worker: OK
                    rect rgb(230, 245, 230)
                        Note over Worker, Telegram: "Goroutine assíncrona de notificação"
                        opt "tgService != nil e TelegramChatID != nil"
                            Worker->>Telegram: SendAlertMessage(chatID, ticker, currentVal, targetVal)
                            Telegram-->>Worker: Mensagem enviada via Telegram API
                        end
                    end
                else "Já disparado concorrentemente"
                    DB-->>Worker: Erro
                    Note over Worker: "Ignora para evitar duplicidade"
                end
            end
        end
    end
```

---

### 6. Integração com Bot do Telegram (Telegram Bot)

O bot do Telegram (`gopkg.in/telebot.v3`) atua como uma interface conversacional bidirecional sob **Leader Election** no Redis (`StartWithLeaderElection` usando `lock:telegram_bot_poller`), garantindo que apenas uma réplica realize *long polling* por vez.

- **Emparelhamento Seguro de Contas:**
  1. Na interface web, o usuário chama `POST /api/v1/telegram/link` (protegido por rate limit).
  2. A API gera um token hexadecimal aleatório de 16 bytes e o salva no Redis em `telegram_link:{token}` com TTL de **10 minutos**.
  3. O usuário acessa `https://t.me/NomeDoBot?start={token}`, acionando `HandleStart`.
  4. O bot consome e remove atomicamente o token via `GetDel` no Redis, grava a associação em `user_telegram_link` e envia o menu inicial.
- **Gestão de Sessão e Carteira Ativa:**
  - Todos os handlers consultam `resolveActivePortfolio()` apoiado pela chave `telegram_active_portfolio:{chatID}` (TTL **365 dias**), exibindo explicitamente a carteira ativa e permitindo alternância dinâmica entre carteiras.
  - O estado das conversas guiadas (lançamento de operação e criação de alerta) é armazenado em `telegram_state:{chatID}` (TTL **1 hora**).
- **14 Comandos Nativos Registrados (+ `/start` de pareamento, 15 handlers de barra):**
  `/menu`, `/resumo`, `/ativos`, `/proventos`, `/agenda`, `/historico`, `/rendafixa`, `/operacao`, `/alertas`, `/watchlist`, `/cotacao`, `/analise`, `/desfazer` e `/help`.
- **Fluxo de Lançamento de Operações (`/operacao` ou botão `💵 Lançar Op.`):**
  - **Modo Rápido:** Aceita comando completo na mesma linha, ex.: `/operacao C PETR4 100 35,00` ou `/operacao V PETR4 50 38,00 2026-03-15 4,50`, indo direto para a etapa de confirmação (`CONFIRM_OP`).
  - **Assistente FSM (5 Passos):** Inicia em `EXPECT_TICKER` (botões inline das posições atuais ou `➕ Novo Ativo` / digitação livre) → `EXPECT_TYPE` (Passo 1/5: Compra/Venda) → `EXPECT_QTY` (Passo 2/5: atalhos ou texto) → `EXPECT_PRICE` (Passo 3/5: preço atual ou texto) → `EXPECT_DATE` (Passo 4/5: Hoje, Ontem ou data) → `EXPECT_FEE` (Passo 5/5: Sem Taxas ou valor), com suporte a `⬅️ Voltar` e `❌ Cancelar`, finalizando em `portfolio.Service.AddTransaction`.

#### Componentes de Código (Go):
- **Infraestrutura Bot:** `telegram.BotRunner`, `telegram.LeaderElector`, `telegram.Handlers`, `telegram.HTTPHandler`, `telegram.DailyDigestWorker`.
- **Handlers Principais:** `HandleStart`, `HandleMenu`, `HandleLaunchOperation`, `HandleOperationBack`, `HandleOperationConfirm`, `HandleSetTypeBuy`, `HandleSetTypeSell`, `HandleDateToday`, `HandleDateYesterday`, `HandleFeeZero`, `HandleText`, `HandleDynamicCallback`, além dos handlers de `/resumo`, `/proventos`, `/agenda`, `/rendafixa`, `/alertas`, `/watchlist`, `/cotacao`, `/analise` e `/desfazer`.

```mermaid
sequenceDiagram
    autonumber
    participant Usuário as "Usuário no Chat / Web"
    participant Frontend as "Cliente Web (SettingsPage)"
    participant HTTPHandler as "telegram.HTTPHandler (Go)"
    participant Bot as "telegram.BotRunner / Handlers (mesmo processo Go)"
    participant Redis as "Redis Cache"
    participant DB as "PostgreSQL (user_telegram_link, portfolio, transaction)"

    Note over Usuário, DB: "Fluxo de Emparelhamento de Contas (Pairing)"
    Usuário->>Frontend: Clica em "Vincular Conta"
    Frontend->>HTTPHandler: POST /api/v1/telegram/link
    HTTPHandler->>Redis: SET telegram_link:<token> = userID (TTL 10m)
    HTTPHandler-->>Frontend: JSON { token, bot_username }
    Note over Frontend: "Monta https://t.me/<bot_username>?start=<token> e inicia polling GET /telegram/status (1s, máx 30x)"
    
    Usuário->>Bot: Clica no link e envia /start <token>
    Bot->>Redis: GETDEL telegram_link:<token>
    Redis-->>Bot: userID
    Bot->>DB: INSERT INTO user_telegram_link (user_id, telegram_chat_id)
    alt "Erro no INSERT"
        Bot->>Redis: Restaura telegram_link:<token> (TTL 10m)
    else "Sucesso"
        DB-->>Bot: OK
        Bot-->>Usuário: "Conta vinculada com sucesso!"
    end

    Note over Usuário, DB: "FSM de Lançamento de Operação (/operacao rápido vai direto para CONFIRM_OP; sem args inicia 5 passos)"
    Usuário->>Bot: Envia /menu e clica em "💵 Lançar Op." (ou envia /operacao)
    Bot->>DB: GetPortfolios(ctx, userID)
    Bot->>Redis: GET telegram_active_portfolio:<chatID> (resolveActivePortfolio)
    Bot->>DB: GetPortfolioDetails(ctx, portfolioID, userID)
    Bot->>Redis: SET telegram_state:<chatID> = EXPECT_TICKER (com portfolio_id/name, TTL 1h)
    Bot-->>Usuário: Botões inline de ativos da carteira ativa
    
    Usuário->>Bot: Seleciona ativo ou digita ticker (ex: "PETR4")
    Bot->>Redis: SET telegram_state:<chatID> = EXPECT_TYPE (ticker=PETR4)
    Bot-->>Usuário: "Passo 1/5 — Compra ou Venda?"
    
    Usuário->>Bot: Clica em "🟢 Compra" (btn_buy)
    Bot->>Redis: SET telegram_state:<chatID> = EXPECT_QTY (type=BUY)
    Bot-->>Usuário: "Passo 2/5 — Qual a quantidade negociada?"
    
    Usuário->>Bot: Informa quantidade (ex: "100")
    Bot->>Redis: SET telegram_state:<chatID> = EXPECT_PRICE (qty=100)
    Bot-->>Usuário: "Passo 3/5 — Qual o preço unitário?"
    
    Usuário->>Bot: Informa preço (ex: "35.00")
    Bot->>Redis: SET telegram_state:<chatID> = EXPECT_DATE (unit_price=35.00)
    Bot-->>Usuário: "Passo 4/5 — Data (Hoje, Ontem ou AAAA-MM-DD)?"
    
    Usuário->>Bot: Seleciona "📅 Hoje"
    Bot->>Redis: SET telegram_state:<chatID> = EXPECT_FEE (executed_at)
    Bot-->>Usuário: "Passo 5/5 — Taxas / Corretagem (ou Sem Taxas)?"
    
    Usuário->>Bot: Clica em "0️⃣ Sem Taxas"
    Bot->>DB: portfolioSvc.AddTransaction(ctx, userID, tx) -> INSERT INTO transaction
    DB-->>Bot: OK
    Bot->>Redis: DEL telegram_state:<chatID>
    Bot-->>Usuário: "Operação lançada com sucesso!"
```

---

## 📂 Arquitetura do Repositório (Monorepo Layout)

```text
.
├── backend/                     # Backend em Golang 1.25 (Domain-Driven Architecture)
│   ├── cmd/api/                 # Ponto de entrada HTTP e wiring da aplicação (main.go)
│   ├── docs/                    # Especificação OpenAPI (openapi.yaml)
│   ├── internal/
│   │   ├── alert/               # Alertas de preço e AlertWorker
│   │   ├── auth/                # Autenticação Argon2id, JWT, RTR no Redis e RBAC
│   │   ├── calculator/          # Motor matemático (preço médio, TWRR, Graham/Bazin, constantes)
│   │   ├── config/              # Carregamento e validação Fail-Fast de variáveis de ambiente
│   │   ├── database/            # Pool pgx/v5 e UnitOfWork transacional
│   │   ├── dividend/            # DividendGateway (Investidor10, Fundamentus, B3, StockAnalysis) e pipeline
│   │   ├── docs/                # Handler do Swagger UI e OpenAPI YAML
│   │   ├── fixedincome/         # Renda Fixa, Tesouro Direto FIFO, Tesouro Transparente, BCB, ANBIMA, Brapi e IndexRegistry
│   │   ├── history/             # Ledger unificado (Renda Variável, Renda Fixa e Tesouro)
│   │   ├── httputils/           # Respostas JSON padronizadas
│   │   ├── market/              # Provedor Yahoo Finance, scrapers Fundamentus/Finviz/Investidor10, setores e benchmarks
│   │   ├── middleware/          # AuthRequired, RequireAdmin, CORS, SecurityHeaders, RateLimit, RequestSizeLimit, Metrics
│   │   ├── portfolio/           # Carteiras, transações, bulk CSV, export/restore ZIP, importação Investidor10, DailyWorker e DividendWorker
│   │   ├── telegram/            # Bot do Telegram, Leader Election, FSM e DailyDigestWorker
│   │   ├── watchlist/           # Listas de monitoramento personalizadas
│   │   ├── websocket/           # Hub e handler WebSocket de cotações em tempo real
│   │   └── worker/              # Gerenciador centralizado de workers em memória e API admin
│   ├── migrations/              # 17 pares de migrações SQL (.up.sql / .down.sql) via golang-migrate
│   ├── Dockerfile               # Imagem multi-stage estática e non-root para produção
│   └── Dockerfile.dev           # Imagem de desenvolvimento com hot-reload (Air)
│
├── frontend/                    # Frontend Next.js 14 (App Router + TypeScript)
│   ├── src/
│   │   ├── app/                 # Rotas raiz (/, login, register, dashboard/) com subrotas em dashboard/ (assets/[ticker], portfolio, alerts, settings)
│   │   ├── components/
│   │   │   ├── asset/           # Página de detalhe do ativo (hero, gráfico, fundamentos, proventos e custódia)
│   │   │   ├── dashboard/       # Busca de ativos, card de cotação ativa, watchlist e modais de alerta
│   │   │   ├── portfolio/       # Tabs da carteira e visões modularizadas
│   │   │   │   ├── analysis/    # Projeções/backtest, FIRE, saúde, cadência, ativo vs. CDI, origem/XIRR, risco/correlação/estresse macro, ciclo 52s, fundamentos, setores e renda passiva
│   │   │   │   ├── daily-report/# Diário de Bordo e cálculos de impacto diário
│   │   │   │   ├── modals/      # Modais de carteira, transação, renda fixa, edição e importação Investidor10
│   │   │   │   ├── transactions/# Tabela de transações com filtros inteligentes
│   │   │   │   └── treasury/    # Visão do Tesouro Direto (lotes, import/export CSV)
│   │   │   └── ui/              # Componentes base reutilizáveis (Badge, Button, icons)
│   │   ├── context/             # Estado global (AuthContext, PortfolioContext)
│   │   ├── hooks/               # Hooks customizados (useThemeColors)
│   │   ├── lib/                 # Cliente HTTP (apiFetch) e utilitários de horário de mercado
│   │   └── middleware.ts        # Proteção de rotas Next.js com validação JWT via jose
│   ├── tests/                   # Testes E2E com Playwright
│   ├── Dockerfile               # Imagem standalone multi-stage non-root para produção
│   └── Dockerfile.dev           # Imagem de desenvolvimento (next dev)
│
├── deploy/systemd/              # Templates de service/timer do systemd para auto-deploy no homelab
├── docs/                        # Documentação técnica e guia de deploy no homelab (homelab_deploy.md)
├── scripts/                     # Scripts auxiliares, auto-deploy (deploy-homelab.sh) e suíte E2E (run-e2e.sh)
├── docker-compose.yml           # Orquestração local (Postgres, Redis, Migrate, Go, Next, Caddy, Prometheus, Loki, Promtail, Grafana)
├── docker-compose.prod.yml      # Perfil de produção (portas isoladas, Dockerfiles de produção, docker-socket-proxy)
├── docker-compose.ghcr.yml      # Override opcional para usar imagens pré-compiladas do GHCR (ghcr.io)
├── Makefile                     # Atalhos de build, execução, migrações e testes
└── Caddyfile                    # Configuração do proxy reverso Caddy
```

---

## ⚙️ Configuração e Desenvolvimento Local

### Pré-requisitos
- Docker e Docker Compose instalados.
- Ferramenta `make` (recomendado).
- Arquivo `.env` configurado com as variáveis obrigatórias (`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `JWT_SECRET` com mínimo de 32 caracteres, `GRAFANA_PASSWORD`) e opcionais (`GRAFANA_USER`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_DIGEST_HOUR`, `TELEGRAM_DIGEST_MINUTE`, `TELEGRAM_DIGEST_PACING_MS`, `DAILY_DIGEST_INTERVAL`, `DIVIDEND_WORKER_INTERVAL`, `DAILY_WORKER_INTERVAL`, `FI_WORKER_INTERVAL`, `ANBIMA_WORKER_INTERVAL`, `TREASURY_WORKER_INTERVAL`, `ALERT_CHECK_INTERVAL`, `ADMIN_API_KEY`, `ADMIN_EMAIL`, `BRAPI_TOKEN`, `LOG_LEVEL`, `TRUSTED_PROXIES`, `MOCK_EXTERNAL_APIS`, `FRONTEND_URL`, `NEXT_PUBLIC_API_URL`, `REDIS_PASSWORD`, `JWT_ACCESS_TOKEN_TTL`, `JWT_REFRESH_TOKEN_TTL`, `JWT_REFRESH_GRACE_PERIOD`, `REDIS_TTL_QUOTES`, `REDIS_TTL_DIVIDENDS`, `REDIS_TTL_FUNDAMENTALS`, `REDIS_TTL_EXCHANGE_RATES`, `COMPOSE_FILE`, `GHCR_OWNER`).

### Execução do Ambiente
Para inicializar toda a stack integrada (Banco, Redis, Migrate, Backend, Frontend, Caddy, Prometheus, Grafana, Loki, Promtail):

```bash
# Executa a compilação e orquestração dos containers
make build

# Inicializa os serviços em background
make up

# Acompanha logs em tempo real
make logs

# Executa a suíte de testes ponta a ponta (E2E)
make e2e

# Encerra o ambiente local
make down
```

### Endpoints Úteis Locais
- **Interface Web:** [http://stock-pulse.localhost](http://stock-pulse.localhost) ou `http://localhost:3000`
- **API Backend:** [http://api.stock-pulse.localhost](http://api.stock-pulse.localhost) ou `http://localhost:8080`
- **Documentação Swagger (OpenAPI):** `http://localhost:8080/api/v1/swagger`
- **Painel Grafana:** [http://localhost:3001](http://localhost:3001) (usuário `GRAFANA_USER`, padrão `admin`; senha definida em `GRAFANA_PASSWORD` no `.env`)

---

## 🏗️ Migrações de Banco de Dados

Crie novas migrações estruturais de banco de dados rodando:
```bash
make migrate-create
```
*(Solicita o nome da migração e cria os respectivos arquivos `.up.sql` e `.down.sql` no diretório `backend/migrations`).*

---

## 🧪 Testes Automatizados e Cobertura

### Backend (Golang)
Validações unitárias extensivas cobrindo regras financeiras, handlers, serviços e repositórios usando `pgxmock` e `miniredis`:
```bash
cd backend
./scripts/check_coverage.sh # Executa go test -race -cover e exige 100% nos 17 pacotes
# Ou execução rápida (sem -race nem gate de cobertura): make test-backend
```

### Frontend (Next.js)
Testes unitários e de renderização de componentes com `Vitest` e `React Testing Library`:
```bash
cd frontend
npm run test:coverage
# Ou via atalho do Makefile: make test-frontend
```

### Testes Ponta a Ponta (E2E)
Suíte completa de validação usando **Playwright**.
- **Isolamento de Banco:** O script `scripts/run-e2e.sh` cria um banco de dados temporário `stockpulse_test` no PostgreSQL (`CREATE DATABASE stockpulse_test`), sobe `backend` com `MOCK_EXTERNAL_APIS=true` e `migrate` apontando para esse banco, executa os testes no container oficial do Playwright, reverte a stack para o banco de desenvolvimento e remove `stockpulse_test` (`DROP DATABASE`).
```bash
make e2e
```

---

## 🏠 Deploy Automático no Homelab (GHCR)

O fluxo de entrega contínua para homelab funciona no modelo **pull-based** (sem abrir portas no roteador e sem guardar credenciais do servidor no GitHub):

1. Após o merge na `master` e a aprovação do CI (`Backend CI` + `Frontend CI`), o workflow [`.github/workflows/ci.yml`](.github/workflows/ci.yml) publica as imagens `stock-pulse-backend` e `stock-pulse-frontend` no **`ghcr.io`** com as tags `:latest`, `:master` e `:sha-<commit>`.
2. No homelab, basta configurar no `.env`:
   ```dotenv
   COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.ghcr.yml
   GHCR_OWNER=seu-usuario-github
   ```
   *(Para build local de produção sem GHCR, basta omitir o `docker-compose.ghcr.yml`.)*
3. Um `systemd timer` executa [`scripts/deploy-homelab.sh`](scripts/deploy-homelab.sh) a cada 1 minuto com trava `flock`, verifica se as imagens `:sha-<commit>` já estão prontas no `ghcr.io`, gera backup automático comprimido do Postgres (`pg_dump | gzip`) antes de novas migrations SQL, executa `git pull --ff-only`, `docker compose pull` / `up -d` e valida `/healthz`.

Consulte o passo a passo completo de instalação, logs, rollback (`IMAGE_TAG=sha-<commit>`) e restauração de backups em [`docs/homelab_deploy.md`](docs/homelab_deploy.md).

---

## ☁️ Arquitetura de Implantação Cloud Free-Tier

Desenhada para hospedagem de baixo/zero custo distribuída ou self-hosted em nuvem (também compatível com `docker-compose.prod.yml` em VPS):
- **Frontend Next.js:** [Vercel](https://vercel.com/) (Next.js com CDN Global).
- **Backend Go:** [Koyeb](https://koyeb.com/) (Instância Docker Eco gratuita) ou VM `e2-micro` na GCP.
- **Banco PostgreSQL:** [Supabase](https://supabase.com/) (PostgreSQL gerenciado gratuito até 500MB).
- **Redis & WebSockets:** [Redis Cloud](https://redis.com/try-free/) (Cluster Redis gerenciado gratuito de 30MB).

---

## ⚖️ Licença (License)

Este software é licenciado sob a licença **AGPLv3 (GNU Affero General Public License v3.0)**.
O código fonte do sistema deve obrigatoriamente permanecer aberto. Qualquer alteração, refinamento ou trabalho derivado disponibilizado como serviço web exige a disponibilização pública dos códigos-fonte correspondentes sob os mesmos termos de licenciamento.

Consulte o arquivo [`LICENSE`](LICENSE) para ler os termos integrais.
