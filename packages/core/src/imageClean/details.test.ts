/**
 * **The closed list of refusal codes** (`details.ts`): each a literal of one shape, each reason a
 * refusal names given one, and nothing else read as one.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detailOf, IMAGE_CLEAN_DETAILS, REFUSAL_REASONS } from './details';
import { cleanImage, IMAGE_CLEAN_DETAILS as EXPORTED } from './index';

describe('the refusal codes', () => {
  it('are sorted, distinct, frozen, and each a module and a name', () => {
    expect([...IMAGE_CLEAN_DETAILS].sort()).toEqual(IMAGE_CLEAN_DETAILS);
    expect(new Set(IMAGE_CLEAN_DETAILS).size).toBe(IMAGE_CLEAN_DETAILS.length);
    expect(Object.isFrozen(IMAGE_CLEAN_DETAILS)).toBe(true);
    for (const d of IMAGE_CLEAN_DETAILS) {
      expect(d).toMatch(/^(heif|jpeg|png|webp|zlib|icc|exif|xmp|image)\.[a-z][A-Za-z0-9]*$/);
    }
    expect(EXPORTED).toBe(IMAGE_CLEAN_DETAILS);
  });

  it('give each reason its code, and anything else the internal one', () => {
    expect(detailOf('a parameter set too long')).toBe('heif.parameterSetTooLong');
    expect(detailOf('an alpha plane')).toBe('heif.alphaPlane');
    expect(detailOf('open-ended extent')).toBe('heif.openEndedExtent');
    expect(detailOf('a JPEG coding we do not keep')).toBe('jpeg.jpegCodingWeDoNotKeep');
    for (const other of ['', 'x', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(detailOf(other)).toBe('image.internal');
    }
  });

  it('come with every refusal, and only with one', () => {
    const r = cleanImage(new Uint8Array(4));
    expect(r).toEqual({ ok: false, why: 'notAnImage', detail: 'image.notAnImage' });
    for (const d of [
      'image.overSizeCap',
      'image.outputTooLarge',
      'image.typeChanged',
      'image.internal',
    ]) {
      expect(IMAGE_CLEAN_DETAILS).toContain(d);
    }
  });
});

/** `src` with its comments blanked to spaces (lines kept), its strings as written. */
function withoutComments(src: string): string {
  let out = '';
  for (let i = 0; i < src.length; ) {
    const c = src[i] as string;
    const next = src[i + 1];
    let j = i + 1;
    if (c === '/' && next === '/')
      j = src.indexOf('\n', i) === -1 ? src.length : src.indexOf('\n', i);
    else if (c === '/' && next === '*') j = src.indexOf('*/', i + 2) + 2;
    else if (c === "'" || c === '"' || c === '`') {
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      j++;
    }
    const part = src.slice(i, j);
    out += c === '/' && (next === '/' || next === '*') ? part.replace(/[^\n]/g, ' ') : part;
    i = j;
  }
  return out;
}

/** The top-level parts of the bracketed list opening at `open` (a call's arguments, an object's entries). */
function partsAt(src: string, open: number): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < src.length; i++) {
    const c = src[i] as string;
    if (c === "'" || c === '"' || c === '`') {
      i++;
      while (src[i] !== c) i += src[i] === '\\' ? 2 : 1;
    } else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth === 0) {
      parts.push(src.slice(start, i));
      return parts.map((a) => a.trim()).filter((a) => a !== '');
    } else if (c === ',' && depth === 1) {
      parts.push(src.slice(start, i));
      start = i + 1;
    }
  }
  throw new Error('a list that never closes');
}

const LITERAL = /^'([^'\\]*)'$/;

/**
 * **Every reason the module's own source throws**, read from its text: each call of a refusal
 * helper, and each argument that isn't a literal one of the named typed lookups, whose own entries
 * are then read. Anything else is returned in `loose`.
 */
function thrownReasons(): { thrown: Map<string, number>; loose: string[] } {
  const dir = import.meta.dirname;
  const files = (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .sort();
  const thrown = new Map<string, number>();
  const loose: string[] = [];
  const lookups = new Map<string, number>();
  const take = (file: string, arg: string | undefined) => {
    const m = LITERAL.exec(arg ?? '');
    if (m === null) loose.push(`${file}: ${arg}`);
    else thrown.set(m[1] as string, (thrown.get(m[1] as string) ?? 0) + 1);
  };
  const calls = (src: string, name: string) =>
    [...src.matchAll(new RegExp(`(?<![\\w$.])(?<!function )${name}\\(`, 'g'))].map((m) =>
      partsAt(src, (m.index as number) + m[0].length - 1),
    );
  for (const file of files) {
    const src = withoutComments(readFileSync(`${dir}/${file}`, 'utf8'));
    for (const name of ['malformed', 'dataFault', 'unsupported', 'tooLarge', 'croppedContent']) {
      for (const args of calls(src, name)) {
        if (args.length === 1 && LITERAL.test(args[0] as string)) take(file, args[0]);
        else {
          const key = `${file}: ${args.join(', ')}`;
          lookups.set(key, (lookups.get(key) ?? 0) + 1);
        }
      }
    }
  }
  // The named typed lookups, each where it is and as often, and what each can hand a site.
  const LOOKUPS = {
    'heif.ts: fixed[1]': 1,
    'heif.ts: where': 2,
    'png.ts: SIZE_WHERE[type]': 1,
  };
  for (const [key, n] of lookups) {
    if (LOOKUPS[key as keyof typeof LOOKUPS] !== n) loose.push(`${key} (${n} sites)`);
  }
  const heif = withoutComments(readFileSync(`${dir}/heif.ts`, 'utf8'));
  const png = withoutComments(readFileSync(`${dir}/png.ts`, 'utf8'));
  for (const args of calls(heif, 'one'))
    take('heif.ts one', args.length === 2 ? args[1] : undefined);
  for (const args of calls(heif, 'expectFull')) take('heif.ts expectFull', args[2]);
  const table = (src: string, name: string) => {
    const at = src.indexOf(`const ${name}:`);
    return partsAt(src, src.indexOf('{', src.indexOf('=', at)));
  };
  for (const entry of table(heif, 'FIXED_PROPERTY_SIZE')) {
    take('heif.ts FIXED_PROPERTY_SIZE', /^\w+: \[\d+, ('[^']*')\]$/.exec(entry)?.[1] ?? entry);
  }
  for (const entry of table(png, 'SIZE_WHERE')) {
    take('png.ts SIZE_WHERE', /^\w+: ('[^']*')$/.exec(entry)?.[1] ?? entry);
  }
  return { thrown, loose };
}

const HELPERS = ['malformed', 'dataFault', 'unsupported', 'tooLarge', 'croppedContent'];
const CLASSES = ['Refusal', 'Malformed', 'DataFault', 'Unsupported', 'TooLarge', 'CroppedContent'];

/**
 * `src` (its comments already blanked) with the text of its strings blanked too, quotes and lines
 * kept: a template's `${…}` parts stay, so a call inside one is still read.
 */
function withoutStrings(src: string): string {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i] as string;
    if (c !== "'" && c !== '"' && c !== '`') {
      out += c;
      continue;
    }
    out += c;
    for (i++; i < src.length && src[i] !== c; i++) {
      if (src[i] === '\\') {
        out += '  ';
        i++;
      } else if (c === '`' && src[i] === '$' && src[i + 1] === '{') {
        let depth = 0;
        for (; i < src.length; i++) {
          out += src[i];
          if (src[i] === '{') depth++;
          else if (src[i] === '}' && --depth === 0) break;
        }
      } else out += src[i] === '\n' ? '\n' : ' ';
    }
    out += src[i] ?? '';
  }
  return out;
}

/**
 * **Every reference to a refusal helper or class that is not one of the plain forms** — so no
 * refusal reaches a caller past {@link thrownReasons}' reading: an import of it under its own name;
 * a helper called directly (its argument read there); a class tested with `instanceof`; and in
 * `bytes.ts` alone, the definitions and the `new` each helper throws. An alias, a namespace
 * (`import * as`, a member read), a helper passed or stored as a value, a local of the same name,
 * and `new Malformed(` anywhere else are each returned.
 */
function strayReferences(): string[] {
  const dir = import.meta.dirname;
  const files = (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .sort();
  const stray: string[] = [];
  const names = new RegExp(`(?<![\\w$])(${[...HELPERS, ...CLASSES].join('|')})(?![\\w$])`, 'g');
  for (const file of files) {
    const src = withoutStrings(withoutComments(readFileSync(`${dir}/${file}`, 'utf8')));
    const home = file === 'bytes.ts';
    if (/\bimport\s*\*|\bimport\s*\(|\brequire\s*\(/.test(src)) stray.push(`${file}: a namespace`);
    const imports = [...src.matchAll(/\b(?:import|export)\s*(?:type\s*)?\{[^}]*\}/g)].map(
      (m) => [m.index as number, (m.index as number) + m[0].length] as const,
    );
    for (const m of src.matchAll(names)) {
      const at = m.index as number;
      const name = m[1] as string;
      const before = src.slice(Math.max(0, at - 40), at);
      const after = src.slice(at + name.length, at + name.length + 40);
      const inList = imports.some(([from, to]) => at > from && at < to);
      const plain = inList
        ? /[{,]\s*(?:type\s+)?$/.test(before) && /^\s*[,}]/.test(after)
        : HELPERS.includes(name)
          ? /^\s*\(/.test(after) &&
            !/\.\s*$/.test(before) &&
            (!/\bfunction\s+$/.test(before) || home)
          : /\binstanceof\s+$/.test(before) ||
            (home &&
              (/\b(?:class|new)\s+$/.test(before) ||
                (name === 'Refusal' && /\bextends\s+$/.test(before))));
      if (!plain) stray.push(`${file}: ${before.trim().slice(-20)} ${name}${after.slice(0, 20)}`);
    }
  }
  return stray;
}

describe('the refusal reasons, read from the source that throws them', () => {
  const { thrown, loose } = thrownReasons();

  it('reach a caller only through the plain forms the reading sees', () => {
    expect(strayReferences()).toEqual([]);
  });

  it('are each a literal, or one of the named typed lookups whose entries are literals', () => {
    expect(loose).toEqual([]);
    // The reading found the sites at all: hundreds of them, in every format's module.
    expect([...thrown.values()].reduce((a, b) => a + b, 0)).toBeGreaterThan(300);
  });

  it('are each on the list', () => {
    expect([...thrown.keys()].filter((r) => detailOf(r) === 'image.internal')).toEqual([]);
  });

  it('leave no reason on the list that no site throws', () => {
    expect(REFUSAL_REASONS.filter((r) => !thrown.has(r))).toEqual([]);
  });
});
