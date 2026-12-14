// Нижний статус-бар: источник данных (рынок), время обновления, подсказки, хоткеи.

import { Search } from 'lucide-react';
import { formatClock } from '../lib/format';
import type { MarketType } from '../lib/types';
import { MARKET_LABELS } from '../lib/types';
import type { MarketData } from '../hooks/useMarketData';

interface StatusBarProps {
  market: MarketData;
  hint: string;
  marketType: MarketType;
  onOpenSearch: () => void;
}

export function StatusBar({ market, hint, marketType, onOpenSearch }: StatusBarProps) {
  return (
    <footer className="statusbar">
      <div className="statusbar-left">
        <span className="status-item">{MARKET_LABELS[marketType].status}</span>
        <span className="status-sep" />
        <span className="status-item">
          Обновлено: {market.lastUpdate ? formatClock(market.lastUpdate) : '—'}
        </span>
      </div>
      <div className="statusbar-right">
        {hint && <span className="status-item status-hint">{hint}</span>}
        <div className="status-keys">
          <button
            type="button"
            className="status-keys-btn"
            onClick={onOpenSearch}
            aria-label="Поиск символа — Q"
            title="Поиск символа — Q"
          >
            <Search size={11} aria-hidden="true" />
          </button>
          <div className="status-keys-pop" role="tooltip">
            <div className="status-keys-title">Горячие клавиши</div>
            <div className="status-key-row">
              <span className="status-key-combo"><kbd>Q</kbd></span>
              <span>Поиск символа</span>
            </div>
            <div className="status-key-row">
              <span className="status-key-combo"><kbd>Ctrl</kbd><kbd>Z</kbd></span>
              <span>Отменить</span>
            </div>
            <div className="status-key-row">
              <span className="status-key-combo"><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>Z</kbd></span>
              <span>Повторить (Ctrl+Y)</span>
            </div>
            <div className="status-key-row">
              <span className="status-key-combo"><kbd>Del</kbd></span>
              <span>Удалить рисунок</span>
            </div>
            <div className="status-key-row">
              <span className="status-key-combo"><kbd>Esc</kbd></span>
              <span>Отмена / снять выделение</span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
