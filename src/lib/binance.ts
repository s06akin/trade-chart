// REST и WebSocket слой Binance: спот (/binance-api) и USDⓈ-M фьючерсы (/binance-fapi).
// REST — через Vite-прокси, WebSocket — напрямую из браузера
// (data-stream.binance.vision для спота, fstream.binance.com для фьючерсов).

import type { Candle, MarketType, SymbolInfo, Ticker24h } from './types';

const REST_BASE = '/binance-api';
const FAPI_BASE = '/binance-fapi';

const WS_SPOT = 'wss://data-stream.binance.vision/ws';
const WS_FUTURES = 'wss://fstream.binance.com/ws';

/** База REST-путей для рынка. */
function apiBase(market: MarketType): string {
  return market === 'futures' ? FAPI_BASE : REST_BASE;
}

export class BinanceHttpError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  // path уже содержит базу рынка: '/binance-api/...' или '/binance-fapi/...'
  const res = await fetch(path, { signal });
  if (!res.ok) throw new BinanceHttpError(res.status);
  return (await res.json()) as T;
}

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function parseKlineRow(row: unknown[]): Candle | null {
  // [openTime, open, high, low, close, volume, closeTime, ...]
  const time = Math.floor(num(row[0]) / 1000);
  const open = num(row[1]);
  const high = num(row[2]);
  const low = num(row[3]);
  const close = num(row[4]);
  const volume = num(row[5]);
  if (!Number.isFinite(time) || time <= 0) return null;
  if (![open, high, low, close, volume].every(Number.isFinite)) return null;
  return { time, open, high, low, close, volume };
}

/**
 * Нормализация массива свечей: отбрасывает невалидные/NaN-точки и дубли,
 * сортирует по времени по возрастанию. Исходный массив не мутируется.
 * Дешёвая защита перед setData lightweight-charts (данные обязаны быть asc).
 */
export function normalizeCandles(candles: Candle[]): Candle[] {
  const map = new Map<number, Candle>();
  for (const c of candles) {
    if (!c || !Number.isFinite(c.time) || c.time <= 0) continue;
    if (![c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite)) continue;
    map.set(c.time, c);
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

export interface KlinesParams {
  symbol: string;
  interval: string;
  market: MarketType;
  limit?: number;
  /** Миллисекунды UTC: вернуть свечи с openTime <= endTime. */
  endTime?: number;
  /** Миллисекунды UTC: вернуть свечи с openTime >= startTime. */
  startTime?: number;
  signal?: AbortSignal;
}

export async function fetchKlines(params: KlinesParams): Promise<Candle[]> {
  const qs = new URLSearchParams({
    symbol: params.symbol,
    interval: params.interval,
    limit: String(params.limit ?? 1000),
  });
  if (params.endTime != null) qs.set('endTime', String(params.endTime));
  if (params.startTime != null) qs.set('startTime', String(params.startTime));
  const path = params.market === 'futures' ? '/fapi/v1/klines' : '/api/v3/klines';
  const rows = await getJson<unknown[][]>(`${apiBase(params.market)}${path}?${qs.toString()}`, params.signal);
  if (!Array.isArray(rows)) return [];
  return rows.map(parseKlineRow).filter((c): c is Candle => c !== null);
}

/**
 * Загружает ~`target` последних свечей с пагинацией назад по endTime.
 * Возвращает массив по возрастанию времени, без дубликатов.
 */
export async function fetchRecentHistory(
  symbol: string,
  interval: string,
  target: number,
  market: MarketType,
  signal?: AbortSignal,
): Promise<Candle[]> {
  const pages: Candle[] = [];
  let endTime: number | undefined;
  while (pages.length < target) {
    const limit = Math.min(1000, target - pages.length);
    const batch = await fetchKlines({ symbol, interval, market, limit, endTime, signal });
    if (batch.length === 0) break;
    pages.unshift(...batch);
    // Пришли не все запрошенные свечи — история закончилась.
    if (batch.length < limit) break;
    endTime = batch[0].time * 1000 - 1;
  }
  // Дедупликация + сортировка по возрастанию (lightweight-charts требует asc).
  return normalizeCandles(pages);
}

interface ExchangeInfoRow {
  symbol: string;
  status: string;
  baseAsset: string;
  quoteAsset: string;
  contractType?: string;
  filters: Array<{ filterType: string; tickSize?: string }>;
}

function decimalsFromTickSize(tickSize: string): number {
  const s = String(tickSize).trim();
  const dot = s.indexOf('.');
  if (dot === -1) return 0;
  let n = s.length - dot - 1;
  while (n > 0 && s[dot + n] === '0') n--;
  return n;
}

/** Список торговых символов + tickSize из PRICE_FILTER (для точности цены). */
export async function fetchExchangeInfo(market: MarketType, signal?: AbortSignal): Promise<SymbolInfo[]> {
  const path = market === 'futures' ? '/fapi/v1/exchangeInfo' : '/api/v3/exchangeInfo';
  const info = await getJson<{ symbols: ExchangeInfoRow[] }>(`${apiBase(market)}${path}`, signal);
  const rows = Array.isArray(info?.symbols) ? info.symbols : [];
  const result: SymbolInfo[] = [];
  for (const row of rows) {
    if (!row || typeof row.symbol !== 'string') continue;
    const priceFilter = row.filters?.find((f) => f?.filterType === 'PRICE_FILTER');
    const tickSize = num(priceFilter?.tickSize ?? NaN);
    result.push({
      symbol: row.symbol,
      base: row.baseAsset ?? '',
      quote: row.quoteAsset ?? '',
      status: row.status ?? '',
      tickSize: Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.01,
      pricePrecision: priceFilter?.tickSize ? decimalsFromTickSize(priceFilter.tickSize) : 2,
      ...(typeof row.contractType === 'string' ? { contractType: row.contractType } : {}),
    });
  }
  return result;
}

export async function fetchTicker24h(
  symbol: string,
  market: MarketType,
  signal?: AbortSignal,
): Promise<Ticker24h> {
  const path = market === 'futures' ? '/fapi/v1/ticker/24hr' : '/api/v3/ticker/24hr';
  const t = await getJson<Record<string, unknown>>(
    `${apiBase(market)}${path}?symbol=${encodeURIComponent(symbol)}`,
    signal,
  );
  return {
    lastPrice: num(t.lastPrice),
    priceChangePercent: num(t.priceChangePercent),
    highPrice: num(t.highPrice),
    lowPrice: num(t.lowPrice),
    volume: num(t.volume),
    quoteVolume: num(t.quoteVolume),
  };
}

// ---------------------------------------------------------------- WebSocket

export type WsKlineHandler = (candle: Candle) => void;
export type WsStatusHandler = (status: 'online' | 'reconnecting' | 'offline') => void;

export interface KlineSocketHandle {
  close(): void;
}

/** Payload kline стрима: { e:'kline', k:{ t,o,h,l,c,v,x,... } } */
function parseWsKline(k: Record<string, unknown>): Candle | null {
  const time = Math.floor(num(k.t) / 1000);
  const open = num(k.o);
  const high = num(k.h);
  const low = num(k.l);
  const close = num(k.c);
  const volume = num(k.v);
  if (!Number.isFinite(time) || time <= 0) return null;
  if (![open, high, low, close, volume].every(Number.isFinite)) return null;
  return { time, open, high, low, close, volume };
}

/**
 * WebSocket kline-стрима (спот или фьючерсы) с экспоненциальным переподключением
 * и джиттером. Возвращает хэндл: close() останавливает сокет и отменяет таймеры.
 * Payload kline у спота и фьючерсов совместим: { e:'kline', k:{ t,o,h,l,c,v,x,... } }.
 */
export function createKlineSocket(
  symbol: string,
  interval: string,
  market: MarketType,
  handlers: { onKline: WsKlineHandler; onStatus: WsStatusHandler },
): KlineSocketHandle {
  let ws: WebSocket | null = null;
  let stopped = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const scheduleReconnect = () => {
    if (stopped) return;
    attempt += 1;
    handlers.onStatus(attempt >= 6 ? 'offline' : 'reconnecting');
    const base = Math.min(500 * 2 ** (attempt - 1), 15000);
    const delay = Math.round(base + Math.random() * 400); // джиттер до 400 мс
    timer = setTimeout(connect, delay);
  };

  const connect = () => {
    if (stopped) return;
    const streamHost = market === 'futures' ? WS_FUTURES : WS_SPOT;
    const url = `${streamHost}/${symbol.toLowerCase()}@kline_${interval}`;
    try {
      ws = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }
    ws.onopen = () => {
      if (stopped) return;
      attempt = 0;
      handlers.onStatus('online');
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (stopped) return;
      try {
        const msg = JSON.parse(ev.data as string) as Record<string, unknown>;
        if (msg && msg.e === 'kline' && msg.k) {
          const candle = parseWsKline(msg.k as Record<string, unknown>);
          if (candle) handlers.onKline(candle);
        }
      } catch {
        // битый фрейм — игнорируем
      }
    };
    ws.onclose = () => {
      if (stopped) return;
      scheduleReconnect();
    };
    ws.onerror = () => {
      if (stopped) return;
      try {
        ws?.close();
      } catch {
        // уже закрывается
      }
    };
  };

  connect();

  return {
    close() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      const socket = ws;
      ws = null;
      if (socket) {
        socket.onclose = null;
        socket.onerror = null;
        socket.onmessage = null;
        socket.onopen = null;
        try {
          socket.close();
        } catch {
          // сокет уже закрыт
        }
      }
    },
  };
}
