// Модалка «Топ-100 по капитализации»: данные CoinGecko (кэш 10 минут, stale/fallback
// при ошибке сети) + доступность USDT-пар на Binance (спот/фьючерсы, бейджи SPOT/PERP).
// Клик по строке: пара на текущем рынке → выбрать; иначе переключить рынок и выбрать.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { RefreshCw, Search, Trophy, X } from 'lucide-react';
import type { MarketType } from '../lib/types';
import { fetchTopCoins, getMarketMaps, resolveMarkets } from '../lib/topCoins';
import type { TopCoin, TopCoinsSource, MarketMaps } from '../lib/topCoins';
import { formatClock, formatPercent, formatPrice } from '../lib/format';

interface TopCoinsModalProps {
  marketType: MarketType;
  onSelect: (symbol: string, market: MarketType) => void;
  onClose: () => void;
}

interface CoinRowModel {
  coin: TopCoin;
  spot: string | null;
  futures: string | null;
}

type Phase = 'loading' | 'ready' | 'error';

const SKELETON_ROWS = 10;

/** Точность цены по её величине: 61 000 → 2 знака, 0.0000061 → 8. */
function adaptivePricePrecision(price: number): number {
  const abs = Math.abs(price);
  if (abs >= 1) return 2;
  if (abs >= 0.01) return 4;
  if (abs >= 0.0001) return 6;
  return 8;
}

/** Сокращённая капитализация: $1.23T / $456.7B / $12.3M. */
function formatMarketCap(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const fmt = (v: number): string => {
    const s = Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
    return s.replace(/\.?0+$/, '');
  };
  const abs = Math.abs(value);
  if (abs >= 1e12) return `$${fmt(value / 1e12)}T`;
  if (abs >= 1e9) return `$${fmt(value / 1e9)}B`;
  if (abs >= 1e6) return `$${fmt(value / 1e6)}M`;
  return `$${fmt(value)}`;
}

export function TopCoinsModal({ marketType, onSelect, onClose }: TopCoinsModalProps) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [coins, setCoins] = useState<TopCoin[]>([]);
  const [source, setSource] = useState<TopCoinsSource>('network');
  const [savedAt, setSavedAt] = useState(0);
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [maps, setMaps] = useState<MarketMaps | null>(null);
  const [mapsError, setMapsError] = useState(false);

  const coinsAcRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  /** Загрузка монет: force=true — только по кнопке «Обновить». */
  const loadCoins = useCallback(async (force: boolean) => {
    coinsAcRef.current?.abort();
    const ac = new AbortController();
    coinsAcRef.current = ac;
    if (force) setRefreshing(true);
    else setPhase('loading');
    try {
      const result = await fetchTopCoins(ac.signal, { force });
      if (ac.signal.aborted) return;
      setCoins(result.coins);
      setSource(result.source);
      setSavedAt(result.savedAt);
      setStale(result.stale);
      setPhase('ready');
    } catch (err) {
      if (ac.signal.aborted) return;
      console.warn('[topCoins] Не удалось загрузить топ-100:', err);
      setPhase('error');
    } finally {
      if (!ac.signal.aborted) setRefreshing(false);
    }
  }, []);

  /** Доступность пар: лениво, один раз (кэш в module-level Promise). */
  const loadMaps = useCallback(() => {
    setMapsError(false);
    getMarketMaps()
      .then((m) => setMaps(m))
      .catch((err: unknown) => {
        console.warn('[topCoins] Не удалось загрузить пары Binance:', err);
        setMapsError(true);
      });
  }, []);

  useEffect(() => {
    void loadCoins(false);
    loadMaps();
    // Фокус в поиск + блокировка скролла body на время модалки.
    inputRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      coinsAcRef.current?.abort();
      document.body.style.overflow = prevOverflow;
    };
  }, [loadCoins, loadMaps]);

  const normalizedQuery = query.trim().toUpperCase();

  const rows = useMemo<CoinRowModel[]>(() => {
    const resolve = (coin: TopCoin): CoinRowModel => {
      if (!maps) return { coin, spot: null, futures: null };
      const r = resolveMarkets(coin, maps.spot, maps.futures);
      return { coin, spot: r.spot, futures: r.futures };
    };
    const base = coins.map(resolve);
    if (normalizedQuery === '') return base;
    return base.filter(
      ({ coin }) => coin.symbol.includes(normalizedQuery) || coin.name.toUpperCase().includes(normalizedQuery),
    );
  }, [coins, maps, normalizedQuery]);

  useEffect(() => {
    setSelected(0);
  }, [normalizedQuery]);

  useEffect(() => {
    const el = listRef.current?.querySelector('.coin-row.is-selected');
    el?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  // Esc закрывает модалку независимо от того, где фокус: в поиске, на строке
  // списка или вне списка (как в StrategyStatsModal).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  /** Пары Binance ещё грузятся / не загрузились — строки disabled с честным title. */
  const mapsLoading = maps === null && !mapsError;
  const mapsFailed = maps === null && mapsError;

  const availableCount = useMemo(
    () => rows.filter((r) => r.spot !== null || r.futures !== null).length,
    [rows],
  );

  const handleRowClick = (row: CoinRowModel) => {
    if (marketType === 'spot' && row.spot) onSelect(row.spot, 'spot');
    else if (marketType === 'futures' && row.futures) onSelect(row.futures, 'futures');
    else if (row.spot) onSelect(row.spot, 'spot');
    else if (row.futures) onSelect(row.futures, 'futures');
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, rows.length - 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const row = rows[Math.max(Math.min(selected, rows.length - 1), 0)];
      if (row && (row.spot !== null || row.futures !== null)) handleRowClick(row);
    }
  };

  const renderBadges = (row: CoinRowModel) => (
    <span className="coin-badges">
      <span className={`coin-badge coin-badge-spot${row.spot !== null ? ' is-on' : ''}`}>SPOT</span>
      <span className={`coin-badge coin-badge-perp${row.futures !== null ? ' is-on' : ''}`}>PERP</span>
    </span>
  );

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal modal-topcoins" role="dialog" aria-label="Топ-100 по капитализации" onKeyDown={onKeyDown}>
        <div className="topcoins-head">
          <Trophy size={16} className="topcoins-head-icon" />
          <div className="topcoins-head-text">
            <div className="topcoins-title">Топ-100 по капитализации</div>
            <div className="topcoins-subtitle">CoinGecko · данные обновляются раз в 10 минут</div>
          </div>
          <div className="topcoins-head-actions">
            <button
              type="button"
              className="btn-ghost topcoins-refresh"
              onClick={() => void loadCoins(true)}
              disabled={refreshing}
              title="Обновить данные"
              aria-label="Обновить данные"
            >
              <RefreshCw size={13} className={refreshing ? 'is-spinning' : undefined} />
              <span className="topcoins-refresh-text">Обновить</span>
            </button>
            <button type="button" className="modal-close" onClick={onClose} aria-label="Закрыть" title="Закрыть">
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="modal-search">
          <Search size={15} className="modal-search-icon" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск монеты…"
            spellCheck={false}
            autoComplete="off"
            aria-label="Поиск монеты"
          />
        </div>

        {stale && phase === 'ready' && (
          <div className="topcoins-banner is-warn" role="status">
            {source === 'fallback' ? 'Офлайн-список: CoinGecko недоступен' : 'Данные могли устареть'}
          </div>
        )}
        {mapsError && (
          <div className="topcoins-banner is-warn" role="status">
            Не удалось загрузить доступность пар Binance.
            <button type="button" className="topcoins-banner-retry" onClick={loadMaps}>
              Повторить
            </button>
          </div>
        )}

        <div className="modal-list topcoins-list" ref={listRef} aria-busy={mapsLoading}>
          {phase === 'loading' && (
            <div className="topcoins-skeleton" aria-label="Загрузка">
              {Array.from({ length: SKELETON_ROWS }, (_, i) => (
                <div className="coin-skeleton" key={i}>
                  <i className="sk sk-rank" />
                  <i className="sk sk-icon" />
                  <i className="sk sk-name" />
                  <i className="sk sk-price" />
                  <i className="sk sk-cap" />
                </div>
              ))}
            </div>
          )}

          {phase === 'error' && (
            <div className="modal-note modal-error">
              Не удалось загрузить топ-100 монет.
              <button type="button" className="btn-accent modal-retry" onClick={() => void loadCoins(false)}>
                Повторить
              </button>
            </div>
          )}

          {phase === 'ready' && rows.length === 0 && <div className="modal-note">Ничего не найдено</div>}

          {phase === 'ready' &&
            rows.map((row, i) => {
              const { coin } = row;
              const tradeable = row.spot !== null || row.futures !== null;
              const up = (coin.change24h ?? 0) >= 0;
              const disabled = mapsLoading || mapsFailed || !tradeable;
              const title = mapsLoading
                ? 'Проверяем пары на Binance…'
                : mapsFailed
                  ? 'Не удалось проверить пары на Binance'
                  : !tradeable
                    ? 'Нет пары USDT на Binance'
                    : `Спот: ${row.spot ?? '—'} · Фьючерсы: ${row.futures ?? '—'}`;
              return (
                <button
                  key={coin.id}
                  type="button"
                  className={`coin-row${i === selected ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}`}
                  disabled={disabled}
                  onMouseEnter={() => setSelected(i)}
                  onClick={() => handleRowClick(row)}
                  title={title}
                >
                  <span className="coin-rank">{coin.rank}</span>
                  <span className="coin-icon" aria-hidden="true">
                    <span className="coin-icon-letter">{coin.symbol.charAt(0)}</span>
                    {coin.image !== '' && (
                      <img
                        src={coin.image}
                        alt=""
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    )}
                  </span>
                  <span className="coin-names">
                    <span className="coin-name">{coin.name}</span>
                    <span className="coin-symbol">{coin.symbol}</span>
                  </span>
                  <span className="coin-price">
                    {coin.price !== null ? formatPrice(coin.price, adaptivePricePrecision(coin.price)) : '—'}
                  </span>
                  <span className={`coin-change ${up ? 'is-up' : 'is-down'}`}>
                    {coin.change24h !== null ? formatPercent(coin.change24h) : '—'}
                  </span>
                  <span className="coin-cap">{formatMarketCap(coin.marketCap)}</span>
                  {renderBadges(row)}
                </button>
              );
            })}
        </div>

        <div className="modal-footer topcoins-footer">
          <span>{savedAt > 0 ? `Обновлено: ${formatClock(new Date(savedAt))}` : 'Обновлено: —'}</span>
          <span>
            <span className="topcoins-footer-source">
              {source === 'fallback' ? 'Офлайн-список' : 'Источник: CoinGecko'}
            </span>
          </span>
          <span className="topcoins-footer-count">
            {mapsLoading
              ? 'Проверяем пары на Binance…'
              : mapsFailed
                ? 'Доступность пар не загружена'
                : `${availableCount} из ${coins.length > 0 ? coins.length : 100} доступны на Binance`}
          </span>
        </div>
      </div>
    </div>
  );
}
