package alert

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/market"
)

// AlertRepository define as operações de banco de dados necessárias para alertas.
type AlertRepository interface {
	GetAssetByTicker(ctx context.Context, ticker string) (string, error)
	CreateAsset(ctx context.Context, ticker, name, assetType, currency string) (string, error)
	CreateAlert(ctx context.Context, a *Alert) error
	GetAlertsByUserID(ctx context.Context, userID string) ([]*Alert, error)
	DeleteAlert(ctx context.Context, id string, userID string) error
	GetActiveAlerts(ctx context.Context) ([]*Alert, error)
	MarkAlertTriggered(ctx context.Context, id string) error
	ToggleAlertStatus(ctx context.Context, id string, userID string) (string, error)
}

// Service implementa a lógica de negócios para gerenciamento e criação de alertas de preços.
type Service struct {
	repo           AlertRepository
	marketProvider market.QuoteProvider
}

// NewService cria uma nova instância de AlertService.
func NewService(repo AlertRepository, provider market.QuoteProvider) *Service {
	return &Service{
		repo:           repo,
		marketProvider: provider,
	}
}

// CreateAlert valida dados, auto-descobre o ativo se necessário e persiste o alerta.
func (s *Service) CreateAlert(ctx context.Context, userID, ticker string, targetPrice float64, condition string) (*Alert, error) {
	ticker = market.CleanTicker(ticker)
	condition = strings.ToUpper(strings.TrimSpace(condition))

	if ticker == "" {
		return nil, errors.New("o ticker do ativo não pode ser vazio")
	}
	if targetPrice <= 0 {
		return nil, errors.New("o preço alvo deve ser maior do que zero")
	}
	if condition != "ABOVE" && condition != "BELOW" {
		return nil, errors.New("a condição de alerta deve ser 'ABOVE' (acima de) ou 'BELOW' (abaixo de)")
	}

	// 1. Tenta recuperar o ID do ativo no banco de dados local
	assetID, err := s.repo.GetAssetByTicker(ctx, ticker)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("erro ao consultar ativo no banco: %w", err)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		// 2. Se o ativo for inédito, consulta no provedor Yahoo Finance para validar sua existência
		slog.InfoContext(ctx, "ativo não encontrado localmente, validando no provedor", slog.String("ticker", ticker))
		quote, err := s.marketProvider.GetQuote(ctx, ticker)
		if err != nil {
			return nil, fmt.Errorf("o ativo '%s' não existe ou não é suportado pelo provedor de mercado: %w", ticker, err)
		}

		// 3. Cadastra o ativo de forma inteligente no banco local
		assetType := asset.DetermineType(ticker, asset.ClassificationInput{
			Name:           quote.Name,
			Currency:       quote.Currency,
			Exchange:       quote.Exchange,
			InstrumentType: quote.InstrumentType,
		})

		assetID, err = s.repo.CreateAsset(ctx, ticker, quote.Name, assetType, quote.Currency)
		if err != nil {
			return nil, fmt.Errorf("erro ao registrar o novo ativo no banco de dados: %w", err)
		}
		slog.InfoContext(ctx, "novo ativo cadastrado com sucesso", slog.String("ticker", ticker), slog.String("asset_id", assetID))
	}

	// 4. Cria e salva o alerta como ACTIVE
	alert := &Alert{
		UserID:      userID,
		AssetID:     assetID,
		TargetPrice: targetPrice,
		Condition:   condition,
		Status:      "ACTIVE",
	}

	err = s.repo.CreateAlert(ctx, alert)
	if err != nil {
		return nil, fmt.Errorf("erro ao criar alerta no banco: %w", err)
	}

	// Preenche campos auxiliares para retornar à API
	alert.Ticker = ticker
	return alert, nil
}

// GetAlerts resgata a lista de todos os alertas do usuário (Anti-IDOR).
func (s *Service) GetAlerts(ctx context.Context, userID string) ([]*Alert, error) {
	if userID == "" {
		return nil, errors.New("ID de usuário inválido")
	}
	return s.repo.GetAlertsByUserID(ctx, userID)
}

// DeleteAlert remove o alerta de preço de forma segura (Anti-IDOR).
func (s *Service) DeleteAlert(ctx context.Context, id string, userID string) error {
	if id == "" || userID == "" {
		return errors.New("parâmetros inválidos para deleção")
	}
	return s.repo.DeleteAlert(ctx, id, userID)
}

// ToggleAlert alterna o status de ativação do alerta ('ACTIVE' <-> 'DISABLED') com segurança (Anti-IDOR).
func (s *Service) ToggleAlert(ctx context.Context, id string, userID string) (string, error) {
	if id == "" || userID == "" {
		return "", errors.New("parâmetros inválidos para toggle")
	}
	return s.repo.ToggleAlertStatus(ctx, id, userID)
}
