'use client';

import React, { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useAuth } from '@/context/AuthContext';
import { apiFetch } from '@/lib/api';
import AppSidebar from '@/components/AppSidebar';
import CreateAlertModal from '@/components/dashboard/CreateAlertModal';
import TransactionModal from '@/components/portfolio/modals/TransactionModal';
import { Quote, Watchlist } from '@/components/dashboard/types';
import { SearchResult, TxModalType, Position } from '@/components/portfolio/types';
import {
  formatMoney,
  formatUnitPriceInput,
  getAvailableSellQuantity,
  getLocalDateString,
  isB3TickerLocal,
  normalizeTickerKey,
  parseCurrency,
  resolveSuggestedAssetType,
  validateAndBuildStandardTxPayload,
} from '@/components/portfolio/helpers';
import { buildTickerHref } from '@/components/ui/TickerLink';
import TickerHeroHeader from '@/components/asset/TickerHeroHeader';
import TickerCustodySection from '@/components/asset/TickerCustodySection';
import TickerFundamentalsSection from '@/components/asset/TickerFundamentalsSection';
import TickerDividendsSection from '@/components/asset/TickerDividendsSection';
import {
  AssetDividendItem,
  FundamentalsDTO,
  HistoricalPricePoint,
  TickerCustodyResponse,
  TickerPortfolioPosition,
} from '@/components/asset/types';

const TickerPriceChart = dynamic(() => import('@/components/asset/TickerPriceChart'), { ssr: false });

function AssetDetailContent({ routeTicker }: { routeTicker: string }) {
  const { user, logout, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlPortfolioParam = searchParams?.get('portfolio') || '';

  const decodedTicker = (() => {
    try {
      return decodeURIComponent(routeTicker || '').trim().toUpperCase();
    } catch {
      return (routeTicker || '').trim().toUpperCase();
    }
  })();

  // Dados de mercado
  const [quote, setQuote] = useState<Quote | null>(null);
  const [isLoadingQuote, setIsLoadingQuote] = useState(true);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [period, setPeriod] = useState('1Y');
  const [historyData, setHistoryData] = useState<HistoricalPricePoint[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(true);

  const [fundamentals, setFundamentals] = useState<FundamentalsDTO | null>(null);
  const [isLoadingFundamentals, setIsLoadingFundamentals] = useState(true);

  const [assetDividends, setAssetDividends] = useState<AssetDividendItem[]>([]);
  const [isLoadingDividends, setIsLoadingDividends] = useState(true);

  // Custódia multi-carteira
  const [custody, setCustody] = useState<TickerCustodyResponse | null>(null);
  const [isLoadingCustody, setIsLoadingCustody] = useState(true);
  const [custodyError, setCustodyError] = useState<string | null>(null);
  const [selectedPortfolioId, setSelectedPortfolioId] = useState<string>('CONSOLIDATED');
  const userSelectedPortfolioRef = useRef(false);

  // Watchlists
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [activeWatchlistId, setActiveWatchlistId] = useState('');
  const [isAddingToWatchlist, setIsAddingToWatchlist] = useState(false);

  // WebSocket
  const [ws, setWs] = useState<WebSocket | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [priceFlashing, setPriceFlashing] = useState<Record<string, 'up' | 'down'>>({});

  // Modal de Alerta
  const [showAlertModal, setShowAlertModal] = useState(false);
  const [alertTargetPrice, setAlertTargetPrice] = useState('');
  const [alertCondition, setAlertCondition] = useState<'ABOVE' | 'BELOW'>('ABOVE');
  const [isCreatingAlert, setIsCreatingAlert] = useState(false);
  const [alertErrorMsg, setAlertErrorMsg] = useState<string | null>(null);
  const [alertSuccessMsg, setAlertSuccessMsg] = useState<string | null>(null);

  // Modal de Transação
  const [showTxModal, setShowTxModal] = useState(false);
  const [targetTxPortfolioId, setTargetTxPortfolioId] = useState('');
  const [txTicker, setTxTicker] = useState('');
  const [txAssetType, setTxAssetType] = useState('');
  const [txSearchQuery, setTxSearchQuery] = useState('');
  const [txSearchResults, setTxSearchResults] = useState<SearchResult[]>([]);
  const [isTxSearching, setIsTxSearching] = useState(false);
  const [showTxDropdown, setShowTxDropdown] = useState(false);
  const [txType, setTxType] = useState<TxModalType>('BUY');
  const [txQuantity, setTxQuantity] = useState<string | number>('');
  const [txUnitPrice, setTxUnitPrice] = useState<string | number>('');
  const [txFee, setTxFee] = useState<string | number>('');
  const [txExchangeRate, setTxExchangeRate] = useState<string | number>(1.0);
  const [txExecutedAt, setTxExecutedAt] = useState<string>(getLocalDateString());
  const [txAssetCurrency, setTxAssetCurrency] = useState('BRL');
  const [isAddingTx, setIsAddingTx] = useState(false);

  const loadQuote = useCallback(async (ticker: string) => {
    setIsLoadingQuote(true);
    setQuoteError(null);
    try {
      const res = await apiFetch(`/quotes/${encodeURIComponent(ticker)}`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok) {
        setQuote(data);
      } else {
        setQuoteError(data.error || 'Erro ao carregar cotação.');
      }
    } catch {
      setQuoteError('Falha ao se comunicar com o servidor.');
    } finally {
      setIsLoadingQuote(false);
    }
  }, []);

  const loadHistory = useCallback(async (ticker: string, rangePeriod: string) => {
    setIsLoadingHistory(true);
    try {
      const res = await apiFetch(
        `/quotes/${encodeURIComponent(ticker)}/history?range=${encodeURIComponent(rangePeriod)}`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        setHistoryData((await res.json()) || []);
      } else {
        setHistoryData([]);
      }
    } catch {
      setHistoryData([]);
    } finally {
      setIsLoadingHistory(false);
    }
  }, []);

  const loadFundamentals = useCallback(async (ticker: string) => {
    setIsLoadingFundamentals(true);
    try {
      const res = await apiFetch(`/quotes/${encodeURIComponent(ticker)}/fundamentals`, { cache: 'no-store' });
      if (res.ok) {
        setFundamentals(await res.json());
      } else {
        setFundamentals(null);
      }
    } catch {
      setFundamentals(null);
    } finally {
      setIsLoadingFundamentals(false);
    }
  }, []);

  const loadDividends = useCallback(async (ticker: string) => {
    setIsLoadingDividends(true);
    try {
      const res = await apiFetch(`/assets/${encodeURIComponent(ticker)}/dividends`, { cache: 'no-store' });
      if (res.ok) {
        setAssetDividends((await res.json()) || []);
      } else {
        setAssetDividends([]);
      }
    } catch {
      setAssetDividends([]);
    } finally {
      setIsLoadingDividends(false);
    }
  }, []);

  const loadCustody = useCallback(
    async (ticker: string) => {
      setIsLoadingCustody(true);
      setCustodyError(null);
      try {
        const res = await apiFetch(`/assets/${encodeURIComponent(ticker)}/custody`, { cache: 'no-store' });
        if (res.ok) {
          const data: TickerCustodyResponse = await res.json();
          setCustody(data);

          if (!userSelectedPortfolioRef.current) {
            if (urlPortfolioParam) {
              const matchesUrl =
                urlPortfolioParam === 'CONSOLIDATED' ||
                data.portfolios.some((p) => p.portfolio_id === urlPortfolioParam);
              if (matchesUrl) {
                setSelectedPortfolioId(urlPortfolioParam);
                return;
              }
            }

            const defaultPf = data.portfolios.find((p) => p.is_default);
            const activePfs = data.portfolios.filter((p) => p.status === 'ACTIVE');
            const historyPfs = data.portfolios.filter((p) => p.status !== 'NONE');

            if (defaultPf && defaultPf.status !== 'NONE') {
              setSelectedPortfolioId(defaultPf.portfolio_id);
            } else if (activePfs.length > 1) {
              setSelectedPortfolioId('CONSOLIDATED');
            } else if (activePfs.length === 1) {
              setSelectedPortfolioId(activePfs[0].portfolio_id);
            } else if (historyPfs.length > 0) {
              setSelectedPortfolioId(historyPfs[0].portfolio_id);
            } else if (defaultPf) {
              setSelectedPortfolioId(defaultPf.portfolio_id);
            } else if (data.portfolios.length > 0) {
              setSelectedPortfolioId(data.portfolios[0].portfolio_id);
            } else {
              setSelectedPortfolioId('CONSOLIDATED');
            }
          }
        } else {
          setCustodyError('Erro ao carregar dados da sua carteira.');
        }
      } catch {
        setCustodyError('Falha ao recuperar custódia do ativo.');
      } finally {
        setIsLoadingCustody(false);
      }
    },
    [urlPortfolioParam]
  );

  const loadWatchlistDetails = useCallback(async (id: string) => {
    try {
      const res = await apiFetch(`/watchlists/${id}`);
      if (res.ok) {
        const data = await res.json();
        setWatchlists((prev) => prev.map((w) => (w.id === id ? data : w)));
      }
    } catch (e) {
      console.error('Erro ao buscar detalhes da watchlist:', e);
    }
  }, []);

  const loadWatchlists = useCallback(async () => {
    try {
      const res = await apiFetch(`/watchlists`);
      if (res.ok) {
        const data: Watchlist[] = (await res.json()) || [];
        setWatchlists(data);
        if (data.length > 0) {
          setActiveWatchlistId(data[0].id);
          loadWatchlistDetails(data[0].id);
        }
      }
    } catch (e) {
      console.error('Erro ao buscar favoritos:', e);
    }
  }, [loadWatchlistDetails]);

  useEffect(() => {
    userSelectedPortfolioRef.current = false;
  }, [decodedTicker]);

  useEffect(() => {
    if (!user || !decodedTicker) return;
    loadQuote(decodedTicker);
    loadFundamentals(decodedTicker);
    loadDividends(decodedTicker);
    loadCustody(decodedTicker);
    loadWatchlists();
  }, [user, decodedTicker, loadQuote, loadFundamentals, loadDividends, loadCustody, loadWatchlists]);

  useEffect(() => {
    if (!user || !decodedTicker) return;
    loadHistory(decodedTicker, period);
  }, [user, decodedTicker, period, loadHistory]);

  // WebSocket em Tempo Real
  useEffect(() => {
    if (!user) return;
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const defaultWsHost = `${(typeof window !== 'undefined' && window.location.host) || 'localhost:8080'}/api/v1/ws`;
    const wsUrl = process.env.NEXT_PUBLIC_WS_URL || `${wsProto}//${defaultWsHost}`;

    let socket: WebSocket;
    let reconnectTimeout: ReturnType<typeof setTimeout>;

    const connect = () => {
      socket = new WebSocket(wsUrl);

      socket.onopen = () => {
        setWsConnected(true);
        setWs(socket);
      };

      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === 'quote' && payload.data) {
            const updatedQuote = payload.data as Quote;
            setQuote((current) => {
              if (current && normalizeTickerKey(updatedQuote.ticker) === normalizeTickerKey(current.ticker)) {
                const dir =
                  updatedQuote.price > current.price
                    ? 'up'
                    : updatedQuote.price < current.price
                      ? 'down'
                      : null;
                if (dir) {
                  setPriceFlashing((prev) => ({ ...prev, [current.ticker]: dir }));
                  setTimeout(() => {
                    setPriceFlashing((prev) => {
                      const copy = { ...prev };
                      delete copy[current.ticker];
                      return copy;
                    });
                  }, 1000);
                }
                return {
                  ...current,
                  price: updatedQuote.price,
                  change: updatedQuote.change ?? current.change,
                  change_percent: updatedQuote.change_percent ?? current.change_percent,
                  open: updatedQuote.open ?? current.open,
                  previous_close: updatedQuote.previous_close ?? current.previous_close,
                  high: updatedQuote.high ?? current.high,
                  low: updatedQuote.low ?? current.low,
                  volume: updatedQuote.volume ?? current.volume,
                };
              }
              return current;
            });
          }
        } catch (e) {
          console.error('[WS] Erro ao decodificar cotação:', e);
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        setWs(null);
        reconnectTimeout = setTimeout(connect, 5000);
      };

      socket.onerror = () => {
        socket.close();
      };
    };

    connect();
    return () => {
      if (socket) socket.close();
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
    };
  }, [user, decodedTicker]);

  const resolvedTicker = quote?.ticker || custody?.resolved_ticker || decodedTicker;

  useEffect(() => {
    if (ws && wsConnected && resolvedTicker) {
      ws.send(JSON.stringify({ action: 'subscribe', tickers: [resolvedTicker] }));
    }
  }, [ws, wsConnected, resolvedTicker]);

  // Busca no modal de transação
  useEffect(() => {
    if (!showTxModal || !txSearchQuery.trim() || txSearchQuery === txTicker) {
      setTxSearchResults([]);
      setShowTxDropdown(false);
      return;
    }
    const delay = setTimeout(async () => {
      setIsTxSearching(true);
      try {
        const res = await apiFetch(`/assets/search?q=${encodeURIComponent(txSearchQuery)}`);
        if (res.ok) {
          setTxSearchResults((await res.json()) || []);
          setShowTxDropdown(true);
        }
      } catch {
        setTxSearchResults([]);
      } finally {
        setIsTxSearching(false);
      }
    }, 350);
    return () => clearTimeout(delay);
  }, [showTxModal, txSearchQuery, txTicker]);

  const selectedPosition: TickerPortfolioPosition | null = (() => {
    if (!custody) return null;
    if (selectedPortfolioId === 'CONSOLIDATED') return custody.consolidated;
    return custody.portfolios.find((p) => p.portfolio_id === selectedPortfolioId) || custody.consolidated;
  })();

  const activeWL = watchlists.find((w) => w.id === activeWatchlistId);
  const isFavorited = Boolean(
    activeWL?.items?.some((item) => normalizeTickerKey(item.ticker) === normalizeTickerKey(resolvedTicker))
  );

  const handleToggleFavorite = async () => {
    if (activeWatchlistId && resolvedTicker) {
      setIsAddingToWatchlist(true);
      try {
        const targetItem = activeWL?.items?.find(
          (i) => normalizeTickerKey(i.ticker) === normalizeTickerKey(resolvedTicker)
        );
        if (targetItem) {
          const res = await apiFetch(`/watchlists/${activeWatchlistId}/items/${encodeURIComponent(targetItem.ticker)}`, {
            method: 'DELETE',
          });
          if (res.ok) await loadWatchlistDetails(activeWatchlistId);
        } else {
          const res = await apiFetch(`/watchlists/${activeWatchlistId}/items`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ticker: resolvedTicker }),
          });
          if (res.ok) await loadWatchlistDetails(activeWatchlistId);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setIsAddingToWatchlist(false);
      }
    }
  };

  const handleOpenAlertModal = () => {
    if (quote) {
      setAlertTargetPrice(quote.price.toString());
      setAlertCondition('ABOVE');
      setAlertErrorMsg(null);
      setAlertSuccessMsg(null);
      setShowAlertModal(true);
    }
  };

  const handleCreateAlertSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quote || !alertTargetPrice.trim()) return;
    setIsCreatingAlert(true);
    setAlertErrorMsg(null);
    setAlertSuccessMsg(null);

    try {
      const res = await apiFetch('/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker: quote.ticker,
          target_price: parseFloat(alertTargetPrice),
          condition: alertCondition,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setAlertSuccessMsg(
          `Alerta configurado com sucesso para ${quote.ticker} ${alertCondition === 'ABOVE' ? 'acima de' : 'abaixo de'} ${formatMoney(parseFloat(alertTargetPrice), quote.currency)}.`
        );
        setTimeout(() => {
          setShowAlertModal(false);
          setAlertSuccessMsg(null);
        }, 2500);
      } else {
        setAlertErrorMsg(data.error || 'Erro ao criar o alerta.');
      }
    } catch {
      setAlertErrorMsg('Falha ao se conectar com o servidor.');
    } finally {
      setIsCreatingAlert(false);
    }
  };

  const fetchUsdExchangeRate = async (): Promise<number> => {
    try {
      const fxRes = await apiFetch('/quotes/USDBRL=X', { cache: 'no-store' });
      if (fxRes.ok) return (await fxRes.json()).price || 5.25;
    } catch {}
    return 5.25;
  };

  const applyTxAssetMetadata = async (ticker: string, fallbackName = '', fallbackCurrency = 'BRL') => {
    setTxTicker(ticker);
    setTxSearchQuery(ticker);
    setShowTxDropdown(false);
    let curr = fallbackCurrency;
    let qName = fallbackName;
    let suggestedType = '';

    try {
      const res = await apiFetch(`/quotes/${encodeURIComponent(ticker)}`, { cache: 'no-store' });
      if (res.ok) {
        const q = await res.json();
        qName = q.name || qName;
        curr = q.currency || curr;
        suggestedType = q.suggested_asset_type || '';
        if (q.price > 1e-6) {
          setTxUnitPrice(formatUnitPriceInput(q.price));
        }
      }
    } catch {}

    setTxAssetCurrency(curr);
    setTxExchangeRate(curr === 'USD' ? await fetchUsdExchangeRate() : 1.0);

    const guessed = custody?.asset_type || resolveSuggestedAssetType(ticker, qName, curr, suggestedType);
    setTxAssetType(guessed);
  };

  const handleOpenTransactionModal = async (preferredPortfolioId?: string) => {
    const portfoliosList = custody?.portfolios || [];
    const defaultPf = portfoliosList.find((p) => p.is_default);
    const chosenId =
      preferredPortfolioId ||
      (selectedPortfolioId !== 'CONSOLIDATED' ? selectedPortfolioId : '') ||
      defaultPf?.portfolio_id ||
      portfoliosList[0]?.portfolio_id ||
      '';

    setTargetTxPortfolioId(chosenId);
    setTxType('BUY');
    setTxQuantity('');
    setTxFee('');
    setTxExecutedAt(getLocalDateString());
    const curr = quote?.currency || custody?.currency || (isB3TickerLocal(resolvedTicker) ? 'BRL' : 'USD');
    setTxTicker(resolvedTicker);
    setTxSearchQuery(resolvedTicker);
    setTxAssetCurrency(curr);
    setTxAssetType(custody?.asset_type || resolveSuggestedAssetType(resolvedTicker, quote?.name || '', curr, quote?.suggested_asset_type));
    setTxUnitPrice(quote?.price && quote.price > 1e-6 ? formatUnitPriceInput(quote.price) : '');
    setTxExchangeRate(1.0);
    setShowTxModal(true);

    if (curr === 'USD') {
      setTxExchangeRate(await fetchUsdExchangeRate());
    }
  };

  const handleSubmitTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    let portfolioId = targetTxPortfolioId;
    if (!portfolioId) {
      const pfRes = await apiFetch('/portfolios', { cache: 'no-store' });
      if (pfRes.ok) {
        const list = (await pfRes.json()) || [];
        const def = list.find((p: any) => p.is_default) || list[0];
        portfolioId = def?.id || '';
      }
    }
    if (!portfolioId) {
      alert('Nenhuma carteira disponível para lançar a operação.');
      return;
    }

    const parsedQty = parseFloat(txQuantity.toString());
    const parsedPrice = parseCurrency(txUnitPrice);
    const parsedFee = parseCurrency(txFee);
    const parsedRate = parseCurrency(txExchangeRate);

    let availableSellQty: number | undefined;
    if (txType === 'SELL' || txType === 'CONVERSION_OUT') {
      const pfCustody = custody?.portfolios?.find((p) => p.portfolio_id === portfolioId);
      if (pfCustody) {
        const unifiedTxs = pfCustody.transactions.map((t) => ({
          id: t.id,
          portfolio_id: t.portfolio_id,
          module: 'RV' as const,
          date: t.executed_at,
          asset_name: t.ticker || resolvedTicker,
          asset_type: t.asset_type || custody?.asset_type || '',
          type: t.type,
          quantity: t.quantity,
          unit_price: t.unit_price,
          exchange_rate: t.exchange_rate,
          total_value: t.total_cost,
          currency: t.currency || txAssetCurrency,
        }));
        const fallbackPositions: Position[] = [{
          asset_id: '',
          ticker: resolvedTicker,
          name: custody?.asset_name || resolvedTicker,
          type: custody?.asset_type || '',
          currency: custody?.currency || txAssetCurrency,
          quantity: pfCustody.quantity,
          average_price: pfCustody.average_price,
          total_cost: pfCustody.total_cost,
        }];
        availableSellQty = getAvailableSellQuantity(txTicker, txExecutedAt, fallbackPositions, unifiedTxs, null);
      }
    }

    const validated = validateAndBuildStandardTxPayload({
      ticker: txTicker,
      assetType: txAssetType,
      type: txType,
      quantity: parsedQty,
      unitPrice: parsedPrice,
      fee: parsedFee,
      exchangeRate: parsedRate,
      executedAt: txExecutedAt,
      availableSellQty,
    });
    if (validated.error || !validated.payload) {
      alert(validated.error);
      return;
    }

    setIsAddingTx(true);
    try {
      const res = await apiFetch(`/portfolios/${portfolioId}/transactions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validated.payload),
        cache: 'no-store',
      });

      if (res.ok) {
        setShowTxModal(false);
        await loadCustody(decodedTicker);
        await loadDividends(decodedTicker);
      } else {
        const errData = await res.json();
        alert(errData.error || 'Erro ao cadastrar transação.');
      }
    } catch {
      alert('Falha ao conectar com o servidor.');
    } finally {
      setIsAddingTx(false);
    }
  };

  if (authLoading) {
    return (
      <main className="container">
        <div className="glass-panel">
          <span className="loading-spinner" style={{ borderTopColor: 'var(--accent-color)', width: 40, height: 40 }} />
          <p style={{ marginTop: '1.5rem', color: 'var(--text-secondary)' }}>Carregando sua sessão segura...</p>
        </div>
      </main>
    );
  }

  if (!user) return null;

  const effectiveCurrency = quote?.currency || custody?.currency || (isB3TickerLocal(resolvedTicker) ? 'BRL' : 'USD');
  const activePositionsForModal: Position[] =
    custody?.portfolios
      .filter((p) => p.portfolio_id === targetTxPortfolioId && p.status === 'ACTIVE')
      .map((p) => ({
        asset_id: resolvedTicker,
        ticker: resolvedTicker,
        name: quote?.name || resolvedTicker,
        type: custody.asset_type,
        currency: p.currency,
        quantity: p.quantity,
        average_price: p.average_price,
        total_cost: p.total_cost,
      })) || [];

  const targetPortfolioBaseCurrency =
    custody?.portfolios.find((p) => p.portfolio_id === targetTxPortfolioId)?.base_currency || 'BRL';

  return (
    <div className="app-layout">
      <AppSidebar userName={user.name} wsConnected={wsConnected} onLogout={logout} />

      <main className="app-main-content">
        <div className="flex-col gap-xl w-full">
          <TickerHeroHeader
            tickerParam={decodedTicker}
            quote={quote}
            isLoadingQuote={isLoadingQuote}
            quoteError={quoteError}
            assetType={custody?.asset_type}
            priceFlashing={priceFlashing}
            activeFavorited={isFavorited}
            isAddingToWatchlist={isAddingToWatchlist}
            watchlists={watchlists}
            activeWatchlistId={activeWatchlistId}
            onSelectWatchlist={(id) => {
              setActiveWatchlistId(id);
              loadWatchlistDetails(id);
            }}
            onToggleFavorite={handleToggleFavorite}
            onOpenAlertModal={handleOpenAlertModal}
            onOpenTransactionModal={() => handleOpenTransactionModal()}
            onRefreshQuote={() => {
              loadQuote(decodedTicker);
              loadHistory(decodedTicker, period);
              loadCustody(decodedTicker);
            }}
            onSelectSearchTicker={(selected) => {
              router.push(buildTickerHref(selected, selectedPortfolioId !== 'CONSOLIDATED' ? selectedPortfolioId : undefined));
            }}
            onBack={() => {
              if (typeof window !== 'undefined' && window.history.length > 1) {
                router.back();
              } else {
                router.push('/dashboard/portfolio');
              }
            }}
          />

          <TickerPriceChart
            data={historyData}
            currency={effectiveCurrency}
            period={period}
            onPeriodChange={setPeriod}
            isLoading={isLoadingHistory}
            averagePrice={selectedPosition?.status === 'ACTIVE' ? selectedPosition.average_price : undefined}
            grahamValue={fundamentals?.graham_value}
            bazinValue={fundamentals?.bazin_value}
          />

          <TickerCustodySection
            custody={custody}
            isLoading={isLoadingCustody}
            error={custodyError}
            selectedPortfolioId={selectedPortfolioId}
            onSelectPortfolioId={(id) => {
              userSelectedPortfolioRef.current = true;
              setSelectedPortfolioId(id);
            }}
            onOpenTransactionModal={(targetId) => handleOpenTransactionModal(targetId)}
          />

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.5rem', alignItems: 'stretch' }}>
            <TickerFundamentalsSection
              fundamentals={fundamentals}
              isLoading={isLoadingFundamentals}
              assetType={custody?.asset_type}
              currentPrice={quote?.price}
              currency={effectiveCurrency}
            />

            <TickerDividendsSection
              dividends={assetDividends}
              isLoading={isLoadingDividends}
              currency={effectiveCurrency}
              currentPrice={quote?.price}
              userDividends={selectedPosition?.dividends}
            />
          </div>
        </div>

        {showAlertModal && quote && (
          <CreateAlertModal
            activeQuote={quote}
            alertTargetPrice={alertTargetPrice}
            alertCondition={alertCondition}
            isCreatingAlert={isCreatingAlert}
            alertErrorMsg={alertErrorMsg}
            alertSuccessMsg={alertSuccessMsg}
            onTargetPriceChange={setAlertTargetPrice}
            onConditionChange={setAlertCondition}
            onSubmit={handleCreateAlertSubmit}
            onClose={() => setShowAlertModal(false)}
          />
        )}

        <TransactionModal
          showTxModal={showTxModal}
          setShowTxModal={setShowTxModal}
          editingTxId={null}
          setEditingTxId={() => {}}
          txTicker={txTicker}
          txAssetType={txAssetType}
          setTxAssetType={setTxAssetType}
          searchQuery={txSearchQuery}
          setSearchQuery={setTxSearchQuery}
          isSearching={isTxSearching}
          showDropdown={showTxDropdown}
          searchResults={txSearchResults}
          handleSelectAsset={(t) => applyTxAssetMetadata(t)}
          isAddingTx={isAddingTx}
          txType={txType}
          setTxType={setTxType}
          positions={activePositionsForModal}
          txQuantity={txQuantity}
          setTxQuantity={setTxQuantity}
          txUnitPrice={txUnitPrice}
          setTxUnitPrice={setTxUnitPrice}
          txFee={txFee}
          setTxFee={setTxFee}
          txExchangeRate={txExchangeRate}
          setTxExchangeRate={setTxExchangeRate}
          txExecutedAt={txExecutedAt}
          setTxExecutedAt={setTxExecutedAt}
          selectedAssetCurrency={txAssetCurrency}
          kpiCurrency={targetPortfolioBaseCurrency}
          handleAddTransaction={handleSubmitTransaction}
          targetPortfolios={(custody?.portfolios || []).map((p) => ({
            id: p.portfolio_id,
            name: p.portfolio_name,
          }))}
          targetPortfolioId={targetTxPortfolioId}
          onTargetPortfolioChange={setTargetTxPortfolioId}
        />
      </main>
    </div>
  );
}

export default function AssetDetailPage() {
  const params = useParams<{ ticker?: string }>();
  const routeTicker = Array.isArray(params?.ticker) ? params.ticker[0] : params?.ticker || '';

  return (
    <Suspense fallback={<div className="flex-1 p-xl font-mono">Carregando ativo...</div>}>
      <AssetDetailContent routeTicker={routeTicker} />
    </Suspense>
  );
}
