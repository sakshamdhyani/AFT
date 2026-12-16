/**
 * Value matching for flow filters (docs/build/04 §6.1): masks `*` `?`, `/regex/`, `@empty`.
 * Patterns compile once when the campaign is compiled.
 */

/** Longest input a user regex is run against (keeps backtracking bounded). */
export const REGEX_INPUT_CAP = 2048;
const MAX_PATTERN = 500;

export interface Matcher {
  empty: boolean;
  exact: Set<string>;
  regexes: RegExp[];
}

/**
 * Rejects patterns likely to backtrack badly: nested quantifiers such as `(a+)+`, `(.*)*`,
 * and back-references. (node-re2 is a native add-on, which this deployment cannot load.)
 */
export function unsafeRegex(src: string): string | null {
  if (src.length > MAX_PATTERN) return 'Pattern is too long';
  if (/\\[1-9]/.test(src)) return 'Back-references are not supported';
  if (/\([^)]*[+*][^)]*\)\s*[+*{]/.test(src)) return 'Nested repetition such as (a+)+ is not allowed';
  try {
    new RegExp(src);
  } catch (e) {
    return `Invalid regular expression: ${(e as Error).message}`;
  }
  return null;
}

const escape = (s: string) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');

/** `*` any run, `?` one char; anchored, case-insensitive. */
export function maskToRegex(mask: string): RegExp {
  return new RegExp(`^${escape(mask).replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
}

export function compileMatcher(
  values: string[],
  opts: { masks: boolean; regex: boolean; lower?: boolean },
): Matcher {
  const m: Matcher = { empty: false, exact: new Set(), regexes: [] };
  for (const raw of values) {
    const v = raw.trim();
    if (!v) continue;
    if (v === '@empty') {
      m.empty = true;
    } else if (opts.regex && v.length > 2 && v.startsWith('/') && v.endsWith('/')) {
      const src = v.slice(1, -1);
      if (!unsafeRegex(src)) m.regexes.push(new RegExp(src, 'i'));
    } else if (opts.masks && /[*?]/.test(v)) {
      m.regexes.push(maskToRegex(v));
    } else {
      m.exact.add(opts.lower === false ? v : v.toLowerCase());
    }
  }
  return m;
}

export function matches(m: Matcher, value: string | null | undefined, lower = true): boolean {
  if (value === null || value === undefined || value === '') return m.empty;
  if (m.exact.has(lower ? value.toLowerCase() : value)) return true;
  const capped = value.length > REGEX_INPUT_CAP ? value.slice(0, REGEX_INPUT_CAP) : value;
  return m.regexes.some((r) => r.test(capped));
}

/** "1.2.10" vs "1.10" style comparison. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[._-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[._-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}
