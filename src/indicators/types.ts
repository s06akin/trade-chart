// Типы индикаторов. Расчёты — чистые функции над массивом свечей,
// чтобы позже их переиспользовал Pine-движок (фаза 3).

import type { Candle } from '../lib/types';

/** Источник цены свечи. */
export type PriceSource = 'open' | 'high' | 'low' | 'close' | 'hl2' | 'hlc3' | 'ohlc4';

export const SOURCES: Array<{ value: PriceSource; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'high', label: 'High' },
  { value: 'low', label: 'Low' },
  { value: 'close', label: 'Close' },
  { value: 'hl2', label: 'HL2 (H+L)/2' },
  { value: 'hlc3', label: 'HLC3 (H+L+C)/3' },
  { value: 'ohlc4', label: 'OHLC4' },
];

export function sourceValue(c: Candle, source: PriceSource): number {
  switch (source) {
    case 'open':
      return c.open;
    case 'high':
      return c.high;
    case 'low':
      return c.low;
    case 'hl2':
      return (c.high + c.low) / 2;
    case 'hlc3':
      return (c.high + c.low + c.close) / 3;
    case 'ohlc4':
      return (c.open + c.high + c.low + c.close) / 4;
    case 'close':
    default:
      return c.close;
  }
}

/** Экземпляр индикатора у пользователя. */
export interface IndicatorInstance {
  id: string;
  type: string;
  params: Record<string, string | number>;
  visible: boolean;
}

/** Схема параметра для модалки настроек. */
export interface ParamSchema {
  key: string;
  label: string;
  kind: 'number' | 'select';
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  options?: Array<{ value: string; label: string }>;
}

/** Спецификация одной серии на графике. */
export interface OutputSpec {
  key: string;
  label: string;
  color: string;
  kind: 'line' | 'histogram';
  lineWidth?: number;
  lineStyle?: number; // LineStyle lightweight-charts
  /** Значение зависит от параметров (например, период MA). */
  colorFromParams?: (params: Record<string, string | number>) => string;
}

export interface PriceLevel {
  value: number;
  color: string;
  title: string;
}

/** Результат расчёта одной серии. */
export interface IndicatorSeriesData {
  key: string;
  /** Точки без NaN (прогрев пропущен). */
  data: Array<{ time: number; value: number }>;
  /** Для гистограммы: цвет каждой точки. */
  colors?: string[];
  levels?: PriceLevel[];
}

export interface IndicatorDefinition {
  type: string;
  name: string;
  shortName: string;
  category: 'Тренд' | 'Объёмы' | 'Осцилляторы';
  description: string;
  /** 'main' — на свечах, 'separate' — отдельная панель, 'overlay' — SVG-слой поверх main (без серии). */
  pane: 'main' | 'separate' | 'overlay';
  paramsSchema: ParamSchema[];
  outputs: OutputSpec[];
  /** Значения легенды: короткие подписи серий. */
  calculate: (candles: Candle[], params: Record<string, string | number>) => IndicatorSeriesData[];
  /** Подпись с параметрами для легенды: «SMA 20». */
  legendLabel: (params: Record<string, string | number>) => string;
}

export const LEVELS_RSI = [70, 30] as const;
