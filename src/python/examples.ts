// Готовые шаблоны Python-скриптов (Pyodide) для редактора.
// Код исполняется векторно: open/high/low/close/volume/time — списки всех баров.

export interface PythonExample {
  name: string;
  description: string;
  kind: 'indicator' | 'strategy';
  code: string;
}

export const PYTHON_EXAMPLES: PythonExample[] = [
  {
    name: 'SMA Кросс',
    description: 'SMA 20/50 на графике + метки пересечений',
    kind: 'indicator',
    code: `indicator("SMA Кросс", overlay=True)

fast = ta.sma(close, 20)
slow = ta.sma(close, 50)

plot(fast, title="SMA 20", color="#f59e0b", linewidth=2)
plot(slow, title="SMA 50", color="#2962ff", linewidth=2)

plotshape(ta.crossover(fast, slow), title="Кросс вверх", style="triangleup", location="belowbar", color="#26a69a", text="BUY")
plotshape(ta.crossunder(fast, slow), title="Кросс вниз", style="triangledown", location="abovebar", color="#ef5350", text="SELL")
`,
  },
  {
    name: 'RSI-панель',
    description: 'RSI 14 в отдельной панели с уровнями 70/30',
    kind: 'indicator',
    code: `indicator("RSI", overlay=False)

r = ta.rsi(close, 14)

plot(r, title="RSI", color="#a855f7", linewidth=2)
hline(70, title="Перекупленность", color="#ef5350", linestyle="dashed")
hline(30, title="Перепроданность", color="#26a69a", linestyle="dashed")
`,
  },
  {
    name: 'Полосы Боллинджера',
    description: 'Basis/верхняя/нижняя через ta.stdev',
    kind: 'indicator',
    code: `indicator("Полосы Боллинджера", overlay=True)

length = 20
mult = 2.0

basis = ta.sma(close, length)
dev = ta.stdev(close, length)

upper = [b + mult * d for b, d in zip(basis, dev)]
lower = [b - mult * d for b, d in zip(basis, dev)]

plot(basis, title="Basis", color="#f59e0b", linewidth=2)
plot(upper, title="Верхняя", color="#2962ff")
plot(lower, title="Нижняя", color="#2962ff")
`,
  },
  {
    name: 'Импульс (numpy)',
    description: 'Скалярное произведение массивов через numpy: momentum + EMA',
    kind: 'indicator',
    code: `import numpy as np

indicator("Импульс (numpy)", overlay=False)

c = np.asarray(close)
mom = np.zeros(n)
mom[1:] = c[1:] - c[:-1]

plot(ta.ema(mom, 10), title="EMA импульса", color="#26a69a", linewidth=2)
hline(0, title="Ноль", color="#787b86")
`,
  },
  {
    name: 'Стратегия: EMA-кросс',
    description: 'Long по EMA 20/50, 100% депозита, комиссия 0.04%',
    kind: 'strategy',
    code: `strategy("EMA Кросс [Python]", overlay=True, initial_capital=10000, default_qty_type="percent_of_equity", default_qty_value=100, commission_type="percent", commission_value=0.04)

fast = ta.ema(close, 20)
slow = ta.ema(close, 50)

long_signal = ta.crossover(fast, slow)
exit_signal = ta.crossunder(fast, slow)

strategy.entry("long", strategy.long, when=long_signal)
strategy.close("long", when=exit_signal)

plot(fast, title="EMA fast", color="#f59e0b", linewidth=2)
plot(slow, title="EMA slow", color="#2962ff", linewidth=2)
plotshape(long_signal, title="Вход в лонг", style="triangleup", location="belowbar", color="#26a69a")
`,
  },
  {
    name: 'Стратегия: RSI разворот',
    description: 'Long RSI<30 → выход >50, Short RSI>70 → выход <50',
    kind: 'strategy',
    code: `strategy("RSI Разворот [Python]", overlay=False, initial_capital=10000, default_qty_type="percent_of_equity", default_qty_value=100, commission_type="percent", commission_value=0.04)

r = ta.rsi(close, 14)

long_entry = ta.crossunder(r, 30)
long_exit = ta.crossover(r, 50)
short_entry = ta.crossover(r, 70)
short_exit = ta.crossunder(r, 50)

strategy.entry("long", strategy.long, when=long_entry)
strategy.close("long", when=long_exit)
strategy.entry("short", strategy.short, when=short_entry)
strategy.close("short", when=short_exit)

plot(r, title="RSI", color="#a855f7", linewidth=2)
hline(70, title="Перекупленность", color="#ef5350", linestyle="dashed")
hline(30, title="Перепроданность", color="#26a69a", linestyle="dashed")
`,
  },
];
