# -*- coding: utf-8 -*-
"""Python-рантайм торговых скриптов (исполняется в Pyodide в браузере).

Код пользователя работает векторно (не по барам): массивы open/high/low/
close/volume/time содержат все бары целиком, серии считаются за один проход,
события стратегии регистрируются вызовами strategy.*. API имитирует
Pine Script, но со строковыми константами ("#26a69a", "triangleup").

ВНИМАНИЕ: глобальные имена `open` и `time` перекрывают встроенные функции
Python (builtins.open). Это осознанное решение ради близости к Pine:
внутри скрипта `open` — список цен открытия баров, `time` — список времён.
"""

import inspect
import json
import math

# Имя файла, под которым исполняется код пользователя (см. __tc_run).
_USER_FILENAME = '<python-script>'

_PLOT_STYLES = ('line', 'histogram', 'stepline', 'area', 'columns')
_SHAPE_STYLES = (
    'triangleup', 'triangledown', 'square', 'diamond', 'flag',
    'xcross', 'arrowup', 'arrowdown', 'labelup', 'labeldown', 'circle',
)
_LOCATIONS = ('abovebar', 'belowbar', 'absolute')
_SIZES = ('tiny', 'small', 'normal', 'large')
_LINESTYLES = ('solid', 'dashed', 'dotted')

# Публичные имена, которые копируются в namespace каждого запуска кода.
# Данные (open/high/...) появляются после __tc_load.
_PUBLIC_NAMES = (
    'indicator', 'strategy', 'plot', 'plotshape', 'hline', 'ta',
    'open', 'high', 'low', 'close', 'volume', 'time', 'n',
)

# ------------------------------------------------------------- состояние

_STATE = {
    'kind': None,       # None | 'indicator' | 'strategy'
    'title': '',
    'overlay': False,
    'strategy': None,   # dict настроек стратегии | None
    'plots': [],
    'shapes': [],
    'hlines': [],
    'events': [],
    'report': None,
    'next_id': 0,
    'n': 0,
}


def _reset_results():
    """Сброс результатов запуска (данные баров не трогает)."""
    _STATE['kind'] = None
    _STATE['title'] = ''
    _STATE['overlay'] = False
    _STATE['strategy'] = None
    _STATE['plots'] = []
    _STATE['shapes'] = []
    _STATE['hlines'] = []
    _STATE['events'] = []
    _STATE['report'] = None
    _STATE['next_id'] = 0


_reset_results()

# ------------------------------------------------------------- утилиты


def _next_id():
    _STATE['next_id'] += 1
    return _STATE['next_id']


def _register_header(kind, title, overlay, strategy_settings=None):
    if _STATE['kind'] is not None:
        raise ValueError(
            'Заголовок уже вызван (%s). В скрипте должен быть ровно один вызов '
            'indicator(...) или strategy(...) — до plot/plotshape/hline/strategy.*'
            % _STATE['kind']
        )
    _STATE['kind'] = kind
    _STATE['title'] = str(title)
    _STATE['overlay'] = bool(overlay)
    _STATE['strategy'] = strategy_settings


def _require_header(fname):
    if _STATE['kind'] is None:
        raise ValueError(
            '%s(): сначала вызовите indicator(...) или strategy(...) — '
            'заголовок должен идти до plot/plotshape/hline/strategy.*' % fname
        )


def _as_series(x, fname, argname):
    """Последовательность -> list. Списки/кортежи/numpy-массивы поддерживаются."""
    if x is None:
        raise ValueError('%s(%s=None): ожидается последовательность длиной n' % (fname, argname))
    if isinstance(x, list):
        return x
    if isinstance(x, tuple):
        return list(x)
    tolist = getattr(x, 'tolist', None)
    if tolist is not None:
        converted = tolist()
        if isinstance(converted, list):
            return converted
    try:
        return list(x)
    except TypeError:
        raise ValueError(
            '%s(%s): ожидается последовательность длиной n (%d баров), а не скаляр'
            % (fname, argname, _STATE['n'])
        )


def _check_len(values, fname, argname):
    n = _STATE['n']
    if len(values) != n:
        raise ValueError(
            '%s: длина %s (%d) не совпадает с числом баров %d' % (fname, argname, len(values), n)
        )


def _finite(v, fname, argname):
    try:
        if isinstance(v, bool):
            raise TypeError
        f = float(v)
    except (TypeError, ValueError):
        raise ValueError('%s(): %s должен быть числом, получено %r' % (fname, argname, v))
    if math.isnan(f) or math.isinf(f):
        raise ValueError('%s(): %s должен быть конечным числом, получено %r' % (fname, argname, v))
    return f


def _truthy(v):
    """Pine-истинность: None/NaN/0/False -> False, остальное -> True."""
    if v is None:
        return False
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        f = float(v)
        return not math.isnan(f) and f != 0.0
    return bool(v)


def _to_plot_value(v):
    """Значение plot -> float | None (None/NaN/inf -> разрыв линии)."""
    if v is None:
        return None
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float)):
        f = float(v)
        return None if math.isnan(f) or math.isinf(f) else f
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise ValueError('plot(): значения должны быть числами (bool/int/float), получено %r' % (v,))
    return None if math.isnan(f) or math.isinf(f) else f


def _linewidth(lw):
    try:
        if isinstance(lw, bool):
            raise TypeError
        w = int(lw)
    except (TypeError, ValueError):
        return 1
    return max(1, min(10, w))


def _when_mask(when, fname):
    """when= -> маска bool длиной n. Скаляр True/False транслируется на все бары."""
    n = _STATE['n']
    if when is None:
        raise ValueError(
            '%s: аргумент when обязателен — передайте условие '
            '(список bool длиной n=%d) или скаляр True/False' % (fname, n)
        )
    if isinstance(when, bool):
        return [when] * n
    try:
        seq = list(when)
    except TypeError:
        raise ValueError(
            '%s: when должен быть списком bool длиной n=%d или скаляром True/False, '
            'получен скаляр не-bool' % (fname, n)
        )
    if len(seq) != n:
        raise ValueError(
            '%s: длина when (%d) не совпадает с числом баров %d' % (fname, len(seq), n)
        )
    return [_truthy(v) for v in seq]


def _cond_mask(conditions, fname):
    """conditions= для plotshape: последовательность длиной n (или скаляр bool)."""
    n = _STATE['n']
    if conditions is None:
        raise ValueError('%s(conditions=None): передайте условие длиной n=%d' % (fname, n))
    if isinstance(conditions, bool):
        return [conditions] * n
    seq = _as_series(conditions, fname, 'conditions')
    _check_len(seq, fname, 'conditions')
    return [_truthy(v) for v in seq]


def _direction(direction, fname):
    if direction == 'long':
        return 'long'
    if direction == 'short':
        return 'short'
    raise ValueError(
        "%s(): direction должен быть strategy.long ('long') или strategy.short "
        "('short'), получено %r" % (fname, direction)
    )


def _qty(qty, fname):
    if qty is None:
        return None
    try:
        if isinstance(qty, bool):
            raise TypeError
        q = float(qty)
    except (TypeError, ValueError):
        raise ValueError('%s(): qty должен быть положительным числом, получено %r' % (fname, qty))
    if math.isnan(q) or math.isinf(q) or q <= 0:
        raise ValueError('%s(): qty должен быть положительным числом, получено %r' % (fname, qty))
    return q


def _price_series(price, argname, fname):
    """stop/limit strategy.exit -> список float|None длиной n (скаляр транслируется)."""
    n = _STATE['n']
    if price is None:
        return [None] * n
    if isinstance(price, bool) or isinstance(price, (int, float)):
        return [_finite(price, fname, argname)] * n
    seq = _as_series(price, fname, argname)
    _check_len(seq, fname, argname)
    out = []
    for v in seq:
        if v is None:
            out.append(None)
            continue
        try:
            if isinstance(v, bool):
                raise TypeError
            f = float(v)
        except (TypeError, ValueError):
            raise ValueError('%s(): %s должен быть числом, получено %r' % (fname, argname, v))
        out.append(None if math.isnan(f) or math.isinf(f) else f)
    return out


def _caller_line():
    """Номер строки кода пользователя, вызвавшей текущую функцию prelude."""
    frame = inspect.currentframe()
    try:
        f = frame.f_back if frame is not None else None
        while f is not None and f.f_code.co_filename != _USER_FILENAME:
            f = f.f_back
        return f.f_lineno if f is not None else 0
    finally:
        del frame


# ------------------------------------------------------------- публичный API


def indicator(title='Мой индикатор', overlay=False):
    """Заголовок индикатора. Ровно один вызов, до plot/plotshape/hline."""
    _register_header('indicator', title, overlay, None)


class _StrategyApi:
    """Объект `strategy`: вызов strategy(...) задаёт заголовок, методы — события."""

    long = 'long'
    short = 'short'

    def __call__(self, title='Моя стратегия', overlay=True, initial_capital=10000,
                 default_qty_type='percent_of_equity', default_qty_value=100,
                 commission_type='percent', commission_value=0.0, slippage=0.0):
        if default_qty_type not in ('percent_of_equity', 'fixed'):
            raise ValueError(
                "strategy(): default_qty_type должен быть 'percent_of_equity' или 'fixed', "
                'получено %r' % (default_qty_type,)
            )
        if commission_type not in ('percent', 'fixed'):
            raise ValueError(
                "strategy(): commission_type должен быть 'percent' или 'fixed', получено %r"
                % (commission_type,)
            )
        settings = {
            'title': str(title),
            'overlay': bool(overlay),
            'initialCapital': _finite(initial_capital, 'strategy', 'initial_capital'),
            'qtyType': default_qty_type,
            'qtyValue': _finite(default_qty_value, 'strategy', 'default_qty_value'),
            'commissionType': commission_type,
            'commissionValue': _finite(commission_value, 'strategy', 'commission_value'),
            'slippage': _finite(slippage, 'strategy', 'slippage'),
            'pyramiding': 0,
        }
        _register_header('strategy', title, overlay, settings)

    def report(self, report):
        """Передать готовые trades, equity и metrics симулятора."""
        _require_header('strategy.report')
        if _STATE['kind'] != 'strategy':
            raise ValueError('strategy.report(): сначала вызовите strategy(...)')
        if not isinstance(report, dict):
            raise TypeError('strategy.report(): отчёт должен быть словарём')
        _STATE['report'] = report

    def entry(self, entry_id, direction, qty=None, when=None):
        """strategy.entry(id, direction, qty=None, when=...) — сигнал входа."""
        _require_header('strategy.entry')
        line = _caller_line()
        mask = _when_mask(when, 'strategy.entry')
        d = _direction(direction, 'strategy.entry')
        q = _qty(qty, 'strategy.entry')
        for i, ok in enumerate(mask):
            if ok:
                _STATE['events'].append({
                    'barIndex': i, 'kind': 'entry', 'id': str(entry_id),
                    'fromEntry': None, 'direction': d, 'qty': q,
                    'stop': None, 'limit': None, 'line': line,
                })

    def close(self, entry_id, when=None):
        """strategy.close(id, when=...) — закрыть позицию с данным entry id."""
        _require_header('strategy.close')
        line = _caller_line()
        mask = _when_mask(when, 'strategy.close')
        for i, ok in enumerate(mask):
            if ok:
                _STATE['events'].append({
                    'barIndex': i, 'kind': 'close', 'id': str(entry_id),
                    'fromEntry': None, 'direction': None, 'qty': None,
                    'stop': None, 'limit': None, 'line': line,
                })

    def close_all(self, when=None):
        """strategy.close_all(when=...) — закрыть любую открытую позицию."""
        _require_header('strategy.close_all')
        line = _caller_line()
        mask = _when_mask(when, 'strategy.close_all')
        for i, ok in enumerate(mask):
            if ok:
                _STATE['events'].append({
                    'barIndex': i, 'kind': 'close_all', 'id': '',
                    'fromEntry': None, 'direction': None, 'qty': None,
                    'stop': None, 'limit': None, 'line': line,
                })

    def exit(self, exit_id, from_entry=None, stop=None, limit=None, when=None):
        """strategy.exit(id, from_entry=?, stop=?, limit=?, when=?) — защитный ордер.

        when=None допустим и означает «активен на всех барах» (постоянный
        стоп/тейк). stop/limit — скаляр или последовательность длиной n;
        хотя бы один из них обязателен.
        """
        _require_header('strategy.exit')
        line = _caller_line()
        if stop is None and limit is None:
            raise ValueError('strategy.exit(): укажите хотя бы один из аргументов stop или limit')
        stop_series = _price_series(stop, 'stop', 'strategy.exit')
        limit_series = _price_series(limit, 'limit', 'strategy.exit')
        if when is None:
            mask = [True] * _STATE['n']
        else:
            mask = _when_mask(when, 'strategy.exit')
        for i, ok in enumerate(mask):
            if ok:
                _STATE['events'].append({
                    'barIndex': i, 'kind': 'exit', 'id': str(exit_id),
                    'fromEntry': (str(from_entry) if from_entry is not None else None),
                    'direction': None, 'qty': None,
                    'stop': stop_series[i], 'limit': limit_series[i], 'line': line,
                })


strategy = _StrategyApi()


def plot(values, title='', color='#2962ff', linewidth=1, style='line'):
    """plot(values, title=..., color='#rrggbb', linewidth=1, style='line').

    values — последовательность длиной n (bool/int/float/None/NaN);
    None и NaN дают разрыв линии. style: line|histogram|stepline|area|columns.
    """
    _require_header('plot')
    if style not in _PLOT_STYLES:
        raise ValueError(
            "plot(): style должен быть одним из %s, получено %r"
            % (', '.join(_PLOT_STYLES), style)
        )
    seq = _as_series(values, 'plot', 'values')
    _check_len(seq, 'plot', 'values')
    _STATE['plots'].append({
        'id': _next_id(),
        'title': str(title),
        'style': style,
        'color': str(color),
        'lineWidth': _linewidth(linewidth),
        'values': [_to_plot_value(v) for v in seq],
    })


def plotshape(conditions, title='', style='triangleup', location='abovebar',
              color='#26a69a', text='', size='normal'):
    """plotshape(conditions, ...) — маркер на барах, где условие истинно.

    style: triangleup|triangledown|square|diamond|flag|xcross|arrowup|
    arrowdown|labelup|labeldown|circle. location: abovebar|belowbar|absolute.
    size: tiny|small|normal|large.
    """
    _require_header('plotshape')
    if style not in _SHAPE_STYLES:
        raise ValueError(
            'plotshape(): style должен быть одним из %s, получено %r'
            % (', '.join(_SHAPE_STYLES), style)
        )
    if location not in _LOCATIONS:
        raise ValueError(
            "plotshape(): location должен быть одним из %s, получено %r"
            % (', '.join(_LOCATIONS), location)
        )
    if size not in _SIZES:
        raise ValueError(
            'plotshape(): size должен быть одним из %s, получено %r'
            % (', '.join(_SIZES), size)
        )
    mask = _cond_mask(conditions, 'plotshape')
    _STATE['shapes'].append({
        'id': _next_id(),
        'title': str(title),
        'shape': style,
        'location': location,
        'color': str(color),
        'text': str(text),
        'size': size,
        'markers': [{'index': i} for i, ok in enumerate(mask) if ok],
    })


def hline(value, title='', color='#787b86', linestyle='solid', linewidth=1):
    """hline(value, ...) — горизонтальный уровень (скалярное число)."""
    _require_header('hline')
    v = _finite(value, 'hline', 'value')
    if linestyle not in _LINESTYLES:
        raise ValueError(
            'hline(): linestyle должен быть одним из %s, получено %r'
            % (', '.join(_LINESTYLES), linestyle)
        )
    _STATE['hlines'].append({
        'id': _next_id(),
        'value': v,
        'title': str(title),
        'color': str(color),
        'style': linestyle,
        'lineWidth': _linewidth(linewidth),
    })


# ------------------------------------------------------------- ta


def _ta_floats(values, fname):
    src = _as_series(values, fname, 'values')
    out = []
    for v in src:
        if v is None or isinstance(v, bool):
            out.append(float('nan'))
            continue
        try:
            out.append(float(v))
        except (TypeError, ValueError):
            raise ValueError('%s(): значения должны быть числами, получено %r' % (fname, v))
    return out


def _ta_length(length, fname):
    try:
        if isinstance(length, bool):
            raise TypeError
        ln = int(length)
    except (TypeError, ValueError):
        raise ValueError('%s(): length должен быть целым числом >= 1, получено %r' % (fname, length))
    if ln < 1:
        raise ValueError('%s(): length должен быть целым числом >= 1, получено %r' % (fname, length))
    return ln


def _ta_broadcast(x, fname, argname, n):
    """Скаляр -> серия; последовательность -> проверенная серия float."""
    if isinstance(x, bool) or isinstance(x, (int, float)):
        try:
            f = float(x)
        except (TypeError, ValueError):
            raise ValueError('%s(): %s должен быть числом' % (fname, argname))
        return [f] * n
    seq = _ta_floats(x, fname)
    _check_len(seq, fname, argname)
    return seq


class _Ta:
    """Технические функции. Все возвращают список длиной n; неопределённые
    значения — float('nan') (аналог na/whitespace в Pine)."""

    def sma(self, values, length):
        """Простая скользящая средняя за length баров."""
        fname = 'ta.sma'
        src = _ta_floats(values, fname)
        ln = _ta_length(length, fname)
        n = len(src)
        out = [float('nan')] * n
        for i in range(ln - 1, n):
            s = 0.0
            ok = True
            for j in range(i - ln + 1, i + 1):
                v = src[j]
                if v != v:
                    ok = False
                    break
                s += v
            if ok:
                out[i] = s / ln
        return out

    def ema(self, values, length):
        """EMA: seed — SMA на баре length-1, дальше рекурсия."""
        fname = 'ta.ema'
        src = _ta_floats(values, fname)
        ln = _ta_length(length, fname)
        n = len(src)
        out = [float('nan')] * n
        if n < ln:
            return out
        seed = 0.0
        for v in src[:ln]:
            if v != v:
                return out
            seed += v
        alpha = 2.0 / (ln + 1.0)
        prev = seed / ln
        out[ln - 1] = prev
        for i in range(ln, n):
            v = src[i]
            if v != v or prev != prev:
                out[i] = float('nan')
                prev = float('nan')
            else:
                prev = alpha * v + (1.0 - alpha) * prev
                out[i] = prev
        return out

    def rsi(self, values, length=14):
        """RSI по Уайлдеру (RMA); первые length значений — NaN."""
        fname = 'ta.rsi'
        src = _ta_floats(values, fname)
        ln = _ta_length(length, fname)
        n = len(src)
        out = [float('nan')] * n
        if n <= ln:
            return out
        gains = 0.0
        losses = 0.0
        for i in range(1, ln + 1):
            d = src[i] - src[i - 1]
            if d != d or src[i] != src[i] or src[i - 1] != src[i - 1]:
                return out
            if d >= 0:
                gains += d
            else:
                losses -= d
        avg_gain = gains / ln
        avg_loss = losses / ln
        out[ln] = 100.0 if avg_loss == 0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
        for i in range(ln + 1, n):
            d = src[i] - src[i - 1]
            if d != d or src[i] != src[i] or src[i - 1] != src[i - 1]:
                out[i] = float('nan')
                continue
            gain = d if d > 0 else 0.0
            loss = -d if d < 0 else 0.0
            avg_gain = (avg_gain * (ln - 1) + gain) / ln
            avg_loss = (avg_loss * (ln - 1) + loss) / ln
            if avg_loss == 0:
                out[i] = 100.0
            else:
                rs = avg_gain / avg_loss
                out[i] = 100.0 - 100.0 / (1.0 + rs)
        return out

    def stdev(self, values, length):
        """Выборочное СКО (делитель length, как ta.stdev в Pine)."""
        fname = 'ta.stdev'
        src = _ta_floats(values, fname)
        ln = _ta_length(length, fname)
        n = len(src)
        out = [float('nan')] * n
        for i in range(ln - 1, n):
            s = 0.0
            ok = True
            for j in range(i - ln + 1, i + 1):
                v = src[j]
                if v != v:
                    ok = False
                    break
                s += v
            if not ok:
                continue
            mean = s / ln
            acc = 0.0
            for j in range(i - ln + 1, i + 1):
                d = src[j] - mean
                acc += d * d
            out[i] = math.sqrt(acc / ln)
        return out

    def highest(self, values, length):
        """Максимум за length баров, включая текущий."""
        fname = 'ta.highest'
        src = _ta_floats(values, fname)
        ln = _ta_length(length, fname)
        n = len(src)
        out = [float('nan')] * n
        for i in range(ln - 1, n):
            best = None
            ok = True
            for j in range(i - ln + 1, i + 1):
                v = src[j]
                if v != v:
                    ok = False
                    break
                if best is None or v > best:
                    best = v
            if ok:
                out[i] = best
        return out

    def lowest(self, values, length):
        """Минимум за length баров, включая текущий."""
        fname = 'ta.lowest'
        src = _ta_floats(values, fname)
        ln = _ta_length(length, fname)
        n = len(src)
        out = [float('nan')] * n
        for i in range(ln - 1, n):
            best = None
            ok = True
            for j in range(i - ln + 1, i + 1):
                v = src[j]
                if v != v:
                    ok = False
                    break
                if best is None or v < best:
                    best = v
            if ok:
                out[i] = best
        return out

    def change(self, values):
        """Разность с предыдущим баром; первый бар — NaN."""
        fname = 'ta.change'
        src = _ta_floats(values, fname)
        n = len(src)
        out = [float('nan')] * n
        for i in range(1, n):
            a = src[i]
            b = src[i - 1]
            if a == a and b == b:
                out[i] = a - b
        return out

    def crossover(self, a, b):
        """a пересёк b снизу вверх: a[i] > b[i] и a[i-1] <= b[i-1]."""
        fname = 'ta.crossover'
        n = _STATE['n']
        sa = _ta_broadcast(a, fname, 'a', n)
        sb = _ta_broadcast(b, fname, 'b', n)
        out = [False] * n
        for i in range(1, n):
            c0 = sa[i]
            c1 = sb[i]
            p0 = sa[i - 1]
            p1 = sb[i - 1]
            if c0 != c0 or c1 != c1 or p0 != p0 or p1 != p1:
                continue
            if c0 > c1 and p0 <= p1:
                out[i] = True
        return out

    def crossunder(self, a, b):
        """a пересёк b сверху вниз: a[i] < b[i] и a[i-1] >= b[i-1]."""
        fname = 'ta.crossunder'
        n = _STATE['n']
        sa = _ta_broadcast(a, fname, 'a', n)
        sb = _ta_broadcast(b, fname, 'b', n)
        out = [False] * n
        for i in range(1, n):
            c0 = sa[i]
            c1 = sb[i]
            p0 = sa[i - 1]
            p1 = sb[i - 1]
            if c0 != c0 or c1 != c1 or p0 != p0 or p1 != p1:
                continue
            if c0 < c1 and p0 >= p1:
                out[i] = True
        return out

    def tr(self):
        """True range: max(high-low, |high-prevClose|, |low-prevClose|);
        на первом баре — high-low."""
        n = _STATE['n']
        h = globals().get('high')
        l = globals().get('low')
        c = globals().get('close')
        if h is None or l is None or c is None:
            raise ValueError('ta.tr(): данные баров не загружены')
        out = [float('nan')] * n
        for i in range(n):
            hi = h[i]
            lo = l[i]
            if hi != hi or lo != lo:
                continue
            if i == 0:
                out[i] = hi - lo
                continue
            pc = c[i - 1]
            if pc != pc:
                out[i] = hi - lo
            else:
                out[i] = max(hi - lo, abs(hi - pc), abs(lo - pc))
        return out

    def atr(self, length=14):
        """ATR: RMA (сглаживание Уайлдера) от true range."""
        fname = 'ta.atr'
        ln = _ta_length(length, fname)
        trs = self.tr()
        n = len(trs)
        out = [float('nan')] * n
        if n < ln:
            return out
        acc = 0.0
        for v in trs[:ln]:
            if v != v:
                return out
            acc += v
        prev = acc / ln
        out[ln - 1] = prev
        for i in range(ln, n):
            v = trs[i]
            if v != v or prev != prev:
                prev = float('nan')
                out[i] = float('nan')
            else:
                prev = (prev * (ln - 1) + v) / ln
                out[i] = prev
        return out


ta = _Ta()

# ------------------------------------------------------------- служебные


def _sanitize(obj):
    """NaN/inf -> None рекурсивно (для json.dumps с allow_nan=False)."""
    if isinstance(obj, float):
        return None if math.isnan(obj) or math.isinf(obj) else obj
    if isinstance(obj, dict):
        return {k: _sanitize(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_sanitize(v) for v in obj]
    return obj


def __tc_load(payload_json):
    """Служебное: сброс состояния и загрузка баров из JSON-строки."""
    payload = json.loads(payload_json)
    o = payload['open']
    h = payload['high']
    l = payload['low']
    c = payload['close']
    v = payload['volume']
    t = payload['time']
    if not (len(o) == len(h) == len(l) == len(c) == len(v) == len(t)):
        raise ValueError('Некорректный payload: длины массивов баров не совпадают')
    _reset_results()
    g = globals()
    g['open'] = [float(x) for x in o]
    g['high'] = [float(x) for x in h]
    g['low'] = [float(x) for x in l]
    g['close'] = [float(x) for x in c]
    g['volume'] = [float(x) for x in v]
    g['time'] = [int(x) for x in t]
    g['n'] = len(o)
    _STATE['n'] = len(o)
    return None


def __tc_run(src=None):
    """Служебное: исполнение кода пользователя в свежем namespace.

    Копия публичных глобалов исключает протекание переменных прошлого
    запуска; функции prelude работают через собственные module-globals.
    """
    if src is None:
        src = globals().get('__tc_src')
    if not isinstance(src, str):
        raise ValueError('__tc_run: не передан исходный код скрипта')
    _reset_results()
    g = globals()
    ns = {k: g[k] for k in _PUBLIC_NAMES if k in g}
    exec(compile(src, _USER_FILENAME, 'exec'), ns)
    return None


def __tc_finish():
    """Служебное: результат запуска в JSON (NaN/inf -> null)."""
    if _STATE['kind'] is None:
        raise ValueError(
            'Скрипт не вызвал заголовок: добавьте indicator(...) или strategy(...) '
            'в начале кода'
        )
    result = {
        'kind': _STATE['kind'],
        'title': _STATE['title'],
        'overlay': _STATE['overlay'],
        'strategy': _STATE['strategy'] if _STATE['kind'] == 'strategy' else None,
        'plots': _STATE['plots'],
        'shapes': _STATE['shapes'],
        'hlines': _STATE['hlines'],
        'events': _STATE['events'],
    }
    result = _sanitize(result)
    if _STATE['report'] is not None:
        result['report'] = _STATE['report']
    return json.dumps(result, allow_nan=False)


def __tc_check_syntax(src):
    """Служебное: компиляция без исполнения. None — ок, иначе 'line|message'."""
    try:
        compile(src, _USER_FILENAME, 'exec')
        return None
    except SyntaxError as e:
        return '%d|%s' % (e.lineno or 0, e.msg or 'синтаксическая ошибка')
    except ValueError as e:
        return '0|%s' % (e,)
