// Модальное окно библиотеки индикаторов: поиск, категории, добавление.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { INDICATOR_DEFINITIONS } from './definitions';
import type { IndicatorInstance } from './types';

const CATEGORIES: Array<'Тренд' | 'Объёмы' | 'Осцилляторы'> = ['Тренд', 'Объёмы', 'Осцилляторы'];

interface IndicatorLibraryModalProps {
  instances: IndicatorInstance[];
  onAdd: (type: string) => void;
  onClose: () => void;
}

export function IndicatorLibraryModal({ instances, onAdd, onClose }: IndicatorLibraryModalProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const inst of instances) map.set(inst.type, (map.get(inst.type) ?? 0) + 1);
    return map;
  }, [instances]);

  const q = query.trim().toLowerCase();
  const filtered = INDICATOR_DEFINITIONS.filter(
    (d) => q === '' || d.name.toLowerCase().includes(q) || d.shortName.toLowerCase().includes(q),
  );

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal modal-ind"
        role="dialog"
        aria-label="Индикаторы"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div className="modal-search">
          <Search size={15} className="modal-search-icon" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск индикатора…"
            spellCheck={false}
            autoComplete="off"
          />
        </div>
        <div className="modal-list">
          {CATEGORIES.map((cat) => {
            const items = filtered.filter((d) => d.category === cat);
            if (items.length === 0) return null;
            return (
              <div key={cat}>
                <div className="modal-header">{cat}</div>
                {items.map((d) => {
                  const count = counts.get(d.type) ?? 0;
                  return (
                    <div key={d.type} className="ind-lib-row">
                      <div className="ind-lib-info">
                        <div className="ind-lib-name">
                          {d.name}
                          {count > 0 && <span className="ind-lib-count">{count} на графике</span>}
                        </div>
                        <div className="ind-lib-desc">{d.description}</div>
                      </div>
                      <button
                        type="button"
                        className="btn-accent ind-lib-add"
                        aria-label={`Добавить ${d.name}`}
                        title={`Добавить ${d.name}`}
                        onClick={() => {
                          onAdd(d.type);
                          onClose();
                        }}
                      >
                        Добавить
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })}
          {filtered.length === 0 && <div className="modal-note">Ничего не найдено</div>}
        </div>
        <div className="modal-footer">
          <span>Esc — закрыть</span>
        </div>
      </div>
    </div>
  );
}
