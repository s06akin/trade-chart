// Слой «Профиль объёма» (pane: 'overlay'): гистограмма объёма по ценовым
// корзинам видимого диапазона + линии POC/VAH/VAL. SVG поверх main pane,
// pointer-events none — не блокирует мышь. Пересчёт: подписка на видимый
// диапазон + ResizeObserver + rAF-сигнатура вида (пан/зум/ресайз/новый бар).

import { useEffect, useRef, useState } from 'react';
import type { IChartApi } from 'lightweight-charts';
import type { ChartAdapter } from '../drawings/adapter';
import type { Candle } from '../lib/types';
import { formatPrice } from '../lib/format';

const POC_COLOR = '#f7a600';
const UP_COLOR = 'rgba(38, 166, 154, 0.45)';
const DOWN_COLOR = 'rgba(239, 83, 80, 0.45)';
const VA_COLOR = '#787b86';
/** Отступ от правой ценовой шкалы (не перекрывать её). */
const AXIS_GAP = 8;

interface ProfileBin {
  priceLow: number;
  priceHigh: number;
  total: number;
  up: number;
  down: number;
}

interface ProfileData {
  bins: ProfileBin[];
  maxVol: number;
  pocIndex: number;
  /** Центр POC-корзины. */
  poc: number;
  /** Верхняя граница value area. */
  vaTop: number;
  /** Нижняя граница value area. */
  vaBottom: number;
}

interface VolumeProfileOverlayProps {
  id: string;
  chart: IChartApi;
  adapter: ChartAdapter;
  candlesRef: { current: Candle[] };
  params: Record<string, string | number>;
  pricePrecision: number;
  /** Значения для легенды; null — данных нет. Не зацикливает рендер: вызывается только при изменении. */
  onValues: (id: string, values: Record<string, number> | null) => void;
}

const numParam = (params: Record<string, string | number>, key: string, fallback: number): number => {
  const v = Number(params[key]);
  return Number.isFinite(v) ? v : fallback;
};

const strParam = (params: Record<string, string | number>, key: string, fallback: string): string => {
  const v = params[key];
  return typeof v === 'string' && v !== '' ? v : fallback;
};

/** Профиль по массиву видимых баров: корзины по low/high, вес — объём на типичной цене. */
function computeProfile(candles: Candle[], binsCount: number, valueAreaPct: number): ProfileData | null {
  if (candles.length === 0 || binsCount < 2) return null;
  let minLow = Number.POSITIVE_INFINITY;
  let maxHigh = Number.NEGATIVE_INFINITY;
  for (const c of candles) {
    if (!Number.isFinite(c.low) || !Number.isFinite(c.high)) continue;
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
  }
  if (!Number.isFinite(minLow) || !Number.isFinite(maxHigh) || maxHigh <= minLow) return null;

  const binSize = (maxHigh - minLow) / binsCount;
  const bins: ProfileBin[] = Array.from({ length: binsCount }, (_, i) => ({
    priceLow: minLow + i * binSize,
    priceHigh: minLow + (i + 1) * binSize,
    total: 0,
    up: 0,
    down: 0,
  }));
  let totalVolume = 0;
  for (const c of candles) {
    const vol = Number.isFinite(c.volume) ? c.volume : 0;
    if (vol <= 0) continue;
    const typical = (c.high + c.low + c.close) / 3;
    let idx = Math.floor((typical - minLow) / binSize);
    idx = Math.max(0, Math.min(binsCount - 1, idx));
    bins[idx].total += vol;
    if (c.close >= c.open) bins[idx].up += vol;
    else bins[idx].down += vol;
    totalVolume += vol;
  }
  if (totalVolume <= 0) return null;

  // POC — корзина с максимальным объёмом.
  let pocIndex = 0;
  for (let i = 1; i < binsCount; i++) {
    if (bins[i].total > bins[pocIndex].total) pocIndex = i;
  }
  // Value area: расширяемся от POC, каждый шаг добавляя большую из соседних корзин.
  let lo = pocIndex;
  let hi = pocIndex;
  let sum = bins[pocIndex].total;
  const target = (totalVolume * Math.max(1, Math.min(100, valueAreaPct))) / 100;
  while (sum < target && (lo > 0 || hi < binsCount - 1)) {
    const below = lo > 0 ? bins[lo - 1].total : Number.NEGATIVE_INFINITY;
    const above = hi < binsCount - 1 ? bins[hi + 1].total : Number.NEGATIVE_INFINITY;
    if (above >= below) {
      hi += 1;
      sum += bins[hi].total;
    } else {
      lo -= 1;
      sum += bins[lo].total;
    }
  }

  return {
    bins,
    maxVol: bins[pocIndex].total,
    pocIndex,
    poc: (bins[pocIndex].priceLow + bins[pocIndex].priceHigh) / 2,
    vaTop: bins[hi].priceHigh,
    vaBottom: bins[lo].priceLow,
  };
}

export function VolumeProfileOverlay({
  id,
  chart,
  adapter,
  candlesRef,
  params,
  pricePrecision,
  onValues,
}: VolumeProfileOverlayProps) {
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const emittedRef = useRef<Record<string, number> | null>(null);
  // Параметры влияют на расчёт — пересоздаём пересчёт при их изменении.
  const paramsKey = JSON.stringify(params);

  useEffect(() => {
    // StrictMode/dev ремонтирует эффекты: cleanup шлёт null (легенда очищается),
    // поэтому при каждом новом запуске эффекта разрешаем повторную эмиссию значений.
    emittedRef.current = null;
    let disposed = false;
    let scheduled = false;
    let rafId = 0;
    let loopId = 0;
    let lastSig = '';

    /** Бары видимого диапазона (clamp, floor/ceil). */
    const visibleCandles = (): Candle[] => {
      const candles = candlesRef.current;
      if (candles.length === 0) return [];
      let from = 0;
      let to = candles.length - 1;
      try {
        const range = chart.timeScale().getVisibleLogicalRange();
        if (range) {
          from = Math.max(0, Math.min(candles.length - 1, Math.floor(range.from)));
          to = Math.max(0, Math.min(candles.length - 1, Math.ceil(range.to)));
        }
      } catch {
        // график пересобирается — берём всё
      }
      if (to < from) return [];
      return candles.slice(from, to + 1);
    };

    const recompute = () => {
      if (disposed) return;
      const p = paramsRef.current;
      const binsCount = Math.round(numParam(p, 'bins', 24));
      const valueAreaPct = numParam(p, 'valueArea', 70);
      const next = computeProfile(visibleCandles(), binsCount, valueAreaPct);
      setProfile(next);
      const vals: Record<string, number> | null = next
        ? { poc: next.poc, vah: next.vaTop, val: next.vaBottom }
        : null;
      const prev = emittedRef.current;
      const same =
        (prev === null && vals === null) ||
        (prev !== null &&
          vals !== null &&
          prev.poc === vals.poc &&
          prev.vah === vals.vah &&
          prev.val === vals.val);
      if (!same) {
        emittedRef.current = vals;
        onValues(id, vals);
      }
    };

    const schedule = () => {
      if (scheduled || disposed) return;
      scheduled = true;
      rafId = requestAnimationFrame(() => {
        scheduled = false;
        recompute();
      });
    };

    const onRangeChange = () => schedule();
    try {
      chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeChange);
    } catch {
      // шкала ещё не готова — есть rAF-цикл
    }
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && wrapRef.current) {
      ro = new ResizeObserver(onRangeChange);
      ro.observe(wrapRef.current);
    }

    // rAF-цикл ловит то, что не триггерит range-change: новый бар, автомасштаб цены.
    const loop = () => {
      const sig = adapter.signature();
      if (sig !== lastSig) {
        lastSig = sig;
        schedule();
      }
      loopId = requestAnimationFrame(loop);
    };
    loopId = requestAnimationFrame(loop);

    recompute();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(loopId);
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeChange);
      } catch {
        // график пересобирается
      }
      ro?.disconnect();
      // Слой скрыт/удалён — значения уходят из легенды.
      onValues(id, null);
    };
  }, [adapter, chart, candlesRef, id, onValues, paramsKey]);

  const nodes: JSX.Element[] = [];
  if (profile) {
    const widthPct = Math.max(10, Math.min(35, numParam(params, 'width', 22))) / 100;
    const position = strParam(params, 'position', 'right') === 'left' ? 'left' : 'right';
    const maxW = Math.max(adapter.width * widthPct, 10);
    const rightEdge = adapter.width - AXIS_GAP;
    const leftEdge = AXIS_GAP;

    profile.bins.forEach((bin, i) => {
      if (bin.total <= 0 || profile.maxVol <= 0) return;
      const yTop = adapter.priceToY(bin.priceHigh);
      const yBottom = adapter.priceToY(bin.priceLow);
      if (yTop === null || yBottom === null) return;
      const y = Math.min(yTop, yBottom);
      const h = Math.max(Math.abs(yBottom - yTop), 1);
      const w = (bin.total / profile.maxVol) * maxW;
      const x = position === 'right' ? rightEdge - w : leftEdge;
      const fill = i === profile.pocIndex ? 'rgba(247, 166, 0, 0.75)' : bin.up >= bin.down ? UP_COLOR : DOWN_COLOR;
      nodes.push(<rect key={`b${i}`} x={x} y={y} width={w} height={h} fill={fill} />);
    });

    const levels: Array<{ price: number; label: string; color: string; dash: string; opacity: number }> = [
      { price: profile.poc, label: 'POC', color: POC_COLOR, dash: '5 3', opacity: 0.95 },
      { price: profile.vaTop, label: 'VAH', color: VA_COLOR, dash: '2 3', opacity: 0.8 },
      { price: profile.vaBottom, label: 'VAL', color: VA_COLOR, dash: '2 3', opacity: 0.8 },
    ];
    for (const lv of levels) {
      const y = adapter.priceToY(lv.price);
      if (y === null) continue;
      nodes.push(
        <line
          key={lv.label}
          x1={0}
          y1={y}
          x2={adapter.width}
          y2={y}
          stroke={lv.color}
          strokeWidth={1}
          strokeDasharray={lv.dash}
          opacity={lv.opacity}
        />,
      );
      nodes.push(
        <text
          key={`${lv.label}-lbl`}
          x={adapter.width - AXIS_GAP - 2}
          y={y - 3}
          textAnchor="end"
          fontSize={10}
          fontWeight={600}
          fill={lv.color}
          paintOrder="stroke"
          stroke="#131722"
          strokeWidth={3}
          strokeLinejoin="round"
        >
          {`${lv.label} ${formatPrice(lv.price, pricePrecision)}`}
        </text>,
      );
    }
  }

  return (
    <div
      ref={wrapRef}
      className="volume-profile-layer"
      style={{ width: adapter.width, height: adapter.height }}
    >
      <svg width={adapter.width} height={adapter.height} style={{ pointerEvents: 'none' }}>
        {nodes}
      </svg>
    </div>
  );
}
