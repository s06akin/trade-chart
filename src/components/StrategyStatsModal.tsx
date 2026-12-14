// Модалка статистики стратегии: метрики, equity curve (SVG), таблица сделок.

import { useEffect, useMemo } from 'react';
import { X } from 'lucide-react';
import type { StrategyResult } from '../pine/backtest';

interface StrategyStatsModalProps {
  name: string;
  result: StrategyResult | null;
  onClose: () => void;
}

const nf = (min: number, max: number): Intl.NumberFormat =>
  new Intl.NumberFormat('ru-RU', { minimumFractionDigits: min, maximumFractionDigits: max });

const fmtMoney = (v: number): string => nf(2, 2).format(v);
const fmtPct = (v: number): string => `${nf(1, 2).format(v)}%`;
const fmtQty = (v: number): string => nf(0, 6).format(v);
const fmtPrice = (v: number): string => nf(2, Math.abs(v) < 10 ? 6 : 2).format(v);

const fmtDateTime = (t: number): string =>
  new Date(t * 1000).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Прореживание equity curve для SVG (равномерная выборка, края сохраняются). */
function downsample(values: Array<{ time: number; value: number }>, maxPoints = 400): Array<{ time: number; value: number }> {
  if (values.length <= maxPoints) return values;
  const step = Math.ceil(values.length / maxPoints);
  const out: Array<{ time: number; value: number }> = [];
  for (let i = 0; i < values.length; i += step) out.push(values[i]);
  const last = values[values.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

function EquityCurve({ equity, initialCapital }: { equity: Array<{ time: number; value: number }>; initialCapital: number }) {
  const W = 800;
  const H = 190;
  const PAD = 6;
  const { path, area, baseY, max } = useMemo(() => {
    const pts = downsample(equity);
    if (pts.length < 2) return { path: '', area: '', baseY: H / 2, max: initialCapital };
    let lo = initialCapital;
    let hi = initialCapital;
    for (const p of pts) {
      lo = Math.min(lo, p.value);
      hi = Math.max(hi, p.value);
    }
    if (hi - lo < 1e-9) {
      hi = lo + 1;
    }
    const x = (i: number): number => PAD + (i / (pts.length - 1)) * (W - PAD * 2);
    const y = (v: number): number => PAD + (1 - (v - lo) / (hi - lo)) * (H - PAD * 2);
    let d = `M ${x(0).toFixed(2)} ${y(pts[0].value).toFixed(2)}`;
    for (let i = 1; i < pts.length; i++) d += ` L ${x(i).toFixed(2)} ${y(pts[i].value).toFixed(2)}`;
    const by = y(initialCapital);
    const a = `${d} L ${x(pts.length - 1).toFixed(2)} ${by.toFixed(2)} L ${x(0).toFixed(2)} ${by.toFixed(2)} Z`;
    return { path: d, area: a, baseY: by, min: lo, max: hi };
  }, [equity, initialCapital]);

  if (!path) {
    return <div className="stats-chart-empty">Недостаточно данных для кривой</div>;
  }
  const up = max >= initialCapital;
  return (
    <svg className="stats-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Кривая капитала" preserveAspectRatio="none">
      <line x1={PAD} y1={baseY} x2={W - PAD} y2={baseY} className="stats-chart-base" />
      <path d={area} fill={up ? 'rgba(38,166,154,0.12)' : 'rgba(239,83,80,0.12)'} />
      <path d={path} fill="none" stroke={up ? '#26a69a' : '#ef5350'} strokeWidth={1.6} />
    </svg>
  );
}

interface MetricCell {
  label: string;
  value: string;
  tone?: 'up' | 'down' | 'muted';
  title?: string;
}

function Metric({ cell }: { cell: MetricCell }) {
  return (
    <div className="stats-cell" title={cell.title}>
      <span className="stats-cell-label">{cell.label}</span>
      <span className={`stats-cell-value${cell.tone ? ` is-${cell.tone}` : ''}`}>{cell.value}</span>
    </div>
  );
}

const REASON_LABELS: Record<string, string> = {
  signal: 'сигнал',
  stop: 'стоп',
  limit: 'лимит',
  close_all: 'закрыть всё',
  reverse: 'реверс',
  end: 'конец данных',
};

export function StrategyStatsModal({ name, result, onClose }: StrategyStatsModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const metrics = result?.ok ? result.metrics : null;
  const trades = result?.ok ? result.trades : [];
  const equity = result?.ok ? result.equity : [];
  const initialCapital = result?.ok && result.settings ? result.settings.initialCapital : 10000;

  const cells: MetricCell[] = useMemo(() => {
    if (!metrics) return [];
    const pf =
      metrics.profitFactor !== null
        ? nf(2, 2).format(metrics.profitFactor)
        : metrics.grossProfit > 0
          ? '∞'
          : '—';
    return [
      {
        label: 'Net P&L',
        value: `${metrics.netProfit >= 0 ? '+' : '−'}${fmtMoney(Math.abs(metrics.netProfit))} USDT`,
        tone: metrics.netProfit >= 0 ? 'up' : 'down',
      },
      {
        label: 'Net P&L %',
        value: `${metrics.netProfit >= 0 ? '+' : '−'}${fmtPct(Math.abs(metrics.netProfitPct))}`,
        tone: metrics.netProfit >= 0 ? 'up' : 'down',
      },
      { label: 'Win rate', value: fmtPct(metrics.winRate), tone: metrics.winRate >= 50 ? 'up' : 'muted' },
      {
        label: 'Profit factor',
        value: pf,
        tone: metrics.profitFactor !== null && metrics.profitFactor >= 1 ? 'up' : 'down',
        title: metrics.profitFactor === null ? 'Убытков нет' : undefined,
      },
      {
        label: 'Max drawdown',
        value: `−${fmtMoney(metrics.maxDrawdown)} (−${fmtPct(metrics.maxDrawdownPct)})`,
        tone: 'down',
      },
      {
        label: 'Сделки',
        value: `${metrics.totalTrades} (${metrics.winningTrades}W / ${metrics.losingTrades}L)`,
      },
      { label: 'Средний выигрыш', value: `+${fmtMoney(metrics.avgWin)}`, tone: 'up' },
      { label: 'Средний убыток', value: `−${fmtMoney(metrics.avgLoss)}`, tone: 'down' },
      { label: 'Крупнейший выигрыш', value: `+${fmtMoney(metrics.largestWin)}`, tone: 'up' },
      { label: 'Крупнейший убыток', value: `−${fmtMoney(metrics.largestLoss)}`, tone: 'down' },
      { label: 'Комиссия', value: `${fmtMoney(metrics.commissionTotal)} USDT`, tone: 'muted' },
      { label: 'Long / Short', value: `${metrics.longTrades} / ${metrics.shortTrades}` },
      { label: 'Начальный капитал', value: `${fmtMoney(metrics.initialCapital)} USDT`, tone: 'muted' },
      {
        label: 'Финальный капитал',
        value: `${fmtMoney(metrics.finalEquity)} USDT`,
        tone: metrics.finalEquity >= metrics.initialCapital ? 'up' : 'down',
      },
      metrics.openAtEnd ? { label: 'Позиция на конце', value: 'закрыта принудительно', tone: 'muted' } : null,
    ].filter(Boolean) as MetricCell[];
  }, [metrics]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal modal-stats" role="dialog" aria-label={`Статистика ${name}`}>
        <div className="modal-search stats-head">
          <span className="pine-modal-title">{name}</span>
          <span className="pine-modal-note">
            {metrics && metrics.lastBarTime > 0
              ? `${fmtDateTime(metrics.firstBarTime)} — ${fmtDateTime(metrics.lastBarTime)}`
              : ''}
            {metrics?.openAtEnd ? ' · позиция закрыта в конце данных' : ''}
          </span>
          <button type="button" className="ind-action" onClick={onClose} aria-label="Закрыть" title="Закрыть (Esc)">
            <X size={15} />
          </button>
        </div>

        {!result || (!result.ok && !result.error) ? (
          <div className="stats-empty">Расчёт…</div>
        ) : result.error ? (
          <div className="pine-error stats-error-wrap">Ошибка: {result.error}</div>
        ) : trades.length === 0 ? (
          <div className="stats-empty">Сделок нет — условия входа не выполнялись на выбранном периоде</div>
        ) : (
          <>
            <div className="stats-grid">
              {cells.map((c) => (
                <Metric key={c.label} cell={c} />
              ))}
            </div>

            <div className="stats-chart-wrap">
              <EquityCurve equity={equity} initialCapital={initialCapital} />
              {metrics && metrics.lastBarTime > 0 && (
                <div className="stats-chart-caption">
                  <span>{fmtDateTime(metrics.firstBarTime)}</span>
                  <span>Кривая капитала · USDT</span>
                  <span>{fmtDateTime(metrics.lastBarTime)}</span>
                </div>
              )}
            </div>

            <div className="stats-trades">
              <table className="stats-table">
                <thead>
                  <tr>
                    <th>№</th>
                    <th>Сторона</th>
                    <th>Вход</th>
                    <th>Цена входа</th>
                    <th>Выход</th>
                    <th>Цена выхода</th>
                    <th>Кол-во</th>
                    <th>P&L</th>
                    <th>P&L %</th>
                    <th>Причина</th>
                    <th>Баров</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.map((t, i) => (
                    <tr key={`${t.entryTime}-${i}`}>
                      <td>{i + 1}</td>
                      <td className={t.side === 'long' ? 'is-up' : 'is-down'}>{t.side === 'long' ? 'Long' : 'Short'}</td>
                      <td>{fmtDateTime(t.entryTime)}</td>
                      <td>{fmtPrice(t.entryPrice)}</td>
                      <td>{fmtDateTime(t.exitTime)}</td>
                      <td>{fmtPrice(t.exitPrice)}</td>
                      <td>{fmtQty(t.qty)}</td>
                      <td className={t.pnl >= 0 ? 'is-up' : 'is-down'}>
                        {t.pnl >= 0 ? '+' : '−'}
                        {fmtMoney(Math.abs(t.pnl))}
                      </td>
                      <td className={t.pnl >= 0 ? 'is-up' : 'is-down'}>
                        {t.pnl >= 0 ? '+' : '−'}
                        {fmtPct(Math.abs(t.pnlPct))}
                      </td>
                      <td>{REASON_LABELS[t.reason] ?? t.reason}</td>
                      <td>{t.barsHeld}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
