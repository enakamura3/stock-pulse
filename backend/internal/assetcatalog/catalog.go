package assetcatalog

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

// Repository define as operações de persistência do catálogo global de ativos.
type Repository interface {
	GetAssetMetadataByTicker(ctx context.Context, ticker string) (*asset.Asset, error)
	CreateAsset(ctx context.Context, ticker, name, assetType, currency string) (string, error)
}

type sectorUpdater interface {
	UpdateAssetSector(ctx context.Context, assetID, sector string) error
}

// Classifier define contrato opcional para classificação enriquecida (ex: categoria e setor B3).
type Classifier interface {
	ClassifyAsset(ctx context.Context, current asset.Asset, quote *market.Quote) (asset.Asset, error)
}

// Service centraliza a consulta e o auto-cadastro (onboarding) de ativos de renda variável.
type Service struct {
	repo          Repository
	quoteProvider market.QuoteProvider
	classifier    Classifier
}

// NewService cria um novo serviço de catálogo de ativos.
func NewService(repo Repository, quoteProvider market.QuoteProvider, classifier Classifier) *Service {
	return &Service{
		repo:          repo,
		quoteProvider: quoteProvider,
		classifier:    classifier,
	}
}

// EnsureAsset busca o ativo localmente ou valida no provedor de mercado e registra no catálogo.
func (s *Service) EnsureAsset(ctx context.Context, rawTicker, requestedAssetType string) (*asset.Asset, error) {
	ticker := market.CleanTicker(rawTicker)
	if ticker == "" {
		return nil, errors.New("ticker inválido")
	}

	meta, err := s.repo.GetAssetMetadataByTicker(ctx, ticker)
	if err == nil && meta != nil {
		return meta, nil
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("erro ao consultar ativo no banco: %w", err)
	}

	if s.quoteProvider == nil {
		return nil, errors.New("provedor de mercado indisponível")
	}

	slog.InfoContext(ctx, "ativo não existe na base, importando", slog.String("ticker", ticker))
	quote, err := s.quoteProvider.GetQuote(ctx, ticker)
	if err != nil {
		return nil, fmt.Errorf("ativo '%s' não encontrado no mercado: %w", ticker, err)
	}

	assetType := strings.ToUpper(strings.TrimSpace(requestedAssetType))
	sector := ""
	if assetType == "" {
		if s.classifier != nil {
			classified, _ := s.classifier.ClassifyAsset(ctx, asset.Asset{
				Ticker:   ticker,
				Name:     quote.Name,
				Currency: quote.Currency,
			}, quote)
			assetType = classified.AssetType
			sector = classified.Sector
		} else {
			assetType = asset.DetermineType(ticker, asset.ClassificationInput{
				Name:           quote.Name,
				Currency:       quote.Currency,
				Exchange:       quote.Exchange,
				InstrumentType: quote.InstrumentType,
			})
		}
	}

	assetID, err := s.repo.CreateAsset(ctx, ticker, quote.Name, assetType, quote.Currency)
	if err != nil {
		return nil, fmt.Errorf("erro ao registrar ativo localmente: %w", err)
	}

	if sector != "" {
		if su, ok := s.repo.(sectorUpdater); ok {
			_ = su.UpdateAssetSector(ctx, assetID, sector)
		}
	}

	return &asset.Asset{
		ID:        assetID,
		Ticker:    ticker,
		Name:      quote.Name,
		AssetType: assetType,
		Sector:    sector,
		Currency:  quote.Currency,
	}, nil
}
