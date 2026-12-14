// Общие типы приложения.

/** Свеча. `time` — секунды UTC (UTCTimestamp lightweight-charts). */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Символ из exchangeInfo с ценовым фильтром. */
export interface SymbolInfo {
  symbol: string;
  base: string;
  quote: string;
  status: string;
  tickSize: number;
  /** Число знаков после запятой, выведенное из tickSize. */
  pricePrecision: number;
  /** Тип контракта (только фьючерсы): например 'PERPETUAL'. */
  contractType?: string;
}

/** Тип рынка: Binance Спот или USDⓈ-M Фьючерсы. */
export type MarketType = 'spot' | 'futures';

/** Подписи рынка для UI: краткая, для легенды графика, для статус-бара. */
export const MARKET_LABELS: Record<MarketType, { short: string; legend: string; status: string }> = {
  spot: { short: 'Спот', legend: 'Binance · Спот', status: 'Binance · Спот' },
  futures: {
    short: 'Фьючерсы',
    legend: 'Binance · USDⓈ-M Perpetual',
    status: 'Binance · USDⓈ-M',
  },
};

export interface Ticker24h {
  lastPrice: number;
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  quoteVolume: number;
}

export type ConnStatus = 'connecting' | 'online' | 'reconnecting' | 'offline';

export interface IntervalOption {
  value: string;
  label: string;
}

/** Основные таймфреймы — кнопки верхней панели. */
export const MAIN_INTERVALS: IntervalOption[] = [
  { value: '1m', label: '1м' },
  { value: '5m', label: '5м' },
  { value: '15m', label: '15м' },
  { value: '1h', label: '1ч' },
  { value: '4h', label: '4ч' },
  { value: '1d', label: '1д' },
  { value: '1w', label: '1н' },
];

/** Второстепенные таймфреймы — меню «Ещё». */
export const MORE_INTERVALS: IntervalOption[] = [
  { value: '3m', label: '3м' },
  { value: '30m', label: '30м' },
  { value: '2h', label: '2ч' },
  { value: '6h', label: '6ч' },
  { value: '8h', label: '8ч' },
  { value: '12h', label: '12ч' },
  { value: '3d', label: '3д' },
  { value: '1M', label: '1М' },
];

export const ALL_INTERVALS: IntervalOption[] = [...MAIN_INTERVALS, ...MORE_INTERVALS];

/** Таймфреймы авто-режима (колесо мыши), от младшего к старшему. */
export const AUTO_INTERVALS: IntervalOption[] = ['1m', '5m', '15m', '1h', '4h', '1d'].map(
  (value) => MAIN_INTERVALS.find((i) => i.value === value)!,
);

/** Приведение ТФ, которого нет в авто-цепочке, к ближайшему из неё. */
const AUTO_INTERVAL_BASE: Record<string, string> = {
  '3m': '5m',
  '30m': '15m',
  '2h': '1h',
  '6h': '4h',
  '8h': '4h',
  '12h': '1d',
  '3d': '1d',
  '1w': '1d',
  '1M': '1d',
};

/**
 * Соседний ТФ в авто-режиме. dir = 1 — крупнее (вниз колесом), -1 — мельче.
 * На краях цепочки возвращает текущий ТФ.
 */
export function stepAutoInterval(interval: string, dir: 1 | -1): string {
  const base = AUTO_INTERVAL_BASE[interval] ?? interval;
  const idx = AUTO_INTERVALS.findIndex((i) => i.value === base);
  if (idx === -1) return interval;
  const next = Math.max(0, Math.min(AUTO_INTERVALS.length - 1, idx + dir));
  return AUTO_INTERVALS[next].value;
}

export const isDailyInterval = (interval: string): boolean =>
  ['1d', '3d', '1w', '1M'].includes(interval);

export const isKnownInterval = (interval: string): boolean =>
  ALL_INTERVALS.some((i) => i.value === interval);

export const intervalLabel = (interval: string): string =>
  ALL_INTERVALS.find((i) => i.value === interval)?.label ?? interval;
