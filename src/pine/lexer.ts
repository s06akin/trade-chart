// Лексер Pine: токены с INDENT/DEDENT/NEWLINE (Python-подобные отступы),
// комментарии //, hex-цвета #RRGGBB, продолжения строк внутри скобок.

export interface PineToken {
  type: 'num' | 'str' | 'ident' | 'op' | 'newline' | 'indent' | 'dedent' | 'eof';
  value: string;
  num: number;
  line: number;
}

/** Ошибка лексера/парсера с номером строки. */
export class PineSyntaxError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(message);
    this.name = 'PineSyntaxError';
    this.line = line;
  }
}

const TWO_CHAR_OPS = ['==', '!=', '>=', '<=', ':='];
const ONE_CHAR_OPS = new Set(['+', '-', '*', '/', '%', '>', '<', '=', '(', ')', '[', ']', ',', '.', '?', ':']);
const OPEN_BRACKETS = new Set(['(', '[']);

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_]/.test(ch);
}

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch);
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

/** Ширина отступа: пробел = 1, таб = 4. */
function indentWidth(raw: string, end: number): number {
  let w = 0;
  for (let i = 0; i < end; i++) w += raw[i] === '\t' ? 4 : 1;
  return w;
}

export function lexPine(src: string): PineToken[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const tokens: PineToken[] = [];
  const indents: number[] = [0];
  let bracketDepth = 0;

  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li];
    const line = li + 1;
    let pos = 0;

    // Пропуск ведущих пробелов.
    while (pos < raw.length && (raw[pos] === ' ' || raw[pos] === '\t')) pos++;

    // Пустая строка или только комментарий — не порождает NEWLINE/отступов.
    if (pos >= raw.length || (raw[pos] === '/' && raw[pos + 1] === '/')) continue;

    // Отступы учитываются только вне скобок.
    if (bracketDepth === 0) {
      const width = indentWidth(raw, pos);
      const top = indents[indents.length - 1];
      if (width > top) {
        indents.push(width);
        tokens.push({ type: 'indent', value: '', num: 0, line });
      } else {
        while (width < indents[indents.length - 1]) {
          indents.pop();
          tokens.push({ type: 'dedent', value: '', num: 0, line });
        }
      }
    }

    const err = (message: string): never => {
      throw new PineSyntaxError(message, line);
    };

    while (pos < raw.length) {
      const ch = raw[pos];
      if (ch === ' ' || ch === '\t') {
        pos++;
        continue;
      }
      // Комментарий до конца строки.
      if (ch === '/' && raw[pos + 1] === '/') break;

      // Строки в двойных/одинарных кавычках.
      if (ch === '"' || ch === "'") {
        const quote = ch;
        pos++;
        let s = '';
        let closed = false;
        while (pos < raw.length) {
          const c = raw[pos];
          if (c === '\\' && pos + 1 < raw.length) {
            const n = raw[pos + 1];
            s += n === 'n' ? '\n' : n === 't' ? '\t' : n;
            pos += 2;
            continue;
          }
          if (c === quote) {
            closed = true;
            pos++;
            break;
          }
          s += c;
          pos++;
        }
        if (!closed) err('Незакрытая строка');
        tokens.push({ type: 'str', value: s, num: 0, line });
        continue;
      }

      // Числа: 12, 3.14, .5, 1e-4.
      if (isDigit(ch) || (ch === '.' && isDigit(raw[pos + 1] ?? ''))) {
        let s = '';
        while (pos < raw.length && isDigit(raw[pos])) s += raw[pos++];
        if (raw[pos] === '.') {
          s += raw[pos++];
          while (pos < raw.length && isDigit(raw[pos])) s += raw[pos++];
        }
        if (raw[pos] === 'e' || raw[pos] === 'E') {
          let j = pos + 1;
          if (raw[j] === '+' || raw[j] === '-') j++;
          if (isDigit(raw[j] ?? '')) {
            s += raw.slice(pos, j);
            pos = j;
            while (pos < raw.length && isDigit(raw[pos])) s += raw[pos++];
          }
        }
        const num = Number(s);
        if (!Number.isFinite(num)) err(`Некорректное число "${s}"`);
        tokens.push({ type: 'num', value: s, num, line });
        continue;
      }

      // Hex-цвет: #RRGGBB[AA].
      if (ch === '#') {
        const m = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3}|[0-9a-fA-F]{8})/.exec(raw.slice(pos));
        if (!m) err('Ожидался цвет в формате #RRGGBB');
        const hex = m![1].length === 3 ? m![1].split('').map((c) => c + c).join('') : m![1].slice(0, 8);
        pos += 1 + m![1].length;
        tokens.push({ type: 'str', value: `#${hex.toLowerCase()}`, num: 0, line });
        continue;
      }

      // Идентификаторы/ключевые слова.
      if (isIdentStart(ch)) {
        let s = '';
        while (pos < raw.length && isIdentChar(raw[pos])) s += raw[pos++];
        tokens.push({ type: 'ident', value: s, num: 0, line });
        continue;
      }

      // Операторы.
      const two = raw.slice(pos, pos + 2);
      if (TWO_CHAR_OPS.includes(two)) {
        tokens.push({ type: 'op', value: two, num: 0, line });
        pos += 2;
        continue;
      }
      if (ONE_CHAR_OPS.has(ch)) {
        tokens.push({ type: 'op', value: ch, num: 0, line });
        if (OPEN_BRACKETS.has(ch)) bracketDepth++;
        else if (ch === ')' || ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
        pos++;
        continue;
      }

      err(`Неизвестный символ "${ch}"`);
    }

    // NEWLINE только вне скобок (внутри — продолжение выражения).
    if (bracketDepth === 0) tokens.push({ type: 'newline', value: '', num: 0, line });
  }

  // Закрываем последний оператор и отступы.
  if (bracketDepth === 0 && tokens.length > 0 && tokens[tokens.length - 1].type !== 'newline') {
    tokens.push({ type: 'newline', value: '', num: 0, line: lines.length });
  }
  const lastLine = lines.length;
  while (indents.length > 1) {
    indents.pop();
    tokens.push({ type: 'dedent', value: '', num: 0, line: lastLine });
  }
  tokens.push({ type: 'eof', value: '', num: 0, line: lastLine });
  return tokens;
}
