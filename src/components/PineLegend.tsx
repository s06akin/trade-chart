// Легенда Pine-скриптов: одна строка на скрипт — имя, значения plot/уровней,
// eye (показать/скрыть), X (убрать с графика). Стили переиспользуют .ind-row.

import { BarChart3, Eye, EyeOff, X } from 'lucide-react';
import type { PineLegendRow } from '../pine/types';

export interface PineActiveResolved {
  id: string;
  name: string;
  code: string;
  /** Язык скрипта: 'python' — Pyodide, иначе Pine. */
  lang?: 'pine' | 'python';
  visible: boolean;
  /** 'strategy' — на графике стратегия (кнопка статистики в легенде). */
  kind?: 'indicator' | 'strategy';
}

export type PineValuesMap = Record<string, PineLegendRow[]>;

interface PineLegendProps {
  scripts: PineActiveResolved[];
  values: PineValuesMap;
  onOpenEditor: () => void;
  onOpenStats: (id: string) => void;
  onToggleVisible: (id: string) => void;
  onRemove: (id: string) => void;
}

function formatValue(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  if (Math.abs(v) >= 100000) return v.toFixed(0);
  return v.toFixed(Math.abs(v) < 10 ? 4 : 2);
}

export function PineLegend({ scripts, values, onOpenEditor, onOpenStats, onToggleVisible, onRemove }: PineLegendProps) {
  if (scripts.length === 0) return null;

  return (
    <div className="ind-legend">
      <div className="ind-legend-list">
        {scripts.map((s) => {
          const rows = values[s.id] ?? [];
          const isStrategy = s.kind === 'strategy';
          const isPython = s.lang === 'python';
          return (
            <div
              key={s.id}
              className={`ind-row${s.visible ? '' : ' is-hidden'}`}
              title={`${s.name} — ${isPython ? 'Python' : 'Pine'}-${isStrategy ? 'стратегия' : 'скрипт'}`}
            >
              <span
                className="ind-dot"
                style={{ background: rows[0]?.color ?? 'var(--accent)' }}
                onClick={onOpenEditor}
                role="presentation"
              />
              <span className="ind-name">
                {s.name}{' '}
                <em
                  className={`ind-params pine-badge${isStrategy ? ' pine-badge-strategy' : ''}${
                    isPython ? ' pine-badge-python' : ''
                  }`}
                >
                  {isPython ? 'Python' : isStrategy ? 'Стратегия' : 'Pine'}
                </em>
              </span>
              <span className="ind-values">
                {rows.map((row) => (
                  <span key={row.key} style={{ color: row.color }}>
                    {row.title} {row.note !== undefined ? row.note : formatValue(row.value)}
                  </span>
                ))}
              </span>
              <span className="ind-actions">
                {isStrategy && (
                  <button
                    type="button"
                    className="ind-action"
                    onClick={() => onOpenStats(s.id)}
                    aria-label={`Статистика ${s.name}`}
                    title="Статистика бэктеста"
                  >
                    <BarChart3 size={15} />
                  </button>
                )}
                <button
                  type="button"
                  className="ind-action"
                  onClick={onOpenEditor}
                  aria-label={`Редактор скрипта ${s.name}`}
                  title="Открыть в редакторе"
                >
                  <span className="pine-edit-mark">{'</>'}</span>
                </button>
                <button
                  type="button"
                  className="ind-action"
                  onClick={() => onToggleVisible(s.id)}
                  aria-label={`${s.visible ? 'Скрыть' : 'Показать'} ${s.name}`}
                  title={s.visible ? 'Скрыть' : 'Показать'}
                >
                  {s.visible ? <Eye size={15} /> : <EyeOff size={15} />}
                </button>
                <button
                  type="button"
                  className="ind-action"
                  onClick={() => onRemove(s.id)}
                  aria-label={`Убрать ${s.name} с графика`}
                  title="Убрать с графика"
                >
                  <X size={15} />
                </button>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
