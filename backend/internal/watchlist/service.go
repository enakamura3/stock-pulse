package watchlist

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/onigiri/stock-pulse/backend/internal/asset"
	"github.com/onigiri/stock-pulse/backend/internal/market"
)

// WatchlistRepository define as operações de banco de dados.
type WatchlistRepository interface {
	CreateWatchlist(ctx context.Context, userID, name string) (*Watchlist, error)
	GetWatchlistsByUserID(ctx context.Context, userID string) ([]Watchlist, error)
	GetWatchlistByID(ctx context.Context, id, userID string) (*Watchlist, error)
	DeleteWatchlist(ctx context.Context, id, userID string) error
	GetAssetByTicker(ctx context.Context, ticker string) (string, error)
	CreateAsset(ctx context.Context, ticker, name, assetType, currency string) (string, error)
	AddWatchlistItem(ctx context.Context, watchlistID, assetID string) (*Item, error)
	RemoveWatchlistItem(ctx context.Context, watchlistID, ticker string) error
	GetWatchlistItems(ctx context.Context, watchlistID string) ([]Item, error)
}

// MarketService define as operações de mercado suportadas.
type MarketService interface {
	GetQuote(ctx context.Context, ticker string) (*market.Quote, error)
	GetFundamentals(ctx context.Context, ticker string) (*market.Fundamentals, error)
}

// Service implementa as regras de negócio de favoritos e orquestração de cotações.
type Service struct {
	repo           WatchlistRepository
	marketService  MarketService
	marketProvider market.QuoteProvider
}

// NewService cria uma nova instância de Service.
func NewService(repo WatchlistRepository, marketService MarketService, marketProvider market.QuoteProvider) *Service {
	return &Service{
		repo:           repo,
		marketService:  marketService,
		marketProvider: marketProvider,
	}
}

// CreateWatchlist cria uma nova lista de favoritos para o usuário.
func (s *Service) CreateWatchlist(ctx context.Context, userID, name string) (*Watchlist, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, errors.New("o nome da watchlist não pode ser vazio")
	}
	return s.repo.CreateWatchlist(ctx, userID, name)
}

// GetWatchlists lista as listas do usuário. Cria a padrão "Favoritos" se nenhuma existir.
func (s *Service) GetWatchlists(ctx context.Context, userID string) ([]Watchlist, error) {
	lists, err := s.repo.GetWatchlistsByUserID(ctx, userID)
	if err != nil {
		return nil, err
	}

	// UX Onboarding: Cria lista "Favoritos" se o usuário acabou de criar a conta
	if len(lists) == 0 {
		slog.InfoContext(ctx, "usuário não possui listas, criando padrão 'Favoritos'", slog.String("user_id", userID))
		w, err := s.repo.CreateWatchlist(ctx, userID, "Favoritos")
		if err != nil {
			return nil, fmt.Errorf("falha ao criar watchlist de onboarding: %w", err)
		}
		lists = append(lists, *w)
	}

	return lists, nil
}

// GetWatchlist resgata os detalhes da lista de favoritos com todas as cotações em tempo real agregadas.
func (s *Service) GetWatchlist(ctx context.Context, id, userID string) (*Watchlist, error) {
	// Anti-IDOR: Valida se a lista pertence ao usuário solicitante
	w, err := s.repo.GetWatchlistByID(ctx, id, userID)
	if err != nil {
		return nil, errors.New("lista de favoritos não encontrada ou permissão negada")
	}

	items, err := s.repo.GetWatchlistItems(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("erro ao carregar itens da lista: %w", err)
	}

	// Agrega cotações em tempo real e fundamentos para cada item
	for i := range items {
		quote, err := s.marketService.GetQuote(ctx, items[i].Ticker)
		if err != nil {
			slog.WarnContext(ctx, "falha ao injetar cotação para item da watchlist", slog.String("ticker", items[i].Ticker), slog.Any("error", err))
			continue
		}
		items[i].Price = quote.Price
		items[i].Change = quote.Change
		items[i].ChangePercent = quote.ChangePercent

		fund, errF := s.marketService.GetFundamentals(ctx, items[i].Ticker)
		if errF == nil && fund != nil {
			items[i].GrahamValue = fund.GrahamValue
			items[i].BazinValue = fund.BazinValue
		}
	}

	w.Items = items
	return w, nil
}

// DeleteWatchlist remove a lista do banco de dados (Criação de Cascading apaga os itens automaticamente).
func (s *Service) DeleteWatchlist(ctx context.Context, id, userID string) error {
	return s.repo.DeleteWatchlist(ctx, id, userID)
}

// AddAssetToWatchlist adiciona o ativo à lista, importando metadados dinamicamente do Yahoo se inédito.
func (s *Service) AddAssetToWatchlist(ctx context.Context, watchlistID, userID, ticker string) (*Item, error) {
	ticker = market.CleanTicker(ticker)
	if ticker == "" {
		return nil, errors.New("ticker inválido")
	}

	// Anti-IDOR: Valida se a watchlist pertence de fato ao usuário logado
	_, err := s.repo.GetWatchlistByID(ctx, watchlistID, userID)
	if err != nil {
		return nil, errors.New("lista de favoritos não encontrada ou acesso não autorizado")
	}

	// Passo 1: Verifica se o ativo já existe no banco de dados local
	assetID, err := s.repo.GetAssetByTicker(ctx, ticker)
	if err != nil {
		// Passo 2: Se não existir, busca metadados ricos do Yahoo Finance (Auto-Import/Onboarding)
		slog.InfoContext(ctx, "ativo não existe localmente, buscando metadados no provedor", slog.String("ticker", ticker))
		quote, err := s.marketProvider.GetQuote(ctx, ticker)
		if err != nil {
			return nil, fmt.Errorf("ativo '%s' não foi encontrado ou não é suportado pelo provedor de mercado: %w", ticker, err)
		}

		// Passo 3: Cria o ativo localmente salvando Ticker, Nome, Tipo e Moeda
		assetType := asset.DetermineType(ticker, asset.ClassificationInput{
			Name:           quote.Name,
			Currency:       quote.Currency,
			Exchange:       quote.Exchange,
			InstrumentType: quote.InstrumentType,
		})

		assetID, err = s.repo.CreateAsset(ctx, ticker, quote.Name, assetType, quote.Currency)
		if err != nil {
			return nil, fmt.Errorf("erro ao registrar novo ativo no banco: %w", err)
		}
		slog.InfoContext(ctx, "ativo cadastrado com sucesso", slog.String("ticker", ticker), slog.String("asset_id", assetID))
	}

	// Passo 4: Vincula o ativo na Watchlist do usuário
	return s.repo.AddWatchlistItem(ctx, watchlistID, assetID)
}

// RemoveAssetFromWatchlist desvincula o ativo da lista de favoritos do usuário.
func (s *Service) RemoveAssetFromWatchlist(ctx context.Context, watchlistID, userID, ticker string) error {
	ticker = market.CleanTicker(ticker)

	// Anti-IDOR: Valida se a lista pertence de fato ao usuário solicitante
	_, err := s.repo.GetWatchlistByID(ctx, watchlistID, userID)
	if err != nil {
		return errors.New("lista de favoritos não encontrada ou permissão negada")
	}

	return s.repo.RemoveWatchlistItem(ctx, watchlistID, ticker)
}
