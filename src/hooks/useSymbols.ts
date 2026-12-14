// Загрузка exchangeInfo по рынку, фильтр TRADING + quoteAsset USDT
// (+ PERPETUAL для фьючерсов). Список кэшируется на уровне модуля,
// чтобы переключение туда-обратно не тянуло exchangeInfo заново.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchExchangeInfo } from '../lib/binance';
import type { MarketType, SymbolInfo } from '../lib/types';

/** Кэш exchangeInfo по рынку: заполняется после первого успешного запроса. */
const cache = new Map<MarketType, SymbolInfo[]>();

export interface SymbolsState {
  /** Символы со статусом TRADING и котировкой USDT (для фьючерсов — ещё и PERPETUAL). */
  symbols: SymbolInfo[];
  bySymbol: Map<string, SymbolInfo>;
  status: 'loading' | 'ready' | 'error';
  reload: () => void;
}

function filterSymbols(all: SymbolInfo[], market: MarketType): SymbolInfo[] {
  return all.filter((s) => {
    if (s.status !== 'TRADING' || s.quote !== 'USDT') return false;
    if (market === 'futures') return s.contractType === 'PERPETUAL';
    return true;
  });
}

export function useSymbols(market: MarketType): SymbolsState {
  const [all, setAll] = useState<SymbolInfo[]>(() => cache.get(market) ?? []);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(() =>
    cache.has(market) ? 'ready' : 'loading',
  );
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    // Есть кэш (в т.ч. после переключения рынка) — используем его без запроса.
    const cached = cache.get(market);
    if (cached) {
      setAll(cached);
      setStatus('ready');
      return;
    }
    const ac = new AbortController();
    setStatus('loading');
    setAll([]);
    fetchExchangeInfo(market, ac.signal)
      .then((list) => {
        if (ac.signal.aborted) return;
        cache.set(market, list);
        setAll(list);
        setStatus('ready');
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        console.warn('exchangeInfo failed', err);
        setStatus('error');
      });
    return () => ac.abort();
  }, [market, reloadKey]);

  /** Сбросить кэш текущего рынка и перезапросить список. */
  const reload = useCallback(() => {
    cache.delete(market);
    setReloadKey((k) => k + 1);
  }, [market]);

  const symbols = useMemo(() => filterSymbols(all, market), [all, market]);
  const bySymbol = useMemo(() => new Map(symbols.map((s) => [s.symbol, s])), [symbols]);

  return { symbols, bySymbol, status, reload };
}
