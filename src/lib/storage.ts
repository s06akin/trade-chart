// Хранение настроек пользователя в localStorage (безопасно, без исключений).
// Пространство имён: tradechart. Символы хранятся по рынку (spot/futures).

import type { MarketType } from './types';

const PREFIX = 'tradechart.';
const LEGACY_PREFIX = 'pinechart.';

export function loadString(key: string, fallback: string): string {
  try {
    const value = window.localStorage.getItem(PREFIX + key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

export function saveString(key: string, value: string): void {
  try {
    window.localStorage.setItem(PREFIX + key, value);
  } catch {
    // приватный режим / переполнение — молча игнорируем
  }
}

/** Символ: 5–20 заглавных букв/цифр, иначе fallback. Хранится по рынку. */
export function loadSymbol(fallback: string, market: MarketType = 'spot'): string {
  const raw = loadString(`symbol.${market}`, fallback);
  return /^[A-Z0-9]{5,20}$/.test(raw) ? raw : fallback;
}

export function loadMarket(fallback: MarketType = 'spot'): MarketType {
  const raw = loadString('market', fallback);
  return raw === 'spot' || raw === 'futures' ? raw : fallback;
}

export function saveMarket(market: MarketType): void {
  saveString('market', market);
}

export function loadInterval(valid: string[], fallback: string): string {
  const raw = loadString('interval', fallback);
  return valid.includes(raw) ? raw : fallback;
}

/**
 * Одноразовая миграция старого пространства имён pinechart.* в tradechart.*.
 * Копирует старые ключи в новые ТОЛЬКО если новых ещё нет; старые НЕ удаляет.
 * Вызывается один раз из main.tsx до монтирования React.
 */
export function migrateLegacyStorage(): void {
  try {
    const ls = window.localStorage;
    const copy = (from: string, to: string): void => {
      const value = ls.getItem(from);
      if (value === null) return;
      if (ls.getItem(to) !== null) return; // новые данные важнее старых
      ls.setItem(to, value);
    };

    copy(`${LEGACY_PREFIX}symbol`, `${PREFIX}symbol.spot`);
    copy(`${LEGACY_PREFIX}interval`, `${PREFIX}interval`);
    copy(`${LEGACY_PREFIX}indicators.v1`, `${PREFIX}indicators.v1`);
    copy(`${LEGACY_PREFIX}scripts.v1`, `${PREFIX}scripts.v1`);
    copy(`${LEGACY_PREFIX}pine.active.v1`, `${PREFIX}scripts.active.v1`);

    // Рисунки: pinechart.drawings.v1.<SYMBOL> → tradechart.drawings.v1.spot.<SYMBOL>.
    const legacyDrawingsPrefix = `${LEGACY_PREFIX}drawings.v1.`;
    const legacyKeys: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (key && key.startsWith(legacyDrawingsPrefix)) legacyKeys.push(key);
    }
    for (const key of legacyKeys) {
      const symbolPart = key.slice(legacyDrawingsPrefix.length);
      if (symbolPart !== '') copy(key, `${PREFIX}drawings.v1.spot.${symbolPart}`);
    }
  } catch {
    // localStorage недоступен — миграция некритична, приложение работает и без неё
  }
}
