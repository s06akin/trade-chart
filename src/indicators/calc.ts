// Чистые расчётные функции индикаторов над массивом свечей.
// Прогрев помечаем NaN — определители отбрасывают эти точки.

import type { Candle } from '../lib/types';
import { sourceValue, type PriceSource } from './types';

export function extractSource(candles: Candle[], source: PriceSource): number[] {
  return candles.map((c) => sourceValue(c, source));
}

export function sma(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (period <= 0 || values.length === 0) return out;
  const k = 2 / (period + 1);
  let prev = NaN;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      sum += values[i];
      continue;
    }
    if (i === period - 1) {
      sum += values[i];
      prev = sum / period;
    } else {
      prev = values[i] * k + prev * (1 - k);
    }
    out[i] = prev;
  }
  return out;
}

export function wma(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (period <= 0) return out;
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let acc = 0;
    for (let j = 0; j < period; j++) acc += values[i - period + 1 + j] * (j + 1);
    out[i] = acc / denom;
  }
  return out;
}

export function movingAverage(
  values: number[],
  period: number,
  type: 'SMA' | 'EMA' | 'WMA',
): number[] {
  if (type === 'EMA') return ema(values, period);
  if (type === 'WMA') return wma(values, period);
  return sma(values, period);
}

/** Стандартное отклонение по окну (для Bollinger). */
export function stdev(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  for (let i = period - 1; i < values.length; i++) {
    let mean = 0;
    for (let j = 0; j < period; j++) mean += values[i - j];
    mean /= period;
    let acc = 0;
    for (let j = 0; j < period; j++) {
      const d = values[i - j] - mean;
      acc += d * d;
    }
    out[i] = Math.sqrt(acc / period);
  }
  return out;
}

/** RSI по Уайлдеру. */
export function rsi(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length <= period || period <= 0) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function trueRange(candles: Candle[]): number[] {
  const out = new Array<number>(candles.length).fill(NaN);
  for (let i = 0; i < candles.length; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    out[i] = i === 0 ? h - l : Math.max(h - l, Math.abs(h - candles[i - 1].close), Math.abs(l - candles[i - 1].close));
  }
  return out;
}

/** ATR по Уайлдеру. */
export function atr(candles: Candle[], period: number): number[] {
  const tr = trueRange(candles);
  const out = new Array<number>(candles.length).fill(NaN);
  if (candles.length <= period || period <= 0) return out;
  let acc = 0;
  for (let i = 1; i <= period; i++) acc += tr[i];
  out[period] = acc / period;
  for (let i = period + 1; i < candles.length; i++) {
    out[i] = (out[i - 1] * (period - 1) + tr[i]) / period;
  }
  return out;
}

/** MACD: линия, сигнал, гистограмма. */
export function macd(
  values: number[],
  fast: number,
  slow: number,
  signalPeriod: number,
): { macd: number[]; signal: number[]; histogram: number[] } {
  const fastE = ema(values, fast);
  const slowE = ema(values, slow);
  const macdLine = values.map((_, i) => (Number.isFinite(fastE[i]) && Number.isFinite(slowE[i]) ? fastE[i] - slowE[i] : NaN));
  // EMA сигнальной считаем только по валидной части macd-линии.
  const firstValid = macdLine.findIndex(Number.isFinite);
  const signal = new Array<number>(values.length).fill(NaN);
  if (firstValid >= 0) {
    const compact = macdLine.slice(firstValid);
    const sig = ema(compact, signalPeriod);
    for (let i = 0; i < sig.length; i++) signal[firstValid + i] = sig[i];
  }
  const histogram = macdLine.map((v, i) => (Number.isFinite(v) && Number.isFinite(signal[i]) ? v - signal[i] : NaN));
  return { macd: macdLine, signal, histogram };
}

/** Stochastic: %K (fast), %D = SMA(%K, smoothD), %K со сглаживанием slowK. */
export function stochastic(
  candles: Candle[],
  kPeriod: number,
  kSmooth: number,
  dPeriod: number,
): { k: number[]; d: number[] } {
  const rawK = new Array<number>(candles.length).fill(NaN);
  for (let i = kPeriod - 1; i < candles.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = 0; j < kPeriod; j++) {
      const c = candles[i - j];
      if (c.high > hh) hh = c.high;
      if (c.low < ll) ll = c.low;
    }
    rawK[i] = hh === ll ? 50 : ((candles[i].close - ll) / (hh - ll)) * 100;
  }
  const firstValid = rawK.findIndex(Number.isFinite);
  let k = rawK;
  if (firstValid >= 0 && kSmooth > 1) {
    const compact = sma(rawK.slice(firstValid), kSmooth);
    k = new Array<number>(candles.length).fill(NaN);
    for (let i = 0; i < compact.length; i++) k[firstValid + i] = compact[i];
  }
  const kf = k.findIndex(Number.isFinite);
  const d = new Array<number>(candles.length).fill(NaN);
  if (kf >= 0) {
    const dd = sma(k.slice(kf), dPeriod);
    for (let i = 0; i < dd.length; i++) d[kf + i] = dd[i];
  }
  return { k, d };
}

/** Donchian: верх/низ по окну, средняя. */
export function donchian(candles: Candle[], period: number): { upper: number[]; lower: number[]; basis: number[] } {
  const upper = new Array<number>(candles.length).fill(NaN);
  const lower = new Array<number>(candles.length).fill(NaN);
  for (let i = period - 1; i < candles.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = 0; j < period; j++) {
      const c = candles[i - j];
      if (c.high > hh) hh = c.high;
      if (c.low < ll) ll = c.low;
    }
    upper[i] = hh;
    lower[i] = ll;
  }
  const basis = upper.map((u, i) => (Number.isFinite(u) ? (u + lower[i]) / 2 : NaN));
  return { upper, lower, basis };
}

/** VWAP с дневным сбросом по UTC. */
export function vwap(candles: Candle[]): number[] {
  const out = new Array<number>(candles.length).fill(NaN);
  let day = -1;
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const d = Math.floor(c.time / 86400);
    if (d !== day) {
      day = d;
      cumPV = 0;
      cumV = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    cumPV += typical * c.volume;
    cumV += c.volume;
    out[i] = cumV > 0 ? cumPV / cumV : NaN;
  }
  return out;
}

/** Supertrend: линии up/down (значение NaN на «неактивной» стороне). */
export function supertrend(candles: Candle[], period: number, factor: number): { up: number[]; down: number[]; direction: number[] } {
  const atrVals = atr(candles, period);
  const up = new Array<number>(candles.length).fill(NaN);
  const down = new Array<number>(candles.length).fill(NaN);
  const direction = new Array<number>(candles.length).fill(NaN);
  let trendUp = true;
  let prevUpperBand = NaN;
  let prevLowerBand = NaN;
  let prevClose = NaN;
  for (let i = 0; i < candles.length; i++) {
    if (!Number.isFinite(atrVals[i])) continue;
    const c = candles[i];
    const mid = (c.high + c.low) / 2;
    let lowerBand = mid - factor * atrVals[i];
    let upperBand = mid + factor * atrVals[i];
    if (Number.isFinite(prevLowerBand)) lowerBand = Math.max(lowerBand, prevLowerBand);
    if (Number.isFinite(prevUpperBand)) upperBand = Math.min(upperBand, prevUpperBand);
    if (Number.isFinite(prevClose)) {
      if (trendUp && c.close < prevLowerBand) trendUp = false;
      else if (!trendUp && c.close > prevUpperBand) trendUp = true;
    }
    if (trendUp) {
      up[i] = lowerBand;
      direction[i] = 1;
    } else {
      down[i] = upperBand;
      direction[i] = -1;
    }
    prevLowerBand = lowerBand;
    prevUpperBand = upperBand;
    prevClose = c.close;
  }
  return { up, down, direction };
}
