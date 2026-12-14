// Состояние индикаторов пользователя: состав, параметры, видимость + localStorage.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { IndicatorInstance } from './types';
import { defaultParams } from './definitions';

const STORAGE_KEY = 'tradechart.indicators.v1';
const MAX_INSTANCES = 20;

function loadInstances(): IndicatorInstance[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const result: IndicatorInstance[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const inst = item as Partial<IndicatorInstance>;
      if (typeof inst.id !== 'string' || typeof inst.type !== 'string') continue;
      result.push({
        id: inst.id,
        type: inst.type,
        params: (inst.params ?? {}) as Record<string, string | number>,
        visible: inst.visible !== false,
      });
    }
    return result;
  } catch {
    return [];
  }
}

function saveInstances(instances: IndicatorInstance[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(instances));
  } catch {
    // localStorage недоступен — работаем в памяти
  }
}

let idCounter = 0;
function newId(type: string): string {
  idCounter += 1;
  return `${type}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export interface IndicatorsApi {
  instances: IndicatorInstance[];
  add: (type: string) => void;
  remove: (id: string) => void;
  updateParams: (id: string, params: Record<string, string | number>) => void;
  toggleVisible: (id: string) => void;
}

export function useIndicators(): IndicatorsApi {
  const [instances, setInstances] = useState<IndicatorInstance[]>(() => loadInstances());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Дебаунс записи в localStorage.
  useEffect(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveInstances(instances), 200);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [instances]);

  const add = useCallback((type: string) => {
    setInstances((prev) => {
      if (prev.length >= MAX_INSTANCES) return prev;
      return [...prev, { id: newId(type), type, params: defaultParams(type), visible: true }];
    });
  }, []);

  const remove = useCallback((id: string) => {
    setInstances((prev) => prev.filter((i) => i.id !== id));
  }, []);

  const updateParams = useCallback((id: string, params: Record<string, string | number>) => {
    setInstances((prev) => prev.map((i) => (i.id === id ? { ...i, params } : i)));
  }, []);

  const toggleVisible = useCallback((id: string) => {
    setInstances((prev) => prev.map((i) => (i.id === id ? { ...i, visible: !i.visible } : i)));
  }, []);

  return { instances, add, remove, updateParams, toggleVisible };
}
