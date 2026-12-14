// Парсер Pine: рекурсивный спуск. Приоритеты: ?: < or < and < сравнения <
// +/- < * / % < унарные not/- < постфиксы (вызов, член ta.sma, индекс [n]).

import { lexPine, PineSyntaxError, type PineToken } from './lexer';
import type { PineArg, PineExpr, PineProgram, PineStmt } from './types';

const KEYWORDS = new Set(['if', 'else', 'var', 'and', 'or', 'not', 'true', 'false', 'na']);

const MAX_BLOCK_DEPTH = 24;

class Parser {
  private tokens: PineToken[];
  private pos = 0;
  private nextId = 1;
  private blockDepth = 0;

  constructor(src: string) {
    this.tokens = lexPine(src);
  }

  private peek(offset = 0): PineToken {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private next(): PineToken {
    const t = this.tokens[this.pos];
    if (t.type !== 'eof') this.pos++;
    return t;
  }

  private line(): number {
    return this.peek().line;
  }

  private err(message: string, line = this.line()): never {
    throw new PineSyntaxError(message, line);
  }

  private isOp(value: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t.type === 'op' && t.value === value;
  }

  private isIdent(value: string, offset = 0): boolean {
    const t = this.peek(offset);
    return t.type === 'ident' && t.value === value;
  }

  private eatOp(value: string): boolean {
    if (this.isOp(value)) {
      this.next();
      return true;
    }
    return false;
  }

  private expectOp(value: string): void {
    if (!this.eatOp(value)) this.err(`Ожидалось "${value}"`);
  }

  private expectIdent(): string {
    const t = this.peek();
    if (t.type !== 'ident') this.err('Ожидался идентификатор');
    this.next();
    return t.value;
  }

  private skipNewlines(): void {
    while (this.peek().type === 'newline') this.next();
  }

  /** Потребляет перевод строки после заголовка блока (if/else if/else).
      eof допустим: parseBlock() дальше даст понятную ошибку. */
  private expectLineEnd(what: string): void {
    const t = this.peek();
    if (t.type === 'newline') {
      this.next();
      return;
    }
    if (t.type !== 'eof') this.err('После ' + what + ' ожидается перевод строки');
  }

  // ------------------------------------------------------------- программа

  parseProgram(): PineProgram {
    const body: PineStmt[] = [];
    this.skipNewlines();
    while (this.peek().type !== 'eof') {
      body.push(this.parseStatement());
      this.skipNewlines();
    }
    return { body };
  }

  // ------------------------------------------------------------- операторы

  private parseStatement(): PineStmt {
    const t = this.peek();
    if (t.type === 'indent') this.err('Неожиданный отступ');
    if (t.type === 'dedent') this.err('Неожиданный конец блока');

    if (t.type === 'ident' && t.value === 'if') return this.parseIf();

    // Циклы явно не поддерживаются — понятная ошибка вместо невнятного парсинга.
    if (t.type === 'ident' && (t.value === 'for' || t.value === 'while')) {
      this.err(`Циклы ("${t.value}") не поддерживаются в этой версии`);
    }

    // var x = expr
    if (t.type === 'ident' && t.value === 'var' && this.peek(1).type === 'ident' && this.isOp('=', 2)) {
      const line = t.line;
      this.next(); // var
      const target = this.expectIdent();
      if (KEYWORDS.has(target)) this.err(`"${target}" — зарезервированное слово`);
      this.next(); // =
      const expr = this.parseExpr();
      return { kind: 'assign', target, isVar: true, expr, line };
    }

    // x = expr | x := expr
    if (t.type === 'ident' && !KEYWORDS.has(t.value) && this.isOp('=', 1)) {
      const line = t.line;
      const target = t.value;
      this.next();
      this.next();
      const expr = this.parseExpr();
      return { kind: 'assign', target, isVar: false, expr, line };
    }
    if (t.type === 'ident' && this.isOp(':=', 1)) {
      const line = t.line;
      const target = t.value;
      this.next();
      this.next();
      const expr = this.parseExpr();
      return { kind: 'assign', target, isVar: false, expr, line };
    }

    // Выражение-оператор: plot(...), plotshape(...), вызовы и т.п.
    const line = t.line;
    const expr = this.parseExpr();
    return { kind: 'expr', expr, line };
  }

  private parseBlock(): PineStmt[] {
    if (this.peek().type !== 'indent') this.err('Ожидался блок с отступом');
    this.next();
    this.blockDepth++;
    if (this.blockDepth > MAX_BLOCK_DEPTH) this.err('Слишком глубокая вложенность блоков');
    const body: PineStmt[] = [];
    try {
      for (;;) {
        this.skipNewlines();
        const t = this.peek();
        if (t.type === 'dedent') {
          this.next();
          return body;
        }
        if (t.type === 'eof') this.err('Незакрытый блок (не хватает отступа обратно)');
        body.push(this.parseStatement());
      }
    } finally {
      this.blockDepth--;
    }
  }

  private parseIf(): PineStmt {
    const line = this.line();
    this.next(); // if
    const cond = this.parseExpr();
    this.expectLineEnd('условия if');
    const body = this.parseBlock();
    const branches = [{ cond, body }];
    let elseBody: PineStmt[] | null = null;

    for (;;) {
      // else / else if могут стоять после NEWLINE.
      const save = this.pos;
      this.skipNewlines();
      if (!this.isIdent('else')) {
        this.pos = save;
        break;
      }
      this.next();
      if (this.isIdent('if')) {
        this.next();
        const cond2 = this.parseExpr();
        this.expectLineEnd('условия else if');
        branches.push({ cond: cond2, body: this.parseBlock() });
        continue;
      }
      this.expectLineEnd('else');
      elseBody = this.parseBlock();
      break;
    }
    return { kind: 'if', branches, elseBody, line };
  }

  // ------------------------------------------------------------- выражения

  parseExpr(): PineExpr {
    return this.parseTernary();
  }

  private parseTernary(): PineExpr {
    const cond = this.parseOr();
    if (this.isOp('?')) {
      const line = this.line();
      this.next();
      const then = this.parseTernary();
      this.expectOp(':');
      const other = this.parseTernary();
      return { kind: 'ternary', cond, then, other, line };
    }
    return cond;
  }

  private parseOr(): PineExpr {
    let left = this.parseAnd();
    while (this.isIdent('or')) {
      const line = this.line();
      this.next();
      const right = this.parseAnd();
      left = { kind: 'binary', op: 'or', left, right, line };
    }
    return left;
  }

  private parseAnd(): PineExpr {
    let left = this.parseCompare();
    while (this.isIdent('and')) {
      const line = this.line();
      this.next();
      const right = this.parseCompare();
      left = { kind: 'binary', op: 'and', left, right, line };
    }
    return left;
  }

  private parseCompare(): PineExpr {
    let left = this.parseAdd();
    for (;;) {
      const t = this.peek();
      if (t.type === 'op' && ['==', '!=', '>', '<', '>=', '<='].includes(t.value)) {
        const line = t.line;
        this.next();
        const right = this.parseAdd();
        left = { kind: 'binary', op: t.value as '==', left, right, line };
      } else break;
    }
    return left;
  }

  private parseAdd(): PineExpr {
    let left = this.parseMul();
    for (;;) {
      const t = this.peek();
      if (t.type === 'op' && (t.value === '+' || t.value === '-')) {
        const line = t.line;
        this.next();
        const right = this.parseMul();
        left = { kind: 'binary', op: t.value as '+', left, right, line };
      } else break;
    }
    return left;
  }

  private parseMul(): PineExpr {
    let left = this.parseUnary();
    for (;;) {
      const t = this.peek();
      if (t.type === 'op' && (t.value === '*' || t.value === '/' || t.value === '%')) {
        const line = t.line;
        this.next();
        const right = this.parseUnary();
        left = { kind: 'binary', op: t.value as '*', left, right, line };
      } else break;
    }
    return left;
  }

  private parseUnary(): PineExpr {
    const t = this.peek();
    if (t.type === 'ident' && t.value === 'not') {
      this.next();
      const operand = this.parseUnary();
      return { kind: 'unary', op: 'not', operand, line: t.line };
    }
    if (t.type === 'op' && t.value === '-') {
      this.next();
      const operand = this.parseUnary();
      return { kind: 'unary', op: '-', operand, line: t.line };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): PineExpr {
    let e = this.parsePrimary();
    for (;;) {
      const t = this.peek();
      // Доступ к члену: только для имён built-in (ta.sma, color.red).
      if (t.type === 'op' && t.value === '.') {
        if (e.kind !== 'ident') this.err('Доступ через "." поддерживается только для встроенных (ta.*, math.*, color.*)');
        this.next();
        const name = this.expectIdent();
        e = { kind: 'ident', name: `${e.name}.${name}`, line: t.line };
        continue;
      }
      if (t.type === 'op' && t.value === '(') {
        if (e.kind !== 'ident') this.err('Вызывать можно только функции');
        this.next();
        const args = this.parseArgs();
        e = { kind: 'call', callee: e.name, args, line: t.line, id: this.nextId++ };
        continue;
      }
      if (t.type === 'op' && t.value === '[') {
        this.next();
        const count = this.parseExpr();
        this.expectOp(']');
        e = { kind: 'index', target: e, count, line: t.line };
        continue;
      }
      break;
    }
    return e;
  }

  private parseArgs(): PineArg[] {
    const args: PineArg[] = [];
    if (this.isOp(')')) {
      this.next();
      return args;
    }
    for (;;) {
      let name: string | null = null;
      const t = this.peek();
      if (t.type === 'ident' && !KEYWORDS.has(t.value) && this.isOp('=', 1)) {
        name = t.value;
        this.next();
        this.next();
      }
      const value = this.parseExpr();
      args.push({ name, value });
      if (this.eatOp(',')) continue;
      this.expectOp(')');
      break;
    }
    return args;
  }

  private parsePrimary(): PineExpr {
    const t = this.peek();
    if (t.type === 'num') {
      this.next();
      return { kind: 'num', value: t.num, line: t.line };
    }
    if (t.type === 'str') {
      this.next();
      return { kind: 'str', value: t.value, line: t.line };
    }
    if (t.type === 'ident') {
      if (t.value === 'true') {
        this.next();
        return { kind: 'bool', value: true, line: t.line };
      }
      if (t.value === 'false') {
        this.next();
        return { kind: 'bool', value: false, line: t.line };
      }
      if (t.value === 'na') {
        this.next();
        return { kind: 'na', line: t.line };
      }
      if (KEYWORDS.has(t.value)) this.err(`"${t.value}" здесь не ожидается`);
      this.next();
      return { kind: 'ident', name: t.value, line: t.line };
    }
    if (t.type === 'op' && t.value === '(') {
      this.next();
      const e = this.parseExpr();
      this.expectOp(')');
      return e;
    }
    this.err(t.type === 'eof' ? 'Неожиданный конец файла' : `Неожиданный токен "${t.value}"`);
  }
}

/** Парсит исходник Pine в AST. Бросает PineSyntaxError с номером строки. */
export function parsePine(src: string): PineProgram {
  return new Parser(src).parseProgram();
}
