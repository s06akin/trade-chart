// Реестр встроенных индикаторов: схема параметров, серии, расчёт.

import type { Candle } from '../lib/types';
import {
  atr,
  donchian,
  extractSource,
  macd as macdCalc,
  movingAverage,
  rsi as rsiCalc,
  stochastic,
  supertrend,
  vwap,
} from './calc';
import { SOURCES, type IndicatorDefinition, type ParamSchema } from './types';

/** Убирает NaN-прогрев и собирает точки для серии. */
function zipLine(candles: Candle[], values: number[]): Array<{ time: number; value: number }> {
  const out: Array<{ time: number; value: number }> = [];
  for (let i = 0; i < candles.length; i++) {
    const v = values[i];
    if (Number.isFinite(v)) out.push({ time: candles[i].time, value: v });
  }
  return out;
}

const num = (params: Record<string, string | number>, key: string, fallback: number): number => {
  const v = Number(params[key]);
  return Number.isFinite(v) ? v : fallback;
};

const str = (params: Record<string, string | number>, key: string, fallback: string): string => {
  const v = params[key];
  return typeof v === 'string' && v !== '' ? v : fallback;
};

const sourceSchema: ParamSchema = {
  key: 'source',
  label: 'Источник',
  kind: 'select',
  options: SOURCES.map((s) => ({ value: s.value, label: s.label })),
};

export const INDICATOR_DEFINITIONS: IndicatorDefinition[] = [
  {
    type: 'ma',
    name: 'Скользящая средняя',
    shortName: 'MA',
    category: 'Тренд',
    description: 'SMA / EMA / WMA по выбранному источнику цены.',
    pane: 'main',
    paramsSchema: [
      { key: 'period', label: 'Период', kind: 'number', min: 1, max: 500, integer: true },
      {
        key: 'type',
        label: 'Тип',
        kind: 'select',
        options: [
          { value: 'SMA', label: 'SMA' },
          { value: 'EMA', label: 'EMA' },
          { value: 'WMA', label: 'WMA' },
        ],
      },
      sourceSchema,
    ],
    outputs: [
      {
        key: 'ma',
        label: 'MA',
        color: '#2962ff',
        kind: 'line',
        lineWidth: 2,
        colorFromParams: (p) => str(p, 'color', '#2962ff'),
      },
    ],
    legendLabel: (p) => `${str(p, 'type', 'SMA')} ${num(p, 'period', 20)}`,
    calculate(candles, params) {
      const period = num(params, 'period', 20);
      const type = str(params, 'type', 'SMA') as 'SMA' | 'EMA' | 'WMA';
      const src = extractSource(candles, str(params, 'source', 'close') as never);
      const values = movingAverage(src, period, type);
      return [{ key: 'ma', data: zipLine(candles, values) }];
    },
  },
  {
    type: 'bb',
    name: 'Полосы Боллинджера',
    shortName: 'BB',
    category: 'Тренд',
    description: 'Полосы вокруг SMA: basis ± множитель стандартного отклонения.',
    pane: 'main',
    paramsSchema: [
      { key: 'period', label: 'Период', kind: 'number', min: 2, max: 500, integer: true },
      { key: 'mult', label: 'Множитель', kind: 'number', min: 0.5, max: 10, step: 0.1 },
    ],
    outputs: [
      { key: 'basis', label: 'Basis', color: '#f7a600', kind: 'line', lineWidth: 1 },
      { key: 'upper', label: 'Upper', color: '#787b86', kind: 'line', lineWidth: 1 },
      { key: 'lower', label: 'Lower', color: '#787b86', kind: 'line', lineWidth: 1 },
    ],
    legendLabel: (p) => `BB ${num(p, 'period', 20)}, ${num(p, 'mult', 2)}`,
    calculate(candles, params) {
      const period = num(params, 'period', 20);
      const mult = num(params, 'mult', 2);
      const src = extractSource(candles, 'close');
      const basis = movingAverage(src, period, 'SMA');
      const sd = (
        function stdevLocal() {
          const out = new Array<number>(src.length).fill(NaN);
          for (let i = period - 1; i < src.length; i++) {
            let mean = 0;
            for (let j = 0; j < period; j++) mean += src[i - j];
            mean /= period;
            let acc = 0;
            for (let j = 0; j < period; j++) {
              const d = src[i - j] - mean;
              acc += d * d;
            }
            out[i] = Math.sqrt(acc / period);
          }
          return out;
        }
      )();
      return [
        { key: 'basis', data: zipLine(candles, basis) },
        { key: 'upper', data: zipLine(candles, basis.map((b, i) => (Number.isFinite(b) ? b + mult * sd[i] : NaN))) },
        { key: 'lower', data: zipLine(candles, basis.map((b, i) => (Number.isFinite(b) ? b - mult * sd[i] : NaN))) },
      ];
    },
  },
  {
    type: 'vwap',
    name: 'VWAP',
    shortName: 'VWAP',
    category: 'Объёмы',
    description: 'Средневзвешенная по объёму цена, сброс в начале UTC-суток.',
    pane: 'main',
    paramsSchema: [],
    outputs: [{ key: 'vwap', label: 'VWAP', color: '#00bcd4', kind: 'line', lineWidth: 2 }],
    legendLabel: () => 'VWAP',
    calculate(candles) {
      return [{ key: 'vwap', data: zipLine(candles, vwap(candles)) }];
    },
  },
  {
    type: 'supertrend',
    name: 'Supertrend',
    shortName: 'ST',
    category: 'Тренд',
    description: 'Трендовый индикатор на основе ATR: зелёная — рост, красная — падение.',
    pane: 'main',
    paramsSchema: [
      { key: 'period', label: 'Период ATR', kind: 'number', min: 1, max: 100, integer: true },
      { key: 'factor', label: 'Множитель', kind: 'number', min: 0.5, max: 20, step: 0.1 },
    ],
    outputs: [
      { key: 'up', label: 'Up', color: '#26a69a', kind: 'line', lineWidth: 2 },
      { key: 'down', label: 'Down', color: '#ef5350', kind: 'line', lineWidth: 2 },
    ],
    legendLabel: (p) => `ST ${num(p, 'period', 10)}, ${num(p, 'factor', 3)}`,
    calculate(candles, params) {
      const st = supertrend(candles, num(params, 'period', 10), num(params, 'factor', 3));
      return [
        { key: 'up', data: zipLine(candles, st.up) },
        { key: 'down', data: zipLine(candles, st.down) },
      ];
    },
  },
  {
    type: 'donchian',
    name: 'Канал Дончиана',
    shortName: 'DC',
    category: 'Тренд',
    description: 'Верх/низ по экстремумам окна и средняя линия.',
    pane: 'main',
    paramsSchema: [{ key: 'period', label: 'Период', kind: 'number', min: 2, max: 500, integer: true }],
    outputs: [
      { key: 'upper', label: 'Upper', color: '#26a69a', kind: 'line', lineWidth: 1 },
      { key: 'lower', label: 'Lower', color: '#ef5350', kind: 'line', lineWidth: 1 },
      { key: 'basis', label: 'Basis', color: '#787b86', kind: 'line', lineWidth: 1 },
    ],
    legendLabel: (p) => `DC ${num(p, 'period', 20)}`,
    calculate(candles, params) {
      const dc = donchian(candles, num(params, 'period', 20));
      return [
        { key: 'upper', data: zipLine(candles, dc.upper) },
        { key: 'lower', data: zipLine(candles, dc.lower) },
        { key: 'basis', data: zipLine(candles, dc.basis) },
      ];
    },
  },
  {
    type: 'rsi',
    name: 'Индекс относительной силы',
    shortName: 'RSI',
    category: 'Осцилляторы',
    description: 'Импульс 0–100 с уровнями перекупленности 70 и перепроданности 30.',
    pane: 'separate',
    paramsSchema: [{ key: 'period', label: 'Период', kind: 'number', min: 2, max: 100, integer: true }],
    outputs: [{ key: 'rsi', label: 'RSI', color: '#2962ff', kind: 'line', lineWidth: 2 }],
    legendLabel: (p) => `RSI ${num(p, 'period', 14)}`,
    calculate(candles, params) {
      const values = rsiCalc(extractSource(candles, 'close'), num(params, 'period', 14));
      return [
        {
          key: 'rsi',
          data: zipLine(candles, values),
          levels: [
            { value: 70, color: '#787b86', title: '70' },
            { value: 30, color: '#787b86', title: '30' },
          ],
        },
      ];
    },
  },
  {
    type: 'macd',
    name: 'MACD',
    shortName: 'MACD',
    category: 'Осцилляторы',
    description: 'Схождение/расхождение скользящих средних с сигнальной линией и гистограммой.',
    pane: 'separate',
    paramsSchema: [
      { key: 'fast', label: 'Быстрая', kind: 'number', min: 1, max: 200, integer: true },
      { key: 'slow', label: 'Медленная', kind: 'number', min: 2, max: 400, integer: true },
      { key: 'signal', label: 'Сигнальная', kind: 'number', min: 1, max: 100, integer: true },
    ],
    outputs: [
      { key: 'macd', label: 'MACD', color: '#2962ff', kind: 'line', lineWidth: 2 },
      { key: 'signal', label: 'Signal', color: '#f7a600', kind: 'line', lineWidth: 1 },
      { key: 'histogram', label: 'Hist', color: '#26a69a', kind: 'histogram' },
    ],
    legendLabel: (p) => `MACD ${num(p, 'fast', 12)}, ${num(p, 'slow', 26)}, ${num(p, 'signal', 9)}`,
    calculate(candles, params) {
      const m = macdCalc(
        extractSource(candles, 'close'),
        num(params, 'fast', 12),
        num(params, 'slow', 26),
        num(params, 'signal', 9),
      );
      const hist = zipLine(candles, m.histogram);
      return [
        { key: 'macd', data: zipLine(candles, m.macd) },
        { key: 'signal', data: zipLine(candles, m.signal) },
        {
          key: 'histogram',
          data: hist,
          colors: hist.map((p) => (p.value >= 0 ? 'rgba(38,166,154,0.6)' : 'rgba(239,83,80,0.6)')),
        },
      ];
    },
  },
  {
    type: 'stoch',
    name: 'Стохастик',
    shortName: 'Stoch',
    category: 'Осцилляторы',
    description: '%K и %D с уровнями 80/20.',
    pane: 'separate',
    paramsSchema: [
      { key: 'kPeriod', label: '%K длина', kind: 'number', min: 1, max: 200, integer: true },
      { key: 'kSmooth', label: '%K сглаживание', kind: 'number', min: 1, max: 50, integer: true },
      { key: 'dPeriod', label: '%D длина', kind: 'number', min: 1, max: 100, integer: true },
    ],
    outputs: [
      { key: 'k', label: '%K', color: '#2962ff', kind: 'line', lineWidth: 2 },
      { key: 'd', label: '%D', color: '#f7a600', kind: 'line', lineWidth: 1 },
    ],
    legendLabel: (p) => `Stoch ${num(p, 'kPeriod', 14)}, ${num(p, 'kSmooth', 3)}, ${num(p, 'dPeriod', 3)}`,
    calculate(candles, params) {
      const s = stochastic(candles, num(params, 'kPeriod', 14), num(params, 'kSmooth', 3), num(params, 'dPeriod', 3));
      return [
        {
          key: 'k',
          data: zipLine(candles, s.k),
          levels: [
            { value: 80, color: '#787b86', title: '80' },
            { value: 20, color: '#787b86', title: '20' },
          ],
        },
        { key: 'd', data: zipLine(candles, s.d) },
      ];
    },
  },
  {
    type: 'atr',
    name: 'Средний истинный диапазон',
    shortName: 'ATR',
    category: 'Осцилляторы',
    description: 'Волатильность в единицах цены.',
    pane: 'separate',
    paramsSchema: [{ key: 'period', label: 'Период', kind: 'number', min: 2, max: 100, integer: true }],
    outputs: [{ key: 'atr', label: 'ATR', color: '#9c27b0', kind: 'line', lineWidth: 2 }],
    legendLabel: (p) => `ATR ${num(p, 'period', 14)}`,
    calculate(candles, params) {
      return [{ key: 'atr', data: zipLine(candles, atr(candles, num(params, 'period', 14))) }];
    },
  },
  {
    type: 'volume-profile',
    name: 'Профиль объёма',
    shortName: 'VP',
    category: 'Объёмы',
    description:
      'Гистограмма объёма по ценовым уровням видимого диапазона: POC, VAH, VAL. Считается на видимых барах.',
    pane: 'overlay',
    paramsSchema: [
      { key: 'bins', label: 'Корзины', kind: 'number', min: 10, max: 100, integer: true },
      { key: 'valueArea', label: 'Value Area, %', kind: 'number', min: 50, max: 95, step: 1 },
      {
        key: 'position',
        label: 'Положение',
        kind: 'select',
        options: [
          { value: 'right', label: 'Справа' },
          { value: 'left', label: 'Слева' },
        ],
      },
      { key: 'width', label: 'Ширина, %', kind: 'number', min: 10, max: 35 },
    ],
    // Значения POC/VAH/VAL зависят от видимого диапазона — их отдаёт
    // VolumeProfileOverlay через callback, серии на графике нет.
    outputs: [
      { key: 'poc', label: 'POC', color: '#f7a600', kind: 'line' },
      { key: 'vah', label: 'VAH', color: '#787b86', kind: 'line' },
      { key: 'val', label: 'VAL', color: '#787b86', kind: 'line' },
    ],
    legendLabel: (p) => `VP ${num(p, 'bins', 24)}, ${num(p, 'valueArea', 70)}%`,
    calculate() {
      return [];
    },
  },
];

export function getDefinition(type: string): IndicatorDefinition | undefined {
  return INDICATOR_DEFINITIONS.find((d) => d.type === type);
}

export function defaultParams(type: string): Record<string, string | number> {
  const def = getDefinition(type);
  const params: Record<string, string | number> = {};
  if (!def) return params;
  for (const schema of def.paramsSchema) {
    if (schema.kind === 'select') params[schema.key] = schema.options?.[0]?.value ?? '';
    else params[schema.key] = schema.key === 'mult' ? 2 : schema.min ?? 14;
  }
  // Явные значения по умолчанию из задачи.
  const defaults: Record<string, Record<string, number>> = {
    ma: { period: 20 },
    bb: { period: 20, mult: 2 },
    supertrend: { period: 10, factor: 3 },
    donchian: { period: 20 },
    rsi: { period: 14 },
    macd: { fast: 12, slow: 26, signal: 9 },
    stoch: { kPeriod: 14, kSmooth: 3, dPeriod: 3 },
    atr: { period: 14 },
    'volume-profile': { bins: 24, valueArea: 70, width: 22 },
  };
  if (defaults[type]) Object.assign(params, defaults[type]);
  return params;
}

export function seriesColor(
  _def: IndicatorDefinition,
  output: { key: string; color: string; colorFromParams?: (p: Record<string, string | number>) => string },
  params: Record<string, string | number>,
): string {
  return output.colorFromParams ? output.colorFromParams(params) : output.color;
}
