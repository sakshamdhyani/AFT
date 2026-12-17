/**
 * Macro renderer (docs/build/04 §8, UI spec §8.6). Single pass over `{name}` / `{name:arg}`.
 * Unknown macros are left as they are. Values are URL-encoded in URLs and HTML-escaped in HTML.
 */

export type MacroContext = 'url' | 'html' | 'text';

export interface MacroData {
  values: Record<string, string | number | boolean | null | undefined>;
  /**
   * Incoming query params. `{param:NAME}` always reads NAME from here; a bare `{NAME}` reads it
   * only when NAME is not a built-in macro (so `{campaign_id}` is always the AFT campaign ID).
   */
  params: Record<string, string>;
  /** `{offer_value:NAME}` */
  offerValues?: Record<string, string>;
  rng: () => number;
  now?: Date;
  /** `{from_file:name}`: returns a random line, or null when the file is unknown. */
  fromFile?: (name: string) => string | null;
}

const htmlEscape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Subset of date-fns style tokens: yyyy yy MM M dd d HH H mm ss. */
export function formatDate(d: Date, fmt: string): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  const map: Record<string, string> = {
    yyyy: String(d.getUTCFullYear()),
    yy: pad(d.getUTCFullYear() % 100),
    MM: pad(d.getUTCMonth() + 1),
    M: String(d.getUTCMonth() + 1),
    dd: pad(d.getUTCDate()),
    d: String(d.getUTCDate()),
    HH: pad(d.getUTCHours()),
    H: String(d.getUTCHours()),
    mm: pad(d.getUTCMinutes()),
    ss: pad(d.getUTCSeconds()),
  };
  return fmt.replace(/yyyy|yy|MM|M|dd|d|HH|H|mm|ss/g, (t) => map[t]!);
}

function localized(kind: 'region' | 'language', code: string, lang: string): string {
  try {
    return new Intl.DisplayNames([lang], { type: kind }).of(code) ?? code;
  } catch {
    return code;
  }
}

function resolve(name: string, arg: string | undefined, d: MacroData): string | null {
  const v = d.values;
  switch (name) {
    case 'country':
      if (arg && v.country) return localized('region', String(v.country), arg);
      break;
    case 'language':
      if (arg && v.language) return localized('language', String(v.language), arg);
      break;
    case 'offer_value':
      return arg ? (d.offerValues?.[arg] ?? '') : null;
    case 'date':
      return formatDate(d.now ?? new Date(), arg || 'yyyy-MM-dd');
    case 'random': {
      const [a, b] = (arg ?? '').split(',').map((x) => parseInt(x, 10));
      const min = Number.isFinite(a) ? a! : 0;
      const max = Number.isFinite(b) ? b! : 100;
      return String(min + Math.floor(d.rng() * (max - min + 1)));
    }
    case 'sample': {
      const opts = (arg ?? '').split(',');
      return opts[Math.floor(d.rng() * opts.length)] ?? '';
    }
    case 'from_file':
      return arg && d.fromFile ? d.fromFile(arg) : null;
    case 'param':
      return arg ? (d.params[arg] ?? '') : null;
  }
  if (name in v) {
    const val = v[name];
    if (val === null || val === undefined) return '';
    if (typeof val === 'boolean') return val ? '1' : '0';
    return String(val);
  }
  if (name in d.params) return d.params[name]!;
  return null;
}

/** `{name}` or `{name:arg}`; names are word characters. */
const TOKEN = /\{([a-z_][a-z0-9_]*)(?::([^{}]{0,200}))?\}/gi;

export function renderMacros(template: string, data: MacroData, ctx: MacroContext): string {
  return template.replace(TOKEN, (whole, rawName: string, arg?: string) => {
    const val = resolve(rawName.toLowerCase(), arg, data);
    if (val === null) return whole;
    if (ctx === 'url') return encodeURIComponent(val);
    if (ctx === 'html') return htmlEscape(val);
    return val;
  });
}

/** Appends network offer params (`aff_sub={subid}`) with `?` or `&`. */
export function appendQuery(url: string, extra: string | null | undefined): string {
  const q = (extra ?? '').trim().replace(/^[?&]+/, '');
  if (!q) return url;
  const hash = url.indexOf('#');
  const base = hash >= 0 ? url.slice(0, hash) : url;
  const frag = hash >= 0 ? url.slice(hash) : '';
  return base + (base.includes('?') ? (base.endsWith('?') || base.endsWith('&') ? '' : '&') : '?') + q + frag;
}
