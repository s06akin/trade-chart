// Встроенные константы Pine: цвета, стили plot/shape/hline/size, палитра по умолчанию.

/** Именованные цвета color.* → hex. */
export const PINE_COLORS: Record<string, string> = {
  'color.aqua': '#00bcd4',
  'color.black': '#363a45',
  'color.blue': '#2962ff',
  'color.fuchsia': '#e040fb',
  'color.gray': '#787b86',
  'color.green': '#4caf50',
  'color.lime': '#00e676',
  'color.maroon': '#8b3132',
  'color.navy': '#312e81',
  'color.olive': '#827717',
  'color.orange': '#ff9800',
  'color.purple': '#9c27b0',
  'color.red': '#ef5350',
  'color.silver': '#b2b5be',
  'color.teal': '#26a69a',
  'color.white': '#ffffff',
  'color.yellow': '#f7dd3c',
};

/** Стилевые константы: plot.style_*, shape.*, location.*, hline.style_*, size.*. */
export const STYLE_CONSTANTS: Record<string, string> = {
  'plot.style_line': 'line',
  'plot.style_histogram': 'histogram',
  'plot.style_stepline': 'stepline',
  'plot.style_area': 'area',
  'plot.style_columns': 'columns',
  'shape.triangleup': 'triangleup',
  'shape.triangledown': 'triangledown',
  'shape.circle': 'circle',
  'shape.xcross': 'xcross',
  'shape.labelup': 'labelup',
  'shape.labeldown': 'labeldown',
  'shape.arrowup': 'arrowup',
  'shape.arrowdown': 'arrowdown',
  'shape.square': 'square',
  'shape.diamond': 'diamond',
  'shape.flag': 'flag',
  'location.abovebar': 'abovebar',
  'location.belowbar': 'belowbar',
  'location.absolute': 'absolute',
  'hline.style_solid': 'solid',
  'hline.style_dashed': 'dashed',
  'hline.style_dotted': 'dotted',
  'size.tiny': 'tiny',
  'size.small': 'small',
  'size.normal': 'normal',
  'size.large': 'large',
  'plot.style_circles': 'circle-style',
  'plot.style_cross': 'cross-style',
};

/** Константы стратегий: strategy.long/short, типы qty/комиссии. */
export const STRATEGY_CONSTANTS: Record<string, string> = {
  'strategy.long': 'long',
  'strategy.short': 'short',
  'strategy.percent_of_equity': 'percent_of_equity',
  'strategy.fixed': 'fixed',
  'strategy.commission.percent': 'percent',
  'strategy.commission.cash_per_order': 'fixed',
};

/** Все известные константы (для валидации имён на этапе компиляции). */
export const PINE_CONSTANTS: Record<string, string> = { ...PINE_COLORS, ...STYLE_CONSTANTS, ...STRATEGY_CONSTANTS };

/** Палитра по умолчанию для plot без явного цвета. */
export const DEFAULT_PALETTE = ['#2962ff', '#f59e0b', '#22c55e', '#ef4444', '#a855f7', '#06b6d4'];

/** Добавляет прозрачность к hex-цвету: transp 0 = непрозрачный, 100 = невидимый. */
export function applyTransparency(hex: string, transp: number): string {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return hex;
  const t = Math.max(0, Math.min(100, transp));
  const alpha = Math.round(((100 - t) / 100) * 255)
    .toString(16)
    .padStart(2, '0');
  return `#${m[1]}${alpha}`;
}

/** hex c прозрачностью (#rrggbbaa) → rgba() для CSS/серии area. */
export function hexWithAlphaToRgba(hex: string, fallbackAlpha: number): string {
  const m = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(hex.trim());
  if (!m) return hex;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  const a = m[2] ? parseInt(m[2], 16) / 255 : fallbackAlpha;
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}
