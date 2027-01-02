package alert

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/market"
)

// AlertRepository define as operações de banco de dados necessárias para alertas.
type AlertRepository interface {
	CreateAlert(ctx context.Context, a *Alert) error
	GetAlertsByUserID(ctx context.Context, userID string) ([]*Alert, error)
	DeleteAlert(ctx context.Context, id string, userID string) error
	GetActiveAlerts(ctx context.Context) ([]*Alert, error)
	MarkAlertTriggered(ctx context.Context, id string) error
	ToggleAlertStatus(ctx context.Context, id string, userID string) (string, error)
}

// AssetEnsurer define o contrato para consulta e auto-cadastro de ativos no catálogo global.
type AssetEnsurer interface {
	EnsureAsset(ctx context.Context, ticker, requestedAssetType string) (*asset.Asset, error)
}

// Service implementa a lógica de negócios para gerenciamento e criação de alertas de preços.
type Service struct {
	repo         AlertRepository
	assetEnsurer AssetEnsurer
}

// NewService cria uma nova instância de AlertService.
func NewService(repo AlertRepository, assetEnsurer AssetEnsurer) *Service {
	return &Service{
		repo:         repo,
		assetEnsurer: assetEnsurer,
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

	ensured, err := s.assetEnsurer.EnsureAsset(ctx, ticker, "")
	if err != nil {
		return nil, err
	}

	alert := &Alert{
		UserID:      userID,
		AssetID:     ensured.ID,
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
