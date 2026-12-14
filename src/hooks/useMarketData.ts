// Рыночные данные: история (~3000 свечей с пагинацией), догрузка при прокрутке
// влево, realtime по WebSocket, 24h-тикер, защита от гонок.
//
// Фьючерсы (USDⓈ-M): в некоторых сетях fstream.binance.com открывает WebSocket,
// но не доставляет данные потока kline (REST fapi при этом работает). Поэтому для
// market === 'futures' после загрузки истории запускается REST-fallback: опрос
// последних свечей раз в FUTURES_FALLBACK_POLL_MS с применением хвоста тем же
// кодом, что и WS-тик (дедуп по времени бара, замена/добавление). Если WS работает,
// обновления приходят из обоих источников — объединение идемпотентно.
//
// Точки расширения (фаза 2+):
//  - индикаторы: читают candlesRef.current (полный массив свечей) и подписываются
//    на subscribeTick() для поштучных обновлений; version — сигнал «массив заменён целиком»;
//  - рисовалки: время свечи (Candle.time, сек) + цена через priceToLogical/серию.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BinanceHttpError,
  createKlineSocket,
  fetchKlines,
  fetchRecentHistory,
  fetchTicker24h,
  normalizeCandles,
} from '../lib/binance';
import type { Candle, ConnStatus, MarketType, Ticker24h } from '../lib/types';

const HISTORY_TARGET = 3000; // стартовая история
const PAGE_SIZE = 1000; // размер страницы REST
const MAX_BARS = 20000; // предел догрузки при прокрутке
const RECONNECT_REFILL = 5; // свечей дозагружаем после реконнекта
const TICKER_INTERVAL_MS = 30_000;
/** Фьючерсы: период REST-поллинга хвоста как fallback молчащего kline-потока. */
const FUTURES_FALLBACK_POLL_MS = 4000;

export type MarketPhase = 'loading' | 'ready' | 'error';

export type TickListener = (candle: Candle) => void;

export interface MarketData {
  phase: MarketPhase;
  errorMessage: string | null;
  /** Полный массив свечей (мутируется на реалтайме: последний элемент заменяется/добавляется). */
  candlesRef: { current: Candle[] };
  /** Счётчик полных замен данных: стартовая загрузка или догрузка истории. */
  version: number;
  /** Сколько баров добавлено в начало в последней версии (для сохранения вида). */
  consumePrependCount: () => number;
  barsLoaded: number;
  lastCandle: Candle | null;
  lastUpdate: Date | null;
  connStatus: ConnStatus;
  ticker: Ticker24h | null;
  loadOlder: () => void;
  reload: () => void;
  subscribeTick: (listener: TickListener) => () => void;
}

function errorMessage(err: unknown): string {
  if (err instanceof BinanceHttpError) {
    if (err.status === 429) return 'Слишком много запросов к Binance. Подождите пару секунд и повторите.';
    if (err.status === 400) return 'Неверный символ или таймфрейм.';
    return `Binance вернул ошибку ${err.status}.`;
  }
  if (err instanceof DOMException && err.name === 'AbortError') return 'Запрос отменён.';
  return 'Не удалось загрузить данные Binance. Проверьте подключение к интернету.';
}

export function useMarketData(symbol: string, interval: string, market: MarketType): MarketData {
  const [phase, setPhase] = useState<MarketPhase>('loading');
  const [errorMessageState, setErrorMessage] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [barsLoaded, setBarsLoaded] = useState(0);
  const [lastCandle, setLastCandle] = useState<Candle | null>(null);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const [connStatus, setConnStatus] = useState<ConnStatus>('connecting');
  const [ticker, setTicker] = useState<Ticker24h | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const candlesRef = useRef<Candle[]>([]);
  const seqRef = useRef(0); // защита от гонок при быстром переключении
  const abortRef = useRef<AbortController | null>(null);
  const socketRef = useRef<ReturnType<typeof createKlineSocket> | null>(null);
  const loadingOlderRef = useRef(false);
  const prependCountRef = useRef(0);
  const disconnectedRef = useRef(false);
  const symbolRef = useRef(symbol);
  const intervalRef = useRef(interval);
  const marketRef = useRef(market);
  const tickListenersRef = useRef<Set<TickListener>>(new Set());

  symbolRef.current = symbol;
  intervalRef.current = interval;
  marketRef.current = market;

  const subscribeTick = useCallback((listener: TickListener) => {
    tickListenersRef.current.add(listener);
    return () => {
      tickListenersRef.current.delete(listener);
    };
  }, []);

  const emitTick = useCallback((candle: Candle) => {
    for (const listener of tickListenersRef.current) listener(candle);
  }, []);

  /** Дозагрузка страницы истории слева (вызывается из графика при прокрутке). */
  const loadOlder = useCallback(() => {
    if (loadingOlderRef.current) return;
    const current = candlesRef.current;
    if (current.length === 0 || current.length >= MAX_BARS) return;
    const seq = seqRef.current;
    const mySymbol = symbolRef.current;
    const myInterval = intervalRef.current;
    const myMarket = marketRef.current;
    const signal = abortRef.current?.signal;
    loadingOlderRef.current = true;
    fetchKlines({
      symbol: mySymbol,
      interval: myInterval,
      market: myMarket,
      limit: PAGE_SIZE,
      endTime: current[0].time * 1000 - 1,
      signal,
    })
      .then((batch) => {
        if (seq !== seqRef.current || batch.length === 0) return;
        // batch по возрастанию и целиком старше текущего первого бара (endTime+dedupe)
        const existing = new Set(candlesRef.current.map((c) => c.time));
        const fresh = batch.filter((c) => !existing.has(c.time));
        if (fresh.length === 0) return;
        const added = fresh.length;
        // normalizeCandles: защита от дублей/невалидных точек, порядок asc.
        candlesRef.current = normalizeCandles([...fresh, ...candlesRef.current]);
        prependCountRef.current += added;
        setBarsLoaded(candlesRef.current.length);
        setVersion((v) => v + 1);
      })
      .catch(() => {
        // пагинация истории некритична — пользователь может попробовать ещё раз
      })
      .finally(() => {
        loadingOlderRef.current = false;
      });
  }, []);

  /** После реконнекта дозагружаем последние свечи через REST, закрывая разрыв. */
  const refillTail = useCallback(() => {
    const seq = seqRef.current;
    const signal = abortRef.current?.signal;
    fetchKlines({
      symbol: symbolRef.current,
      interval: intervalRef.current,
      market: marketRef.current,
      limit: RECONNECT_REFILL,
      signal,
    })
      .then((tail) => {
        if (seq !== seqRef.current || tail.length === 0) return;
        const arr = candlesRef.current;
        if (arr.length === 0) return;
        let lastTime = arr[arr.length - 1].time;
        let changed = false;
        for (const c of tail) {
          if (c.time === lastTime) {
            arr[arr.length - 1] = c;
            lastTime = c.time;
            changed = true;
          } else if (c.time > lastTime) {
            arr.push(c);
            lastTime = c.time;
            setBarsLoaded(arr.length);
            changed = true;
          }
        }
        if (changed) {
          // normalizeCandles: защита от дублей/невалидных точек при склейке хвоста.
          candlesRef.current = normalizeCandles(arr);
          const last = candlesRef.current[candlesRef.current.length - 1];
          setLastCandle(last);
          setLastUpdate(new Date());
          emitTick(last);
        }
      })
      .catch(() => {
        // пропустим — следующий тик по WS скорректирует последнюю свечу
      });
  }, [emitTick]);

  // Основная загрузка: история + сокет + тикер.
  useEffect(() => {
    const seq = ++seqRef.current;
    const ac = new AbortController();
    abortRef.current = ac;
    socketRef.current?.close();
    socketRef.current = null;
    disconnectedRef.current = false;

    candlesRef.current = [];
    prependCountRef.current = 0;
    loadingOlderRef.current = false;
    setPhase('loading');
    setErrorMessage(null);
    setLastCandle(null);
    setTicker(null);
    setBarsLoaded(0);
    setLastUpdate(null);
    setConnStatus('connecting');

    let tickerTimer: ReturnType<typeof setInterval> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    fetchRecentHistory(symbol, interval, HISTORY_TARGET, market, ac.signal)
      .then((candles) => {
        if (seq !== seqRef.current || ac.signal.aborted) return;
        candlesRef.current = normalizeCandles(candles);
        setBarsLoaded(candlesRef.current.length);
        setLastCandle(candlesRef.current.length > 0 ? candlesRef.current[candlesRef.current.length - 1] : null);
        setLastUpdate(new Date());
        prependCountRef.current = 0;
        setVersion((v) => v + 1);
        setPhase('ready');

        /** Общий для WS-тика и REST-поллинга применения свежего бара хвоста.
         *  Совпало время — заменить бар; больше — добавить новый; меньше — игнор. */
        const applyFreshTail = (candle: Candle): boolean => {
          const arr = candlesRef.current;
          if (arr.length === 0) return false;
          const lastIdx = arr.length - 1;
          if (candle.time === arr[lastIdx].time) {
            arr[lastIdx] = candle;
          } else if (candle.time > arr[lastIdx].time) {
            arr.push(candle);
            setBarsLoaded(arr.length);
          } else {
            return false; // устаревший тик
          }
          setLastCandle(candle);
          setLastUpdate(new Date());
          emitTick(candle);
          return true;
        };

        // Realtime: kline-стрим напрямую из браузера.
        socketRef.current = createKlineSocket(symbol, interval, market, {
          onKline: (candle) => {
            if (seq !== seqRef.current) return;
            applyFreshTail(candle);
          },
          onStatus: (status) => {
            if (seq !== seqRef.current) return;
            if (status !== 'online') disconnectedRef.current = true;
            if (status === 'online' && disconnectedRef.current) refillTail();
            setConnStatus(status);
          },
        });

        // Фьючерсы: REST-fallback на случай молчащего kline-потока fstream.
        // Обновления от WS и поллинга объединяются идемпотентно (по времени бара).
        if (market === 'futures') {
          let pollInFlight = false;
          const pollFuturesTail = () => {
            if (pollInFlight || seq !== seqRef.current || ac.signal.aborted) return;
            const arr = candlesRef.current;
            if (arr.length === 0) return;
            pollInFlight = true;
            fetchKlines({ symbol, interval, market, limit: 2, signal: ac.signal })
              .then((tail) => {
                if (seq !== seqRef.current || ac.signal.aborted) return;
                for (const candle of tail) applyFreshTail(candle);
              })
              .catch(() => {
                // фолбэк некритичен — следующий опрос повторит попытку
              })
              .finally(() => {
                pollInFlight = false;
              });
          };
          pollFuturesTail(); // сразу один опрос после загрузки истории
          pollTimer = setInterval(pollFuturesTail, FUTURES_FALLBACK_POLL_MS);
        }

        // 24h-тикер: сразу и раз в 30 секунд.
        const refreshTicker = () => {
          fetchTicker24h(symbol, market, ac.signal)
            .then((t) => {
              if (seq !== seqRef.current || ac.signal.aborted) return;
              setTicker(t);
            })
            .catch(() => {
              // тикер некритичен
            });
        };
        refreshTicker();
        tickerTimer = setInterval(refreshTicker, TICKER_INTERVAL_MS);
      })
      .catch((err) => {
        if (seq !== seqRef.current || ac.signal.aborted) return;
        setPhase('error');
        setErrorMessage(errorMessage(err));
        setConnStatus('offline');
      });

    return () => {
      ac.abort();
      if (tickerTimer) clearInterval(tickerTimer);
      if (pollTimer) clearInterval(pollTimer);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [symbol, interval, market, reloadKey, emitTick, refillTail]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  const consumePrependCount = useCallback(() => {
    const count = prependCountRef.current;
    prependCountRef.current = 0;
    return count;
  }, []);

  return {
    phase,
    errorMessage: errorMessageState,
    candlesRef,
    version,
    consumePrependCount,
    barsLoaded,
    lastCandle,
    lastUpdate,
    connStatus,
    ticker,
    loadOlder,
    reload,
    subscribeTick,
  };
}
