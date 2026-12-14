// Ряд таймфреймов: основные кнопки + меню «Ещё».
// Меню рендерится через портал в document.body: у .topbar стоит overflow:hidden,
// и absolute-меню внутри шапки обрезалось бы по её нижней границе.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { MAIN_INTERVALS, MORE_INTERVALS } from '../lib/types';

interface TimeframeBarProps {
  value: string;
  onChange: (interval: string) => void;
  auto: boolean;
  onToggleAuto: () => void;
}

export function TimeframeBar({ value, onChange, auto, onToggleAuto }: TimeframeBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const moreRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Позиция портального меню: под кнопкой (fixed), с клампом по краям окна.
  const updateMenuPos = () => {
    const rect = moreRef.current?.getBoundingClientRect();
    if (!rect) return;
    setMenuPos({
      top: rect.bottom + 4,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 128)),
    });
  };

  useEffect(() => {
    if (!moreOpen) return;
    updateMenuPos();

    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      // Учитываем и кнопку, и портальное меню: иначе mousedown по пункту
      // закроет меню до click, и выбор не сработает.
      if (moreRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    const onResize = () => updateMenuPos();

    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [moreOpen]);

  const moreActive = MORE_INTERVALS.some((i) => i.value === value);

  return (
    <div className="tf-bar">
      <button
        type="button"
        className={`tf-btn tf-auto-btn${auto ? ' is-active' : ''}`}
        aria-pressed={auto}
        onClick={onToggleAuto}
        title="Авто: таймфрейм переключается колесом мыши (1м → 5м → 15м → 1ч → 4ч → 1д). Ctrl+колесо — масштаб графика"
      >
        Авто
      </button>
      <span className="tf-auto-sep" aria-hidden="true" />
      {MAIN_INTERVALS.map((item) => (
        <button
          key={item.value}
          type="button"
          className={`tf-btn${value === item.value ? ' is-active' : ''}`}
          onClick={() => onChange(item.value)}
          title={`Таймфрейм ${item.label}`}
        >
          {item.label}
        </button>
      ))}
      <div className="tf-more" ref={moreRef}>
        <button
          type="button"
          className={`tf-btn tf-more-btn${moreActive ? ' is-active' : ''}${moreOpen ? ' is-open' : ''}`}
          onClick={() => setMoreOpen((o) => !o)}
          title="Ещё таймфреймы"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
        >
          Ещё <ChevronDown size={12} />
        </button>
      </div>
      {moreOpen &&
        createPortal(
          <div
            ref={menuRef}
            className="tf-menu tf-menu-portal"
            role="menu"
            style={{ top: menuPos.top, left: menuPos.left }}
          >
            {MORE_INTERVALS.map((item) => (
              <button
                key={item.value}
                type="button"
                role="menuitem"
                className={`tf-menu-item${value === item.value ? ' is-active' : ''}`}
                onClick={() => {
                  onChange(item.value);
                  setMoreOpen(false);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
