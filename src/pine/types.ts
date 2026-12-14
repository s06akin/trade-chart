// Pine-подобный язык: общие типы — значения, ошибки, AST, результаты компиляции/исполнения.
// Подмножество Pine Script v5: см. parser.ts / runtime.ts. Стратегии — фаза 3B.

/** Значение выражения Pine. null = na. */
export type PineValue = number | boolean | string | null;

/** Ошибка компиляции/исполнения с номером строки (1-based). */
export interface PineError {
  line: number;
  message: string;
}

// ------------------------------------------------------------- AST

export type PineBinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | '%'
  | '=='
  | '!='
  | '>'
  | '<'
  | '>='
  | '<='
  | 'and'
  | 'or';

export interface PineArg {
  name: string | null;
  value: PineExpr;
}

export type PineExpr =
  | { kind: 'num'; value: number; line: number }
  | { kind: 'str'; value: string; line: number }
  | { kind: 'bool'; value: boolean; line: number }
  | { kind: 'na'; line: number }
  | { kind: 'ident'; name: string; line: number }
  | { kind: 'unary'; op: 'not' | '-'; operand: PineExpr; line: number }
  | { kind: 'binary'; op: PineBinaryOp; left: PineExpr; right: PineExpr; line: number }
  | { kind: 'ternary'; cond: PineExpr; then: PineExpr; other: PineExpr; line: number }
  | { kind: 'call'; callee: string; args: PineArg[]; line: number; id: number }
  | { kind: 'index'; target: PineExpr; count: PineExpr; line: number };

export type PineStmt =
  | {
      kind: 'assign';
      target: string;
      isVar: boolean;
      expr: PineExpr;
      line: number;
    }
  | {
      kind: 'if';
      branches: Array<{ cond: PineExpr; body: PineStmt[] }>;
      elseBody: PineStmt[] | null;
      line: number;
    }
  | { kind: 'expr'; expr: PineExpr; line: number };

export interface PineProgram {
  body: PineStmt[];
}

// --------------------------------------------------- Компиляция

export type PinePlotStyle = 'line' | 'histogram' | 'stepline' | 'area' | 'columns';

export interface PinePlotDef {
  /** id узла вызова plot() — стабильный в пределах одного кода. */
  id: number;
  title: string;
  style: PinePlotStyle;
  color: string;
  lineWidth: number;
}

export interface PineShapeDef {
  id: number;
  title: string;
  shape: string;
  location: string;
  color: string;
  text: string;
  size: string;
}

export interface PineHLineDef {
  id: number;
  value: number;
  title: string;
  color: string;
  style: string;
  lineWidth: number;
}

export interface PineInputDef {
  /** Ключ значения: `n${id узла вызова input.*}`. */
  key: string;
  type: 'int' | 'float' | 'bool';
  title: string;
  defval: number | boolean;
  minval: number | null;
  maxval: number | null;
  step: number | null;
}

export interface PineCompiled {
  ok: true;
  /** 'strategy' — заголовок strategy(), иначе indicator(). */
  kind: 'indicator' | 'strategy';
  title: string;
  overlay: boolean;
  /** Настройки strategy() — только для kind === 'strategy'. */
  strategy: StrategySettings | null;
  inputs: PineInputDef[];
  plots: PinePlotDef[];
  shapes: PineShapeDef[];
  hlines: PineHLineDef[];
  program: PineProgram;
}

export interface PineCompileFail {
  ok: false;
  error: PineError;
}

export type PineCompileResult = PineCompiled | PineCompileFail;

// --------------------------------------------------- Исполнение

export interface PinePlotPoint {
  time: number;
  value: number;
  color?: string;
}

export interface PineShapeMarker {
  time: number;
  shape: string;
  position: string;
  color: string;
  text: string;
  /** Имя размера из size.*: 'tiny' | 'small' | 'normal' | 'large'. */
  size: string;
}

export interface PineLegendRow {
  key: string;
  title: string;
  value: number | null;
  color: string;
  kind: 'plot' | 'shape' | 'hline' | 'error';
  /** Текст вместо значения (статусы/ошибки Python в легенде). */
  note?: string;
}

export interface PineExecResult {
  ok: true;
  /** Точки всех plot: по одной на бар (value NaN → whitespace). */
  plots: Array<{ def: PinePlotDef; points: PinePlotPoint[] }>;
  shapes: Array<{ def: PineShapeDef; markers: PineShapeMarker[] }>;
  /** События стратегии (strategy.entry/close/close_all/exit) в порядке баров. */
  events: StrategyEvent[];
  /** Готовый отчёт пользовательского Python-симулятора. */
  report?: StrategyReport;
  /** Строки легенды: значения на последнем баре. */
  legend: PineLegendRow[];
}

export interface PineExecFail {
  ok: false;
  error: PineError;
}

export type PineExecOutcome = PineExecResult | PineExecFail;

// ------------------------------------------------------------- Стратегии

export type StrategyQtyType = 'percent_of_equity' | 'fixed';
export type StrategyCommissionType = 'percent' | 'fixed';
export type StrategyDirection = 'long' | 'short';
export type StrategyExitReason = 'signal' | 'stop' | 'limit' | 'close_all' | 'reverse' | 'end';

export interface StrategySettings {
  title: string;
  overlay: boolean;
  initialCapital: number;
  qtyType: StrategyQtyType;
  qtyValue: number;
  commissionType: StrategyCommissionType;
  commissionValue: number;
  /** Проскальзывание в единицах цены, против цены исполнения. */
  slippage: number;
  /** В подмножестве всегда 0 (усреднение не поддерживается). */
  pyramiding: number;
}

export interface StrategyEvent {
  barIndex: number;
  kind: 'entry' | 'close' | 'close_all' | 'exit';
  id: string;
  fromEntry: string | null;
  direction: StrategyDirection | null;
  qty: number | null;
  stop: number | null;
  limit: number | null;
  line: number;
}

export interface PineTrade {
  side: StrategyDirection;
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  qty: number;
  pnl: number;
  pnlPct: number;
  commission: number;
  barsHeld: number;
  reason: StrategyExitReason;
}

export interface StrategyMetrics {
  netProfit: number;
  netProfitPct: number;
  grossProfit: number;
  grossLoss: number;
  /** null — убытков нет (в UI «∞»), либо сделок нет. */
  profitFactor: number | null;
  winRate: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  longTrades: number;
  shortTrades: number;
  avgWin: number;
  avgLoss: number;
  largestWin: number;
  largestLoss: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  commissionTotal: number;
  initialCapital: number;
  finalEquity: number;
  firstBarTime: number;
  lastBarTime: number;
  openAtEnd: boolean;
}

export interface StrategyReport {
  trades: PineTrade[];
  /** Mark-to-market по закрытию каждого бара. */
  equity: Array<{ time: number; value: number }>;
  metrics: StrategyMetrics;
}

export interface StrategyBacktest extends StrategyReport {
  settings: StrategySettings;
}
