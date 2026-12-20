'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import AssetSearch from '@/components/dashboard/AssetSearch';
import { Quote, SearchResult, Watchlist } from '@/components/dashboard/types';
import { formatMoney, formatPercentage, getAssetCategory, isB3TickerLocal } from '@/components/portfolio/helpers';
import { apiFetch } from '@/lib/api';

interface TickerHeroHeaderProps {
  tickerParam: string;
  quote: Quote | null;
  isLoadingQuote: boolean;
  quoteError: string | null;
  assetType?: string;
  priceFlashing: Record<string, 'up' | 'down'>;
  activeFavorited: boolean;
  isAddingToWatchlist: boolean;
  watchlists: Watchlist[];
  activeWatchlistId: string;
  onSelectWatchlist: (id: string) => void;
  onToggleFavorite: () => void;
  onOpenAlertModal: () => void;
  onOpenTransactionModal: () => void;
  onRefreshQuote: () => void;
  onSelectSearchTicker: (ticker: string) => void;
  onBack: () => void;
}

export default function TickerHeroHeader({
  tickerParam,
  quote,
  isLoadingQuote,
  quoteError,
  assetType,
  priceFlashing,
  activeFavorited,
  isAddingToWatchlist,
  watchlists,
  activeWatchlistId,
  onSelectWatchlist,
  onToggleFavorite,
  onOpenAlertModal,
  onOpenTransactionModal,
  onRefreshQuote,
  onSelectSearchTicker,
  onBack,
}: TickerHeroHeaderProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      setShowDropdown(false);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await apiFetch(`/assets/search?q=${encodeURIComponent(searchQuery.trim())}`);
        if (res.ok) {
          setSearchResults((await res.json()) || []);
          setShowDropdown(true);
        }
      } catch (e) {
        console.error('Erro na busca de ativos:', e);
      } finally {
        setIsSearching(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  const displayTicker = quote?.ticker || tickerParam;
  const currency = quote?.currency || (isB3TickerLocal(displayTicker) ? 'BRL' : 'USD');
  const categoryLabel = assetType ? getAssetCategory(assetType) : null;
  const flashDir = quote ? priceFlashing[quote.ticker] : undefined;
  const isPositive = quote ? quote.change >= -1e-6 : true;

  return (
    <div className="flex-col gap-md w-full">
      {/* Barra superior: Voltar, Trilha Terminal & Busca Rápida */}
      <div className="flex-row justify-between items-center flex-wrap gap-md">
        <div className="flex-row items-center gap-sm flex-wrap">
          <button
            type="button"
            onClick={onBack}
            className="btn-secondary font-mono"
            style={{ padding: '0.4rem 0.75rem', fontSize: '0.78rem' }}
          >
            ← Voltar
          </button>
          <span className="font-mono text-xs text-muted">
            <Link href="/dashboard/portfolio" style={{ color: 'var(--text-secondary)', textDecoration: 'none' }}>
              carteira
            </Link>
            {' / '}
            <span className="text-accent">assets/{displayTicker}.inspect</span>
          </span>
        </div>

        <div style={{ flex: '1 1 280px', maxWidth: '420px' }}>
          <AssetSearch
            searchQuery={searchQuery}
            searchResults={searchResults}
            isSearching={isSearching}
            showDropdown={showDropdown}
            onSearchChange={setSearchQuery}
            onFocus={() => {
              if (searchResults.length > 0) setShowDropdown(true);
            }}
            onSelectAsset={(selected) => {
              setSearchQuery('');
              setShowDropdown(false);
              onSelectSearchTicker(selected);
            }}
          />
        </div>
      </div>

      {/* Card Principal do Ativo */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="terminal-bar">
          <div className="flex-row items-center gap-xs font-mono">
            <span className="text-accent font-bold">▸</span>
            <span style={{ color: 'var(--text-secondary)' }}>market/quote.live</span>
          </div>
          <div className="flex-row items-center gap-xs">
            {categoryLabel && categoryLabel !== 'Desconhecido' && (
              <span className="badge badge-neutral font-mono" style={{ fontSize: '0.68rem' }}>
                {categoryLabel}
              </span>
            )}
            <span className="badge badge-neutral font-mono" style={{ fontSize: '0.68rem' }}>
              {currency}
            </span>
          </div>
        </div>

        <div style={{ padding: '1.5rem' }}>
          {isLoadingQuote && !quote ? (
            <div className="flex-row items-center justify-center gap-md" style={{ minHeight: '140px' }}>
              <span className="loading-spinner" style={{ borderTopColor: 'var(--accent-color)', width: 32, height: 32 }} />
              <span className="font-mono text-secondary text-sm">Carregando cotação de {tickerParam}...</span>
            </div>
          ) : quoteError && !quote ? (
            <div className="alert-error font-mono" style={{ margin: 0 }}>
              ⚠️ {quoteError}
            </div>
          ) : (
            <div className="flex-col gap-lg">
              <div className="flex-row justify-between items-start flex-wrap gap-md">
                <div>
                  <div className="flex-row items-center gap-sm flex-wrap">
                    <h1
                      className="font-mono font-bold"
                      style={{ fontSize: '2rem', margin: 0, color: 'var(--text-primary)', letterSpacing: '-0.02em' }}
                    >
                      {displayTicker}
                    </h1>
                    {watchlists.length > 0 && (
                      <button
                        type="button"
                        onClick={onToggleFavorite}
                        disabled={isAddingToWatchlist}
                        title={activeFavorited ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos'}
                        aria-label={activeFavorited ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos'}
                        style={{
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          fontSize: '1.5rem',
                          color: activeFavorited ? 'var(--color-warning)' : 'var(--text-muted)',
                          padding: 0,
                          lineHeight: 1,
                        }}
                      >
                        {activeFavorited ? '★' : '☆'}
                      </button>
                    )}
                    {watchlists.length > 1 && (
                      <select
                        aria-label="Selecionar lista de favoritos"
                        value={activeWatchlistId}
                        onChange={(e) => onSelectWatchlist(e.target.value)}
                        className="form-input font-mono"
                        style={{
                          width: 'auto',
                          padding: '0.2rem 0.5rem',
                          fontSize: '0.72rem',
                          background: 'var(--input-bg)',
                        }}
                      >
                        {watchlists.map((wl) => (
                          <option key={wl.id} value={wl.id} style={{ background: 'var(--option-bg)', color: 'var(--option-color)' }}>
                            {wl.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.92rem', color: 'var(--text-secondary)' }}>
                    {quote?.name || displayTicker}
                  </p>
                </div>

                {/* Ações Rápidas */}
                <div className="flex-row items-center gap-sm flex-wrap">
                  <button
                    type="button"
                    className="primary-button"
                    onClick={onOpenTransactionModal}
                    style={{ padding: '0.45rem 0.9rem', fontSize: '0.8rem' }}
                  >
                    + Lançar Operação
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onOpenAlertModal}
                    disabled={!quote}
                    style={{ padding: '0.45rem 0.85rem', fontSize: '0.8rem' }}
                  >
                    🔔 Criar Alerta
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onRefreshQuote}
                    style={{ padding: '0.45rem 0.85rem', fontSize: '0.8rem' }}
                  >
                    🔄 Atualizar
                  </button>
                </div>
              </div>

              {quote && (
                <>
                  {/* Preço e Variação */}
                  <div className="flex-row items-baseline gap-md flex-wrap">
                    <span
                      className="font-mono font-bold"
                      style={{
                        fontSize: '2.5rem',
                        letterSpacing: '-0.02em',
                        fontVariantNumeric: 'tabular-nums',
                        color:
                          flashDir === 'up'
                            ? 'var(--color-success)'
                            : flashDir === 'down'
                              ? 'var(--color-danger)'
                              : 'var(--text-primary)',
                        transition: 'color 0.2s ease',
                      }}
                    >
                      {formatMoney(quote.price, currency)}
                    </span>
                    <span
                      className={`badge ${isPositive ? 'badge-success' : 'badge-danger'} font-mono`}
                      style={{ fontSize: '0.95rem', fontWeight: 700, padding: '0.25rem 0.65rem', fontVariantNumeric: 'tabular-nums' }}
                    >
                      {isPositive ? '▲' : '▼'} {formatPercentage(quote.change_percent)} ({isPositive ? '+' : ''}
                      {formatMoney(quote.change, currency)})
                    </span>
                  </div>

                  {/* Grid Intradiário */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                      gap: '0.75rem',
                    }}
                  >
                    <div style={{ background: 'var(--input-bg)', padding: '0.65rem 0.85rem', borderRadius: '4px', border: '1px solid var(--panel-border)' }}>
                      <span className="font-mono text-muted" style={{ display: 'block', fontSize: '0.66rem', textTransform: 'uppercase', marginBottom: '0.15rem' }}>
                        Abertura
                      </span>
                      <span className="font-mono font-bold" style={{ fontSize: '0.92rem', fontVariantNumeric: 'tabular-nums' }}>
                        {quote.open && quote.open > 1e-6 ? formatMoney(quote.open, currency) : '—'}
                      </span>
                    </div>
                    <div style={{ background: 'var(--input-bg)', padding: '0.65rem 0.85rem', borderRadius: '4px', border: '1px solid var(--panel-border)' }}>
                      <span className="font-mono text-muted" style={{ display: 'block', fontSize: '0.66rem', textTransform: 'uppercase', marginBottom: '0.15rem' }}>
                        Fech. Anterior
                      </span>
                      <span className="font-mono font-bold" style={{ fontSize: '0.92rem', fontVariantNumeric: 'tabular-nums' }}>
                        {quote.previous_close && quote.previous_close > 1e-6 ? formatMoney(quote.previous_close, currency) : '—'}
                      </span>
                    </div>
                    <div style={{ background: 'var(--input-bg)', padding: '0.65rem 0.85rem', borderRadius: '4px', border: '1px solid var(--panel-border)' }}>
                      <span className="font-mono text-muted" style={{ display: 'block', fontSize: '0.66rem', textTransform: 'uppercase', marginBottom: '0.15rem' }}>
                        Mínima (Dia)
                      </span>
                      <span className="font-mono font-bold" style={{ fontSize: '0.92rem', fontVariantNumeric: 'tabular-nums' }}>
                        {quote.low > 1e-6 ? formatMoney(quote.low, currency) : '—'}
                      </span>
                    </div>
                    <div style={{ background: 'var(--input-bg)', padding: '0.65rem 0.85rem', borderRadius: '4px', border: '1px solid var(--panel-border)' }}>
                      <span className="font-mono text-muted" style={{ display: 'block', fontSize: '0.66rem', textTransform: 'uppercase', marginBottom: '0.15rem' }}>
                        Máxima (Dia)
                      </span>
                      <span className="font-mono font-bold" style={{ fontSize: '0.92rem', fontVariantNumeric: 'tabular-nums' }}>
                        {quote.high > 1e-6 ? formatMoney(quote.high, currency) : '—'}
                      </span>
                    </div>
                    <div style={{ background: 'var(--input-bg)', padding: '0.65rem 0.85rem', borderRadius: '4px', border: '1px solid var(--panel-border)' }}>
                      <span className="font-mono text-muted" style={{ display: 'block', fontSize: '0.66rem', textTransform: 'uppercase', marginBottom: '0.15rem' }}>
                        Volume
                      </span>
                      <span className="font-mono font-bold" style={{ fontSize: '0.92rem', fontVariantNumeric: 'tabular-nums' }}>
                        {quote.volume > 0 ? new Intl.NumberFormat('pt-BR').format(quote.volume) : '—'}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
