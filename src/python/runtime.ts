// Мост к Pyodide: ленивая загрузка (core + numpy по требованию) с CDN,
// исполнение Python-скриптов и преобразование результата в типы Pine.
// Pyodide в бандл не входит — подключается динамическим <script>.
// Исполняется в main thread: после загрузки расчёт синхронный (runPython).

import preludeSource from './prelude.py?raw';
import type { Candle } from '../lib/types';
import type {
  PineCompiled,
  PineError,
  PineExecResult,
  PineLegendRow,
  PinePlotStyle,
  PineTrade,
  StrategyCommissionType,
  StrategyDirection,
  StrategyMetrics,
  StrategyQtyType,
  StrategyReport,
} from '../pine/types';

// ------------------------------------------------------------ Pyodide API

/** Минимальный интерфейс Pyodide, который использует мост. */
interface PyodideGlobalsLike {
  set(name: string, value: unknown): void;
  get(name: string): unknown;
}

interface PyodideLike {
  runPython(code: string): unknown;
  globals: PyodideGlobalsLike;
  loadPackage(pkg: string): Promise<void>;
}

declare global {
  interface Window {
    loadPyodide?: (opts: { indexURL: string }) => Promise<PyodideLike>;
  }
}

const PYODIDE_VERSION = '0.28.3';
const PYODIDE_INDEX = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const PYODIDE_SCRIPT_URL = `${PYODIDE_INDEX}pyodide.js`;
const LOAD_TIMEOUT_MS = 60000;

// ------------------------------------------------------------ состояние

export type PythonStatus = 'idle' | 'loading' | 'ready' | 'error';

let pyStatus: PythonStatus = 'idle';
let pyError: string | null = null;
let numpyError: string | null = null;
let corePromise: Promise<void> | null = null;
let numpyPromise: Promise<void> | null = null;
let numpyReady = false;
let pyodideInstance: PyodideLike | null = null;

/** Код требует numpy: import numpy / from numpy import / numpy. / np. */
function usesNumpy(code: string): boolean {
  return /import\s+numpy|from\s+numpy|numpy\.|\bnp\./.test(code);
}

// ------------------------------------------------------------ загрузка

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/** Добавляет <script> с CDN один раз; разрешается при onload, отклоняется при ошибке/таймауте. */
function loadScriptTag(src: string, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    let done = false;
    const timer = window.setTimeout(() => {
      if (done) return;
      done = true;
      reject(new Error('Не удалось загрузить pyodide.js (таймаут)'));
    }, timeoutMs);
    script.src = src;
    script.async = true;
    script.onload = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      reject(new Error('Ошибка загрузки pyodide.js'));
    };
    document.head.appendChild(script);
  });
}

async function doLoadCore(): Promise<void> {
  pyStatus = 'loading';
  pyError = null;
  try {
    await loadScriptTag(PYODIDE_SCRIPT_URL, LOAD_TIMEOUT_MS);
    const loader = window.loadPyodide;
    if (!loader) throw new Error('loadPyodide недоступен после загрузки скрипта');
    const instance = await withTimeout(
      loader({ indexURL: PYODIDE_INDEX }),
      LOAD_TIMEOUT_MS,
      'Инициализация Pyodide не уложилась в таймаут',
    );
    instance.runPython(preludeSource);
    pyodideInstance = instance;
    pyStatus = 'ready';
  } catch {
    pyStatus = 'error';
    pyError = 'Не удалось загрузить Python (Pyodide). Проверьте интернет и обновите страницу.';
    // Разрешаем повторную попытку при следующем ensurePythonFor.
    corePromise = null;
  }
}

async function doLoadNumpy(core: Promise<void>): Promise<void> {
  try {
    await core;
    const instance = pyodideInstance;
    if (!instance) throw new Error('Pyodide не загружен');
    await withTimeout(instance.loadPackage('numpy'), LOAD_TIMEOUT_MS, 'Загрузка numpy не уложилась в таймаут');
    numpyReady = true;
    numpyError = null;
  } catch {
    numpyReady = false;
    numpyError = 'Не удалось загрузить пакет numpy. Проверьте интернет и обновите страницу.';
    // Повторная попытка при следующем ensurePythonFor.
    numpyPromise = null;
  }
}

/**
 * Гарантирует, что Python готов к исполнению кода: core всегда, numpy — если
 * код его использует. Никогда не reject; ошибки записываются в статус/текст.
 */
export function ensurePythonFor(code: string): Promise<void> {
  const core = corePromise ?? (corePromise = doLoadCore());
  const jobs: Array<Promise<void>> = [core];
  if (usesNumpy(code)) {
    const np = numpyPromise ?? (numpyPromise = doLoadNumpy(core));
    jobs.push(np);
  }
  return Promise.all(jobs).then(
    () => undefined,
    () => undefined,
  );
}

export function getPythonStatus(): PythonStatus {
  return pyStatus;
}

export function getPythonError(): string | null {
  return pyError ?? numpyError;
}

/** Готов ли Python к запуску кода (core + numpy по требованию). */
export function isPythonReadyFor(code: string): boolean {
  if (pyStatus !== 'ready' || !pyodideInstance) return false;
  return !usesNumpy(code) || numpyReady;
}

// ------------------------------------------------------------ ошибки

/** Разбор PythonError: строка — последний `File "<python-script>", line N`,
    сообщение — последняя строка traceback без префикса исключения. */
function parsePythonError(err: unknown): PineError {
  const msg = err instanceof Error ? err.message : String(err);
  let line = 0;
  for (const m of msg.matchAll(/File "<python-script>", line (\d+)/g)) {
    const parsed = parseInt(m[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) line = parsed;
  }
  const lines = msg
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  let last = lines.length > 0 ? lines[lines.length - 1] : '';
  last = last.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*\.)?[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)\s*:\s*/, '');
  if (last === '') last = 'Ошибка Python';
  return { line, message: last };
}

// ------------------------------------------------------------ синтаксис

/** Проверка синтаксиса Python без исполнения. null — если Python ещё не готов. */
export function checkPythonSyntax(code: string): PineError | null {
  const instance = pyodideInstance;
  if (pyStatus !== 'ready' || !instance) return null;
  try {
    instance.globals.set('__tc_syntax_src', code);
    const res = instance.runPython('__tc_check_syntax(__tc_syntax_src)');
    if (typeof res !== 'string' || res === '') return null;
    const sep = res.indexOf('|');
    const line = sep > 0 ? parseInt(res.slice(0, sep), 10) : 0;
    const message = sep >= 0 ? res.slice(sep + 1) : res;
    return {
      line: Number.isFinite(line) ? line : 0,
      message: message !== '' ? message : 'синтаксическая ошибка',
    };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ результат

interface PyPlotResult {
  id: number;
  title: string;
  style: string;
  color: string;
  lineWidth: number;
  values: Array<number | null>;
}

interface PyShapeResult {
  id: number;
  title: string;
  shape: string;
  location: string;
  color: string;
  text: string;
  size: string;
  markers: Array<{ index: number }>;
}

interface PyHLineResult {
  id: number;
  value: number;
  title: string;
  color: string;
  style: string;
  lineWidth: number;
}

interface PyEventResult {
  barIndex: number;
  kind: string;
  id: string;
  fromEntry: string | null;
  direction: string | null;
  qty: number | null;
  stop: number | null;
  limit: number | null;
  line: number;
}

interface PyStrategyResult {
  title: string;
  overlay: boolean;
  initialCapital: number;
  qtyType: string;
  qtyValue: number;
  commissionType: string;
  commissionValue: number;
  slippage: number;
  pyramiding: number;
}

/** JSON из __tc_finish(). */
interface PythonFinishResult {
  kind: string;
  title: string;
  overlay: boolean;
  strategy: PyStrategyResult | null;
  plots: PyPlotResult[];
  shapes: PyShapeResult[];
  hlines: PyHLineResult[];
  events: PyEventResult[];
  report?: unknown;
}

export interface PythonRunOk {
  ok: true;
  compiled: PineCompiled;
  exec: PineExecResult;
}

export interface PythonRunFail {
  ok: false;
  error: PineError;
}

const PLOT_STYLES: PinePlotStyle[] = ['line', 'histogram', 'stepline', 'area', 'columns'];

function plotStyleOf(style: string): PinePlotStyle {
  return PLOT_STYLES.includes(style as PinePlotStyle) ? (style as PinePlotStyle) : 'line';
}

function qtyTypeOf(t: string): StrategyQtyType {
  return t === 'fixed' ? 'fixed' : 'percent_of_equity';
}

function commissionTypeOf(t: string): StrategyCommissionType {
  return t === 'fixed' ? 'fixed' : 'percent';
}

function directionOf(d: string | null): StrategyDirection | null {
  return d === 'long' || d === 'short' ? d : null;
}

const EVENT_KINDS = ['entry', 'close', 'close_all', 'exit'];

const TRADE_NUMBER_FIELDS = [
  'entryTime', 'entryPrice', 'exitTime', 'exitPrice', 'qty', 'pnl',
  'pnlPct', 'commission', 'barsHeld',
] satisfies (keyof PineTrade)[];

const METRIC_NUMBER_FIELDS = [
  'netProfit', 'netProfitPct', 'grossProfit', 'grossLoss', 'winRate',
  'totalTrades', 'winningTrades', 'losingTrades', 'longTrades', 'shortTrades',
  'avgWin', 'avgLoss', 'largestWin', 'largestLoss', 'maxDrawdown',
  'maxDrawdownPct', 'commissionTotal', 'initialCapital', 'finalEquity',
  'firstBarTime', 'lastBarTime',
] satisfies (keyof StrategyMetrics)[];

const EXIT_REASONS: PineTrade['reason'][] = ['signal', 'stop', 'limit', 'close_all', 'reverse', 'end'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readReport(value: unknown, candles: Candle[]): StrategyReport {
  const invalid = (field: string): never => {
    throw new Error(`strategy.report(): некорректное поле ${field}`);
  };
  if (!isRecord(value)) return invalid('report');
  const barTimes = new Set(candles.map((candle) => candle.time));
  const isBarTime = (time: unknown): time is number =>
    typeof time === 'number' && Number.isSafeInteger(time) && barTimes.has(time);

  if (!Array.isArray(value.trades)) return invalid('trades');
  const trades = value.trades.map((trade: unknown, index: number): PineTrade => {
    if (
      !isRecord(trade) ||
      !TRADE_NUMBER_FIELDS.every((field) => isFiniteNumber(trade[field])) ||
      (trade.side !== 'long' && trade.side !== 'short') ||
      !EXIT_REASONS.some((reason) => reason === trade.reason) ||
      !isBarTime(trade.entryTime) || !isBarTime(trade.exitTime) ||
      trade.entryTime > trade.exitTime
    ) return invalid(`trades[${index}]`);
    return trade as unknown as PineTrade;
  });

  if (!Array.isArray(value.equity)) return invalid('equity');
  let previousTime = -Infinity;
  const equity = value.equity.map((point: unknown, index: number) => {
    if (
      !isRecord(point) || !isBarTime(point.time) ||
      point.time <= previousTime || !isFiniteNumber(point.value)
    ) return invalid(`equity[${index}]`);
    previousTime = point.time;
    return { time: point.time, value: point.value };
  });

  const metrics = value.metrics;
  if (
    !isRecord(metrics) ||
    !METRIC_NUMBER_FIELDS.every((field) => isFiniteNumber(metrics[field])) ||
    (metrics.profitFactor !== null && !isFiniteNumber(metrics.profitFactor)) ||
    typeof metrics.openAtEnd !== 'boolean' ||
    !isBarTime(metrics.firstBarTime) || !isBarTime(metrics.lastBarTime) ||
    metrics.firstBarTime > metrics.lastBarTime
  ) return invalid('metrics');

  return { trades, equity, metrics: metrics as unknown as StrategyMetrics };
}

function toCompiled(r: PythonFinishResult): PineCompiled {
  const kind = r.kind === 'strategy' ? 'strategy' : 'indicator';
  return {
    ok: true,
    kind,
    title: r.title,
    overlay: r.overlay,
    strategy:
      kind === 'strategy' && r.strategy
        ? {
            title: r.strategy.title,
            overlay: r.strategy.overlay,
            initialCapital: r.strategy.initialCapital,
            qtyType: qtyTypeOf(r.strategy.qtyType),
            qtyValue: r.strategy.qtyValue,
            commissionType: commissionTypeOf(r.strategy.commissionType),
            commissionValue: r.strategy.commissionValue,
            slippage: r.strategy.slippage,
            pyramiding: r.strategy.pyramiding,
          }
        : null,
    inputs: [],
    plots: r.plots.map((p) => ({
      id: p.id,
      title: p.title,
      style: plotStyleOf(p.style),
      color: p.color,
      lineWidth: p.lineWidth,
    })),
    shapes: r.shapes.map((s) => ({
      id: s.id,
      title: s.title,
      shape: s.shape,
      location: s.location,
      color: s.color,
      text: s.text,
      size: s.size,
    })),
    hlines: r.hlines.map((h) => ({
      id: h.id,
      value: h.value,
      title: h.title,
      color: h.color,
      style: h.style,
      lineWidth: h.lineWidth,
    })),
    program: { body: [] },
  };
}

function toExec(r: PythonFinishResult, candles: Candle[]): PineExecResult {
  const plots = r.plots.map((p) => ({
    def: {
      id: p.id,
      title: p.title,
      style: plotStyleOf(p.style),
      color: p.color,
      lineWidth: p.lineWidth,
    },
    points: p.values.map((v, i) => ({
      time: candles[i].time,
      // null (разрыв) → NaN → whitespace-точка при отрисовке.
      value: typeof v === 'number' && Number.isFinite(v) ? v : NaN,
    })),
  }));

  const shapes = r.shapes.map((s) => ({
    def: {
      id: s.id,
      title: s.title,
      shape: s.shape,
      location: s.location,
      color: s.color,
      text: s.text,
      size: s.size,
    },
    markers: s.markers.flatMap((m) => {
      const candle = candles[m.index];
      if (!candle) return [];
      return [
        {
          time: candle.time,
          shape: s.shape,
          position: s.location,
          color: s.color,
          text: s.text,
          size: s.size,
        },
      ];
    }),
  }));

  const events = r.events
    .filter((e) => EVENT_KINDS.includes(e.kind) && e.barIndex >= 0 && e.barIndex < candles.length)
    .map((e) => ({
      barIndex: e.barIndex,
      kind: e.kind as (typeof EVENT_KINDS)[number] as PineExecResult['events'][number]['kind'],
      id: e.id,
      fromEntry: e.fromEntry,
      direction: directionOf(e.direction),
      qty: e.qty,
      stop: e.stop,
      limit: e.limit,
      line: e.line,
    }));

  const legend: PineLegendRow[] = [];
  for (const p of r.plots) {
    let last: number | null = null;
    for (let i = p.values.length - 1; i >= 0; i--) {
      const v = p.values[i];
      if (typeof v === 'number' && Number.isFinite(v)) {
        last = v;
        break;
      }
    }
    legend.push({ key: `p${p.id}`, title: p.title, value: last, color: p.color, kind: 'plot' });
  }
  for (const h of r.hlines) {
    legend.push({
      key: `h${h.id}`,
      title: h.title !== '' ? h.title : String(h.value),
      value: h.value,
      color: h.color,
      kind: 'hline',
    });
  }

  const report = r.kind === 'strategy' && r.report !== undefined
    ? readReport(r.report, candles)
    : undefined;
  return { ok: true, plots, shapes, events, legend, report };
}

// ------------------------------------------------------------ исполнение

/** Синхронный запуск Python-скрипта на свечах. Бросает Error('Python не загружен'),
    если Pyodide ещё не готов (вызывающий код обязан проверить isPythonReadyFor). */
export function runPythonScript(code: string, candlesRaw: Candle[], maxBars: number): PythonRunOk | PythonRunFail {
  const instance = pyodideInstance;
  if (pyStatus !== 'ready' || !instance) throw new Error('Python не загружен');
  const cap = Math.max(1, Math.round(maxBars));
  const candles = candlesRaw.length > cap ? candlesRaw.slice(-cap) : candlesRaw;
  const startedAt = performance.now();
  try {
    const payload = JSON.stringify({
      open: candles.map((c) => c.open),
      high: candles.map((c) => c.high),
      low: candles.map((c) => c.low),
      close: candles.map((c) => c.close),
      volume: candles.map((c) => c.volume),
      time: candles.map((c) => c.time),
    });
    instance.globals.set('__tc_payload', payload);
    instance.runPython('__tc_load(__tc_payload)');
    instance.globals.set('__tc_src', code);
    instance.runPython('__tc_run()');
    const raw = instance.runPython('__tc_finish()');
    if (typeof raw !== 'string') throw new Error('Python вернул некорректный результат');
    const parsed = JSON.parse(raw) as PythonFinishResult;
    recordRunMetrics(startedAt, candles.length);
    return { ok: true, compiled: toCompiled(parsed), exec: toExec(parsed, candles) };
  } catch (err) {
    recordRunMetrics(startedAt, candles.length);
    return { ok: false, error: parsePythonError(err) };
  }
}

/** Отладочный хук: длительность и число баров последнего запуска (для замеров). */
function recordRunMetrics(startedAt: number, bars: number): void {
  const w = window as { __pyLastRunMs?: number; __pyLastRunBars?: number };
  w.__pyLastRunMs = performance.now() - startedAt;
  w.__pyLastRunBars = bars;
}
