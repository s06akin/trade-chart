// Живой адаптер графика для DrawingLayer: координаты и сигнатура вида.
// Создаётся один раз (геттеры читают актуальные размеры при каждом вызове).

import type { IChartApi, ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { Candle } from '../lib/types';
import { priceToY, snapTimeToBar, timeToX, xToTime, yToPrice, intervalSeconds as intervalToSeconds } from './coords';

export interface ChartAdapter {
  /** Ширина области данных (без правой ценовой шкалы). */
  readonly width: number;
  /** Высота области данных (без шкалы времени). */
  readonly height: number;
  /** Длительность бара текущего ТФ в секундах (для счётчика баров в линейке). */
  intervalSeconds(): number;
  timeToX(time: number): number | null;
  xToTime(x: number): number | null;
  priceToY(price: number): number | null;
  yToPrice(y: number): number | null;
  snapTime(time: number): number;
  /** Показать кроссхэйр графика в точке (для режима рисования). */
  setCrosshair(price: number, time: number): void;
  clearCrosshair(): void;
  /** Сигнатура видимого состояния: меняется при пан/зум/ресайзе/автомасштабе. */
  signature(): string;
}

export function createChartAdapter(
  chart: IChartApi,
  candleSeries: ISeriesApi<'Candlestick'>,
  candlesRef: { current: Candle[] },
  getInterval: () => string,
  container: HTMLElement,
): ChartAdapter {
  const axisWidth = (): number => {
    try {
      return chart.priceScale('right').width();
    } catch {
      return 62;
    }
  };
  const timeAxisHeight = (): number => {
    try {
      return chart.timeScale().height();
    } catch {
      return 26;
    }
  };

  /**
   * Опорные точки для экстраполяции цены → y: две цены, заведомо попадающие
   * в видимый диапазон (свеча в середине visible logical range), и их y.
   * Шкала цен линейная (лог-режим не используется), поэтому маппинг прямой.
   */
  const priceReference = (): { p1: number; y1: number; slope: number } | null => {
    const candles = candlesRef.current;
    if (candles.length === 0) return null;
    let mid = candles.length - 1;
    try {
      const range = chart.timeScale().getVisibleLogicalRange();
      if (range) {
        const idx = Math.round((range.from + range.to) / 2);
        mid = Math.max(0, Math.min(candles.length - 1, idx));
      }
    } catch {
      // нет шкалы — используем последнюю свечу
    }
    const a = candles[mid];
    const b = candles[Math.min(candles.length - 1, mid + 1)];
    const candidates: Array<[number, number]> = [
      [a.close, b.close],
      [Math.min(a.low, b.low), Math.max(a.high, b.high)],
      [a.low, a.high],
    ];
    for (const [p1, p2] of candidates) {
      if (!Number.isFinite(p1) || !Number.isFinite(p2) || p1 === p2) continue;
      const y1 = candleSeries.priceToCoordinate(p1);
      const y2 = candleSeries.priceToCoordinate(p2);
      if (y1 === null || y2 === null) continue;
      const fy1 = Number(y1);
      const fy2 = Number(y2);
      if (!Number.isFinite(fy1) || !Number.isFinite(fy2) || fy1 === fy2) continue;
      return { p1, y1: fy1, slope: (fy2 - fy1) / (p2 - p1) };
    }
    return null;
  };

  return {
    intervalSeconds() {
      return intervalToSeconds(getInterval());
    },
    get width() {
      return Math.max(container.clientWidth - axisWidth(), 10);
    },
    get height() {
      // Только главная панель (pane 0): рисовать можно только там, где
      // цена валидна. Панели индикаторов оверлею недоступны.
      const paneHeight = chart.panes()[0]?.getHeight();
      if (Number.isFinite(paneHeight) && (paneHeight as number) > 0) return paneHeight as number;
      return Math.max(container.clientHeight - timeAxisHeight(), 10);
    },
    timeToX(time: number) {
      return timeToX(chart, candlesRef.current, getInterval(), time);
    },
    xToTime(x: number) {
      return xToTime(chart, candlesRef.current, getInterval(), x);
    },
    priceToY(price: number) {
      // Прямой путь: цена в видимой шкале.
      const direct = priceToY(candleSeries, price);
      if (direct !== null) return direct;
      // Цена вне видимого диапазона: линейная экстраполяция по опорным точкам.
      // Даёт координату и для цен далеко за экраном — рисунок клипается SVG.
      const ref = priceReference();
      if (!ref) return null;
      return ref.y1 + (price - ref.p1) * ref.slope;
    },
    yToPrice(y: number) {
      return yToPrice(candleSeries, y);
    },
    snapTime(time: number) {
      return snapTimeToBar(candlesRef.current, time);
    },
    setCrosshair(price: number, time: number) {
      try {
        chart.setCrosshairPosition(price, time as UTCTimestamp, candleSeries);
      } catch {
        // график пересобирается
      }
    },
    clearCrosshair() {
      try {
        chart.clearCrosshairPosition();
      } catch {
        // график пересобирается
      }
    },
    signature() {
      const range = chart.timeScale().getVisibleLogicalRange();
      const candles = candlesRef.current;
      const last = candles.length > 0 ? candles[candles.length - 1] : null;
      const y1 = last ? priceToY(candleSeries, last.close) : null;
      const y2 = last ? priceToY(candleSeries, last.close + Math.max(last.high - last.low, 0.0001)) : null;
      return [
        range ? `${range.from.toFixed(1)}:${range.to.toFixed(1)}` : 'norange',
        Math.round(container.clientWidth),
        Math.round(container.clientHeight),
        Math.round(chart.panes()[0]?.getHeight() ?? 0),
        y1 === null ? 'ny' : y1.toFixed(2),
        y2 === null ? 'ny' : y2.toFixed(2),
        candles.length,
        last ? last.time : 0,
      ].join('|');
    },
  };
}
