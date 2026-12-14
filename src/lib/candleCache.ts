// Кэш свечей для мгновенного переключения таймфреймов.
import { fetchKlines } from './binance';
import type { Candle, MarketType } from './types';

const MAX_ENTRIES = 24;
/** Свежесть кэша: в этом окне переключение не ходит в сеть вообще. */
export const CANDLE_CACHE_FRESH_MS = 45_000;
const PREFETCH_LIMIT = 1000;

export interface CachedCandles {
  candles: Candle[];
  savedAt: number;
}

const cache = new Map<string, CachedCandles>();
const inFlight = new Set<string>();

const keyOf = (market: MarketType, symbol: string, interval: string): string =>
  `${market}|${symbol}|${interval}`;

export function getCachedCandles(
  market: MarketType,
  symbol: string,
  interval: string,
): CachedCandles | null {
  const entry = cache.get(keyOf(market, symbol, interval));
  return entry && entry.candles.length > 0 ? entry : null;
}

export function setCachedCandles(
  market: MarketType,
  symbol: string,
  interval: string,
  candles: Candle[],
): void {
  if (candles.length === 0) return;
  const key = keyOf(market, symbol, interval);
  cache.delete(key);
  cache.set(key, { candles: candles.slice(), savedAt: Date.now() });
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * Фоновая предзагрузка ТФ (по 1000 баров). Пропускает свежие и уже
 * загружающиеся записи; ошибки глушит — это оптимизация, не критичный путь.
 */
export async function prefetchTimeframes(
  market: MarketType,
  symbol: string,
  intervals: string[],
  signal?: AbortSignal,
): Promise<void> {
  await Promise.allSettled(
    intervals.map(async (interval) => {
      const key = keyOf(market, symbol, interval);
      const cached = cache.get(key);
      if (cached && Date.now() - cached.savedAt < CANDLE_CACHE_FRESH_MS) return;
      if (inFlight.has(key)) return;
      inFlight.add(key);
      try {
        const candles = await fetchKlines({ market, symbol, interval, limit: PREFETCH_LIMIT, signal });
        if (signal?.aborted || candles.length === 0) return;
        const latest = cache.get(key);
        if (latest && Date.now() - latest.savedAt < CANDLE_CACHE_FRESH_MS) return;
        setCachedCandles(market, symbol, interval, candles);
      } catch {
        // предзагрузка некритична
      } finally {
        inFlight.delete(key);
      }
    }),
  );
}
