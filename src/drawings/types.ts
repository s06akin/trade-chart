// Типы рисовалок. Якоря — данные (время в секундах UTC + цена),
// координаты экрана вычисляются при рендере, поэтому рисунки не «плывут».

export type DrawingKind =
  | 'trendline'
  | 'hline'
  | 'ray'
  | 'rect'
  | 'fib'
  | 'fibext'
  | 'channel'
  | 'ruler'
  | 'text';

export interface DrawingPoint {
  time: number;
  price: number;
}

export interface Drawing {
  id: string;
  kind: DrawingKind;
  points: DrawingPoint[];
  text?: string;
}

/** Инструмент левой панели. */
export type DrawingTool =
  | 'cursor'
  | 'crosshair'
  | 'trendline'
  | 'hline'
  | 'ray'
  | 'rect'
  | 'fib'
  | 'fibext'
  | 'channel'
  | 'ruler'
  | 'text'
  | 'eraser';

export const DRAWING_TOOLS: DrawingTool[] = [
  'trendline',
  'hline',
  'ray',
  'rect',
  'fib',
  'fibext',
  'channel',
  'ruler',
  'text',
];

export const isDrawingTool = (tool: DrawingTool): boolean => DRAWING_TOOLS.includes(tool);

/** Число кликов для создания фигуры: 1 / 2 / 3 точки. */
export function drawingClicks(kind: DrawingKind): 1 | 2 | 3 {
  if (kind === 'hline' || kind === 'text') return 1;
  if (kind === 'fibext' || kind === 'channel') return 3;
  return 2; // trendline | ray | rect | fib | ruler
}

export const DRAWING_STROKE = '#2962ff';
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const FIB_COLORS = ['#787b86', '#ef5350', '#f7a600', '#26a69a', '#2962ff', '#9c27b0', '#787b86'];

/** Уровни расширения Фибоначчи по тренду (точки A, B, C). */
export const FIBEXT_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618, 2, 2.618];
/** Цветовая градация уровней расширения (цикл палитры FIB_COLORS). */
export const FIBEXT_COLORS: string[] = FIBEXT_LEVELS.map((_, i) => FIB_COLORS[i % FIB_COLORS.length]);
