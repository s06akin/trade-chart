// Левая вертикальная панель: выбор/кроссхэйр, рисовалки, ластик, undo/redo/очистка.

import { useEffect, useRef, useState } from 'react';
import { Eraser, Redo2, Trash2, Undo2 } from 'lucide-react';
import {
  ChannelIcon,
  CrosshairIcon,
  CursorIcon,
  FibExtIcon,
  FibIcon,
  HLineIcon,
  RayIcon,
  RectIcon,
  RulerIcon,
  TextIcon,
  TrendlineIcon,
} from './ToolIcons';
import type { DrawingTool } from '../drawings/types';

interface ToolRailProps {
  tool: DrawingTool;
  onToolChange: (tool: DrawingTool) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClearAll: () => void;
  drawingsCount: number;
}

export function ToolRail({
  tool,
  onToolChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClearAll,
  drawingsCount,
}: ToolRailProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const confirmRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!confirmOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (confirmRef.current && !confirmRef.current.contains(e.target as Node)) setConfirmOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [confirmOpen]);

  const drawBtn = (id: DrawingTool, title: string, icon: JSX.Element) => (
    <button
      key={id}
      type="button"
      className={`tool-btn${tool === id ? ' is-active' : ''}`}
      title={title}
      aria-label={title}
      aria-pressed={tool === id}
      onClick={() => onToolChange(id)}
    >
      {icon}
    </button>
  );

  return (
    <aside className="tool-rail" aria-label="Инструменты графика">
      {drawBtn('cursor', 'Курсор / выбор', <CursorIcon className="tool-icon" />)}
      {drawBtn('crosshair', 'Кроссхэйр (магнит)', <CrosshairIcon className="tool-icon" />)}

      <div className="tool-sep" />

      {drawBtn('trendline', 'Линия тренда', <TrendlineIcon className="tool-icon" />)}
      {drawBtn('hline', 'Горизонтальная линия', <HLineIcon className="tool-icon" />)}
      {drawBtn('ray', 'Луч', <RayIcon className="tool-icon" />)}
      {drawBtn('rect', 'Прямоугольник', <RectIcon className="tool-icon" />)}
      {drawBtn('fib', 'Уровни Фибоначчи', <FibIcon className="tool-icon" />)}
      {drawBtn('fibext', 'Расширение Фибоначчи по тренду', <FibExtIcon className="tool-icon" />)}
      {drawBtn('channel', 'Параллельный канал', <ChannelIcon className="tool-icon" />)}
      {drawBtn('ruler', 'Линейка', <RulerIcon className="tool-icon" />)}
      {drawBtn('text', 'Текст', <TextIcon className="tool-icon" />)}
      {drawBtn('eraser', 'Ластик', <Eraser size={17} />)}

      <div className="tool-sep" />

      <button
        type="button"
        className="tool-btn"
        disabled={!canUndo}
        title="Отменить (Ctrl+Z)"
        aria-label="Отменить (Ctrl+Z)"
        onClick={onUndo}
      >
        <Undo2 size={17} />
      </button>
      <button
        type="button"
        className="tool-btn"
        disabled={!canRedo}
        title="Вернуть (Ctrl+Y)"
        aria-label="Вернуть (Ctrl+Y)"
        onClick={onRedo}
      >
        <Redo2 size={17} />
      </button>

      <div className="tool-rail-spacer" />

      <div className="tool-clear" ref={confirmRef}>
        {confirmOpen && (
          <div className="tool-confirm">
            <div className="tool-confirm-text">Удалить все рисунки?</div>
            <div className="tool-confirm-actions">
              <button
                type="button"
                className="btn-danger btn-small"
                onClick={() => {
                  onClearAll();
                  setConfirmOpen(false);
                }}
              >
                Удалить
              </button>
              <button
                type="button"
                className="btn-ghost btn-small btn-ghost-active"
                onClick={() => setConfirmOpen(false)}
              >
                Отмена
              </button>
            </div>
          </div>
        )}
        <button
          type="button"
          className="tool-btn tool-clear-btn"
          disabled={drawingsCount === 0}
          title="Очистить всё"
          aria-label="Очистить все рисунки"
          onClick={() => setConfirmOpen((o) => !o)}
        >
          <Trash2 size={17} />
        </button>
      </div>
    </aside>
  );
}
