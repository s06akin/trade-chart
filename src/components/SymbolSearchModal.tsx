// Модальное окно поиска символа: подстрока, популярные пары, клавиатура.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { MarketType, SymbolInfo } from '../lib/types';

const POPULAR = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'TONUSDT',
];
const MAX_RESULTS = 50;

interface SymbolSearchModalProps {
  symbols: SymbolInfo[];
  status: 'loading' | 'ready' | 'error';
  onReload: () => void;
  marketType: MarketType;
  onSelect: (symbol: string) => void;
  onClose: () => void;
}

export function SymbolSearchModal({
  symbols,
  status,
  onReload,
  marketType,
  onSelect,
  onClose,
}: SymbolSearchModalProps) {
  const isFutures = marketType === 'futures';
  const searchLabel = isFutures ? 'Поиск фьючерса' : 'Поиск символа';
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const normalized = query.trim().toUpperCase();

  const rows = useMemo<SymbolInfo[]>(() => {
    if (status !== 'ready') return [];
    if (normalized === '') {
      const popular = POPULAR.map((s) => symbols.find((x) => x.symbol === s)).filter(
        (s): s is SymbolInfo => Boolean(s),
      );
      return popular;
    }
    return symbols.filter((s) => s.symbol.includes(normalized)).slice(0, MAX_RESULTS);
  }, [symbols, normalized, status]);

  useEffect(() => {
    setSelected(0);
  }, [normalized]);

  useEffect(() => {
    const el = listRef.current?.querySelector('.symbol-row.is-selected');
    el?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelected((s) => Math.min(s + 1, rows.length - 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = rows[Math.max(Math.min(selected, rows.length - 1), 0)];
      if (first) onSelect(first.symbol);
      else if (rows.length > 0) onSelect(rows[0].symbol);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal" role="dialog" aria-label={searchLabel} onKeyDown={onKeyDown}>
        <div className="modal-search">
          <Search size={15} className="modal-search-icon" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isFutures ? 'Поиск фьючерса USDⓈ-M…' : 'Поиск символа…'}
            spellCheck={false}
            autoComplete="off"
            aria-label={searchLabel}
          />
        </div>

        <div className="modal-list" ref={listRef}>
          {status === 'loading' && (
            <div className="modal-note">
              Загрузка списка {isFutures ? 'фьючерсов' : 'символов'}…
            </div>
          )}
          {status === 'error' && (
            <div className="modal-note modal-error">
              Не удалось загрузить список символов.
              <button type="button" className="btn-accent modal-retry" onClick={onReload}>
                Повторить
              </button>
            </div>
          )}
          {status === 'ready' && rows.length === 0 && normalized !== '' && (
            <div className="modal-note">Ничего не найдено</div>
          )}
          {status === 'ready' && rows.length === 0 && normalized === '' && (
            <div className="modal-note">Список символов пуст</div>
          )}

          {rows.length > 0 && (
            <>
              <div className="modal-header">{normalized === '' ? 'Популярные' : 'Результаты'}</div>
              {rows.map((s, i) => (
                <button
                  key={s.symbol}
                  type="button"
                  className={`symbol-row${i === selected ? ' is-selected' : ''}`}
                  onMouseEnter={() => setSelected(i)}
                  onClick={() => onSelect(s.symbol)}
                >
                  <span className="symbol-row-name">
                    {s.base}
                    <em>{s.quote}</em>
                  </span>
                  <span className="symbol-row-tick">{s.symbol}</span>
                </button>
              ))}
            </>
          )}
        </div>

        <div className="modal-footer">
          <span>Enter — выбрать</span>
          <span>↑↓ — навигация</span>
          <span>Esc — закрыть</span>
        </div>
      </div>
    </div>
  );
}
