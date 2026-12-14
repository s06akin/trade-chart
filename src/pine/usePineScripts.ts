// Состояние Pine-скриптов: библиотека (localStorage) + активные экземпляры на графике.

import { useCallback, useEffect, useRef, useState } from 'react';

const SCRIPTS_KEY = 'tradechart.scripts.v1';
const ACTIVE_KEY = 'tradechart.scripts.active.v1';
/** Максимум одновременно активных скриптов на графике. */
export const MAX_ACTIVE_PINE = 3;

/** Язык скрипта: подмножество Pine Script v5 или Python (Pyodide). */
export type PineScriptLang = 'pine' | 'python';

export interface PineScriptStored {
  id: string;
  name: string;
  code: string;
  lang: PineScriptLang;
  createdAt: number;
  updatedAt: number;
}

export interface PineActiveEntry {
  scriptId: string;
  visible: boolean;
}

function load<T>(key: string, validate: (x: unknown) => T | null): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: T[] = [];
    for (const item of parsed) {
      const v = validate(item);
      if (v !== null) out.push(v);
    }
    return out;
  } catch {
    return [];
  }
}

function save(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage недоступен — работаем в памяти
  }
}

function loadScripts(): PineScriptStored[] {
  return load<PineScriptStored>(SCRIPTS_KEY, (x) => {
    if (!x || typeof x !== 'object') return null;
    const s = x as Partial<PineScriptStored>;
    if (typeof s.id !== 'string' || typeof s.code !== 'string') return null;
    return {
      id: s.id,
      name: typeof s.name === 'string' && s.name.trim() !== '' ? s.name : 'Без названия',
      code: s.code,
      // Старые записи без поля языка считаем Pine.
      lang: s.lang === 'python' ? 'python' : 'pine',
      createdAt: typeof s.createdAt === 'number' ? s.createdAt : 0,
      updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : 0,
    };
  });
}

function loadActive(): PineActiveEntry[] {
  return load<PineActiveEntry>(ACTIVE_KEY, (x) => {
    if (!x || typeof x !== 'object') return null;
    const a = x as Partial<PineActiveEntry>;
    if (typeof a.scriptId !== 'string') return null;
    return { scriptId: a.scriptId, visible: a.visible !== false };
  });
}

let idCounter = 0;
function newId(): string {
  idCounter += 1;
  return `pine-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export interface PineScriptsApi {
  scripts: PineScriptStored[];
  active: PineActiveEntry[];
  /** Сохраняет скрипт (создание/правка), возвращает его id. */
  saveScript: (id: string | null, name: string, code: string, lang?: PineScriptLang) => string;
  deleteScript: (id: string) => void;
  addToChart: (scriptId: string) => void;
  removeFromChart: (scriptId: string) => void;
  toggleVisible: (scriptId: string) => void;
  isActive: (scriptId: string) => boolean;
}

export function usePineScripts(): PineScriptsApi {
  const [scripts, setScripts] = useState<PineScriptStored[]>(() => loadScripts());
  const [active, setActive] = useState<PineActiveEntry[]>(() => loadActive());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Дебаунс записи в localStorage.
  useEffect(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      save(SCRIPTS_KEY, scripts);
      save(ACTIVE_KEY, active);
    }, 200);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [scripts, active]);

  const saveScript = useCallback(
    (id: string | null, name: string, code: string, lang: PineScriptLang = 'pine'): string => {
      const now = Date.now();
      // id генерируется вне updater: React вызывает updater отложенно.
      const resultId = id ?? newId();
      setScripts((prev) => {
        if (id) {
          return prev.map((s) =>
            s.id === id ? { ...s, name: name.trim() || 'Без названия', code, lang, updatedAt: now } : s,
          );
        }
        return [
          ...prev,
          {
            id: resultId,
            name: name.trim() || 'Без названия',
            code,
            lang,
            createdAt: now,
            updatedAt: now,
          },
        ];
      });
      return resultId;
    },
    [],
  );

  const deleteScript = useCallback((id: string) => {
    setScripts((prev) => prev.filter((s) => s.id !== id));
    setActive((prev) => prev.filter((a) => a.scriptId !== id));
  }, []);

  const addToChart = useCallback((scriptId: string) => {
    setActive((prev) => {
      if (prev.some((a) => a.scriptId === scriptId)) return prev;
      if (prev.length >= MAX_ACTIVE_PINE) return prev;
      return [...prev, { scriptId, visible: true }];
    });
  }, []);

  const removeFromChart = useCallback((scriptId: string) => {
    setActive((prev) => prev.filter((a) => a.scriptId !== scriptId));
  }, []);

  const toggleVisible = useCallback((scriptId: string) => {
    setActive((prev) =>
      prev.map((a) => (a.scriptId === scriptId ? { ...a, visible: !a.visible } : a)),
    );
  }, []);

  const isActive = useCallback((scriptId: string) => active.some((a) => a.scriptId === scriptId), [active]);

  return { scripts, active, saveScript, deleteScript, addToChart, removeFromChart, toggleVisible, isActive };
}
