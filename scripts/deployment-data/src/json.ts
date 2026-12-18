/**
 * Rows as JSON, read so that writing them back changes nothing.
 *
 * Convex's export writes a float as `2.0` and an int64 as `2`, and its import reads them back that
 * way (`"uniform"` in `generated_schema.jsonl`): rewritten through `JSON.stringify`, a float field
 * `2.0` becomes `2`, imports as an int64 and fails the schema (proven on a local backend,
 * 2026-12-17). So a row is written as it was read unless something in it must change, and a row that
 * changes is parsed with every number kept as its source text (`JSON.rawJSON`), which
 * `JSON.stringify` writes back verbatim.
 */

import { Stop } from './stop';

export type Row = Record<string, unknown>;

/** `JSON.parse`'s third reviver argument and `JSON.rawJSON` (Node 21+; not yet in TypeScript's lib). */
type Reviver = (key: string, value: unknown, context: { source?: string }) => unknown;
const J = JSON as unknown as {
  parse(text: string, reviver: Reviver): unknown;
  rawJSON(text: string): unknown;
  isRawJSON(value: unknown): boolean;
};

function parsed(line: string, where: string, reviver?: Reviver): Row {
  let value: unknown;
  try {
    value = reviver ? J.parse(line, reviver) : JSON.parse(line);
  } catch {
    // V8's message quotes the text it failed on: never repeat it.
    throw new Stop(`${where}: a line isn't valid JSON`);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Stop(`${where}: a line isn't a JSON object`);
  }
  return value as Row;
}

/** A row to read: numbers become JavaScript numbers. Never write this back. */
export function parseRow(line: string, where: string): Row {
  return parsed(line, where);
}

const keepNumbers: Reviver = (_key, value, context) =>
  typeof value === 'number' && context.source !== undefined ? J.rawJSON(context.source) : value;

/** A row to change and write back: every number stays its source text. */
export function parseLossless(line: string, where: string): Row {
  return parsed(line, where, keepNumbers);
}

/** Text a lossless row writes back as. */
export function stringifyRow(row: unknown): string {
  return JSON.stringify(row);
}

/** Whether a value is a number kept as its source text. */
export function isRawNumber(value: unknown): boolean {
  return J.isRawJSON(value);
}

/** Stable text for comparing two rows: keys sorted at every depth, numbers as written. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object' || isRawNumber(value))
    return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const entries = Object.entries(value as Row).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
}

/** Each step of a field path: a key, `[]` for an array's items, `{}` for a record's values. */
function steps(path: string): string[] {
  return path.match(/[^.[\]{}]+|\[\]|\{\}/g) ?? [];
}

/** The values at a field path (absent and null values left out). */
export function valuesAt(row: unknown, path: string): unknown[] {
  let current: unknown[] = [row];
  for (const step of steps(path)) {
    const next: unknown[] = [];
    for (const c of current) {
      if (step === '[]') {
        if (Array.isArray(c)) next.push(...c);
      } else if (step === '{}') {
        if (c !== null && typeof c === 'object' && !Array.isArray(c))
          next.push(...Object.values(c));
      } else if (
        c !== null &&
        typeof c === 'object' &&
        !Array.isArray(c) &&
        Object.hasOwn(c, step)
      ) {
        const v = (c as Row)[step];
        if (v !== undefined && v !== null) next.push(v);
      }
    }
    current = next;
  }
  return current;
}

/** Replaces each string at a field path by `fn`'s answer, in place; returns how many changed. */
export function mapStringsAt(row: Row, path: string, fn: (value: string) => string): number {
  const parts = steps(path);
  let changed = 0;
  const visit = (node: unknown, i: number): void => {
    if (node === null || typeof node !== 'object') return;
    const step = parts[i] as string;
    const last = i === parts.length - 1;
    const keys =
      step === '[]'
        ? Array.isArray(node)
          ? node.map((_, k) => k)
          : []
        : step === '{}'
          ? Array.isArray(node)
            ? []
            : Object.keys(node)
          : !Array.isArray(node) && Object.hasOwn(node, step)
            ? [step]
            : [];
    const holder = node as Record<string | number, unknown>;
    for (const k of keys) {
      const v = holder[k];
      if (last) {
        if (typeof v === 'string') {
          const to = fn(v);
          if (to !== v) {
            holder[k] = to;
            changed++;
          }
        }
      } else {
        visit(v, i + 1);
      }
    }
  };
  if (parts.length > 0) visit(row, 0);
  return changed;
}

/**
 * Every string inside a value, object keys included, offered to `fn`; returns the value with each
 * replaced by `fn`'s answer (rebuilt only where something changed). For an `any` field's walk.
 */
export function mapEveryString(value: unknown, fn: (text: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (value === null || typeof value !== 'object' || isRawNumber(value)) return value;
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((v) => {
      const to = mapEveryString(v, fn);
      if (to !== v) changed = true;
      return to;
    });
    return changed ? out : value;
  }
  let changed = false;
  const out: Row = {};
  for (const [k, v] of Object.entries(value as Row)) {
    const key = fn(k);
    const to = mapEveryString(v, fn);
    if (key !== k || to !== v) changed = true;
    out[key] = to;
  }
  return changed ? out : value;
}
