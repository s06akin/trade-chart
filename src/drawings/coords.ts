// Конвертация между данными (время/цена) и экранными координатами графика.
// timeToCoordinate не работает для времён вне загруженных баров — поэтому
// дробный logical index интерполируется по массиву свечей и бар-интервалу ТФ.

import type { IChartApi, ISeriesApi, Logical, UTCTimestamp } from 'lightweight-charts';
import type { Candle } from '../lib/types';

/** Длительность бара ТФ в секундах (для экстраполяции за краями истории). */
export function intervalSeconds(interval: string): number {
  const m = /^(\d+)([mhdwM])$/.exec(interval);
  if (!m) return 3600;
  const n = Number(m[1]);
  switch (m[2]) {
    case 'm':
      return n * 60;
    case 'h':
      return n * 3600;
    case 'd':
      return n * 86400;
    case 'w':
      return n * 604800;
    case 'M':
      return n * 2592000; // ~30 дней, только для экстраполяции
    default:
      return 3600;
  }
}

/** Дробный logical index времени (может быть < 0 или > последнего индекса). */
export function timeToLogicalIndex(candles: Candle[], time: number, barSec: number): number | null {
  if (candles.length === 0 || !Number.isFinite(time)) return null;
  const first = candles[0].time;
  const last = candles[candles.length - 1].time;
  if (time <= first) return (time - first) / barSec;
  if (time >= last) return candles.length - 1 + (time - last) / barSec;
  let lo = 0;
  let hi = candles.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const t0 = candles[lo].time;
  const t1 = candles[hi].time;
  if (t1 === t0) return lo;
  return lo + (time - t0) / (t1 - t0);
}

export function timeToX(
  chart: IChartApi,
  candles: Candle[],
  interval: string,
  time: number,
): number | null {
  const ts = chart.timeScale();
  const direct = ts.timeToCoordinate(time as UTCTimestamp);
  if (direct !== null) return direct;
  const logical = timeToLogicalIndex(candles, time, intervalSeconds(interval));
  if (logical === null || !Number.isFinite(logical)) return null;
  return ts.logicalToCoordinate(logical as Logical);
}

export function xToTime(
  chart: IChartApi,
  candles: Candle[],
  interval: string,
  x: number,
): number | null {
  const ts = chart.timeScale();
  const logical = ts.coordinateToLogical(x);
  if (logical === null || !Number.isFinite(logical)) return null;
  const barSec = intervalSeconds(interval);
  const li = Math.floor(logical);
  if (li >= 0 && li < candles.length) {
    const t0 = candles[li].time;
    if (li + 1 < candles.length) {
      const frac = logical - li;
      return t0 + frac * (candles[li + 1].time - t0);
    }
    return t0 + (logical - li) * barSec;
  }
  if (li < 0) return candles[0].time + logical * barSec;
  return candles[candles.length - 1].time + (logical - (candles.length - 1)) * barSec;
}

/** Привязка времени к ближайшему существующему бару (вне истории — как есть). */
export function snapTimeToBar(candles: Candle[], time: number): number {
  if (candles.length === 0) return time;
  if (time <= candles[0].time) return candles[0].time;
  if (time >= candles[candles.length - 1].time) return time; // будущее — не привязываем
  let lo = 0;
  let hi = candles.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].time <= time) lo = mid;
    else hi = mid;
  }
  return time - candles[lo].time <= candles[hi].time - time ? candles[lo].time : candles[hi].time;
}

export function priceToY(series: ISeriesApi<'Candlestick'>, price: number): number | null {
  return series.priceToCoordinate(price) as number | null;
}

export function yToPrice(series: ISeriesApi<'Candlestick'>, y: number): number | null {
  const p = series.coordinateToPrice(y);
  return p === null ? null : Number(p);
}

/** Время из координаты x с привязкой к бару (для создания рисовалок). */
export function xToSnappedPoint(
  chart: IChartApi,
  candles: Candle[],
  interval: string,
  x: number,
  price: number,
): { time: number; price: number } | null {
  const rawTime = xToTime(chart, candles, interval, x);
  if (rawTime === null || !Number.isFinite(price)) return null;
  return { time: snapTimeToBar(candles, rawTime), price };
}
