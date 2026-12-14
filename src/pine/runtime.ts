// Runtime Pine: компиляция AST в описание скрипта (plot/shape/hline/input)
// и построчный (bar-by-bar) интерпретатор. Состояние ta.* живёт на call-site
// (по id узла), переменные хранят историю значений для индексации x[n].

import type { Candle } from '../lib/types';
import { DEFAULT_PALETTE, PINE_CONSTANTS, applyTransparency } from './builtins';
import { PineSyntaxError } from './lexer';
import { parsePine } from './parser';
import type {
  PineArg,
  PineCompileResult,
  PineCompiled,
  PineError,
  PineExecOutcome,
  PineExecResult,
  PineExpr,
  PineHLineDef,
  PineInputDef,
  PineLegendRow,
  PinePlotDef,
  PinePlotPoint,
  PineProgram,
  PineShapeDef,
  PineShapeMarker,
  PineStmt,
  PineValue,
  StrategyDirection,
  StrategyEvent,
  StrategySettings,
} from './types';

/** Встроенные ряды (индексируются по барам). */
const BUILTIN_SERIES = new Set([
  'open',
  'high',
  'low',
  'close',
  'volume',
  'time',
  'hl2',
  'hlc3',
  'ohlc4',
  'hlcc4',
  'bar_index',
]);

const TA_ARITY: Record<string, [number, number]> = {
  'ta.sma': [2, 2],
  'ta.ema': [2, 2],
  'ta.rma': [2, 2],
  'ta.wma': [2, 2],
  'ta.rsi': [2, 2],
  'ta.atr': [1, 1],
  'ta.tr': [0, 0],
  'ta.stdev': [2, 2],
  'ta.variance': [2, 2],
  'ta.highest': [2, 2],
  'ta.lowest': [2, 2],
  'ta.change': [1, 2],
  'ta.mom': [1, 2],
  'ta.roc': [1, 2],
  'ta.crossover': [2, 2],
  'ta.crossunder': [2, 2],
  'ta.cross': [2, 2],
  'ta.vwap': [0, 1],
  'ta.cum': [1, 1],
};

const MATH_ARITY: Record<string, [number, number]> = {
  'math.abs': [1, 1],
  'math.max': [1, 8],
  'math.min': [1, 8],
  'math.round': [1, 2],
  'math.floor': [1, 1],
  'math.ceil': [1, 1],
  'math.sqrt': [1, 1],
  'math.pow': [2, 2],
  'math.sign': [1, 1],
  'math.avg': [1, 8],
};

const OTHER_ARITY: Record<string, [number, number]> = {
  nz: [1, 2],
  na: [1, 1],
  'color.new': [2, 2],
  'input.int': [1, 6],
  'input.float': [1, 6],
  'input.bool': [1, 6],
  indicator: [1, 8],
  strategy: [1, 10],
  'strategy.entry': [2, 4],
  'strategy.close': [1, 2],
  'strategy.close_all': [0, 1],
  'strategy.exit': [1, 5],
  plot: [1, 8],
  plotshape: [1, 9],
  hline: [1, 5],
  bgcolor: [1, 4],
};

/** Торговые вызовы — допустимы только в стратегиях. */
const STRATEGY_ORDER_FUNCS = new Set(['strategy.entry', 'strategy.close', 'strategy.close_all', 'strategy.exit']);

const MAX_PLOTS = 8;
const MAX_SHAPES = 8;
const MAX_HLINES = 6;

// ============================================================ Компиляция

interface ConstEvalOk {
  ok: true;
  value: PineValue;
}
interface ConstEvalNo {
  ok: false;
}
type ConstEval = ConstEvalOk | ConstEvalNo;

/** Вычисление константных выражений (цвета, стили, заголовки, числа). */
function evalConst(e: PineExpr, depth = 0): ConstEval {
  if (depth > 12) return { ok: false };
  switch (e.kind) {
    case 'num':
    case 'str':
    case 'bool':
      return { ok: true, value: e.value };
    case 'na':
      return { ok: true, value: null };
    case 'ident': {
      const c = PINE_CONSTANTS[e.name];
      return c !== undefined ? { ok: true, value: c } : { ok: false };
    }
    case 'unary': {
      const v = evalConst(e.operand, depth + 1);
      if (!v.ok || typeof v.value !== 'number') return { ok: false };
      return { ok: true, value: e.op === '-' ? -v.value : !v.value };
    }
    case 'binary': {
      const l = evalConst(e.left, depth + 1);
      const r = evalConst(e.right, depth + 1);
      if (!l.ok || !r.ok) return { ok: false };
      const a = l.value;
      const b = r.value;
      switch (e.op) {
        case '+':
          return typeof a === 'number' && typeof b === 'number' ? { ok: true, value: a + b } : { ok: false };
        case '-':
        case '*':
        case '/':
          if (typeof a !== 'number' || typeof b !== 'number' || (e.op === '/' && b === 0)) return { ok: false };
          return { ok: true, value: e.op === '-' ? a - b : e.op === '*' ? a * b : a / b };
        case '%':
          if (typeof a !== 'number' || typeof b !== 'number' || b === 0) return { ok: false };
          return { ok: true, value: a % b };
        case '==':
          return { ok: true, value: a === b };
        case '!=':
          return { ok: true, value: a !== b };
        case '>':
        case '<':
        case '>=':
        case '<=':
          if (typeof a !== 'number' || typeof b !== 'number') return { ok: false };
          return {
            ok: true,
            value: e.op === '>' ? a > b : e.op === '<' ? a < b : e.op === '>=' ? a >= b : a <= b,
          };
        case 'and':
          return { ok: true, value: Boolean(a) && Boolean(b) };
        case 'or':
          return { ok: true, value: Boolean(a) || Boolean(b) };
      }
      return { ok: false };
    }
    case 'ternary': {
      const c = evalConst(e.cond, depth + 1);
      if (!c.ok) return { ok: false };
      return evalConst(c.value ? e.then : e.other, depth + 1);
    }
    case 'call': {
      if (e.callee === 'color.new') {
        const c = evalConst(e.args[0]?.value, depth + 1);
        const t = evalConst(e.args[1]?.value, depth + 1);
        if (c.ok && typeof c.value === 'string' && t.ok && typeof t.value === 'number') {
          return { ok: true, value: applyTransparency(c.value, t.value) };
        }
      }
      return { ok: false };
    }
    case 'index':
      return { ok: false };
  }
}

function constString(e: PineExpr | undefined): string | null {
  if (!e) return null;
  const v = evalConst(e);
  return v.ok && typeof v.value === 'string' ? v.value : null;
}

function constNumber(e: PineExpr | undefined): number | null {
  if (!e) return null;
  const v = evalConst(e);
  return v.ok && typeof v.value === 'number' && Number.isFinite(v.value) ? v.value : null;
}

function constBool(e: PineExpr | undefined, fallback: boolean): boolean {
  if (!e) return fallback;
  const v = evalConst(e);
  return v.ok && typeof v.value === 'boolean' ? v.value : fallback;
}

/** Собирает все подвыражения (обход AST). */
function walkExprs(stmts: PineStmt[], fn: (e: PineExpr) => void): void {
  const walkStmt = (s: PineStmt): void => {
    if (s.kind === 'assign') {
      fn(s.expr);
    } else if (s.kind === 'if') {
      for (const b of s.branches) {
        fn(b.cond);
        walkStmts(b.body);
      }
      if (s.elseBody) walkStmts(s.elseBody);
    } else {
      fn(s.expr);
    }
  };
  const walkStmts = (list: PineStmt[]): void => {
    for (const s of list) walkStmt(s);
  };
  walkStmts(stmts);
}

function walkExpr(e: PineExpr, fn: (x: PineExpr) => void): void {
  fn(e);
  switch (e.kind) {
    case 'unary':
      walkExpr(e.operand, fn);
      break;
    case 'binary':
      walkExpr(e.left, fn);
      walkExpr(e.right, fn);
      break;
    case 'ternary':
      walkExpr(e.cond, fn);
      walkExpr(e.then, fn);
      walkExpr(e.other, fn);
      break;
    case 'call':
      for (const a of e.args) walkExpr(a.value, fn);
      break;
    case 'index':
      walkExpr(e.target, fn);
      walkExpr(e.count, fn);
      break;
    default:
      break;
  }
}

function argByName(args: PineArg[], name: string): PineExpr | undefined {
  const a = args.find((x) => x.name === name);
  return a?.value;
}

/** Компилирует исходник Pine. Не бросает — возвращает PineCompileFail. */
export function compilePine(code: string): PineCompileResult {
  let program: PineProgram;
  try {
    program = parsePine(code);
  } catch (err) {
    if (err instanceof PineSyntaxError) {
      return { ok: false, error: { line: err.line, message: err.message } };
    }
    return { ok: false, error: { line: 0, message: String(err) } };
  }

  // Собираем имена переменных и вызовы.
  const assigned = new Set<string>();
  const collectAssignments = (stmts: PineStmt[]): void => {
    for (const s of stmts) {
      if (s.kind === 'assign') assigned.add(s.target);
      if (s.kind === 'if') {
        for (const b of s.branches) collectAssignments(b.body);
        if (s.elseBody) collectAssignments(s.elseBody);
      }
    }
  };
  collectAssignments(program.body);

  const calls: Array<Extract<PineExpr, { kind: 'call' }>> = [];
  walkExprs(program.body, (e) => {
    if (e.kind === 'call') calls.push(e);
  });

  let title = 'Pine-скрипт';
  let overlay = false;
  let kind: 'indicator' | 'strategy' = 'indicator';
  let strategySettings: StrategySettings | null = null;

  const fail = (line: number, message: string): PineCompileResult => ({
    ok: false,
    error: { line, message },
  });

  // Заголовок: ровно один из indicator()/strategy(). Скрипт без заголовка
  // считается индикатором (совместимость со старыми сохранениями).
  const hasStrategy = calls.some((c) => c.callee === 'strategy');
  const hasIndicator = calls.some((c) => c.callee === 'indicator');
  if (hasStrategy && hasIndicator) {
    return fail(
      (calls.find((c) => c.callee === 'indicator') ?? calls[0]).line,
      'В скрипте должен быть один заголовок: indicator() или strategy() — оба в одном скрипте нельзя',
    );
  }
  if (hasStrategy) {
    kind = 'strategy';
    const s = calls.find((c) => c.callee === 'strategy')!;
    strategySettings = {
      title: constString(s.args[0]?.value) ?? 'Strategy',
      overlay: constBool(argByName(s.args, 'overlay'), false),
      initialCapital: Math.max(1, constNumber(argByName(s.args, 'initial_capital')) ?? 10000),
      qtyType: constString(argByName(s.args, 'default_qty_type')) === 'fixed' ? 'fixed' : 'percent_of_equity',
      qtyValue: Math.max(0, constNumber(argByName(s.args, 'default_qty_value')) ?? 100),
      commissionType: constString(argByName(s.args, 'commission_type')) === 'fixed' ? 'fixed' : 'percent',
      commissionValue: Math.max(0, constNumber(argByName(s.args, 'commission_value')) ?? 0),
      slippage: Math.max(0, constNumber(argByName(s.args, 'slippage')) ?? 0),
      pyramiding: Math.max(0, constNumber(argByName(s.args, 'pyramiding')) ?? 0),
    };
    if (constString(s.args[0]?.value) !== null) title = strategySettings.title;
    // overlay уходит в PineCompiled.overlay: иначе plot стратегии уедет в отдельную панель.
    overlay = strategySettings.overlay;
  }

  const inputs: PineInputDef[] = [];
  const plots: PinePlotDef[] = [];
  const shapes: PineShapeDef[] = [];
  const hlines: PineHLineDef[] = [];
  const plotTitles = new Set<string>();
  const shapeTitles = new Set<string>();

  for (const c of calls) {
    const callee = c.callee;
    const arity = TA_ARITY[callee] ?? MATH_ARITY[callee] ?? OTHER_ARITY[callee];
    if (!arity) {
      return fail(c.line, `Неизвестная функция "${callee}"`);
    }
    if (c.args.length < arity[0] || c.args.length > arity[1]) {
      const expected = arity[0] === arity[1] ? `${arity[0]}` : `${arity[0]}–${arity[1]}`;
      return fail(c.line, `Функция "${callee}" ожидает ${expected} аргумент(ов), получено ${c.args.length}`);
    }

    if (callee === 'strategy') {
      // Заголовок стратегии уже разобран выше.
      continue;
    }
    if (callee === 'indicator' && kind === 'strategy') {
      return fail(c.line, 'indicator() не используется в стратегии — стратегия объявляется через strategy()');
    }
    if (STRATEGY_ORDER_FUNCS.has(callee) && kind === 'indicator') {
      return fail(
        c.line,
        `"${callee}" доступна только в стратегиях — замените заголовок indicator() на strategy()`,
      );
    }

    if (callee === 'indicator') {
      const t = constString(c.args[0]?.value);
      if (t !== null) title = t;
      overlay = constBool(argByName(c.args, 'overlay'), overlay);
      continue;
    }
    if (callee.startsWith('input.')) {
      const type = callee.slice(6) as 'int' | 'float' | 'bool';
      const defval = evalConst(c.args[0]?.value);
      if (!defval.ok) return fail(c.line, `input.${type}: значение по умолчанию должно быть константой`);
      if (type === 'bool' ? typeof defval.value !== 'boolean' : typeof defval.value !== 'number') {
        return fail(c.line, `input.${type}: неверный тип значения по умолчанию`);
      }
      const minval = constNumber(argByName(c.args, 'minval'));
      const maxval = constNumber(argByName(c.args, 'maxval'));
      const step = constNumber(argByName(c.args, 'step'));
      inputs.push({
        key: `n${c.id}`,
        type,
        title: constString(argByName(c.args, 'title')) ?? `Вход ${inputs.length + 1}`,
        defval: defval.value as number | boolean,
        minval,
        maxval,
        step,
      });
      continue;
    }
    if (callee === 'plot') {
      if (plots.length >= MAX_PLOTS) return fail(c.line, `Слишком много plot (максимум ${MAX_PLOTS})`);
      const rawTitle = constString(argByName(c.args, 'title')) ?? `Plot ${plots.length + 1}`;
      let t = rawTitle.trim() === '' ? `Plot ${plots.length + 1}` : rawTitle.trim();
      let n = 2;
      while (plotTitles.has(t)) t = `${rawTitle.trim()} ${n++}`;
      plotTitles.add(t);
      const style = constString(argByName(c.args, 'style')) ?? 'line';
      plots.push({
        id: c.id,
        title: t,
        style: (['line', 'histogram', 'stepline', 'area', 'columns'].includes(style) ? style : 'line') as PinePlotDef['style'],
        color: constString(argByName(c.args, 'color')) ?? DEFAULT_PALETTE[plots.length % DEFAULT_PALETTE.length],
        lineWidth: Math.max(1, Math.min(4, Math.round(constNumber(argByName(c.args, 'linewidth')) ?? 1))),
      });
      continue;
    }
    if (callee === 'plotshape') {
      if (shapes.length >= MAX_SHAPES) return fail(c.line, `Слишком много plotshape (максимум ${MAX_SHAPES})`);
      const rawTitle = constString(argByName(c.args, 'title')) ?? `Метка ${shapes.length + 1}`;
      let t = rawTitle.trim() === '' ? `Метка ${shapes.length + 1}` : rawTitle.trim();
      let n = 2;
      while (shapeTitles.has(t)) t = `${rawTitle.trim()} ${n++}`;
      shapeTitles.add(t);
      shapes.push({
        id: c.id,
        title: t,
        shape: constString(argByName(c.args, 'style')) ?? 'triangleup',
        location: constString(argByName(c.args, 'location')) ?? 'abovebar',
        color: constString(argByName(c.args, 'color')) ?? DEFAULT_PALETTE[(plots.length + shapes.length) % DEFAULT_PALETTE.length],
        text: constString(argByName(c.args, 'text')) ?? '',
        size: constString(argByName(c.args, 'size')) ?? 'normal',
      });
      continue;
    }
    if (callee === 'hline') {
      if (hlines.length >= MAX_HLINES) return fail(c.line, `Слишком много hline (максимум ${MAX_HLINES})`);
      const value = constNumber(c.args[0]?.value);
      if (value === null) return fail(c.line, 'hline: уровень должен быть числом-константой');
      hlines.push({
        id: c.id,
        value,
        title: constString(argByName(c.args, 'title')) ?? '',
        color: constString(argByName(c.args, 'color')) ?? '#787b86',
        style: constString(argByName(c.args, 'linestyle')) ?? 'solid',
        lineWidth: Math.max(1, Math.min(4, Math.round(constNumber(argByName(c.args, 'linewidth')) ?? 1))),
      });
      continue;
    }
    if (callee === 'bgcolor') {
      // Поддерживается парсингом; отрисовка фона — ограничение (игнорируется).
      continue;
    }
  }

  // Валидация имён: переменные, встроенные ряды, константы.
  const bad = (e: PineExpr): PineError | null => {
    if (e.kind !== 'ident') return null;
    if (assigned.has(e.name) || BUILTIN_SERIES.has(e.name) || PINE_CONSTANTS[e.name] !== undefined) return null;
    return { line: e.line, message: `Неизвестное имя "${e.name}"` };
  };
  try {
    walkExprs(program.body, (e) => {
      walkExpr(e, (x) => {
        const err = bad(x);
        if (err) throw Object.assign(new Error(err.message), { pineLine: err.line, pineError: true });
      });
    });
  } catch (err) {
    const e = err as Error & { pineLine?: number; pineError?: boolean };
    if (e.pineError) return { ok: false, error: { line: e.pineLine ?? 0, message: e.message } };
    throw e;
  }

  return {
    ok: true,
    kind,
    title,
    overlay,
    strategy: strategySettings,
    inputs,
    plots,
    shapes,
    hlines,
    program,
  };
}

// ========================================================== Исполнение

interface VarState {
  value: PineValue;
  history: PineValue[];
}

type CallState = Record<string, unknown>;

const MAX_BARS = 20000;

class Interpreter {
  private candles: Candle[];
  private compiled: PineCompiled;
  private inputs: Record<string, PineValue>;
  private vars = new Map<string, VarState>();
  private calls = new Map<number, CallState>();
  private pending = new Map<number, { value: number; color?: string } | null>();
  private points = new Map<number, PinePlotPoint[]>();
  private markers = new Map<number, PineShapeMarker[]>();
  private events: StrategyEvent[] = [];
  private i = 0;

  constructor(compiled: PineCompiled, candles: Candle[], inputValues: Record<string, PineValue>) {
    this.compiled = compiled;
    this.candles = candles;
    this.inputs = inputValues;
    for (const p of compiled.plots) {
      this.pending.set(p.id, null);
      this.points.set(p.id, []);
    }
    for (const s of compiled.shapes) this.markers.set(s.id, []);
  }

  private err(line: number, message: string): never {
    throw Object.assign(new Error(message), { pineLine: line, pineError: true });
  }

  private cur(): Candle {
    return this.candles[this.i];
  }

  run(): PineExecResult {
    const n = this.candles.length;
    for (this.i = 0; this.i < n; this.i++) {
      this.execStmts(this.compiled.program.body);
      // Конец бара: фиксируем значения переменных и plot.
      for (const v of this.vars.values()) v.history.push(v.value);
      const time = this.cur().time;
      for (const p of this.compiled.plots) {
        const pend = this.pending.get(p.id) ?? null;
        const arr = this.points.get(p.id) as PinePlotPoint[];
        if (pend && Number.isFinite(pend.value)) {
          arr.push({ time, value: pend.value, color: pend.color });
        } else {
          arr.push({ time, value: Number.NaN });
        }
        this.pending.set(p.id, null);
      }
    }
    return this.buildResult();
  }

  private buildResult(): PineExecResult {
    const plots = this.compiled.plots.map((def) => ({ def, points: this.points.get(def.id) ?? [] }));
    const shapes = this.compiled.shapes.map((def) => ({
      def,
      markers: (this.markers.get(def.id) ?? []).slice(-600),
    }));
    const events = this.events.slice();
    const legend: PineLegendRow[] = [];
    for (const def of this.compiled.plots) {
      const arr = this.points.get(def.id) ?? [];
      let last: PinePlotPoint | null = null;
      for (let k = arr.length - 1; k >= 0; k--) {
        if (Number.isFinite(arr[k].value)) {
          last = arr[k];
          break;
        }
      }
      legend.push({
        key: `p${def.id}`,
        title: def.title,
        value: last ? last.value : null,
        color: last?.color ?? def.color,
        kind: 'plot',
      });
    }
    // В легенде — только plot-серии и hline-уровни; plotshape-условия значения не имеют.
    for (const def of this.compiled.hlines) {
      legend.push({ key: `h${def.id}`, title: def.title || String(def.value), value: def.value, color: def.color, kind: 'hline' });
    }
    return { ok: true, plots, shapes, events, legend };
  }

  // -------------------------------------------------------- операторы

  private execStmts(stmts: PineStmt[]): void {
    for (const s of stmts) this.execStmt(s);
  }

  private execStmt(s: PineStmt): void {
    if (s.kind === 'assign') {
      const value = this.eval(s.expr);
      const existing = this.vars.get(s.target);
      if (!existing) {
        this.vars.set(s.target, { value, history: [] });
      } else if (s.isVar) {
        // var — инициализация один раз, дальше значение живёт между барами.
      } else {
        existing.value = value;
      }
      return;
    }
    if (s.kind === 'if') {
      for (const b of s.branches) {
        if (this.truthy(this.eval(b.cond))) {
          this.execStmts(b.body);
          return;
        }
      }
      if (s.elseBody) this.execStmts(s.elseBody);
      return;
    }
    this.eval(s.expr);
  }

  private truthy(v: PineValue): boolean {
    if (v === true) return true;
    if (typeof v === 'number') return Number.isFinite(v) && v !== 0;
    return false;
  }

  // -------------------------------------------------------- выражения

  private eval(e: PineExpr): PineValue {
    switch (e.kind) {
      case 'num':
        return e.value;
      case 'str':
        return e.value;
      case 'bool':
        return e.value;
      case 'na':
        return null;
      case 'ident':
        return this.evalIdent(e.name, e.line);
      case 'unary': {
        const v = this.eval(e.operand);
        if (e.op === 'not') return !this.truthy(v);
        if (v === null) return null;
        if (typeof v !== 'number') this.err(e.line, 'Унарный минус применим только к числам');
        return -v;
      }
      case 'binary':
        return this.evalBinary(e.op, e.left, e.right, e.line);
      case 'ternary':
        return this.truthy(this.eval(e.cond)) ? this.eval(e.then) : this.eval(e.other);
      case 'call':
        return this.evalCall(e.callee, e.args, e.id, e.line);
      case 'index':
        return this.evalIndex(e, e.line);
    }
  }

  private evalIdent(name: string, line: number): PineValue {
    const v = this.vars.get(name);
    if (v) return v.value;
    const c = this.cur();
    switch (name) {
      case 'open':
        return c.open;
      case 'high':
        return c.high;
      case 'low':
        return c.low;
      case 'close':
        return c.close;
      case 'volume':
        return c.volume;
      case 'time':
        return c.time;
      case 'hl2':
        return (c.high + c.low) / 2;
      case 'hlc3':
        return (c.high + c.low + c.close) / 3;
      case 'ohlc4':
        return (c.open + c.high + c.low + c.close) / 4;
      case 'hlcc4':
        return (c.high + 2 * c.low + c.close) / 4;
      case 'bar_index':
        return this.i;
      default: {
        const konst = PINE_CONSTANTS[name];
        if (konst !== undefined) return konst;
        this.err(line, `Неизвестное имя "${name}"`);
      }
    }
  }

  private evalBinary(op: string, le: PineExpr, re: PineExpr, line: number): PineValue {
    if (op === 'and') return this.truthy(this.eval(le)) ? this.truthy(this.eval(re)) : false;
    if (op === 'or') return this.truthy(this.eval(le)) ? true : this.truthy(this.eval(re));
    const a = this.eval(le);
    if (op === '==') return a === this.eval(re);
    if (op === '!=') return a !== this.eval(re);
    const b = this.eval(re);
    if (['<', '>', '<=', '>='].includes(op)) {
      if (a === null || b === null) return false;
      if (typeof a !== 'number' || typeof b !== 'number') return false;
      switch (op) {
        case '<':
          return a < b;
        case '>':
          return a > b;
        case '<=':
          return a <= b;
        default:
          return a >= b;
      }
    }
    // Арифметика: na распространяется.
    if (a === null || b === null) return null;
    if (typeof a !== 'number' || typeof b !== 'number') {
      this.err(line, 'Арифметика применима только к числам');
    }
    switch (op) {
      case '+':
        return a + b;
      case '-':
        return a - b;
      case '*':
        return a * b;
      case '/':
        return b === 0 ? null : a / b;
      case '%':
        return b === 0 ? null : a % b;
      default:
        this.err(line, `Неизвестный оператор "${op}"`);
    }
  }

  private evalIndex(e: Extract<PineExpr, { kind: 'index' }>, line: number): PineValue {
    const cnt = this.eval(e.count);
    if (cnt === null) return null;
    if (typeof cnt !== 'number') this.err(line, 'Индекс должен быть числом');
    const n = Math.round(cnt);
    if (n < 0) return null;
    const t = e.target;
    if (t.kind === 'ident') {
      const v = this.vars.get(t.name);
      if (v) {
        if (n === 0) return v.value;
        const idx = v.history.length - n;
        return idx >= 0 ? v.history[idx] : null;
      }
      if (BUILTIN_SERIES.has(t.name)) {
        const j = this.i - n;
        if (j < 0 || j >= this.candles.length) return null;
        const c = this.candles[j];
        switch (t.name) {
          case 'open':
            return c.open;
          case 'high':
            return c.high;
          case 'low':
            return c.low;
          case 'close':
            return c.close;
          case 'volume':
            return c.volume;
          case 'time':
            return c.time;
          case 'hl2':
            return (c.high + c.low) / 2;
          case 'hlc3':
            return (c.high + c.low + c.close) / 3;
          case 'ohlc4':
            return (c.open + c.high + c.low + c.close) / 4;
          case 'hlcc4':
            return (c.high + 2 * c.low + c.close) / 4;
          case 'bar_index':
            return j;
          default:
            return null;
        }
      }
      this.err(line, `Неизвестное имя "${t.name}"`);
    }
    if (t.kind === 'call') {
      // История выхода функции: ta.sma(close,14)[2].
      const st = this.calls.get(t.id);
      const out = st?.out as PineValue[] | undefined;
      if (!out) return null;
      if (n === 0) return out[out.length - 1] ?? null;
      const idx = out.length - n;
      return idx >= 0 ? out[idx] : null;
    }
    this.err(line, 'Индексация поддерживается для переменных, рядов и результатов функций');
  }

  // -------------------------------------------------------- вызовы

  private state(id: number): CallState {
    let st = this.calls.get(id);
    if (!st) {
      st = {};
      this.calls.set(id, st);
    }
    return st;
  }

  private num(v: PineValue, line: number, what = 'число'): number | null {
    if (v === null) return null;
    if (typeof v !== 'number') this.err(line, `Ожидалось ${what}`);
    return v;
  }

  private evalCall(callee: string, args: PineArg[], id: number, line: number): PineValue {
    if (callee.startsWith('ta.')) return this.taCall(callee, args, id, line);
    if (callee.startsWith('math.')) return this.mathCall(callee, args, line);

    const pos = (k: number): PineValue => this.eval(args[k]?.value ?? { kind: 'na', line });
    const named = (name: string): PineExpr | undefined => args.find((a) => a.name === name)?.value;

    switch (callee) {
      case 'nz': {
        const v = pos(0);
        if (v !== null) return v;
        return args.length > 1 ? pos(1) : 0;
      }
      case 'na':
        return pos(0) === null;
      case 'color.new': {
        const c = pos(0);
        const t = pos(1);
        if (typeof c !== 'string') return c;
        return applyTransparency(c, typeof t === 'number' ? t : 0);
      }
      case 'input.int':
      case 'input.float':
      case 'input.bool': {
        const key = `n${id}`;
        if (this.inputs[key] !== undefined) return this.inputs[key];
        return pos(0);
      }
      case 'plot': {
        const value = this.num(pos(0), line, 'число в plot()');
        const colorExpr = named('color');
        let color: string | undefined;
        if (colorExpr) {
          const cv = this.eval(colorExpr);
          if (typeof cv === 'string') color = cv;
        }
        this.pending.set(id, value === null ? null : { value, color });
        return null;
      }
      case 'plotshape': {
        const cond = this.truthy(pos(0));
        if (cond) {
          const styleE = named('style');
          const locE = named('location');
          const colorE = named('color');
          const textE = named('text');
          const sizeE = named('size');
          const styleV = styleE ? this.eval(styleE) : null;
          const locV = locE ? this.eval(locE) : null;
          const colorV = colorE ? this.eval(colorE) : null;
          const textV = textE ? this.eval(textE) : null;
          const sizeV = sizeE ? this.eval(sizeE) : null;
          const list = this.markers.get(id);
          if (list) {
            list.push({
              time: this.cur().time,
              shape: typeof styleV === 'string' ? styleV : 'triangleup',
              position: typeof locV === 'string' ? locV : 'abovebar',
              color: typeof colorV === 'string' ? colorV : '#2962ff',
              text: typeof textV === 'string' ? textV : '',
              size: typeof sizeV === 'string' ? sizeV : 'normal',
            });
            if (list.length > 2000) list.splice(0, list.length - 2000);
          }
        }
        return null;
      }
      case 'hline':
      case 'bgcolor':
      case 'indicator':
      case 'strategy':
        // hline — константы, обработаны на компиляции; bgcolor — не поддержан (см. отчёт);
        // indicator/strategy — заголовки, исполнение не требуется.
        return null;
      case 'strategy.entry': {
        if (!this.tradeWhen(args, 3)) return null;
        const id = this.tradeId(args, 0, line, 'strategy.entry');
        const dirE = this.optArg(args, 1, 'direction');
        const dirV = dirE ? this.eval(dirE) : null;
        if (dirV !== 'long' && dirV !== 'short') {
          this.err(line, "strategy.entry: направление должно быть strategy.long или strategy.short");
        }
        const qtyE = this.optArg(args, 2, 'qty');
        // qty=na означает «использовать размер по умолчанию».
        let qty: number | null = null;
        if (qtyE) {
          const qv = this.eval(qtyE);
          if (qv !== null) qty = this.num(qv, line, 'qty');
        }
        this.events.push({
          barIndex: this.i,
          kind: 'entry',
          id,
          fromEntry: null,
          direction: dirV as StrategyDirection,
          qty,
          stop: null,
          limit: null,
          line,
        });
        return null;
      }
      case 'strategy.close': {
        if (!this.tradeWhen(args, 1)) return null;
        const id = this.tradeId(args, 0, line, 'strategy.close');
        this.events.push({
          barIndex: this.i,
          kind: 'close',
          id,
          fromEntry: null,
          direction: null,
          qty: null,
          stop: null,
          limit: null,
          line,
        });
        return null;
      }
      case 'strategy.close_all': {
        if (!this.tradeWhen(args, 0)) return null;
        this.events.push({
          barIndex: this.i,
          kind: 'close_all',
          id: '',
          fromEntry: null,
          direction: null,
          qty: null,
          stop: null,
          limit: null,
          line,
        });
        return null;
      }
      case 'strategy.exit': {
        if (!this.tradeWhen(args, 4)) return null;
        const id = this.tradeId(args, 0, line, 'strategy.exit');
        const fromE = this.optArg(args, 1, 'from_entry');
        const fromV = fromE ? this.eval(fromE) : null;
        const stop = this.tradeLevel(this.optArg(args, 2, 'stop'), line, 'stop');
        const limit = this.tradeLevel(this.optArg(args, 3, 'limit'), line, 'limit');
        if (stop === null && limit === null) {
          this.err(line, 'strategy.exit: нужен stop= или limit=');
        }
        this.events.push({
          barIndex: this.i,
          kind: 'exit',
          id,
          fromEntry: typeof fromV === 'string' && fromV !== '' ? fromV : null,
          direction: null,
          qty: null,
          stop,
          limit,
          line,
        });
        return null;
      }
      default:
        this.err(line, `Неизвестная функция "${callee}"`);
    }
  }

  /** Аргумент по имени, иначе строго по позиции (named-аргументы позицию не занимают). */
  private optArg(args: PineArg[], index: number, name: string): PineExpr | undefined {
    const named = args.find((a) => a.name === name)?.value;
    if (named !== undefined) return named;
    const positional = args[index];
    return positional && (positional.name === undefined || positional.name === null) ? positional.value : undefined;
  }

  private tradeId(args: PineArg[], index: number, line: number, what: string): string {
    const e = args[index]?.value;
    const v = e ? this.eval(e) : null;
    if (typeof v !== 'string' || v.trim() === '') this.err(line, `${what}: id должен быть непустой строкой`);
    return v;
  }

  private tradeWhen(args: PineArg[], index: number): boolean {
    const e = this.optArg(args, index, 'when');
    if (!e) return true;
    return this.truthy(this.eval(e));
  }

  private tradeLevel(e: PineExpr | undefined, line: number, what: string): number | null {
    if (!e) return null;
    const v = this.eval(e);
    if (v === null) return null;
    if (typeof v !== 'number') this.err(line, `strategy.exit: ${what} должен быть числом`);
    return v;
  }

  // -------------------------------------------------------- ta.*

  private pushOut(id: number, value: PineValue): void {
    const st = this.state(id);
    const out = (st.out as PineValue[] | undefined) ?? [];
    out.push(value);
    const cap = ((st.maxD as number) ?? 1) + 8;
    if (out.length > cap) out.splice(0, out.length - cap);
    st.out = out;
  }

  /** Буфер со скользящим обрезанием до maxN+4 значений. */
  private buf(st: CallState, key = 'buf'): number[] {
    const b = (st[key] as number[] | undefined) ?? [];
    st[key] = b;
    return b;
  }

  private capBuf(b: number[], cap: number): void {
    while (b.length > cap) b.shift();
  }

  private seedRmaLike(x: number, n: number, st: CallState): number | null {
    // Общее для ema/rma: до n значений — na, затем сид = среднее.
    const b = this.buf(st);
    if (b.length < n) {
      b.push(x);
      if (b.length < n) return null;
      const seed = b.reduce((s, v) => s + v, 0) / n;
      st.prev = seed;
      st.seeded = true;
      b.length = 0;
      return seed;
    }
    return null;
  }

  private taCall(name: string, args: PineArg[], id: number, line: number): PineValue {
    const st = this.state(id);
    const a0 = args[0] ? this.eval(args[0].value) : null;
    const x = this.num(a0, line, 'ряд чисел');

    switch (name) {
      case 'ta.sma': {
        const n = Math.max(1, Math.round(this.num(this.eval(args[1].value), line) ?? 1));
        st.maxN = Math.max((st.maxN as number) ?? n, n);
        const b = this.buf(st);
        b.push(x ?? Number.NaN);
        this.capBuf(b, ((st.maxN as number) + 4));
        if (x === null) return null;
        if (b.length < n) return null;
        let sum = 0;
        for (let k = b.length - n; k < b.length; k++) {
          const v = b[k];
          if (!Number.isFinite(v)) return null;
          sum += v;
        }
        return sum / n;
      }
      case 'ta.ema':
      case 'ta.rma': {
        const n = Math.max(1, Math.round(this.num(this.eval(args[1].value), line) ?? 1));
        st.maxN = Math.max((st.maxN as number) ?? n, n);
        const alpha = name === 'ta.ema' ? 2 / (n + 1) : 1 / n;
        if (x === null) return st.seeded ? (st.prev as number) : null;
        if (!st.seeded) {
          const seeded = this.seedRmaLike(x, n, st);
          return seeded;
        }
        const prev = st.prev as number;
        const next = alpha * x + (1 - alpha) * prev;
        st.prev = next;
        return next;
      }
      case 'ta.wma': {
        const n = Math.max(1, Math.round(this.num(this.eval(args[1].value), line) ?? 1));
        st.maxN = Math.max((st.maxN as number) ?? n, n);
        const b = this.buf(st);
        b.push(x ?? Number.NaN);
        this.capBuf(b, (st.maxN as number) + 4);
        if (x === null || b.length < n) return null;
        let sum = 0;
        let wsum = 0;
        for (let k = 0; k < n; k++) {
          const v = b[b.length - n + k];
          if (!Number.isFinite(v)) return null;
          const w = k + 1;
          sum += v * w;
          wsum += w;
        }
        return sum / wsum;
      }
      case 'ta.rsi': {
        const n = Math.max(2, Math.round(this.num(this.eval(args[1].value), line) ?? 14));
        if (x === null) return null;
        const prev = st.prevX as number | undefined;
        st.prevX = x;
        if (prev === undefined) return null;
        const chg = x - prev;
        const gain = Math.max(chg, 0);
        const loss = Math.max(-chg, 0);
        if (st.avgGain === undefined) {
          st.gSum = ((st.gSum as number) ?? 0) + gain;
          st.lSum = ((st.lSum as number) ?? 0) + loss;
          st.count = ((st.count as number) ?? 0) + 1;
          if ((st.count as number) < n) return null;
          st.avgGain = (st.gSum as number) / n;
          st.avgLoss = (st.lSum as number) / n;
        } else {
          st.avgGain = ((st.avgGain as number) * (n - 1) + gain) / n;
          st.avgLoss = ((st.avgLoss as number) * (n - 1) + loss) / n;
        }
        const ag = st.avgGain as number;
        const al = st.avgLoss as number;
        if (al === 0) return ag === 0 ? 50 : 100;
        if (ag === 0) return 0;
        return 100 - 100 / (1 + ag / al);
      }
      case 'ta.tr': {
        const c = this.cur();
        if (this.i === 0) return null;
        const pc = this.candles[this.i - 1].close;
        return Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
      }
      case 'ta.atr': {
        const n = Math.max(1, Math.round(this.num(this.eval(args[0].value), line) ?? 14));
        if (this.i === 0) return null;
        const c = this.cur();
        const pc = this.candles[this.i - 1].close;
        const tr = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
        if (!st.seeded) {
          const seeded = this.seedRmaLike(tr, n, st);
          return seeded;
        }
        const prev = st.prev as number;
        const next = (prev * (n - 1) + tr) / n;
        st.prev = next;
        return next;
      }
      case 'ta.stdev':
      case 'ta.variance': {
        const n = Math.max(2, Math.round(this.num(this.eval(args[1].value), line) ?? 2));
        st.maxN = Math.max((st.maxN as number) ?? n, n);
        const b = this.buf(st);
        b.push(x ?? Number.NaN);
        this.capBuf(b, (st.maxN as number) + 4);
        if (x === null || b.length < n) return null;
        let sum = 0;
        for (let k = b.length - n; k < b.length; k++) {
          if (!Number.isFinite(b[k])) return null;
          sum += b[k];
        }
        const mean = sum / n;
        let acc = 0;
        for (let k = b.length - n; k < b.length; k++) acc += (b[k] - mean) ** 2;
        const variance = acc / n;
        return name === 'ta.variance' ? variance : Math.sqrt(variance);
      }
      case 'ta.highest':
      case 'ta.lowest': {
        const n = Math.max(1, Math.round(this.num(this.eval(args[1].value), line) ?? 1));
        st.maxN = Math.max((st.maxN as number) ?? n, n);
        const b = this.buf(st);
        b.push(x ?? Number.NaN);
        this.capBuf(b, (st.maxN as number) + 4);
        if (x === null || b.length < n) return null;
        let acc = b[b.length - n];
        for (let k = b.length - n; k < b.length; k++) {
          if (!Number.isFinite(b[k])) return null;
          acc = name === 'ta.highest' ? Math.max(acc, b[k]) : Math.min(acc, b[k]);
        }
        return acc;
      }
      case 'ta.change':
      case 'ta.mom': {
        const d = args.length > 1 ? Math.max(0, Math.round(this.num(this.eval(args[1].value), line) ?? 1)) : 1;
        st.maxD = Math.max((st.maxD as number) ?? d, d);
        this.pushOut(id, x);
        const out = st.out as PineValue[];
        const idx = out.length - 1 - d;
        const prev = idx >= 0 ? out[idx] : null;
        const prevN = this.num(prev, line);
        if (x === null || prevN === null) return null;
        return x - prevN;
      }
      case 'ta.roc': {
        const d = args.length > 1 ? Math.max(0, Math.round(this.num(this.eval(args[1].value), line) ?? 1)) : 1;
        st.maxD = Math.max((st.maxD as number) ?? d, d);
        this.pushOut(id, x);
        const out = st.out as PineValue[];
        const idx = out.length - 1 - d;
        const prev = idx >= 0 ? out[idx] : null;
        const prevN = this.num(prev, line);
        if (x === null || prevN === null || prevN === 0) return null;
        return (100 * (x - prevN)) / prevN;
      }
      case 'ta.crossover':
      case 'ta.crossunder':
      case 'ta.cross': {
        const b = this.num(this.eval(args[1].value), line, 'ряд чисел');
        const pa = st.pa as number | null | undefined;
        const pb = st.pb as number | null | undefined;
        st.pa = x;
        st.pb = b;
        if (x === null || b === null || pa === undefined || pb === undefined || pa === null || pb === null) return false;
        const up = x > b && pa <= pb;
        const down = x < b && pa >= pb;
        if (name === 'ta.crossover') return up;
        if (name === 'ta.crossunder') return down;
        return up || down;
      }
      case 'ta.vwap': {
        const c = this.cur();
        const day = Math.floor(c.time / 86400);
        if (st.day !== day) {
          st.day = day;
          st.pv = 0;
          st.vv = 0;
        }
        let price: number | null;
        if (args.length > 0) {
          price = this.num(a0, line);
        } else {
          price = (c.high + c.low + c.close) / 3;
        }
        if (price !== null) {
          st.pv = ((st.pv as number) ?? 0) + price * c.volume;
          st.vv = ((st.vv as number) ?? 0) + c.volume;
        }
        const vv = (st.vv as number) ?? 0;
        return vv > 0 ? (st.pv as number) / vv : null;
      }
      case 'ta.cum': {
        if (x !== null) st.sum = ((st.sum as number) ?? 0) + x;
        return (st.sum as number) ?? 0;
      }
      default:
        this.err(line, `Функция "${name}" не поддерживается`);
    }
  }

  private mathCall(name: string, args: PineArg[], line: number): PineValue {
    const vals = args.map((a) => this.num(this.eval(a.value), line));
    if (vals.some((v) => v === null)) return null;
    const xs = vals as number[];
    switch (name) {
      case 'math.abs':
        return Math.abs(xs[0]);
      case 'math.max':
        return Math.max(...xs);
      case 'math.min':
        return Math.min(...xs);
      case 'math.round': {
        const p = xs.length > 1 ? Math.round(xs[1]) : 0;
        if (p <= 0) return Math.round(xs[0]);
        const f = 10 ** p;
        return Math.round(xs[0] * f) / f;
      }
      case 'math.floor':
        return Math.floor(xs[0]);
      case 'math.ceil':
        return Math.ceil(xs[0]);
      case 'math.sqrt':
        return xs[0] < 0 ? null : Math.sqrt(xs[0]);
      case 'math.pow':
        return xs[0] ** xs[1];
      case 'math.sign':
        return Math.sign(xs[0]);
      case 'math.avg':
        return xs.reduce((s, v) => s + v, 0) / xs.length;
      default:
        this.err(line, `Функция "${name}" не поддерживается`);
    }
  }
}

/** Исполняет скомпилированный скрипт по барам. Бросает только непойманные JS-ошибки:
    ошибки Pine возвращаются в результате с номером строки. maxBars — лимит баров
    (индикаторы — 20000, стратегии — 3000). */
export function executePine(
  compiled: PineCompiled,
  candlesRaw: Candle[],
  inputValues: Record<string, PineValue> = {},
  maxBars: number = MAX_BARS,
): PineExecOutcome {
  const cap = Math.max(1, Math.min(MAX_BARS, Math.round(maxBars)));
  const candles = candlesRaw.length > cap ? candlesRaw.slice(-cap) : candlesRaw;
  if (candles.length === 0) {
    return {
      ok: true,
      plots: compiled.plots.map((def) => ({ def, points: [] })),
      shapes: compiled.shapes.map((def) => ({ def, markers: [] })),
      events: [],
      legend: [],
    };
  }
  try {
    const interp = new Interpreter(compiled, candles, inputValues);
    return interp.run();
  } catch (err) {
    const e = err as Error & { pineLine?: number; pineError?: boolean };
    if (e.pineError) {
      return { ok: false, error: { line: e.pineLine ?? 0, message: e.message } };
    }
    return { ok: false, error: { line: 0, message: `Внутренняя ошибка: ${e.message}` } };
  }
}
