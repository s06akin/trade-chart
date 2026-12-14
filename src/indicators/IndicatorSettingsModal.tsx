// Модалка настроек экземпляра индикатора: числа с валидацией, select.

import { useEffect, useMemo, useState } from 'react';
import { getDefinition } from './definitions';
import type { IndicatorInstance, ParamSchema } from './types';

interface IndicatorSettingsModalProps {
  instance: IndicatorInstance;
  onApply: (id: string, params: Record<string, string | number>) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}

interface Draft {
  [key: string]: string;
}

function draftFrom(instance: IndicatorInstance, schemas: ParamSchema[]): Draft {
  const draft: Draft = {};
  for (const s of schemas) {
    const raw = instance.params[s.key];
    draft[s.key] = raw === undefined ? '' : String(raw);
  }
  return draft;
}

function validate(schemas: ParamSchema[], draft: Draft): Record<string, string | number> | null {
  const params: Record<string, string | number> = {};
  for (const s of schemas) {
    const raw = (draft[s.key] ?? '').trim();
    if (s.kind === 'select') {
      const ok = s.options?.some((o) => o.value === raw);
      if (!ok) return null;
      params[s.key] = raw;
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    let value = n;
    if (s.integer) value = Math.round(value);
    if (s.min !== undefined) value = Math.max(s.min, value);
    if (s.max !== undefined) value = Math.min(s.max, value);
    params[s.key] = value;
  }
  return params;
}

export function IndicatorSettingsModal({ instance, onApply, onRemove, onClose }: IndicatorSettingsModalProps) {
  const def = getDefinition(instance.type);
  const schemas = useMemo(() => def?.paramsSchema ?? [], [def]);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(instance, schemas));
  const [error, setError] = useState(false);

  useEffect(() => {
    setDraft(draftFrom(instance, schemas));
    setError(false);
  }, [instance, schemas]);

  if (!def) return null;

  const onField = (key: string, value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setError(false);
  };

  const apply = () => {
    const params = validate(schemas, draft);
    if (!params) {
      setError(true);
      return;
    }
    onApply(instance.id, params);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal modal-settings"
        role="dialog"
        aria-label={`Настройки ${def.name}`}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
          if (e.key === 'Enter') apply();
        }}
      >
        <div className="settings-title">{def.name}</div>
        <div className="settings-fields">
          {schemas.map((s) => (
            <label key={s.key} className="settings-field">
              <span>{s.label}</span>
              {s.kind === 'select' ? (
                <select value={draft[s.key] ?? ''} onChange={(e) => onField(s.key, e.target.value)}>
                  {s.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="number"
                  value={draft[s.key] ?? ''}
                  min={s.min}
                  max={s.max}
                  step={s.step ?? (s.integer ? 1 : 0.1)}
                  onChange={(e) => onField(s.key, e.target.value)}
                  className={error ? 'is-error' : ''}
                />
              )}
            </label>
          ))}
          {schemas.length === 0 && <div className="settings-empty">У индикатора нет настраиваемых параметров.</div>}
          {error && <div className="settings-error">Проверьте значения: числа вне допустимого диапазона.</div>}
        </div>
        <div className="settings-actions">
          <button type="button" className="btn-danger" onClick={() => { onRemove(instance.id); onClose(); }}>
            Удалить
          </button>
          <span className="settings-actions-spacer" />
          <button type="button" className="btn-ghost btn-ghost-active" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="btn-accent" onClick={apply}>
            Применить
          </button>
        </div>
      </div>
    </div>
  );
}
