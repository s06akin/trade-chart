// Состояние рисовалок: список по символу и рынку, выделение, undo/redo (снапшоты, до 50),
// сохранение в localStorage по рынку+символу (tradechart.drawings.v1.<market>.<SYMBOL>).

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MarketType } from '../lib/types';
import type { Drawing, DrawingPoint } from './types';

const PREFIX = 'tradechart.drawings.v1.';
const HISTORY_LIMIT = 50;
const MAX_DRAWINGS = 300;

function storageKey(market: MarketType, symbol: string): string {
  return `${PREFIX}${market}.${symbol}`;
}

function loadDrawings(market: MarketType, symbol: string): Drawing[] {
  try {
    const raw = window.localStorage.getItem(storageKey(market, symbol));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const result: Drawing[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const d = item as Partial<Drawing>;
      if (typeof d.id !== 'string' || typeof d.kind !== 'string' || !Array.isArray(d.points)) continue;
      const points = d.points.filter(
        (p): p is DrawingPoint =>
          Boolean(p) && Number.isFinite(p?.time) && Number.isFinite(p?.price),
      );
      if (points.length === 0) continue;
      result.push({ id: d.id, kind: d.kind as Drawing['kind'], points, text: d.text });
    }
    return result;
  } catch {
    return [];
  }
}

function saveDrawings(market: MarketType, symbol: string, drawings: Drawing[]): void {
  try {
    window.localStorage.setItem(storageKey(market, symbol), JSON.stringify(drawings));
  } catch {
    // недоступен localStorage — держим в памяти
  }
}

function clone(drawings: Drawing[]): Drawing[] {
  return drawings.map((d) => ({ ...d, points: d.points.map((p) => ({ ...p })) }));
}

let idCounter = 0;
function newDrawingId(): string {
  idCounter += 1;
  return `dr-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

interface HistoryState {
  present: Drawing[];
  undo: Drawing[][];
  redo: Drawing[][];
}

export interface DrawingsApi {
  drawings: Drawing[];
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  makeDrawing: (kind: Drawing['kind'], points: DrawingPoint[], text?: string) => Drawing;
  add: (drawing: Drawing) => void;
  remove: (id: string) => void;
  /** Снимок в историю перед началом перетаскивания. */
  beginBatch: () => void;
  /** Обновить точки: во время перетаскивания history=false, итог — true. */
  updatePoints: (id: string, points: DrawingPoint[], history: boolean) => void;
  updateText: (id: string, text: string) => void;
  clearAll: () => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

export function useDrawings(symbol: string, market: MarketType): DrawingsApi {
  const [state, setState] = useState<HistoryState>(() => ({
    present: loadDrawings(market, symbol),
    undo: [],
    redo: [],
  }));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const symbolRef = useRef(symbol);
  const marketRef = useRef(market);

  symbolRef.current = symbol;
  marketRef.current = market;

  // Смена символа/рынка: загрузка его рисунков, сброс истории и выделения.
  useEffect(() => {
    setState({ present: loadDrawings(market, symbol), undo: [], redo: [] });
    setSelectedId(null);
  }, [symbol, market]);

  // Персист (дебаунс).
  useEffect(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(
      () => saveDrawings(marketRef.current, symbolRef.current, state.present),
      150,
    );
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [state.present]);

  const mutate = useCallback(
    (updater: (present: Drawing[]) => Drawing[], history: boolean) => {
      setState((s) => {
        const next = updater(s.present);
        if (next === s.present) return s;
        if (!history) return { ...s, present: next };
        const undo = [...s.undo, clone(s.present)].slice(-HISTORY_LIMIT);
        return { present: next, undo, redo: [] };
      });
    },
    [],
  );

  const makeDrawing = useCallback(
    (kind: Drawing['kind'], points: DrawingPoint[], text?: string): Drawing => ({
      id: newDrawingId(),
      kind,
      points,
      text,
    }),
    [],
  );

  const add = useCallback(
    (drawing: Drawing) => {
      mutate((prev) => (prev.length >= MAX_DRAWINGS ? prev : [...prev, drawing]), true);
    },
    [mutate],
  );

  const remove = useCallback(
    (id: string) => {
      mutate((prev) => prev.filter((d) => d.id !== id), true);
      setSelectedId((sel) => (sel === id ? null : sel));
    },
    [mutate],
  );

  const beginBatch = useCallback(() => {
    setState((s) => ({ ...s, undo: [...s.undo, clone(s.present)].slice(-HISTORY_LIMIT), redo: [] }));
  }, []);

  const updatePoints = useCallback(
    (id: string, points: DrawingPoint[], history: boolean) => {
      mutate(
        (prev) => prev.map((d) => (d.id === id ? { ...d, points } : d)),
        history,
      );
    },
    [mutate],
  );

  const updateText = useCallback((id: string, text: string) => {
    setState((s) => ({ ...s, present: s.present.map((d) => (d.id === id ? { ...d, text } : d)) }));
  }, []);

  const clearAll = useCallback(() => {
    mutate(() => [], true);
    setSelectedId(null);
  }, [mutate]);

  const undo = useCallback(() => {
    setState((s) => {
      if (s.undo.length === 0) return s;
      const present = s.undo[s.undo.length - 1];
      return {
        present,
        undo: s.undo.slice(0, -1),
        redo: [...s.redo, clone(s.present)].slice(-HISTORY_LIMIT),
      };
    });
    setSelectedId(null);
  }, []);

  const redo = useCallback(() => {
    setState((s) => {
      if (s.redo.length === 0) return s;
      const present = s.redo[s.redo.length - 1];
      return {
        present,
        undo: [...s.undo, clone(s.present)].slice(-HISTORY_LIMIT),
        redo: s.redo.slice(0, -1),
      };
    });
    setSelectedId(null);
  }, []);

  return {
    drawings: state.present,
    selectedId,
    setSelectedId,
    makeDrawing,
    add,
    remove,
    beginBatch,
    updatePoints,
    updateText,
    clearAll,
    undo,
    redo,
    canUndo: state.undo.length > 0,
    canRedo: state.redo.length > 0,
  };
}
