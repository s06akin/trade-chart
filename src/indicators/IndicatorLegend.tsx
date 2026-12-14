// Легенда активных индикаторов под OHLC: значения, eye/шестерёнка/удаление.

import { Eye, EyeOff, Plus, Settings2, X } from 'lucide-react';
import type { IndicatorInstance } from '../indicators/types';
import { getDefinition, seriesColor } from '../indicators/definitions';

export interface IndicatorValuesMap {
  [instanceId: string]: Record<string, number>;
}

interface IndicatorLegendProps {
  instances: IndicatorInstance[];
  values: IndicatorValuesMap;
  onOpenLibrary: () => void;
  onToggleVisible: (id: string) => void;
  onOpenSettings: (id: string) => void;
  onRemove: (id: string) => void;
}

export function IndicatorLegend({
  instances,
  values,
  onOpenLibrary,
  onToggleVisible,
  onOpenSettings,
  onRemove,
}: IndicatorLegendProps) {
  if (instances.length === 0) {
    return (
      <button type="button" className="ind-legend-add" onClick={onOpenLibrary} title="Добавить индикатор">
        <Plus size={12} /> Добавить индикатор
      </button>
    );
  }

  return (
    <div className="ind-legend">
      <div className="ind-legend-list">
        {instances.map((inst) => {
          const def = getDefinition(inst.type);
          if (!def) return null;
          const lastValues = values[inst.id] ?? {};
          return (
            <div
              key={inst.id}
              className={`ind-row${inst.visible ? '' : ' is-hidden'}`}
              title={def.name}
            >
              <span className="ind-dot" style={{ background: seriesColor(def, def.outputs[0], inst.params) }} />
              <span className="ind-name">
                {def.shortName} <em className="ind-params">{def.legendLabel(inst.params)}</em>
              </span>
              <span className="ind-values">
                {def.outputs.map((out) => {
                  const v = lastValues[out.key];
                  return (
                    <span key={out.key} style={{ color: seriesColor(def, out, inst.params) }}>
                      {out.label} {Number.isFinite(v) ? v.toFixed(Math.abs(v) < 10 ? 4 : 2) : '—'}
                    </span>
                  );
                })}
              </span>
              <span className="ind-actions">
                <button
                  type="button"
                  className="ind-action"
                  onClick={() => onToggleVisible(inst.id)}
                  aria-label={`${inst.visible ? 'Скрыть' : 'Показать'} ${def.name}`}
                  title={inst.visible ? 'Скрыть' : 'Показать'}
                >
                  {inst.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
                <button
                  type="button"
                  className="ind-action"
                  onClick={() => onOpenSettings(inst.id)}
                  aria-label={`Настройки ${def.name}`}
                  title="Настройки"
                >
                  <Settings2 size={13} />
                </button>
                <button
                  type="button"
                  className="ind-action"
                  onClick={() => onRemove(inst.id)}
                  aria-label={`Удалить ${def.name}`}
                  title="Удалить"
                >
                  <X size={13} />
                </button>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
