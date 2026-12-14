// Бэктест стратегий: сигналы интерпретатора → сделки, equity curve, метрики.
// Семантика исполнения: сигнал на закрытии бара i исполняется на open бара i+1
// (без lookahead); защитные stop/limit проверяются по high/low последующих
// баров; при срабатывании обоих в одном баре первым считается стоп (худший случай).

import type { Candle } from '../lib/types';
import type {
  PineTrade,
  StrategyBacktest,
  StrategyEvent,
  StrategyExitReason,
  StrategyMetrics,
  StrategySettings,
} from './types';

/** Результат стратегии для UI (легенда/модалка статистики). */
export interface StrategyResult {
  ok: boolean;
  error: string | null;
  settings: StrategySettings | null;
  trades: PineTrade[];
  equity: Array<{ time: number; value: number }>;
  metrics: StrategyMetrics | null;
}

interface OpenPosition {
  side: 1 | -1; // 1 = long, -1 = short
  qty: number;
  entryPrice: number;
  entryIndex: number;
  entryTime: number;
  entryId: string;
  commission: number; // комиссия входа (входит в PnL сделки)
}

/** Запускает бэктест по событиям стратегии. Не бросает. */
export function runBacktest(
  events: StrategyEvent[],
  candles: Candle[],
  settings: StrategySettings,
): StrategyBacktest {
  const initial = settings.initialCapital;
  const trades: PineTrade[] = [];
  const equity: Array<{ time: number; value: number }> = [];

  // Holder-объекты вместо let: сужение типов не ломается после вызова замыканий.
  const st: { pos: OpenPosition | null; exit: { stop: number | null; limit: number | null } | null } = {
    pos: null,
    exit: null,
  };
  let cash = initial;
  let openAtEnd = false;

  // Комиссия: percent — от нотионала ордера; fixed — валюта за ордер.
  const commissionFor = (notional: number): number =>
    settings.commissionType === 'percent' ? (notional * settings.commissionValue) / 100 : settings.commissionValue;

  // Slippage против цены исполнения: покупаем дороже, продаём дешевле.
  const slip = (price: number, buying: boolean): number =>
    buying ? price + settings.slippage : price - settings.slippage;

  const openPosition = (side: 1 | -1, qty: number, rawPrice: number, index: number, time: number, id: string): void => {
    if (!(qty > 0) || !Number.isFinite(qty) || !Number.isFinite(rawPrice) || rawPrice <= 0) return;
    const fill = slip(rawPrice, side === 1);
    const notional = qty * fill;
    const comm = commissionFor(notional);
    cash -= side * qty * fill;
    cash -= comm;
    st.pos = { side, qty, entryPrice: fill, entryIndex: index, entryTime: time, entryId: id, commission: comm };
  };

  const closePosition = (rawPrice: number, index: number, time: number, reason: StrategyExitReason): void => {
    const pos = st.pos;
    if (!pos) return;
    // Закрытие лонга — продажа (slip против нас), закрытие шорта — выкуп.
    const fill = slip(rawPrice, pos.side === -1);
    const notional = pos.qty * fill;
    const comm = commissionFor(notional);
    cash += pos.side * pos.qty * fill;
    cash -= comm;
    const gross = pos.side * pos.qty * (fill - pos.entryPrice);
    const totalComm = pos.commission + comm;
    const pnl = gross - totalComm;
    const entryNotional = pos.qty * pos.entryPrice;
    trades.push({
      side: pos.side === 1 ? 'long' : 'short',
      entryTime: pos.entryTime,
      entryPrice: pos.entryPrice,
      exitTime: time,
      exitPrice: fill,
      qty: pos.qty,
      pnl,
      pnlPct: entryNotional !== 0 ? (pnl / entryNotional) * 100 : 0,
      commission: totalComm,
      barsHeld: index - pos.entryIndex,
      reason,
    });
    st.pos = null;
  };

  const currentQty = (rawPrice: number): number => {
    if (settings.qtyType === 'fixed') return settings.qtyValue;
    // percent_of_equity — от текущего cash (позиций на момент входа нет).
    return (cash * settings.qtyValue) / 100 / rawPrice;
  };

  // События группируем по барам — интерпретатор выдаёт их уже в порядке баров.
  const byBar = new Map<number, StrategyEvent[]>();
  for (const ev of events) {
    if (ev.barIndex < 0 || ev.barIndex >= candles.length) continue;
    const list = byBar.get(ev.barIndex);
    if (list) list.push(ev);
    else byBar.set(ev.barIndex, [ev]);
  }

  let peak = initial;
  let maxDD = 0;
  let maxDDPct = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];

    // 1) Сигналы прошлого бара исполняются на открытии этого бара.
    const pending = byBar.get(i - 1);
    if (pending) {
      for (const ev of pending) {
        if (ev.kind === 'exit') {
          // Защитный ордер активен для открытой позиции с подходящим entry id.
          if (st.pos && (ev.fromEntry === null || ev.fromEntry === st.pos.entryId)) {
            st.exit = { stop: ev.stop, limit: ev.limit };
          }
          continue;
        }
        if (ev.kind === 'close_all') {
          if (st.pos) {
            closePosition(c.open, i, c.time, 'close_all');
            st.exit = null;
          }
          continue;
        }
        if (ev.kind === 'close') {
          if (st.pos && st.pos.entryId === ev.id) {
            closePosition(c.open, i, c.time, 'signal');
            st.exit = null;
          }
          continue;
        }
        // entry
        if (ev.direction === null) continue;
        const side: 1 | -1 = ev.direction === 'long' ? 1 : -1;
        if (st.pos) {
          if (st.pos.side === side) continue; // pyramiding=0: повторный вход игнорируется
          closePosition(c.open, i, c.time, 'reverse'); // встречный вход — реверс
          st.exit = null;
        }
        const qty = ev.qty ?? currentQty(c.open);
        openPosition(side, qty, c.open, i, c.time, ev.id);
      }
    }

    // 2) Защитные ордера по high/low текущего бара (стоп первым — худший случай).
    if (st.pos && st.exit && st.exit.stop !== null) {
      const pos = st.pos;
      const hit = pos.side === 1 ? c.low <= st.exit.stop : c.high >= st.exit.stop;
      if (hit) {
        // Гэп через стоп — исполнение по невыгодной цене открытия бара.
        const fill = pos.side === 1 ? Math.min(c.open, st.exit.stop) : Math.max(c.open, st.exit.stop);
        closePosition(fill, i, c.time, 'stop');
        st.exit = null;
      }
    }
    if (st.pos && st.exit && st.exit.limit !== null) {
      const pos = st.pos;
      const hit = pos.side === 1 ? c.high >= st.exit.limit : c.low <= st.exit.limit;
      if (hit) {
        const fill = pos.side === 1 ? Math.max(c.open, st.exit.limit) : Math.min(c.open, st.exit.limit);
        closePosition(fill, i, c.time, 'limit');
        st.exit = null;
      }
    }

    // 3) Сигналы текущего бара исполнятся на следующей итерации (i+1, по open).

    // 4) Equity mark-to-market по закрытию бара.
    const eqValue = cash + (st.pos ? st.pos.side * st.pos.qty * c.close : 0);
    equity.push({ time: c.time, value: eqValue });
    if (eqValue > peak) peak = eqValue;
    if (peak > 0) {
      const dd = peak - eqValue;
      if (dd > maxDD) {
        maxDD = dd;
        maxDDPct = (dd / peak) * 100;
      }
    }
  }

  // Открытая позиция на последнем баре — принудительное закрытие по close.
  if (st.pos) {
    const last = candles[candles.length - 1];
    closePosition(last.close, candles.length - 1, last.time, 'end');
    openAtEnd = true;
    equity[equity.length - 1] = { time: last.time, value: cash };
  }

  // ------------------------------------------------------------- Метрики
  let grossProfit = 0;
  let grossLoss = 0;
  let winning = 0;
  let losing = 0;
  let longTrades = 0;
  let shortTrades = 0;
  let largestWin = 0;
  let largestLoss = 0;
  let commissionTotal = 0;
  for (const t of trades) {
    commissionTotal += t.commission;
    if (t.side === 'long') longTrades++;
    else shortTrades++;
    if (t.pnl >= 0) {
      winning++;
      grossProfit += t.pnl;
      largestWin = Math.max(largestWin, t.pnl);
    } else {
      losing++;
      grossLoss += -t.pnl;
      largestLoss = Math.max(largestLoss, -t.pnl);
    }
  }
  const netProfit = cash - initial;
  const metrics: StrategyMetrics = {
    netProfit,
    netProfitPct: initial !== 0 ? (netProfit / initial) * 100 : 0,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
    winRate: trades.length > 0 ? (winning / trades.length) * 100 : 0,
    totalTrades: trades.length,
    winningTrades: winning,
    losingTrades: losing,
    longTrades,
    shortTrades,
    avgWin: winning > 0 ? grossProfit / winning : 0,
    avgLoss: losing > 0 ? grossLoss / losing : 0,
    largestWin,
    largestLoss,
    maxDrawdown: maxDD,
    maxDrawdownPct: maxDDPct,
    commissionTotal,
    initialCapital: initial,
    finalEquity: cash,
    firstBarTime: candles.length > 0 ? candles[0].time : 0,
    lastBarTime: candles.length > 0 ? candles[candles.length - 1].time : 0,
    openAtEnd,
  };

  return { settings, trades, equity, metrics };
}
