// Готовые шаблоны Pine-скриптов для редактора.

export interface PineExample {
  name: string;
  description: string;
  kind: 'indicator' | 'strategy';
  code: string;
}

export const PINE_EXAMPLES: PineExample[] = [
  {
    name: 'EMA-кросс',
    description: 'EMA 20/50 на графике + метки пересечений',
    kind: 'indicator',
    code: `//@version=5
indicator("EMA Кросс", overlay=true)

fast = input.int(20, title="Быстрая EMA", minval=1)
slow = input.int(50, title="Медленная EMA", minval=1)

emaFast = ta.ema(close, fast)
emaSlow = ta.ema(close, slow)

plot(emaFast, title="EMA fast", color=color.orange, linewidth=2)
plot(emaSlow, title="EMA slow", color=color.blue, linewidth=2)

plotshape(ta.crossover(emaFast, emaSlow), title="Кросс вверх", style=shape.triangleup, location=location.belowbar, color=color.green, text="BUY")
plotshape(ta.crossunder(emaFast, emaSlow), title="Кросс вниз", style=shape.triangledown, location=location.abovebar, color=color.red, text="SELL")
`,
  },
  {
    name: 'RSI-панель',
    description: 'RSI 14 в отдельной панели с уровнями 70/30',
    kind: 'indicator',
    code: `//@version=5
indicator("RSI", overlay=false)

r = ta.rsi(close, 14)

plot(r, title="RSI", color=#a855f7, linewidth=2)
hline(70, title="Перекупленность", color=#ef5350, linestyle=hline.style_dashed)
hline(30, title="Перепроданность", color=#26a69a, linestyle=hline.style_dashed)
`,
  },
  {
    name: 'Полосы Боллинджера',
    description: 'Basis/верхняя/нижняя на графике',
    kind: 'indicator',
    code: `//@version=5
indicator("Полосы Боллинджера", overlay=true)

length = input.int(20, title="Период", minval=2)
mult = input.float(2.0, title="Множитель", minval=0.1)

basis = ta.sma(close, length)
dev = mult * ta.stdev(close, length)

plot(basis, title="Basis", color=#f59e0b, linewidth=2)
plot(basis + dev, title="Верхняя", color=#2962ff)
plot(basis - dev, title="Нижняя", color=#2962ff)
`,
  },
  {
    name: 'Моментум',
    description: 'Momentum 10 гистограммой в отдельной панели',
    kind: 'indicator',
    code: `//@version=5
indicator("Моментум", overlay=false)

mom = ta.mom(close, 10)

plot(mom, title="Моментум", style=plot.style_histogram, color=mom >= 0 ? #26a69a : #ef5350)
hline(0, title="Ноль", color=#787b86)
`,
  },
  {
    name: 'Стратегия: EMA-кросс',
    description: 'Long по EMA 20/50, 100% депозита, комиссия 0.04%',
    kind: 'strategy',
    code: `//@version=5
strategy("EMA Кросс [Стратегия]", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=100, commission_value=0.04)

emaFast = ta.ema(close, 20)
emaSlow = ta.ema(close, 50)

longSignal = ta.crossover(emaFast, emaSlow)
closeSignal = ta.crossunder(emaFast, emaSlow)

strategy.entry("long", strategy.long, when=longSignal)
strategy.close("long", when=closeSignal)

plot(emaFast, title="EMA fast", color=color.orange, linewidth=2)
plot(emaSlow, title="EMA slow", color=color.blue, linewidth=2)
plotshape(longSignal, title="Вход в лонг", style=shape.triangleup, location=location.belowbar, color=color.green)
`,
  },
  {
    name: 'Стратегия: RSI разворот',
    description: 'Long RSI<30 → выход >50, Short RSI>70 → выход <50',
    kind: 'strategy',
    code: `//@version=5
strategy("RSI Разворот [Стратегия]", overlay=false, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=100, commission_value=0.04)

r = ta.rsi(close, 14)

longEntry = ta.crossunder(r, 30)
longExit = ta.crossover(r, 50)
shortEntry = ta.crossover(r, 70)
shortExit = ta.crossunder(r, 50)

strategy.entry("long", strategy.long, when=longEntry)
strategy.close("long", when=longExit)
strategy.entry("short", strategy.short, when=shortEntry)
strategy.close("short", when=shortExit)

plot(r, title="RSI", color=#a855f7, linewidth=2)
hline(70, title="Перекупленность", color=#ef5350, linestyle=hline.style_dashed)
hline(30, title="Перепроданность", color=#26a69a, linestyle=hline.style_dashed)
`,
  },
];
