/**
 * Tiny formula language for derived and custom metrics: numbers, metric keys,
 * + - * /, unary minus and parentheses. Parsed into an AST, never eval'd (docs/build/06 §1).
 */
export type Expr =
  | { t: 'num'; v: number }
  | { t: 'ref'; key: string }
  | { t: 'neg'; e: Expr }
  | { t: 'bin'; op: '+' | '-' | '*' | '/'; l: Expr; r: Expr };

type Tok = { k: 'num'; v: number } | { k: 'id'; v: string } | { k: 'op'; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (/[0-9.]/.test(c)) {
      const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(src.slice(i));
      if (!m) throw new Error(`Bad number at ${i}`);
      out.push({ k: 'num', v: Number(m[0]) });
      i += m[0].length;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0] });
      i += m[0].length;
    } else if ('+-*/()'.includes(c)) {
      out.push({ k: 'op', v: c });
      i++;
    } else {
      throw new Error(`Unexpected "${c}" at ${i}`);
    }
  }
  return out;
}

const PREC: Record<string, number> = { '+': 1, '-': 1, '*': 2, '/': 2 };

export function parseFormula(src: string): Expr {
  const toks = tokenize(src);
  let pos = 0;
  const peek = () => toks[pos];

  const primary = (): Expr => {
    const t = toks[pos++];
    if (!t) throw new Error('Unexpected end of formula');
    if (t.k === 'num') return { t: 'num', v: t.v };
    if (t.k === 'id') return { t: 'ref', key: t.v };
    if (t.v === '-') return { t: 'neg', e: primary() };
    if (t.v === '(') {
      const e = expr(0);
      const close = toks[pos++];
      if (!close || close.v !== ')') throw new Error('Missing )');
      return e;
    }
    throw new Error(`Unexpected "${t.v}"`);
  };

  const expr = (minPrec: number): Expr => {
    let left = primary();
    for (;;) {
      const t = peek();
      if (!t || t.k !== 'op' || !(t.v in PREC) || PREC[t.v]! < minPrec) return left;
      pos++;
      const right = expr(PREC[t.v]! + 1);
      left = { t: 'bin', op: t.v as '+', l: left, r: right };
    }
  };

  const e = expr(0);
  if (pos < toks.length) throw new Error(`Unexpected "${String(toks[pos]!.v)}"`);
  return e;
}

export function formulaRefs(e: Expr, out = new Set<string>()): Set<string> {
  if (e.t === 'ref') out.add(e.key);
  else if (e.t === 'neg') formulaRefs(e.e, out);
  else if (e.t === 'bin') {
    formulaRefs(e.l, out);
    formulaRefs(e.r, out);
  }
  return out;
}

/** Compiles to SQL; `ref` maps a metric key to a SQL expression. Division by zero gives null. */
export function formulaToSql(e: Expr, ref: (key: string) => string): string {
  switch (e.t) {
    case 'num':
      return String(e.v);
    case 'ref':
      return ref(e.key);
    case 'neg':
      return `(-${formulaToSql(e.e, ref)})`;
    case 'bin': {
      const l = formulaToSql(e.l, ref);
      const r = formulaToSql(e.r, ref);
      return e.op === '/' ? `((${l})::numeric / nullif((${r})::numeric, 0))` : `(${l} ${e.op} ${r})`;
    }
  }
}

/** Evaluates with numbers (null on division by zero); used for client-side totals and tests. */
export function evalFormula(e: Expr, get: (key: string) => number | null): number | null {
  switch (e.t) {
    case 'num':
      return e.v;
    case 'ref':
      return get(e.key);
    case 'neg': {
      const v = evalFormula(e.e, get);
      return v === null ? null : -v;
    }
    case 'bin': {
      const l = evalFormula(e.l, get);
      const r = evalFormula(e.r, get);
      if (l === null || r === null) return null;
      if (e.op === '/') return r === 0 ? null : l / r;
      return e.op === '+' ? l + r : e.op === '-' ? l - r : l * r;
    }
  }
}
