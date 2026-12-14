// Модалка редактора скриптов (Pine и Python): список скриптов + шаблоны слева,
// имя/код/ошибки справа. Табы языка, живая проверка синтаксиса, сохранение,
// «Добавить на график». Esc закрывает.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, FilePlus2, Trash2, X } from 'lucide-react';
import type { PineError } from '../pine/types';
import { compilePine } from '../pine/runtime';
import { PINE_EXAMPLES } from '../pine/examples';
import { PYTHON_EXAMPLES } from '../python/examples';
import {
  checkPythonSyntax,
  ensurePythonFor,
  getPythonStatus,
  type PythonStatus,
} from '../python/runtime';
import { MAX_ACTIVE_PINE, type PineScriptLang, type PineScriptsApi } from '../pine/usePineScripts';

interface PineEditorModalProps {
  api: PineScriptsApi;
  onOpenStats: (scriptId: string) => void;
  onClose: () => void;
}

interface Draft {
  id: string | null;
  name: string;
  code: string;
  lang: PineScriptLang;
}

/** Стартовый код нового Pine-индикатора — рабочий RSI-стаб (не placeholder). */
const STARTER_CODE = `//@version=5
indicator("Мой индикатор", overlay=false)

r = ta.rsi(close, 14)

plot(r, title="RSI", color=#a855f7, linewidth=2)
hline(70, title="Перекупленность", color=#ef5350, linestyle=hline.style_dashed)
hline(30, title="Перепроданность", color=#26a69a, linestyle=hline.style_dashed)
`;

/** Стартовый код новой Pine-стратегии. */
const STARTER_STRATEGY_CODE = `//@version=5
strategy("Моя стратегия", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=100, commission_value=0.04)

sma = ta.sma(close, 20)
longSignal = ta.crossover(close, sma)
exitSignal = ta.crossunder(close, sma)

strategy.entry("long", strategy.long, when=longSignal)
strategy.close("long", when=exitSignal)

plot(sma, title="SMA 20", color=#f59e0b, linewidth=2)
`;

/** Стартовый код нового Python-индикатора — RSI-панель. */
const STARTER_PYTHON_CODE = `indicator("Мой индикатор", overlay=False)

r = ta.rsi(close, 14)

plot(r, title="RSI", color="#a855f7", linewidth=2)
hline(70, title="Перекупленность", color="#ef5350", linestyle="dashed")
hline(30, title="Перепроданность", color="#26a69a", linestyle="dashed")
`;

/** Стартовый код новой Python-стратегии — EMA-кросс. */
const STARTER_PYTHON_STRATEGY_CODE = `strategy("Моя стратегия", overlay=True, initial_capital=10000, default_qty_type="percent_of_equity", default_qty_value=100, commission_type="percent", commission_value=0.04)

fast = ta.ema(close, 20)
slow = ta.ema(close, 50)

long_signal = ta.crossover(fast, slow)
exit_signal = ta.crossunder(fast, slow)

strategy.entry("long", strategy.long, when=long_signal)
strategy.close("long", when=exit_signal)

plot(fast, title="EMA fast", color="#f59e0b", linewidth=2)
plot(slow, title="EMA slow", color="#2962ff", linewidth=2)
`;

const EMPTY_DRAFT: Draft = { id: null, name: 'Мой индикатор', code: STARTER_CODE, lang: 'pine' };
const EMPTY_STRATEGY_DRAFT: Draft = {
  id: null,
  name: 'Моя стратегия',
  code: STARTER_STRATEGY_CODE,
  lang: 'pine',
};
const EMPTY_PYTHON_DRAFT: Draft = { id: null, name: 'Мой индикатор', code: STARTER_PYTHON_CODE, lang: 'python' };
const EMPTY_PYTHON_STRATEGY_DRAFT: Draft = {
  id: null,
  name: 'Моя стратегия',
  code: STARTER_PYTHON_STRATEGY_CODE,
  lang: 'python',
};

/** Стартовый код того же типа (индикатор/стратегия) на заданном языке. */
function starterFor(kind: 'indicator' | 'strategy', lang: PineScriptLang): Draft {
  if (lang === 'python') return kind === 'strategy' ? { ...EMPTY_PYTHON_STRATEGY_DRAFT } : { ...EMPTY_PYTHON_DRAFT };
  return kind === 'strategy' ? { ...EMPTY_STRATEGY_DRAFT } : { ...EMPTY_DRAFT };
}

/** Быстрое определение типа скрипта для бейджа (точный вердикт — в компиляторе/рантайме). */
function detectKind(code: string, lang: PineScriptLang): 'indicator' | 'strategy' {
  const re = /(^|\n)\s*strategy\s*\(/;
  if (lang === 'python') return re.test(code) ? 'strategy' : 'indicator';
  return re.test(code) ? 'strategy' : 'indicator';
}

export function PineEditorModal({ api, onOpenStats, onClose }: PineEditorModalProps) {
  const [draft, setDraft] = useState<Draft>(() => {
    const first = api.scripts[0];
    return first
      ? { id: first.id, name: first.name, code: first.code, lang: first.lang }
      : { ...EMPTY_DRAFT };
  });
  const [error, setError] = useState<PineError | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pyStatus, setPyStatus] = useState<PythonStatus>(getPythonStatus());
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  // Статус Pyodide опрашивается, пока открыт редактор: когда Python станет
  // готов, включится живая проверка синтаксиса Python.
  useEffect(() => {
    const t = setInterval(() => setPyStatus(getPythonStatus()), 500);
    return () => clearInterval(t);
  }, []);

  // Живая проверка синтаксиса (с дебаунсом 400 мс). Стартовый код валиден.
  // Python: проверяем только когда Pyodide готов; пока не загружен — ошибки нет.
  useEffect(() => {
    if (draft.code.trim() === '') {
      setError(null);
      return;
    }
    if (draft.lang === 'python') {
      if (pyStatus !== 'ready') {
        setError(null);
        return;
      }
      const t = setTimeout(() => {
        setError(checkPythonSyntax(draft.code));
      }, 400);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => {
      const res = compilePine(draft.code);
      setError(res.ok ? null : res.error);
    }, 400);
    return () => clearTimeout(t);
  }, [draft.code, draft.lang, pyStatus]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const lineCount = useMemo(() => draft.code.split('\n').length, [draft.code]);

  const select = useCallback((d: Draft) => {
    setDraft(d);
    setError(null);
    setStatus(null);
  }, []);

  /** Таб языка: новый черновик получает стартовый код того же типа на новом
      языке; сохранённый — только метку языка (до сохранения). */
  const switchLang = useCallback(
    (lang: PineScriptLang) => {
      setDraft((d) => {
        if (d.lang === lang) return d;
        if (d.id === null) {
          const kind = detectKind(d.code, d.lang);
          const starter = starterFor(kind, lang);
          setStatus(null);
          setError(null);
          return starter;
        }
        setStatus('Язык изменён — сохраните скрипт');
        setError(null);
        return { ...d, lang };
      });
    },
    [],
  );

  const handleSave = useCallback((): void => {
    const id = api.saveScript(draft.id, draft.name, draft.code, draft.lang);
    setDraft((d) => ({ ...d, id }));
    setStatus('Сохранено');
  }, [api, draft]);

  const handleAddToChart = useCallback((): void => {
    if (draft.code.trim() === '') {
      setError({ line: 0, message: 'Код пустой' });
      return;
    }
    if (draft.id && api.isActive(draft.id)) {
      setStatus('Скрипт уже на графике');
      return;
    }
    if (api.active.length >= MAX_ACTIVE_PINE) {
      setStatus(`Максимум ${MAX_ACTIVE_PINE} скриптов на графике`);
      return;
    }
    if (draft.lang === 'python') {
      // Пока Pyodide готов — предварительная проверка синтаксиса; ошибки
      // исполнения покажет легенда на графике после запуска.
      if (getPythonStatus() === 'ready') {
        const syn = checkPythonSyntax(draft.code);
        if (syn) {
          setError(syn);
          setStatus(null);
          return;
        }
      }
      const id = api.saveScript(draft.id, draft.name, draft.code, draft.lang);
      api.addToChart(id);
      setDraft((d) => ({ ...d, id }));
      // Ленивая загрузка Pyodide (и numpy по требованию) — статус покажет легенда.
      void ensurePythonFor(draft.code);
      setStatus('Добавлено на график — Python загружается (нужен интернет)');
      return;
    }
    const res = compilePine(draft.code);
    if (!res.ok) {
      setError(res.error);
      setStatus(null);
      return;
    }
    const id = api.saveScript(draft.id, draft.name, draft.code, draft.lang);
    api.addToChart(id);
    setDraft((d) => ({ ...d, id }));
    setStatus(res.kind === 'strategy' ? 'Стратегия добавлена — открываю статистику' : 'Добавлено на график');
    if (res.kind === 'strategy') onOpenStats(id);
  }, [api, draft, onOpenStats]);

  const handleDelete = useCallback((): void => {
    if (draft.id) api.deleteScript(draft.id);
    select({ ...EMPTY_DRAFT });
  }, [api, draft.id, select]);

  const syncGutter = useCallback((): void => {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  }, []);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal modal-pine"
        role="dialog"
        aria-label="Редактор скриптов"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div className="modal-search pine-modal-head">
          <span className="pine-modal-title">Редактор скриптов</span>
          <span className="pine-modal-note">Pine Script v5 · Python (Pyodide) · индикаторы и стратегии</span>
          <button type="button" className="ind-action" onClick={onClose} aria-label="Закрыть" title="Закрыть (Esc)">
            <X size={15} />
          </button>
        </div>

        <div className="pine-body">
          <aside className="pine-sidebar">
            <div className="pine-new-group">
              <button
                type="button"
                className="btn-ghost pine-new-btn"
                onClick={() => select(starterFor('indicator', draft.lang))}
              >
                <FilePlus2 size={14} /> Новый индикатор
              </button>
              <button
                type="button"
                className="btn-ghost pine-new-btn"
                onClick={() => select(starterFor('strategy', draft.lang))}
              >
                <BarChart3 size={14} /> Новая стратегия
              </button>
            </div>
            <div className="pine-script-list">
              {api.scripts.map((s) => {
                const onChart = api.active.some((a) => a.scriptId === s.id);
                const kind = detectKind(s.code, s.lang);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`pine-script-row${draft.id === s.id ? ' is-active' : ''}`}
                    onClick={() => select({ id: s.id, name: s.name, code: s.code, lang: s.lang })}
                    title={s.code.slice(0, 120)}
                  >
                    <span className="pine-script-name">{s.name}</span>
                    <span className="pine-script-meta">
                      <em
                        className={`ind-params pine-badge${kind === 'strategy' ? ' pine-badge-strategy' : ''}${
                          s.lang === 'python' ? ' pine-badge-python' : ''
                        }`}
                      >
                        {kind === 'strategy' ? 'Стратегия' : 'Индикатор'}
                      </em>
                      {onChart && <span className="pine-onchart">на графике</span>}
                    </span>
                  </button>
                );
              })}
              {api.scripts.length === 0 && <div className="pine-empty">Пока нет своих скриптов</div>}
            </div>
            <div className="pine-templates">
              <div className="modal-header">Шаблоны индикаторов</div>
              {PINE_EXAMPLES.filter((e) => e.kind === 'indicator').map((ex) => (
                <button
                  key={ex.name}
                  type="button"
                  className="pine-script-row"
                  title={ex.description}
                  onClick={() => select({ id: null, name: ex.name, code: ex.code, lang: 'pine' })}
                >
                  <span className="pine-script-name">{ex.name}</span>
                  <span className="pine-script-meta is-desc">{ex.description}</span>
                </button>
              ))}
              <div className="modal-header">Шаблоны стратегий</div>
              {PINE_EXAMPLES.filter((e) => e.kind === 'strategy').map((ex) => (
                <button
                  key={ex.name}
                  type="button"
                  className="pine-script-row"
                  title={ex.description}
                  onClick={() => select({ id: null, name: ex.name, code: ex.code, lang: 'pine' })}
                >
                  <span className="pine-script-name">{ex.name}</span>
                  <span className="pine-script-meta is-desc">{ex.description}</span>
                </button>
              ))}
              <div className="modal-header">Шаблоны Python</div>
              {PYTHON_EXAMPLES.map((ex) => (
                <button
                  key={ex.name}
                  type="button"
                  className="pine-script-row"
                  title={ex.description}
                  onClick={() => select({ id: null, name: ex.name, code: ex.code, lang: 'python' })}
                >
                  <span className="pine-script-name">{ex.name}</span>
                  <span className="pine-script-meta is-desc">
                    <em
                      className={`ind-params pine-badge${ex.kind === 'strategy' ? ' pine-badge-strategy' : ''} pine-badge-python`}
                    >
                      {ex.kind === 'strategy' ? 'Стратегия' : 'Индикатор'}
                    </em>
                    {ex.description}
                  </span>
                </button>
              ))}
              <details className="pine-help">
                <summary>Справка по Pine</summary>
                <ul>
                  <li>
                    <code>strategy("Название", overlay=…, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=100, commission_value=0.04, slippage=0)</code>
                  </li>
                  <li>
                    <code>strategy.entry("id", strategy.long | strategy.short, qty?, when?)</code> — сигнал на
                    закрытии бара, исполнение на открытии следующего
                  </li>
                  <li>
                    <code>strategy.close("id", when?)</code>, <code>strategy.close_all(when?)</code>
                  </li>
                  <li>
                    <code>strategy.exit("id", from_entry?, stop=?, limit=?, when?)</code> — стоп/лимит
                    проверяются по high/low следующих баров; при обоих в одном баре первым считается стоп
                  </li>
                  <li>
                    <code>when=</code> — условие вызова; false — вызов игнорируется; вызовы можно писать
                    внутри if
                  </li>
                  <li>plot/plotshape/hline/input работают и в стратегиях</li>
                  <li>
                    Ограничения: pyramiding игнорируется (усреднения нет), частичные выходы не
                    поддерживаются, открытая позиция закрывается по close последнего бара
                  </li>
                </ul>
              </details>
              <details className="pine-help">
                <summary>Справка по Python (Pyodide)</summary>
                <ul>
                  <li>
                    <code>indicator("Название", overlay=False)</code> или{' '}
                    <code>strategy("Название", overlay=True, initial_capital=10000, default_qty_type="percent_of_equity", default_qty_value=100, commission_type="percent", commission_value=0.04, slippage=0)</code>{' '}
                    — ровно один заголовок, до plot/strategy.*
                  </li>
                  <li>
                    Данные — списки всех баров: <code>open/high/low/close/volume</code>,{' '}
                    <code>time</code> (секунды UTC), <code>n</code> — число баров
                  </li>
                  <li>
                    <code>ta.sma/ema/rsi/stdev/highest/lowest/change/crossover/crossunder/tr/atr</code> —
                    возвращают список длиной n, пустые значения NaN
                  </li>
                  <li>
                    <code>plot(values, title=…, color="#2962ff", linewidth=2, style="line")</code>,{' '}
                    <code>plotshape(conditions, style="triangleup", location="abovebar", text="BUY")</code>,{' '}
                    <code>hline(70, linestyle="dashed")</code>
                  </li>
                  <li>
                    <code>strategy.entry("id", strategy.long, when=условие)</code>,{' '}
                    <code>strategy.close("id", when=…)</code>,{' '}
                    <code>strategy.exit("id", stop=…, limit=…, when=…)</code>; when — список bool длиной n
                    или скаляр True/False
                  </li>
                  <li>
                    Нужен интернет (Pyodide с CDN); первый запуск 2–5 с, дальше мгновенно; numpy
                    подключается автоматически при <code>import numpy</code>
                  </li>
                </ul>
              </details>
            </div>
          </aside>

          <div className="pine-editor">
            <div className="pine-lang-tabs" role="tablist" aria-label="Язык скрипта">
              <button
                type="button"
                role="tab"
                aria-selected={draft.lang === 'pine'}
                className={`pine-lang-tab${draft.lang === 'pine' ? ' is-active' : ''}`}
                onClick={() => switchLang('pine')}
              >
                Pine
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={draft.lang === 'python'}
                className={`pine-lang-tab${draft.lang === 'python' ? ' is-active' : ''}`}
                onClick={() => switchLang('python')}
              >
                Python
              </button>
            </div>
            <input
              className="pine-name-input"
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              placeholder="Название скрипта"
              spellCheck={false}
              aria-label={detectKind(draft.code, draft.lang) === 'strategy' ? 'Название стратегии' : 'Название индикатора'}
            />
            <div className="pine-code-wrap">
              <div className="pine-gutter" ref={gutterRef} aria-hidden="true">
                {Array.from({ length: lineCount }, (_, i) => (
                  <div key={i} className={error && error.line === i + 1 ? 'is-err' : ''}>
                    {i + 1}
                  </div>
                ))}
              </div>
              <textarea
                ref={textareaRef}
                className="pine-code"
                value={draft.code}
                onChange={(e) => setDraft((d) => ({ ...d, code: e.target.value }))}
                onScroll={syncGutter}
                spellCheck={false}
                placeholder={
                  draft.lang === 'python' ? '# Напишите или вставьте Python-код…' : '// Напишите или вставьте Pine-код…'
                }
              />
            </div>
            {error && (
              <div className="pine-error" role="alert">
                Ошибка{error.line > 0 ? ` (строка ${error.line})` : ''}: {error.message}
              </div>
            )}
            {status && !error && <div className="pine-status">{status}</div>}
            <div className="pine-footer">
              <button type="button" className="btn-ghost" onClick={handleSave} disabled={draft.code.trim() === ''}>
                Сохранить
              </button>
              <button type="button" className="btn-accent" onClick={handleAddToChart}>
                Добавить на график
              </button>
              <span className="pine-footer-spacer" />
              <button
                type="button"
                className="btn-danger"
                onClick={handleDelete}
                disabled={draft.id === null}
                aria-label="Удалить скрипт"
              >
                <Trash2 size={13} /> Удалить
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
