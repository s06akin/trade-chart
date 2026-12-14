// Корневой компонент: символ/ТФ/инструмент, рисовалки, индикаторы, хоткеи, layout.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { TopBar } from './components/TopBar';
import { SymbolSearchModal } from './components/SymbolSearchModal';
import { TopCoinsModal } from './components/TopCoinsModal';
import { ChartView } from './components/ChartView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToolRail } from './components/ToolRail';
import { StatusBar } from './components/StatusBar';
import { useMarketData } from './hooks/useMarketData';
import { useSymbols } from './hooks/useSymbols';
import { useDrawings } from './drawings/useDrawings';
import type { DrawingKind, DrawingPoint, DrawingTool } from './drawings/types';
import { isDrawingTool } from './drawings/types';
import { useIndicators } from './indicators/useIndicators';
import { IndicatorLibraryModal } from './indicators/IndicatorLibraryModal';
import { IndicatorSettingsModal } from './indicators/IndicatorSettingsModal';
import { usePineScripts } from './pine/usePineScripts';
import type { PineScriptLang } from './pine/usePineScripts';
import { PineEditorModal } from './components/PineEditorModal';
import { StrategyStatsModal } from './components/StrategyStatsModal';
import type { PineValuesMap } from './components/PineLegend';
import type { StrategyResult } from './pine/backtest';
import { loadInterval, loadMarket, loadSymbol, loadString, saveMarket, saveString } from './lib/storage';
import { ALL_INTERVALS, AUTO_INTERVALS, isKnownInterval, stepAutoInterval } from './lib/types';
import type { MarketType } from './lib/types';
import { prefetchTimeframes } from './lib/candleCache';

const DEFAULT_SYMBOL = 'BTCUSDT';
const DEFAULT_INTERVAL = '1h';
const VALID_INTERVALS = ALL_INTERVALS.map((i) => i.value);

/** Быстрое определение типа скрипта для легенды (точный вердикт — в компиляторе/рантайме).
    Python: strategy( в начале строки; Pine — как раньше. */
function detectScriptKind(code: string, lang: PineScriptLang): 'indicator' | 'strategy' {
  const re = /(^|\n)\s*strategy\s*\(/;
  if (lang === 'python') return re.test(code) ? 'strategy' : 'indicator';
  return re.test(code) ? 'strategy' : 'indicator';
}

export default function App() {
  // Рынок хранит последний сохранённый символ: tradechart.symbol.spot / .futures.
  const [marketType, setMarketType] = useState<MarketType>(() => loadMarket());
  const [symbol, setSymbol] = useState(() => loadSymbol(DEFAULT_SYMBOL, marketType));
  const [interval, setIntervalState] = useState(() => loadInterval(VALID_INTERVALS, DEFAULT_INTERVAL));
  const [tool, setTool] = useState<DrawingTool>('cursor');
  const [searchOpen, setSearchOpen] = useState(false);
  const [topCoinsOpen, setTopCoinsOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const [pineOpen, setPineOpen] = useState(false);
  const [strategyResults, setStrategyResults] = useState<Record<string, StrategyResult>>({});
  const [statsId, setStatsId] = useState<string | null>(null);

  const symbolsState = useSymbols(marketType);
  const market = useMarketData(symbol, interval, marketType);
  const drawings = useDrawings(symbol, marketType);
  const indicators = useIndicators();
  const pine = usePineScripts();
  const [indicatorValues, setIndicatorValues] = useState<Record<string, Record<string, number>>>({});
  const [pineValues, setPineValues] = useState<PineValuesMap>({});

  // Активные Pine-скрипты, разрешённые по библиотеке (код/имя берутся из неё).
  const pineScripts = useMemo(
    () =>
      pine.active.flatMap((a) => {
        const s = pine.scripts.find((x) => x.id === a.scriptId);
        return s
          ? [
              {
                id: s.id,
                name: s.name,
                code: s.code,
                lang: s.lang,
                visible: a.visible,
                kind: detectScriptKind(s.code, s.lang),
              },
            ]
          : [];
      }),
    [pine.scripts, pine.active],
  );

  const changeSymbol = useCallback(
    (next: string) => {
      setSymbol(next);
      // Символ хранится по рынку: tradechart.symbol.spot / tradechart.symbol.futures.
      saveString(`symbol.${marketType}`, next);
    },
    [marketType],
  );

  /** Смена рынка: подставляем сохранённый символ этого рынка (по умолчанию BTCUSDT). */
  const changeMarket = useCallback((next: MarketType) => {
    setMarketType(next);
    saveMarket(next);
    setSymbol(loadSymbol(DEFAULT_SYMBOL, next));
  }, []);

  /**
   * Атомарная смена рынка+символа (выбор монеты из «Топ-100»): changeMarket
   * подставил бы сохранённый символ рынка, поэтому ставим оба значения напрямую
   * и сохраняем символ уже под новым рынком.
   */
  const handleTopCoinSelect = useCallback((nextSymbol: string, nextMarket: MarketType) => {
    setTopCoinsOpen(false);
    setMarketType(nextMarket);
    saveMarket(nextMarket);
    setSymbol(nextSymbol);
    saveString(`symbol.${nextMarket}`, nextSymbol);
  }, []);

  const changeInterval = useCallback((next: string) => {
    if (!isKnownInterval(next)) return;
    setIntervalState(next);
    saveString('interval', next);
  }, []);

  const [autoTf, setAutoTf] = useState(() => loadString('autoTf', '0') === '1');

  const toggleAutoTf = useCallback(() => {
    setAutoTf((prev) => {
      const next = !prev;
      saveString('autoTf', next ? '1' : '0');
      return next;
    });
  }, []);

  /** Шаг авто-ТФ с колеса: меняем интервал и сохраняем его как обычный. */
  const stepAutoTf = useCallback((dir: 1 | -1) => {
    setIntervalState((prev) => {
      const next = stepAutoInterval(prev, dir);
      if (next === prev) return prev;
      saveString('interval', next);
      return next;
    });
  }, []);

  // Авто-ТФ: заранее тянем все шесть ТФ, чтобы колесо переключало мгновенно.
  useEffect(() => {
    if (!autoTf) return;
    const ac = new AbortController();
    void prefetchTimeframes(
      marketType,
      symbol,
      AUTO_INTERVALS.map((i) => i.value),
      ac.signal,
    );
    return () => ac.abort();
  }, [autoTf, marketType, symbol]);

  const handleDrawingCreate = useCallback(
    (kind: DrawingKind, points: DrawingPoint[], text?: string) => {
      drawings.add(drawings.makeDrawing(kind, points, text));
      setTool('cursor');
    },
    [drawings],
  );

  // Ctrl+K — поиск, Ctrl+Z/Ctrl+Y — undo/redo, Delete — удалить выбранное, Esc — отмена.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((open) => !open);
        return;
      }
      if (typing) return;

      // Любая модалка открыта — глобальные хоткеи рисовалок не работают.
      const modalOpen =
        searchOpen || topCoinsOpen || libraryOpen || pineOpen || settingsId !== null || statsId !== null;
      if (modalOpen) return;

      // Q (и на русской раскладке — code 'KeyQ') открывает поиск символа.
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.code === 'KeyQ' || e.key.toLowerCase() === 'q')
      ) {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }

      const z = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && z === 'z' && !e.shiftKey) {
        e.preventDefault();
        drawings.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && ((z === 'z' && e.shiftKey) || z === 'y')) {
        e.preventDefault();
        drawings.redo();
        return;
      }
      if (e.key === 'Escape') {
        if (isDrawingTool(tool)) setTool('cursor');
        else drawings.setSelectedId(null);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && drawings.selectedId) {
        e.preventDefault();
        drawings.remove(drawings.selectedId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    drawings,
    tool,
    searchOpen,
    topCoinsOpen,
    libraryOpen,
    pineOpen,
    settingsId,
    statsId,
  ]);

  // Подсказка статус-бара по инструменту/выделению.
  const hint = useMemo(() => {
    if (isDrawingTool(tool)) {
      if (tool === 'hline') return 'Клик — поставить линию по цене · Esc — отмена';
      if (tool === 'text') return 'Клик — поставить текст, Enter — сохранить · Esc — отмена';
      if (tool === 'fibext' || tool === 'channel') return 'Клик — точка A, затем B и C · Esc — отмена';
      if (tool === 'ruler') return 'Клик — начало и конец измерения · Esc — отмена';
      return 'Клик — начало, второй клик — конец · Esc — отмена';
    }
    if (tool === 'eraser') return 'Клик по рисунку — удалить · Esc — выйти из ластика';
    if (drawings.selectedId) return 'Тяните маркеры/тело · Delete — удалить · Esc — снять выделение';
    return '';
  }, [tool, drawings.selectedId]);

  const symbolInfo = symbolsState.bySymbol.get(symbol) ?? null;
  const pricePrecision = symbolInfo?.pricePrecision ?? 2;
  const minMove = symbolInfo?.tickSize ?? 0.01;
  const livePrice = market.lastCandle?.close ?? null;

  const settingsInstance = settingsId
    ? indicators.instances.find((i) => i.id === settingsId) ?? null
    : null;

  return (
    <div className="app">
      <TopBar
        symbol={symbol}
        price={livePrice}
        pricePrecision={pricePrecision}
        ticker={market.ticker}
        connStatus={market.connStatus}
        interval={interval}
        marketType={marketType}
        onMarketChange={changeMarket}
        onIntervalChange={changeInterval}
        autoTimeframe={autoTf}
        onToggleAutoTimeframe={toggleAutoTf}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenTopCoins={() => setTopCoinsOpen(true)}
        onOpenIndicators={() => setLibraryOpen(true)}
        onOpenPineEditor={() => setPineOpen(true)}
      />

      <div className="app-main">
        <ToolRail
          tool={tool}
          onToolChange={setTool}
          canUndo={drawings.canUndo}
          canRedo={drawings.canRedo}
          onUndo={drawings.undo}
          onRedo={drawings.redo}
          onClearAll={drawings.clearAll}
          drawingsCount={drawings.drawings.length}
        />
        <div className="chart-area">
          <ErrorBoundary>
            <ChartView
              market={market}
              symbol={symbol}
              interval={interval}
              marketType={marketType}
              pricePrecision={pricePrecision}
              minMove={minMove}
              autoTimeframe={autoTf}
              onAutoTimeframeStep={stepAutoTf}
              tool={tool}
              drawings={drawings}
              indicators={indicators}
              indicatorValues={indicatorValues}
              onIndicatorValues={setIndicatorValues}
              pineScripts={pineScripts}
              pineValues={pineValues}
              onPineValues={setPineValues}
              onStrategyResults={setStrategyResults}
              onTogglePineVisible={pine.toggleVisible}
              onRemovePine={pine.removeFromChart}
              onOpenPineEditor={() => setPineOpen(true)}
              onOpenPineStats={setStatsId}
              onOpenIndicatorSettings={(id) => setSettingsId(id)}
              onDrawingCreate={handleDrawingCreate}
            />
          </ErrorBoundary>
        </div>
      </div>

      <StatusBar
        market={market}
        hint={hint}
        marketType={marketType}
        onOpenSearch={() => setSearchOpen(true)}
      />

      {searchOpen && (
        <SymbolSearchModal
          symbols={symbolsState.symbols}
          status={symbolsState.status}
          onReload={symbolsState.reload}
          marketType={marketType}
          onSelect={(s) => {
            changeSymbol(s);
            setSearchOpen(false);
          }}
          onClose={() => setSearchOpen(false)}
        />
      )}

      {topCoinsOpen && (
        <TopCoinsModal
          marketType={marketType}
          onSelect={handleTopCoinSelect}
          onClose={() => setTopCoinsOpen(false)}
        />
      )}

      {libraryOpen && (
        <IndicatorLibraryModal
          instances={indicators.instances}
          onAdd={(type) => indicators.add(type)}
          onClose={() => setLibraryOpen(false)}
        />
      )}

      {settingsInstance && (
        <IndicatorSettingsModal
          key={settingsInstance.id}
          instance={settingsInstance}
          onApply={(id, params) => indicators.updateParams(id, params)}
          onRemove={(id) => indicators.remove(id)}
          onClose={() => setSettingsId(null)}
        />
      )}

      {pineOpen && (
        <PineEditorModal
          api={pine}
          onOpenStats={(scriptId) => setStatsId(scriptId)}
          onClose={() => setPineOpen(false)}
        />
      )}

      {statsId && (
        <StrategyStatsModal
          name={pine.scripts.find((s) => s.id === statsId)?.name ?? 'Стратегия'}
          result={strategyResults[statsId] ?? null}
          onClose={() => setStatsId(null)}
        />
      )}
    </div>
  );
}
