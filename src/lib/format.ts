// Форматирование: цены (адаптивная точность по tickSize), объём (K/M/B),
// время/дата через Intl с локалью ru-RU и часовым поясом пользователя.

import { isDailyInterval } from './types';

export function formatPrice(value: number, precision: number): string {
  if (!Number.isFinite(value)) return '—';
  const p = Math.min(Math.max(precision, 0), 8);
  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: p,
    maximumFractionDigits: p,
  }).format(value);
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

/** Компактный объём: 12.3K / 4.56M / 1.2B. */
export function formatVolume(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const fmt = (v: number) => {
    const s = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
    return s.replace(/\.?0+$/, '');
  };
  if (abs >= 1e9) return `${fmt(value / 1e9)}B`;
  if (abs >= 1e6) return `${fmt(value / 1e6)}M`;
  if (abs >= 1e3) return `${fmt(value / 1e3)}K`;
  return fmt(value);
}

const dtfTime = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dtfClock = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const dtfDayMonth = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short' });
const dtfMonth = new Intl.DateTimeFormat('ru-RU', { month: 'short' });
const dtfYear = new Intl.DateTimeFormat('ru-RU', { year: 'numeric' });
const dtfDayMonthYear = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});
const dtfDayMonthTime = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** Время свечи в легенде/подсказках: зависит от таймфрейма. */
export function formatCandleTime(timeSec: number, interval: string): string {
  const d = new Date(timeSec * 1000);
  return isDailyInterval(interval)
    ? dtfDayMonthYear.format(d)
    : dtfDayMonthTime.format(d);
}

export function formatClock(date: Date): string {
  return dtfClock.format(date);
}

/** Подписи тиков шкалы времени: тип тика задаёт гранулярность. */
export function formatTickMark(
  timeSec: number,
  tickMarkType: number,
): string {
  const d = new Date(timeSec * 1000);
  // 0=Year, 1=Month, 2=Day, 3=TimeWithSeconds, 4=Time (TickMarkType)
  switch (tickMarkType) {
    case 0:
      return dtfYear.format(d);
    case 1:
      return dtfMonth.format(d);
    case 2:
      return dtfDayMonth.format(d);
    default:
      // Внутридневной тик на границе суток показываем как дату.
      if (d.getHours() === 0 && d.getMinutes() === 0) return dtfDayMonth.format(d);
      return dtfTime.format(d);
  }
}
