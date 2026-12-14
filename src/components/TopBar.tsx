// Верхняя панель: логотип, переключатель рынка (Спот/Фьючерсы), кнопка символа
// с бейджем рынка, ценой и 24h %, таймфреймы, справа — «Индикаторы»/«Pine» и статус WS.

import { ChartCandlestick, ChartLine, Code2, Trophy, Wifi, WifiOff } from 'lucide-react';
import type { ConnStatus, MarketType, Ticker24h } from '../lib/types';
import { MARKET_LABELS } from '../lib/types';
import { formatPercent, formatPrice } from '../lib/format';
import { TimeframeBar } from './TimeframeBar';

interface TopBarProps {
  symbol: string;
  price: number | null;
  pricePrecision: number;
  ticker: Ticker24h | null;
  connStatus: ConnStatus;
  interval: string;
  marketType: MarketType;
  onMarketChange: (market: MarketType) => void;
  onIntervalChange: (interval: string) => void;
  autoTimeframe: boolean;
  onToggleAutoTimeframe: () => void;
  onOpenSearch: () => void;
  onOpenTopCoins: () => void;
  onOpenIndicators: () => void;
  onOpenPineEditor: () => void;
}

const CONN_LABELS: Record<ConnStatus, string> = {
  connecting: 'Подключение…',
  online: 'Онлайн',
  reconnecting: 'Переподключение…',
  offline: 'Офлайн',
};

const MARKET_BADGES: Record<MarketType, string> = {
  spot: 'SPOT',
  futures: 'PERP',
};

export function TopBar({
  symbol,
  price,
  pricePrecision,
  ticker,
  connStatus,
  interval,
  marketType,
  onMarketChange,
  onIntervalChange,
  autoTimeframe,
  onToggleAutoTimeframe,
  onOpenSearch,
  onOpenTopCoins,
  onOpenIndicators,
  onOpenPineEditor,
}: TopBarProps) {
  const changePercent = ticker?.priceChangePercent ?? null;
  const changeUp = (changePercent ?? 0) >= 0;
  const displayPrice = price ?? ticker?.lastPrice ?? null;

  return (
    <header className="topbar">
      <div className="brand">
        <ChartCandlestick size={18} className="brand-icon" />
        <span className="brand-name">TradeChart</span>
      </div>

      <div className="market-switch" role="group" aria-label="Тип рынка">
        {(['spot', 'futures'] as MarketType[]).map((m) => (
          <button
            key={m}
            type="button"
            className={`market-btn${marketType === m ? ' is-active' : ''}`}
            aria-pressed={marketType === m}
            aria-label={`Рынок: ${MARKET_LABELS[m].short}`}
            title={m === 'spot' ? 'Binance Спот' : 'Binance USDⓈ-M Фьючерсы'}
            onClick={() => onMarketChange(m)}
          >
            {MARKET_LABELS[m].short}
          </button>
        ))}
      </div>

      <button
        type="button"
        className="symbol-button"
        onClick={onOpenSearch}
        title="Поиск символа (Ctrl+K)"
      >
        <span className="symbol-button-name">{symbol}</span>
        <span className={`symbol-button-badge badge-${marketType}`}>
          {MARKET_BADGES[marketType]}
        </span>
        <span className="symbol-button-price">{displayPrice !== null ? formatPrice(displayPrice, pricePrecision) : '—'}</span>
        {changePercent !== null && (
          <span className={`symbol-button-change ${changeUp ? 'is-up' : 'is-down'}`}>
            {formatPercent(changePercent)}
          </span>
        )}
      </button>

      <TimeframeBar value={interval} onChange={onIntervalChange} auto={autoTimeframe} onToggleAuto={onToggleAutoTimeframe} />

      <div className="topbar-spacer" />

      <button
        type="button"
        className="btn-ghost topbar-topcoins"
        onClick={onOpenTopCoins}
        aria-label="Топ-100 по капитализации"
        title="Топ-100 монет по капитализации"
      >
        <Trophy size={14} />
        <span className="topbar-topcoins-text">Топ-100</span>
      </button>
      <button
        type="button"
        className="btn-ghost topbar-indicators"
        onClick={onOpenIndicators}
        title="Индикаторы"
        aria-label="Индикаторы"
      >
        <ChartLine size={14} />
        <span className="topbar-btn-text">Индикаторы</span>
      </button>
      <button
        type="button"
        className="btn-ghost topbar-pine"
        onClick={onOpenPineEditor}
        aria-label="Редактор скриптов"
        title="Редактор скриптов: Pine и Python"
      >
        <Code2 size={14} /> <span className="topbar-btn-text">Скрипты</span>
      </button>
      <div
        className={`ws-status ws-${connStatus}`}
        title="Статус соединения с Binance WebSocket"
      >
        {connStatus === 'online' ? <Wifi size={13} /> : <WifiOff size={13} />}
        <span>{CONN_LABELS[connStatus]}</span>
      </div>
    </header>
  );
}
