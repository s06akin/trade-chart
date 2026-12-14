// График: свечи + объём, панели индикаторов, слой рисовалок, легенда.
// lightweight-charts v5: chart.addSeries(CandlestickSeries, options, paneIndex).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LogicalRange,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { Candle, MarketType } from '../lib/types';
import { MARKET_LABELS } from '../lib/types';
import { formatCandleTime, formatPercent, formatPrice, formatTickMark, formatVolume } from '../lib/format';
import type { MarketData } from '../hooks/useMarketData';
import { intervalLabel } from '../lib/types';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
// Индикаторы
import type { IndicatorsApi } from '../indicators/useIndicators';
import { getDefinition, seriesColor } from '../indicators/definitions';
import type { IndicatorInstance } from '../indicators/types';
import { IndicatorLegend } from '../indicators/IndicatorLegend';
import { VolumeProfileOverlay } from '../indicators/VolumeProfileOverlay';
// Pine-скрипты
import { compilePine, executePine } from '../pine/runtime';
import { runBacktest, type StrategyResult } from '../pine/backtest';
import { hexWithAlphaToRgba } from '../pine/builtins';
import type { PineCompiled, PineCompileResult, PineExecResult, PineLegendRow, PineTrade } from '../pine/types';
// Python-скрипты (Pyodide)
import {
  ensurePythonFor,
  getPythonError,
  isPythonReadyFor,
  runPythonScript,
} from '../python/runtime';
import { PineLegend, type PineActiveResolved, type PineValuesMap } from './PineLegend';
// Рисовалки
import type { DrawingsApi } from '../drawings/useDrawings';
import type { ChartAdapter } from '../drawings/adapter';
import { createChartAdapter } from '../drawings/adapter';
import { DrawingLayer } from '../drawings/DrawingLayer';
import type { DrawingKind, DrawingPoint, DrawingTool } from '../drawings/types';
import { isDrawingTool } from '../drawings/types';

const UP_COLOR = '#26a69a';
const DOWN_COLOR = '#ef5350';
const UP_VOL_COLOR = 'rgba(38, 166, 154, 0.45)';
const DOWN_VOL_COLOR = 'rgba(239, 83, 80, 0.45)';
const LOAD_MORE_THRESHOLD = 60;
const DAILY_INTERVALS = ['1d', '3d', '1w', '1M'];

// Геометрия панелей осцилляторов.
const OSC_PANE_MIN = 95;
const OSC_PANE_MAX = 120;
const MAIN_PANE_MIN = 360;

const SCROLL_ON = { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true };
const SCROLL_OFF = { mouseWheel: false, pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false };
const SCALE_ON = { axisPressedMouseMove: true, mouseWheel: true, pinch: true };
const SCALE_OFF = { axisPressedMouseMove: false, mouseWheel: false, pinch: false };

interface ChartViewProps {
  market: MarketData;
  symbol: string;
  interval: string;
  marketType: MarketType;
  pricePrecision: number;
  minMove: number;
  /** Авто-ТФ: колесо мыши переключает таймфрейм вместо зума. */
  autoTimeframe: boolean;
  onAutoTimeframeStep: (dir: 1 | -1) => void;
  tool: DrawingTool;
  drawings: DrawingsApi;
  indicators: IndicatorsApi;
  indicatorValues: Record<string, Record<string, number>>;
  onIndicatorValues: (values: Record<string, Record<string, number>>) => void;
  pineScripts: PineActiveResolved[];
  pineValues: PineValuesMap;
  onPineValues: (values: PineValuesMap) => void;
  onStrategyResults: (results: Record<string, StrategyResult>) => void;
  onTogglePineVisible: (id: string) => void;
  onRemovePine: (id: string) => void;
  onOpenPineEditor: () => void;
  /** Открыть модалку статистики для активной стратегии (id активного экземпляра). */
  onOpenPineStats: (id: string) => void;
  onOpenIndicatorSettings: (id: string) => void;
  onDrawingCreate: (kind: DrawingKind, points: DrawingPoint[], text?: string) => void;
}

interface LegendCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function toVolumeData(c: Candle): HistogramData<Time> {
  return {
    time: c.time as UTCTimestamp,
    value: c.volume,
    color: c.close >= c.open ? UP_VOL_COLOR : DOWN_VOL_COLOR,
  };
}

function toCandleData(c: Candle): CandlestickData<Time> {
  return {
    time: c.time as UTCTimestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
  };
}

/**
 * Защита перед setData lightweight-charts: данные обязаны быть отсортированы
 * по времени по возрастанию и без дублей. Отбрасывает невалидные точки.
 */
function sanitizeByTime<T>(
  points: T[],
  timeOf: (p: T) => number,
  valid: (p: T) => boolean = () => true,
): T[] {
  const map = new Map<number, T>();
  for (const p of points) {
    const t = timeOf(p);
    if (!Number.isFinite(t) || !valid(p)) continue;
    map.set(t, p);
  }
  return Array.from(map.values()).sort((a, b) => timeOf(a) - timeOf(b));
}

function warn(label: string, err: unknown): void {
  console.warn(`[TradeChart] ${label}:`, err);
}

/** Структурный тип любой серии — чтобы не воевать с дженериками ISeriesApi. */
type SettableSeries = {
  setData(data: never): unknown;
  update(point: never): unknown;
};

function safeSetData(series: SettableSeries, data: unknown[], label: string): void {
  try {
    series.setData(data as never);
  } catch (err) {
    warn(`setData не удался (${label})`, err);
  }
}

function safeUpdate(series: SettableSeries, point: unknown, label: string): void {
  try {
    series.update(point as never);
  } catch (err) {
    warn(`update не удался (${label})`, err);
  }
}

function instancesKey(instances: IndicatorInstance[]): string {
  return instances.map((i) => `${i.id}:${i.type}:${i.visible ? 1 : 0}:${JSON.stringify(i.params)}`).join('|');
}

function clampLineWidth(w: number): 1 | 2 | 3 | 4 {
  return Math.max(1, Math.min(4, Math.round(w))) as 1 | 2 | 3 | 4;
}

function markerShapeOf(style: string): SeriesMarker<Time>['shape'] {
  switch (style) {
    case 'triangleup':
    case 'labelup':
    case 'arrowup':
      return 'arrowUp';
    case 'triangledown':
    case 'labeldown':
    case 'arrowdown':
      return 'arrowDown';
    case 'square':
    case 'diamond':
    case 'flag':
    case 'xcross':
      return 'square';
    default:
      return 'circle';
  }
}

function markerPositionOf(location: string): SeriesMarker<Time>['position'] {
  if (location === 'belowbar') return 'belowBar';
  if (location === 'absolute') return 'inBar';
  return 'aboveBar';
}

function markerSizeOf(size: string): number {
  if (size === 'tiny') return 0.5;
  if (size === 'small') return 0.8;
  if (size === 'large') return 1.6;
  return 1;
}

/** Маркеры plotshape результата исполнения → SeriesMarker для lightweight-charts. */
function pineMarkersOf(exec: PineExecResult): SeriesMarker<Time>[] {
  return exec.shapes
    .flatMap((sd) =>
      sd.markers.map((m) => ({
        time: m.time as UTCTimestamp,
        position: markerPositionOf(m.position),
        shape: markerShapeOf(m.shape),
        color: m.color,
        text: m.text === '' ? undefined : m.text,
        size: markerSizeOf(m.size),
      })),
    )
    .sort((a, b) => a.time - b.time)
    .slice(-500) as SeriesMarker<Time>[];
}

/** Маркеры сделок стратегии: вход — стрелка Long/Short, выход — квадрат с PnL %. */
function tradeMarkersOf(trades: PineTrade[]): SeriesMarker<Time>[] {
  const out: SeriesMarker<Time>[] = [];
  for (const t of trades) {
    const isLong = t.side === 'long';
    out.push({
      time: t.entryTime as UTCTimestamp,
      position: isLong ? 'belowBar' : 'aboveBar',
      shape: isLong ? 'arrowUp' : 'arrowDown',
      color: isLong ? '#26a69a' : '#ef5350',
      text: isLong ? 'Long' : 'Short',
      size: 1,
    });
    const pct = t.pnlPct;
    out.push({
      time: t.exitTime as UTCTimestamp,
      position: isLong ? 'aboveBar' : 'belowBar',
      shape: 'square',
      color: pct >= 0 ? '#26a69a' : '#ef5350',
      text: `${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%`,
      size: 1,
    });
  }
  return out.sort((a, b) => (a.time as number) - (b.time as number)).slice(-900);
}

interface RealtimeEntry {
  series: SettableSeries[];
  markers: ISeriesMarkersPluginApi<Time> | null;
}

/** Обновление одного скрипта на тике: последняя точка каждой серии, маркеры,
    бэктест стратегии. Общее для Pine и Python. Возвращает легенду и результат
    стратегии (или null, если не стратегия). */
function applyRealtimeUpdate(
  script: { id: string; name: string },
  compiled: PineCompiled,
  exec: PineExecResult,
  candles: Candle[],
  entry: RealtimeEntry,
  aggMarkers: SeriesMarker<Time>[],
): { legend: PineLegendRow[]; strat: StrategyResult | null } {
  exec.plots.forEach((pd, i) => {
    const s = entry.series[i];
    if (!s || pd.points.length === 0) return;
    const last = pd.points[pd.points.length - 1];
    safeUpdate(
      s,
      Number.isFinite(last.value)
        ? { time: last.time as UTCTimestamp, value: last.value, color: last.color }
        : { time: last.time as UTCTimestamp },
      `pine:${script.name}`,
    );
  });
  if (compiled.overlay) {
    // Overlay-plotshape идёт в общий пул маркеров на серии свечей.
    if (exec.shapes.length > 0) aggMarkers.push(...pineMarkersOf(exec));
  } else if (entry.markers) {
    try {
      entry.markers.setMarkers(pineMarkersOf(exec));
    } catch (err) {
      warn(`markers не обновились (${script.name})`, err);
    }
  }
  let strat: StrategyResult | null = null;
  if (compiled.kind === 'strategy' && compiled.strategy) {
    const btCandles = candles.length > 3000 ? candles.slice(-3000) : candles;
    const bt = exec.report ?? runBacktest(exec.events, btCandles, compiled.strategy);
    strat = {
      ok: true,
      error: null,
      settings: compiled.strategy,
      trades: bt.trades,
      equity: bt.equity,
      metrics: bt.metrics,
    };
    aggMarkers.push(...tradeMarkersOf(bt.trades));
  }
  return { legend: exec.legend, strat };
}

function safePriceLine(series: SettableSeries, options: Record<string, unknown>, label: string): void {
  try {
    (series as unknown as { createPriceLine(o: never): unknown }).createPriceLine(options as never);
  } catch (err) {
    warn(`createPriceLine не удался (${label})`, err);
  }
}

/** Короткий детерминированный хеш для ключей пересборки. */
function hashStr(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h;
}

export function ChartView({
  market,
  symbol,
  interval,
  marketType,
  pricePrecision,
  minMove,
  autoTimeframe,
  onAutoTimeframeStep,
  tool,
  drawings,
  indicators,
  indicatorValues,
  onIndicatorValues,
  pineScripts,
  pineValues,
  onPineValues,
  onStrategyResults,
  onTogglePineVisible,
  onRemovePine,
  onOpenPineEditor,
  onOpenPineStats,
  onOpenIndicatorSettings,
  onDrawingCreate,
}: ChartViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const indicatorSeriesRef = useRef<Map<string, ISeriesApi<'Line' | 'Histogram'>[]>>(new Map());
  const pineSeriesRef = useRef<Map<string, { series: SettableSeries[]; markers: ISeriesMarkersPluginApi<Time> | null }>>(
    new Map(),
  );
  const compileCacheRef = useRef<Map<string, PineCompileResult>>(new Map());
  const pineLegendRef = useRef<PineValuesMap>({});
  /** Эпоха Python: растёт, когда Pyodide догрузился под запрошенный код — триггер пересборки. */
  const [pythonEpoch, setPythonEpoch] = useState(0);
  /** Коды Python-скриптов, для которых загрузка уже запрошена (защита от циклов). */
  const pythonRequestedRef = useRef<Set<string>>(new Set());
  const strategyResultsRef = useRef<Record<string, StrategyResult>>({});
  /** Единый плагин маркеров на серии свечей: plotshape overlay-скриптов + сделки стратегий. */
  const overlayMarkersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const lastPrependRef = useRef(0);
  const lastIndicatorVersionRef = useRef(-1);
  const [adapter, setAdapter] = useState<ChartAdapter | null>(null);
  const [chartApi, setChartApi] = useState<IChartApi | null>(null);
  const [hovered, setHovered] = useState<LegendCandle | null>(null);
  const lastHoverTimeRef = useRef<number | null>(null);
  /** Значения overlay-индикаторов (профиль объёма): приходят из SVG-слоя. */
  const vpValuesRef = useRef<Record<string, Record<string, number>>>({});
  /** Последние значения серий (main/separate) — для склейки с overlay-значениями. */
  const seriesValuesRef = useRef<Record<string, Record<string, number>>>({});

  const { loadOlder, subscribeTick, version, consumePrependCount, candlesRef } = market;
  const indicatorsRef = useRef(indicators);
  indicatorsRef.current = indicators;
  const pineRef = useRef(pineScripts);
  pineRef.current = pineScripts;

  /** Ленивая загрузка Pyodide под конкретный код; по завершении — пересборка. */
  const requestPython = useCallback((code: string) => {
    if (pythonRequestedRef.current.has(code)) return;
    pythonRequestedRef.current.add(code);
    void ensurePythonFor(code).finally(() => setPythonEpoch((e) => e + 1));
  }, []);

  const intervalRef = useRef(interval);
  intervalRef.current = interval;

  const autoTfRef = useRef(autoTimeframe);
  autoTfRef.current = autoTimeframe;
  const autoStepRef = useRef(onAutoTimeframeStep);
  autoStepRef.current = onAutoTimeframeStep;
  const toolRef = useRef(tool);
  toolRef.current = tool;

  // Авто-ТФ: перехватываем колесо в capture-фазе, чтобы lightweight-charts
  // не успел зумить график. Один шаг цепочки за ~100 px прокрутки и не чаще
  // раза в 500 мс; Ctrl/Cmd+колесо оставляем браузеру (pinch/зум).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let acc = 0;
    let lastStep = 0;
    const onWheel = (e: WheelEvent) => {
      if (!autoTfRef.current) return;
      if (e.ctrlKey || e.metaKey) return;
      if (isDrawingTool(toolRef.current)) return;
      const delta =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      if (!Number.isFinite(delta) || delta === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      if (now - lastStep < 500) {
        acc = 0;
        return;
      }
      acc += delta;
      if (Math.abs(acc) < 100) return;
      autoStepRef.current(acc > 0 ? 1 : -1);
      acc = 0;
      lastStep = now;
    };
    el.addEventListener('wheel', onWheel, { passive: false, capture: true });
    return () => el.removeEventListener('wheel', onWheel, { capture: true });
  }, []);

  // Единая эмиссия значений легенды: серии + overlay (профиль объёма).
  const emitIndicatorValues = useCallback(
    (seriesValues: Record<string, Record<string, number>>) => {
      seriesValuesRef.current = seriesValues;
      onIndicatorValues({ ...vpValuesRef.current, ...seriesValues });
    },
    [onIndicatorValues],
  );

  const handleVpValues = useCallback(
    (id: string, values: Record<string, number> | null) => {
      const prev = vpValuesRef.current[id];
      if (values === null) {
        if (prev === undefined) return;
        const next = { ...vpValuesRef.current };
        delete next[id];
        vpValuesRef.current = next;
      } else {
        // Дедуп: слой шлёт значения только при изменении, но проверим и здесь.
        if (
          prev &&
          prev.poc === values.poc &&
          prev.vah === values.vah &&
          prev.val === values.val
        ) {
          return;
        }
        vpValuesRef.current = { ...vpValuesRef.current, [id]: values };
      }
      onIndicatorValues({ ...vpValuesRef.current, ...seriesValuesRef.current });
    },
    [onIndicatorValues],
  );

  // Создание графика — один раз.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { color: '#131722' },
        textColor: '#d1d4dc',
        fontSize: 11,
        fontFamily: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
        attributionLogo: false,
        panes: { separatorColor: '#232734', separatorHoverColor: 'rgba(41, 98, 255, 0.25)' },
      },
      grid: {
        vertLines: { color: 'rgba(35, 39, 52, 0.9)' },
        horzLines: { color: 'rgba(35, 39, 52, 0.9)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#4c525e', width: 1, style: 2, labelBackgroundColor: '#2962ff' },
        horzLine: { color: '#4c525e', width: 1, style: 2, labelBackgroundColor: '#2962ff' },
      },
      rightPriceScale: {
        borderColor: '#232734',
        scaleMargins: { top: 0.08, bottom: 0.28 },
      },
      timeScale: {
        borderColor: '#232734',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
        barSpacing: 7,
        lockVisibleTimeRangeOnResize: true,
      },
      localization: { locale: 'ru-RU' },
      handleScroll: SCROLL_ON,
      handleScale: SCALE_ON,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: UP_COLOR,
      downColor: DOWN_COLOR,
      borderUpColor: UP_COLOR,
      borderDownColor: DOWN_COLOR,
      wickUpColor: UP_COLOR,
      wickDownColor: DOWN_COLOR,
    });

    // Объём — гистограмма внизу основной панели (оверлей с пустым priceScaleId).
    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    chart.applyOptions({
      localization: {
        locale: 'ru-RU',
        timeFormatter: (time: Time) => formatCandleTime(Number(time), interval),
        priceFormatter: (price: number) => formatPrice(price, pricePrecision),
      },
      timeScale: {
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
          formatTickMark(Number(time), tickMarkType as number),
      },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    setChartApi(chart);
    setAdapter(createChartAdapter(chart, candleSeries, candlesRef, () => intervalRef.current, container));

    return () => {
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      indicatorSeriesRef.current.clear();
      pineSeriesRef.current.clear();
      compileCacheRef.current.clear();
      overlayMarkersRef.current = null;
      setAdapter(null);
      setChartApi(null);
      vpValuesRef.current = {};
      seriesValuesRef.current = {};
    };
    // График живёт всё время жизни компонента; форматтеры обновляются ниже.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candlesRef]);

  // Кроссхэйр: обновляем легенду свечой под курсором.
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;
    const handler = (param: MouseEventParams<Time>) => {
      if (!param.time || !param.point) {
        if (lastHoverTimeRef.current !== null) {
          lastHoverTimeRef.current = null;
          setHovered(null);
        }
        return;
      }
      const bar = param.seriesData.get(candleSeries) as CandlestickData<Time> | undefined;
      const vol = param.seriesData.get(volumeSeries) as HistogramData<Time> | undefined;
      if (!bar) {
        if (lastHoverTimeRef.current !== null) {
          lastHoverTimeRef.current = null;
          setHovered(null);
        }
        return;
      }
      const time = Number(param.time);
      if (time === lastHoverTimeRef.current) return;
      lastHoverTimeRef.current = time;
      setHovered({
        time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: vol?.value ?? 0,
      });
    };
    chart.subscribeCrosshairMove(handler);
    return () => chart.unsubscribeCrosshairMove(handler);
  }, []);

  // Догрузка истории при прокрутке к левому краю.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const handler = (range: LogicalRange | null) => {
      if (!range) return;
      if (range.from < LOAD_MORE_THRESHOLD) loadOlder();
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handler);
    return () => chart.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
  }, [loadOlder]);

  // Реалтайм: поштучные обновления последней свечи (позиция графика не сбрасывается).
  useEffect(() => {
    return subscribeTick((candle) => {
      if (!candle || !Number.isFinite(candle.time)) return;
      if (candleSeriesRef.current) {
        safeUpdate(candleSeriesRef.current, toCandleData(candle), 'candles');
      }
      if (volumeSeriesRef.current) {
        safeUpdate(volumeSeriesRef.current, toVolumeData(candle), 'volume');
      }
    });
  }, [subscribeTick]);

  // Полная замена данных: первичная загрузка, смена ТФ, догрузка слева.
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;

    const candles = candlesRef.current;
    const candleData = sanitizeByTime(
      candles.map(toCandleData),
      (p) => Number(p.time),
      (p) => [p.open, p.high, p.low, p.close].every(Number.isFinite),
    );
    const volumeData = sanitizeByTime(
      candles.map(toVolumeData),
      (p) => Number(p.time),
      (p) => Number.isFinite(p.value),
    );

    // Догрузка слева: сохраняем видимую область, сдвигая logical range на число добавленных баров.
    const prepended = consumePrependCount();
    lastPrependRef.current = prepended;
    if (prepended > 0) {
      const range = chart.timeScale().getVisibleLogicalRange();
      safeSetData(candleSeries, candleData, 'candles');
      safeSetData(volumeSeries, volumeData, 'volume');
      if (range) {
        chart.timeScale().setVisibleLogicalRange({
          from: range.from + prepended,
          to: range.to + prepended,
        });
      }
    } else {
      safeSetData(candleSeries, candleData, 'candles');
      safeSetData(volumeSeries, volumeData, 'volume');
      // Первичная загрузка / смена ТФ: автоскролл к последней свече.
      if (candleData.length > 0) chart.timeScale().scrollToRealTime();
    }

    candleSeries.applyOptions({
      priceFormat: { type: 'price', precision: pricePrecision, minMove },
    });
    chart.applyOptions({
      localization: {
        locale: 'ru-RU',
        timeFormatter: (time: Time) => formatCandleTime(Number(time), interval),
        priceFormatter: (price: number) => formatPrice(price, pricePrecision),
      },
      timeScale: { timeVisible: !DAILY_INTERVALS.includes(interval) },
    });
  }, [version, interval, pricePrecision, minMove, consumePrependCount, candlesRef]);

  // ---------------------------------------------------- Индикаторы: серии

  const applyPaneHeights = useCallback(() => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return;
    const panes = chart.panes();
    const oscCount = panes.length - 1;
    if (oscCount <= 0) return;

    // Layout v5.4 (ChartWidget.updateLayout): высота каждой видимой панели
    // считается ТОЛЬКО из stretch-факторов: totalPaneHeight = контейнер −
    // шкала времени − разделители (по 1px на разделитель), затем пропорция.
    // setHeight() лишь дельтой правит факторы от текущих высот — каскадит.
    // Поэтому детерминированно задаём факторы всех панелей = целевые пиксели.
    let avail = container.clientHeight;
    try {
      avail -= chart.timeScale().height();
    } catch {
      avail -= 28;
    }
    avail -= panes.length - 1;
    if (!Number.isFinite(avail) || avail < 200) avail = Math.max(Math.round(avail) || 200, 200);

    const oscH = Math.round(Math.min(OSC_PANE_MAX, Math.max(OSC_PANE_MIN, (avail - MAIN_PANE_MIN) / oscCount)));
    const mainH = Math.max(Math.round(avail) - oscH * oscCount, 120);
    const targets = [mainH, ...Array.from({ length: oscCount }, () => oscH)];

    const applyFactors = () => {
      chart.panes().forEach((pane, i) => {
        const target = targets[i] ?? oscH;
        try {
          pane.setStretchFactor(target);
        } catch {
          // панель пересобирается — следующий проход поправит
        }
      });
    };
    applyFactors();

    // Контрольный проход: layout может завершаться асинхронно; если какая-то
    // панель уехала от цели (например, < 80px) — повторяем установку. Не рекурсия:
    // максимум 2 дополнительных прохода.
    let pass = 0;
    const verify = () => {
      pass += 1;
      let dirty = false;
      const ps = chart.panes();
      for (let i = 0; i < ps.length; i++) {
        const target = targets[i] ?? oscH;
        let h = 0;
        try {
          h = ps[i].getHeight();
        } catch {
          continue;
        }
        if (Math.abs(h - target) > 3 || h < 80) {
          dirty = true;
        }
      }
      if (dirty && pass < 3) applyFactors();
    };
    requestAnimationFrame(verify);
    requestAnimationFrame(() => requestAnimationFrame(verify));
  }, []);

  const rebuildOverlays = useCallback(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries) return;

    // Снос старых серий, плагинов маркеров и пустых панелей (built-in + Pine).
    for (const list of indicatorSeriesRef.current.values()) {
      for (const s of list) {
        try {
          chart.removeSeries(s);
        } catch {
          // серия уже удалена
        }
      }
    }
    indicatorSeriesRef.current.clear();
    for (const entry of pineSeriesRef.current.values()) {
      try {
        entry.markers?.detach();
      } catch {
        // плагин уже снят
      }
      for (const s of entry.series) {
        try {
          chart.removeSeries(s as ISeriesApi<'Line'>);
        } catch {
          // серия уже удалена
        }
      }
    }
    pineSeriesRef.current.clear();
    try {
      while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);
    } catch {
      // removePane не удаляет последнюю видимую панель — это норма
    }

    const candles = candlesRef.current;
    if (candles.length === 0) {
      emitIndicatorValues({});
      pineLegendRef.current = {};
      onPineValues({});
      return;
    }

    // Overlay-индикаторы (профиль объёма) не создают серий и не занимают панель.
    const visible = indicatorsRef.current.instances.filter((i) => {
      if (!i.visible) return false;
      const def = getDefinition(i.type);
      return !!def && def.pane !== 'overlay';
    });
    const rangeBefore = chart.timeScale().getVisibleLogicalRange();
    const values: Record<string, Record<string, number>> = {};

    // ------------------------- Встроенные индикаторы
    let oscIdx = 0;
    for (const inst of visible) {
      const def = getDefinition(inst.type);
      if (!def || def.pane === 'overlay') continue;
      const paneIndex = def.pane === 'separate' ? 1 + oscIdx++ : 0;
      const results = def.calculate(candles, inst.params);
      const seriesList: ISeriesApi<'Line' | 'Histogram'>[] = [];
      const vals: Record<string, number> = {};

      def.outputs.forEach((out) => {
        const result = results.find((r) => r.key === out.key);
        const data = result?.data ?? [];
        const color = seriesColor(def, out, inst.params);
        if (out.kind === 'line') {
          const s = chart.addSeries(
            LineSeries,
            {
              color,
              lineWidth: (out.lineWidth ?? 1) as 1 | 2 | 3 | 4,
              priceLineVisible: false,
              crosshairMarkerVisible: false,
            },
            paneIndex,
          );
          const points = sanitizeByTime(
            data,
            (p) => p.time,
            (p) => Number.isFinite(p.value),
          );
          safeSetData(
            s,
            points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })),
            `${def.shortName}.${out.key}`,
          );
          if (result?.levels) {
            for (const lv of result.levels) {
              safePriceLine(
                s,
                {
                  price: lv.value,
                  color: lv.color,
                  lineWidth: 1,
                  lineStyle: LineStyle.Dashed,
                  axisLabelVisible: true,
                  title: lv.title,
                },
                `${def.shortName}.${out.key}`,
              );
            }
          }
          seriesList.push(s);
        } else {
          const s = chart.addSeries(
            HistogramSeries,
            { color, priceLineVisible: false, lastValueVisible: false },
            paneIndex,
          );
          const points = sanitizeByTime(
            data,
            (p) => p.time,
            (p) => Number.isFinite(p.value),
          );
          safeSetData(
            s,
            points.map((p, i) => ({
              time: p.time as UTCTimestamp,
              value: p.value,
              color: result?.colors?.[i],
            })),
            `${def.shortName}.${out.key}`,
          );
          if (inst.type === 'macd' && out.key === 'histogram') {
            safePriceLine(
              s,
              { price: 0, color: '#4c525e', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: false, title: '' },
              `${def.shortName}.zero`,
            );
          }
          seriesList.push(s);
        }
        if (data.length > 0) vals[out.key] = data[data.length - 1].value;
      });

      indicatorSeriesRef.current.set(inst.id, seriesList);
      values[inst.id] = vals;
    }

    // ------------------------- Pine-скрипты (индикаторы и стратегии)
    const pineLegend: PineValuesMap = {};
    const stratPrev = strategyResultsRef.current;
    const stratNext: Record<string, StrategyResult> = {};
    for (const s of pineRef.current) {
      if (!s.visible) {
        pineLegend[s.id] = pineLegendRef.current[s.id] ?? [];
        const prevRes = stratPrev[s.id];
        if (prevRes) stratNext[s.id] = prevRes;
      }
    }
    let pinePaneIdx = 1 + oscIdx;
    /** Все маркеры главного окна: plotshape overlay-скриптов + сделки стратегий. */
    const allOverlayMarkers: SeriesMarker<Time>[] = [];

    for (const script of pineRef.current) {
      if (!script.visible) continue;
      let compiled: PineCompiled;
      let exec: PineExecResult;
      if (script.lang === 'python') {
        // Python: Pyodide ещё не готов — статус в легенду и запрос загрузки.
        if (!isPythonReadyFor(script.code)) {
          const pyErr = getPythonError();
          pineLegend[script.id] = [
            {
              key: 'py-status',
              title: pyErr ? 'Python: ошибка загрузки' : 'Python загружается…',
              note: pyErr ?? 'первый запуск 2–5 с',
              value: null,
              color: pyErr ? '#ef5350' : '#787b86',
              kind: 'error',
            },
          ];
          requestPython(script.code);
          continue;
        }
        // Стратегии считаются по последним 3000 барам (объём бэктеста).
        const run = runPythonScript(script.code, candles, script.kind === 'strategy' ? 3000 : 20000);
        if (!run.ok) {
          pineLegend[script.id] = [
            {
              key: 'err',
              title: `Ошибка: ${run.error.message}${run.error.line > 0 ? ` (строка ${run.error.line})` : ''}`,
              value: null,
              color: '#ef5350',
              kind: 'error',
            },
          ];
          continue;
        }
        compiled = run.compiled;
        exec = run.exec;
      } else {
        let cached = compileCacheRef.current.get(script.code);
        if (!cached) {
          cached = compilePine(script.code);
          if (compileCacheRef.current.size > 40) compileCacheRef.current.clear();
          compileCacheRef.current.set(script.code, cached);
        }
        if (!cached.ok) {
          pineLegend[script.id] = [
            {
              key: 'err',
              title: `Ошибка: ${cached.error.message} (строка ${cached.error.line})`,
              value: null,
              color: '#ef5350',
              kind: 'error',
            },
          ];
          continue;
        }
        // Стратегии считаются по последним 3000 барам (объём бэктеста).
        const outcome = executePine(cached, candles, {}, cached.kind === 'strategy' ? 3000 : 20000);
        if (!outcome.ok) {
          pineLegend[script.id] = [
            {
              key: 'err',
              title: `Ошибка исполнения: ${outcome.error.message}${outcome.error.line > 0 ? ` (строка ${outcome.error.line})` : ''}`,
              value: null,
              color: '#ef5350',
              kind: 'error',
            },
          ];
          continue;
        }
        exec = outcome;
        compiled = cached;
      }
      const isStrategy = compiled.kind === 'strategy';

      const paneIndex = compiled.overlay ? 0 : pinePaneIdx++;
      const entries: SettableSeries[] = [];

      exec.plots.forEach((pd) => {
        const def = pd.def;
        let s: SettableSeries;
        if (def.style === 'histogram' || def.style === 'columns') {
          s = chart.addSeries(
            HistogramSeries,
            { color: def.color, priceLineVisible: false, lastValueVisible: false },
            paneIndex,
          );
        } else if (def.style === 'area') {
          s = chart.addSeries(
            AreaSeries,
            {
              lineColor: def.color,
              topColor: hexWithAlphaToRgba(def.color, 0.28),
              bottomColor: hexWithAlphaToRgba(def.color, 0.02),
              lineWidth: clampLineWidth(def.lineWidth),
              priceLineVisible: false,
            },
            paneIndex,
          );
        } else {
          s = chart.addSeries(
            LineSeries,
            {
              color: def.color,
              lineWidth: clampLineWidth(def.lineWidth),
              lineType: def.style === 'stepline' ? LineType.WithSteps : LineType.Simple,
              priceLineVisible: false,
              crosshairMarkerVisible: false,
            },
            paneIndex,
          );
        }
        // NaN-бары → whitespace-точки, чтобы серия оставалась выровненной по времени.
        const data = pd.points.map((p) =>
          Number.isFinite(p.value)
            ? { time: p.time as UTCTimestamp, value: p.value, color: p.color }
            : { time: p.time as UTCTimestamp },
        );
        safeSetData(s, data, `pine:${script.name}:${def.title}`);
        entries.push(s);
      });

      // Панель без plot (только plotshape/hline) — серия-держатель для маркеров и уровней.
      if (!compiled.overlay && entries.length === 0) {
        const holder = chart.addSeries(
          LineSeries,
          { color: 'rgba(0,0,0,0)', priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false },
          paneIndex,
        );
        safeSetData(holder, [], `pine:${script.name}:holder`);
        entries.push(holder);
      }

      // plotshape-маркеры: overlay — в общий пул на свечах, иначе — плагин на серии панели.
      let markersApi: ISeriesMarkersPluginApi<Time> | null = null;
      if (exec.shapes.length > 0) {
        if (compiled.overlay) {
          allOverlayMarkers.push(...pineMarkersOf(exec));
        } else {
          try {
            markersApi = createSeriesMarkers(entries[0] as ISeriesApi<'Candlestick' | 'Line'>, pineMarkersOf(exec));
          } catch (err) {
            warn(`markers не создались (${script.name})`, err);
          }
        }
      }

      // Готовый отчёт или бэктест по событиям. Маркеры сделок — в общий пул.
      // Срез баров должен совпадать с внутренним ограничением executePine (3000).
      if (isStrategy && compiled.strategy) {
        const btCandles = candles.length > 3000 ? candles.slice(-3000) : candles;
        const bt = exec.report ?? runBacktest(exec.events, btCandles, compiled.strategy);
        stratNext[script.id] = {
          ok: true,
          error: null,
          settings: compiled.strategy,
          trades: bt.trades,
          equity: bt.equity,
          metrics: bt.metrics,
        };
        allOverlayMarkers.push(...tradeMarkersOf(bt.trades));
      }

      // Уровни hline — ценовые линии на серии панели.
      const hTarget = compiled.overlay ? candleSeries : entries[0];
      if (hTarget) {
        for (const hl of compiled.hlines) {
          safePriceLine(
            hTarget,
            {
              price: hl.value,
              color: hl.color,
              lineWidth: clampLineWidth(hl.lineWidth),
              lineStyle:
                hl.style === 'dashed' ? LineStyle.Dashed : hl.style === 'dotted' ? LineStyle.Dotted : LineStyle.Solid,
              // Подпись уровня на шкале — большая плашка, перекрывающая цены:
              // значение уровня и так видно в легенде скрипта.
              axisLabelVisible: false,
              title: hl.title,
            },
            `pine:${script.name}:hline`,
          );
        }
      }

      pineSeriesRef.current.set(script.id, { series: entries, markers: markersApi });
      pineLegend[script.id] = exec.legend;
    }
    pineLegendRef.current = pineLegend;
    strategyResultsRef.current = stratNext;
    // Единый плагин маркеров на серии свечей — один источник правды для overlay.
    try {
      if (overlayMarkersRef.current) {
        overlayMarkersRef.current.setMarkers(allOverlayMarkers);
      } else if (allOverlayMarkers.length > 0) {
        overlayMarkersRef.current = createSeriesMarkers(candleSeries, allOverlayMarkers);
      }
    } catch (err) {
      warn('overlay markers не обновились', err);
    }

    applyPaneHeights();

    // Позиция вида: горизонталь уже выставлена эффектом данных (в т.ч. сдвиг
    // при догрузке слева). Восстанавливаем диапазон только когда изменился
    // состав/параметры индикаторов или Pine-скриптов при неизменных данных.
    if (lastIndicatorVersionRef.current === version && rangeBefore) {
      chart.timeScale().setVisibleLogicalRange(rangeBefore);
    }
    lastPrependRef.current = 0;
    lastIndicatorVersionRef.current = version;
    emitIndicatorValues(values);
    onPineValues(pineLegend);
    onStrategyResults(stratNext);
  }, [applyPaneHeights, candlesRef, emitIndicatorValues, onPineValues, onStrategyResults, version]);

  // Пересборка серий при смене данных/состава/параметров индикаторов и Pine-скриптов.
  const iKey = instancesKey(indicators.instances);
  const pKey = useMemo(
    () =>
      pineScripts
        .map((s) => `${s.id}:${s.lang}:${s.visible ? 1 : 0}:${s.code.length}:${hashStr(s.code)}`)
        .join('|'),
    [pineScripts],
  );
  useEffect(() => {
    rebuildOverlays();
  }, [rebuildOverlays, version, iKey, pKey, pythonEpoch]);

  // Реалтайм индикаторов: троттлинг ~250 мс, обновление последней точки.
  useEffect(() => {
    let lastRun = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = () => {
      lastRun = Date.now();
      const chart = chartRef.current;
      const candles = candlesRef.current;
      if (!chart || candles.length === 0) return;
      const values: Record<string, Record<string, number>> = {};
      for (const inst of indicatorsRef.current.instances) {
        if (!inst.visible) continue;
        const def = getDefinition(inst.type);
        if (!def) continue;
        // Overlay-индикаторы (профиль объёма) без серий — пропускаем в realtime.
        if (def.pane === 'overlay') continue;
        const seriesList = indicatorSeriesRef.current.get(inst.id);
        if (!seriesList) continue;
        const results = def.calculate(candles, inst.params);
        const vals: Record<string, number> = {};
        def.outputs.forEach((out, oi) => {
          const result = results.find((r) => r.key === out.key);
          if (!result || result.data.length === 0) return;
          const lastPoint = result.data[result.data.length - 1];
          if (!Number.isFinite(lastPoint.time) || !Number.isFinite(lastPoint.value)) return;
          vals[out.key] = lastPoint.value;
          const s = seriesList[oi];
          if (!s) return;
          if (out.kind === 'line') {
            safeUpdate(s, { time: lastPoint.time as UTCTimestamp, value: lastPoint.value }, `${def.shortName}.${out.key}`);
          } else {
            safeUpdate(
              s,
              {
                time: lastPoint.time as UTCTimestamp,
                value: lastPoint.value,
                color: result.colors?.[result.data.length - 1],
              },
              `${def.shortName}.${out.key}`,
            );
          }
        });
        values[inst.id] = vals;
      }
      emitIndicatorValues(values);

      // Pine: перезапуск скрипта на свежих данных, обновление последней точки
      // каждой серии и полного набора маркеров (без setData — вид не сбрасывается).
      // Стратегии дополнительно пересчитывают бэктест (сделки/метрики/маркеры сделок).
      const pineMap: PineValuesMap = { ...pineLegendRef.current };
      const stratResults: Record<string, StrategyResult> = { ...strategyResultsRef.current };
      /** Агрегат overlay-маркеров: plotshape overlay-скриптов + сделки стратегий. */
      const aggMarkers: SeriesMarker<Time>[] = [];
      for (const script of pineRef.current) {
        if (!script.visible) continue;
        let compiled: PineCompiled | null = null;
        let exec: PineExecResult | null = null;
        if (script.lang === 'python') {
          // Не готов — статус покажет пересборка; готов — синхронный пересчёт.
          if (!isPythonReadyFor(script.code)) continue;
          const run = runPythonScript(script.code, candles, script.kind === 'strategy' ? 3000 : 20000);
          if (!run.ok) continue;
          compiled = run.compiled;
          exec = run.exec;
        } else {
          const cached = compileCacheRef.current.get(script.code);
          if (!cached || !cached.ok) continue;
          const outcome = executePine(cached, candles, {}, cached.kind === 'strategy' ? 3000 : 20000);
          if (!outcome.ok) continue;
          exec = outcome;
          compiled = cached;
        }
        const entry = pineSeriesRef.current.get(script.id);
        if (!entry || !compiled || !exec) continue;
        const updated = applyRealtimeUpdate(script, compiled, exec, candles, entry, aggMarkers);
        pineMap[script.id] = updated.legend;
        if (updated.strat) stratResults[script.id] = updated.strat;
      }
      try {
        if (overlayMarkersRef.current) overlayMarkersRef.current.setMarkers(aggMarkers);
        else if (aggMarkers.length > 0 && candleSeriesRef.current) {
          overlayMarkersRef.current = createSeriesMarkers(candleSeriesRef.current, aggMarkers);
        }
      } catch (err) {
        warn('overlay markers не обновились (realtime)', err);
      }
      pineLegendRef.current = pineMap;
      strategyResultsRef.current = stratResults;
      onPineValues(pineMap);
      onStrategyResults(stratResults);
    };
    const onTick = () => {
      const now = Date.now();
      const elapsed = now - lastRun;
      if (elapsed >= 250) {
        run();
      } else if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          run();
        }, 250 - elapsed);
      }
    };
    const unsub = subscribeTick(onTick);
    return () => {
      unsub();
      if (timer) clearTimeout(timer);
    };
  }, [subscribeTick, candlesRef, emitIndicatorValues, onPineValues, onStrategyResults]);

  // Высоты панелей при ресайзе контейнера.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => applyPaneHeights());
    ro.observe(container);
    return () => ro.disconnect();
  }, [applyPaneHeights]);

  // Режим инструментов: при рисовании отключаем скролл/масштаб графика.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const drawing = isDrawingTool(tool);
    chart.applyOptions({
      handleScroll: drawing ? SCROLL_OFF : SCROLL_ON,
      handleScale: drawing ? SCALE_OFF : SCALE_ON,
      crosshair: { mode: tool === 'crosshair' ? CrosshairMode.Magnet : CrosshairMode.Normal },
    });
  }, [tool]);

  // --------------------------------------------------------------- Рендер

  const legend = hovered ?? market.lastCandle;
  const change = legend ? ((legend.close - legend.open) / legend.open) * 100 : 0;
  const up = legend ? legend.close >= legend.open : true;

  return (
    <div className="chart-view">
      <div ref={containerRef} className="chart-container" />

      {adapter &&
        chartApi &&
        indicators.instances
          .filter((i) => i.visible && getDefinition(i.type)?.pane === 'overlay')
          .map((inst) => (
            <VolumeProfileOverlay
              key={inst.id}
              id={inst.id}
              chart={chartApi}
              adapter={adapter}
              candlesRef={candlesRef}
              params={inst.params}
              pricePrecision={pricePrecision}
              onValues={handleVpValues}
            />
          ))}

      {adapter && (
        <DrawingLayer
          adapter={adapter}
          drawings={drawings.drawings}
          selectedId={drawings.selectedId}
          tool={tool}
          pricePrecision={pricePrecision}
          onCreate={onDrawingCreate}
          onSelect={(id) => drawings.setSelectedId(id)}
          onErase={(id) => drawings.remove(id)}
          onDragStart={drawings.beginBatch}
          onDragMove={(id, points) => drawings.updatePoints(id, points, false)}
        />
      )}

      <div className="legend-stack">
        {legend && (
          <div className="chart-legend">
            <div className="legend-row">
              <span className="legend-symbol">{symbol}</span>
              <span className="legend-sep">·</span>
              <span>{intervalLabel(interval)}</span>
              <span className="legend-sep">·</span>
              <span className="legend-muted">{MARKET_LABELS[marketType].legend}</span>
            </div>
            <div className={`legend-row legend-ohlc ${up ? 'is-up' : 'is-down'}`}>
              <span>
                O<em>{formatPrice(legend.open, pricePrecision)}</em>
              </span>
              <span>
                H<em>{formatPrice(legend.high, pricePrecision)}</em>
              </span>
              <span>
                L<em>{formatPrice(legend.low, pricePrecision)}</em>
              </span>
              <span>
                C<em>{formatPrice(legend.close, pricePrecision)}</em>
              </span>
              <span>{formatPercent(change)}</span>
            </div>
            <div className="legend-row legend-muted">
              Объём <em>{formatVolume(legend.volume)}</em>
              {hovered && <span className="legend-time">{formatCandleTime(legend.time, interval)}</span>}
            </div>
          </div>
        )}
        <IndicatorLegend
          instances={indicators.instances}
          values={indicatorValues}
          onToggleVisible={indicators.toggleVisible}
          onOpenSettings={onOpenIndicatorSettings}
          onRemove={indicators.remove}
        />
        <PineLegend
          scripts={pineScripts}
          values={pineValues}
          onOpenEditor={onOpenPineEditor}
          onOpenStats={onOpenPineStats}
          onToggleVisible={onTogglePineVisible}
          onRemove={onRemovePine}
        />
      </div>

      {market.phase === 'loading' && (
        <div className="chart-overlay">
          <Loader2 className="spin" size={26} />
          <div>Загрузка данных…</div>
          <div className="overlay-sub">
            {symbol} · {intervalLabel(interval)}
          </div>
        </div>
      )}

      {market.phase === 'error' && (
        <div className="chart-overlay">
          <AlertTriangle size={26} className="overlay-error-icon" />
          <div>Не удалось загрузить график</div>
          <div className="overlay-sub">{market.errorMessage}</div>
          <button type="button" className="btn-accent" onClick={market.reload}>
            <RefreshCw size={14} /> Повторить
          </button>
        </div>
      )}
    </div>
  );
}
