import { readFileSync } from 'node:fs';
import { createContext, Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { emailText, type ScannedTag, scanTag } from './emailText';

/**
 * `job()`, stopped from outside once it has run `ms`: node's `vm` watchdog thread ends a script
 * that runs past its timeout, functions it calls included, so a scan that never ends fails here with
 * "Script execution timed out" instead of freezing the test worker. On Node 26.13 it stopped the
 * review's hang, and a warmed-up stalling loop that keeps reading characters; it did not stop a
 * warmed-up `scanTag` mutant whose stalling step undoes its own `j++` (the optimized loop then does
 * nothing at all), which it stopped only under `--no-opt`. So it is a backstop; the proof is
 * {@link counted}, whose step check throws from inside the loop itself.
 */
const slot: { job: () => unknown; result: unknown } = { job: () => undefined, result: undefined };
const context = createContext({ run: () => (slot.result = slot.job()) });
const runSlot = new Script('run()');
function bounded<T>(job: () => T, ms: number): T {
  slot.job = job;
  runSlot.runInContext(context, { timeout: ms });
  return slot.result as T;
}

/**
 * `scanTag` with its steps counted, throwing at the first wrong one: each step must read the index
 * just after the last, inside `s`, and a scan must stop at the `>` it reports or at the end of `s`.
 */
function counted(s: string, from = 0): ScannedTag {
  let next = from;
  const tag = scanTag(s, from, (at) => {
    if (at !== next || at >= s.length)
      throw new Error(`a step read ${at}, not ${next}, on ${JSON.stringify(s)}`);
    next = at + 1;
  });
  const stop = tag.end >= 0 ? tag.end + 1 : Math.max(from, s.length);
  if (next !== stop || (tag.end >= 0 && s[tag.end] !== '>')) {
    throw new Error(`${JSON.stringify(s)} stopped at ${next}, not ${stop}`);
  }
  return tag;
}

type State =
  | 'beforeName'
  | 'name'
  | 'afterName'
  | 'beforeValue'
  | 'double'
  | 'single'
  | 'unquoted'
  | 'afterQuoted'
  | 'selfClosing';

/**
 * The WHATWG tokenizer's attribute states as the standard words them, "reconsume" and all: a second
 * reading of the same rules, written the way that can stall, so it carries its own step budget. Its
 * attribute list keeps the first of each name, and a NUL reads as U+FFFD, as in a browser.
 */
function oracle(s: string): ScannedTag {
  const attrs = new Map<string, string>();
  let name = '';
  let value = '';
  let inValue = false;
  const finishName = () => {
    if (!attrs.has(name)) {
      attrs.set(name, '');
      inValue = true;
    } else inValue = false;
  };
  const finishValue = () => {
    if (inValue) attrs.set(name, value);
    inValue = false;
  };
  const result = (end: number, _selfClosing: boolean): ScannedTag => ({
    end,
    classValue: attrs.get('class') ?? null,
    typeValue: attrs.get('type') ?? null,
    styleValue: attrs.get('style') ?? null,
  });
  let state: State = 'beforeName';
  let j = 0;
  let budget = 4 * s.length + 4;
  while (j < s.length) {
    if (--budget < 0) throw new Error(`oracle stalled on ${JSON.stringify(s)}`);
    const ch = s[j] === '\0' ? '�' : (s[j] as string);
    const ws = ch === ' ' || ch === '\t' || ch === '\n';
    switch (state) {
      case 'beforeName':
        if (ws) j++;
        else if (ch === '/' || ch === '>') state = 'afterName';
        else if (ch === '=') {
          name = '=';
          state = 'name';
          j++;
        } else {
          name = '';
          state = 'name';
        }
        break;
      case 'name':
        if (ws || ch === '/' || ch === '>') {
          finishName();
          state = 'afterName';
        } else if (ch === '=') {
          finishName();
          value = '';
          state = 'beforeValue';
          j++;
        } else {
          name += ch;
          j++;
        }
        break;
      case 'afterName':
        if (ws) j++;
        else if (ch === '/') {
          state = 'selfClosing';
          j++;
        } else if (ch === '=') {
          value = '';
          state = 'beforeValue';
          j++;
        } else if (ch === '>') return result(j, false);
        else {
          inValue = false;
          name = '';
          state = 'name';
        }
        break;
      case 'beforeValue':
        if (ws) j++;
        else if (ch === '"' || ch === "'") {
          state = ch === '"' ? 'double' : 'single';
          j++;
        } else if (ch === '>') return result(j, false);
        else state = 'unquoted';
        break;
      case 'double':
      case 'single':
        if (ch === (state === 'double' ? '"' : "'")) {
          finishValue();
          state = 'afterQuoted';
        } else value += ch;
        j++;
        break;
      case 'unquoted':
        if (ws) {
          finishValue();
          state = 'beforeName';
          j++;
        } else if (ch === '>') {
          finishValue();
          return result(j, false);
        } else {
          value += ch;
          j++;
        }
        break;
      case 'afterQuoted':
        if (ws) {
          state = 'beforeName';
          j++;
        } else if (ch === '/') {
          state = 'selfClosing';
          j++;
        } else if (ch === '>') return result(j, false);
        else state = 'beforeName';
        break;
      case 'selfClosing':
        if (ch === '>') return result(j, true);
        state = 'beforeName';
        break;
    }
  }
  return result(-1, false);
}

/** A kept value with a NUL read as a browser reads it. */
const fffd = (value: string | null) => value?.replaceAll('\0', '\uFFFD') ?? null;

/** `scanTag`'s answer with a NUL read as a browser reads it, to compare with {@link oracle}. */
const asBrowser = (tag: ScannedTag): ScannedTag => ({
  end: tag.end,
  classValue: fffd(tag.classValue),
  typeValue: fffd(tag.typeValue),
  styleValue: fffd(tag.styleValue),
});

/** Whether two readings of a tag agree on its end and every kept value. */
const same = (a: ScannedTag, b: ScannedTag) =>
  a.end === b.end &&
  a.classValue === b.classValue &&
  a.typeValue === b.typeValue &&
  a.styleValue === b.styleValue;

/** A tag reading with no kept value but `values`. */
const tagOf = (end: number, values: Partial<ScannedTag> = {}): ScannedTag => ({
  end,
  classValue: null,
  typeValue: null,
  styleValue: null,
  ...values,
});

/** What emailText makes of a div with these attributes, words inside it, and words after it. */
const wrapped = (attrs: string) => bounded(() => emailText(`<div${attrs}>w</div>after`), 2_000);

describe('scanTag: the review’s hang, and its neighbors', () => {
  it('ends `<div a=b=" > " class=yahoo_quoted>` at its first `>`, as a browser does', () => {
    const input = '<div a=b=" > " class=yahoo_quoted>hello</div>';
    // `b="` is an unquoted value, so its `"` opens nothing and the first `>` ends the tag.
    expect(bounded(() => emailText(input), 2_000)).toBe('" class=yahoo_quoted>hello');
    expect(counted(input.toLowerCase(), 4)).toEqual(tagOf(11));
  });

  it('reads a quote as opening a value only where a value may start', () => {
    expect(wrapped(" a=b=' > ' class=yahoo_quoted")).toBe("' class=yahoo_quoted>w\nafter");
    expect(wrapped(' a=" > " class=yahoo_quoted')).toBe('> w\nafter');
    expect(wrapped(' a = " > " class = "yahoo_quoted"')).toBe('> w\nafter');
    // After a quoted value, `="` starts a name (`="x`), not a value.
    expect(wrapped(' a="b"="x>" class=yahoo_quoted')).toBe('" class=yahoo_quoted>w\nafter');
    // A quote in a name, or inside an unquoted value, is a character of it.
    expect(wrapped(' a"b=c class=yahoo_quoted')).toBe('> w\nafter');
    expect(wrapped(' class=yahoo_quoted"')).toBe('w\nafter');
  });

  it('reads a lone `=` as a name, and `= =` as a name and its value', () => {
    expect(wrapped(' = class=yahoo_quoted')).toBe('> w\nafter');
    expect(wrapped(' = = class=yahoo_quoted')).toBe('w\nafter');
    expect(wrapped(' == class=yahoo_quoted')).toBe('w\nafter');
    expect(wrapped('= class=yahoo_quoted')).toBe('w\nafter'); // `div=` is the tag's name
  });

  it('lets a value left open take the rest of the email, as a browser does', () => {
    expect(wrapped(' class="yahoo_quoted')).toBe('');
    expect(wrapped(" a=b='x c=\"y' class=yahoo_quoted")).toBe('');
    expect(bounded(() => emailText('a<div class="'), 2_000)).toBe('a');
    expect(bounded(() => emailText("a<div x='"), 2_000)).toBe('a');
  });

  it('gives a class with no value the empty class, and the first class wins', () => {
    expect(wrapped(' class')).toBe('w\nafter');
    expect(wrapped(' x class')).toBe('w\nafter');
    expect(wrapped(' class=')).toBe('w\nafter');
    expect(wrapped(' class= ')).toBe('w\nafter');
    expect(wrapped(' class class=yahoo_quoted')).toBe('w\nafter');
    expect(wrapped(' class/class=yahoo_quoted')).toBe('w\nafter');
    expect(counted(' class')).toEqual(tagOf(-1));
    expect(counted(' class=>')).toEqual(tagOf(7, { classValue: '' }));
    expect(counted(' class/>')).toEqual(tagOf(7, { classValue: '' }));
  });

  it('keeps `>`, `<` and `/` inside a quoted value, and `/` inside an unquoted one', () => {
    expect(wrapped(' class="yahoo_quoted >"')).toBe('> w\nafter');
    expect(wrapped(" class='a<b yahoo_quoted'")).toBe('> w\nafter');
    expect(wrapped(' class="yahoo_quoted"/')).toBe('> w\nafter');
    expect(wrapped(' class=yahoo_quoted/')).toBe('w\nafter');
    expect(wrapped(' class=yahoo_quoted /')).toBe('> w\nafter');
    expect(wrapped(' / / class=yahoo_quoted')).toBe('> w\nafter');
  });

  it('reads a `/` as part of an unquoted value, and closes a foreign element at any `/>`', () => {
    expect(counted(' a=b/>')).toEqual(tagOf(5));
    expect(counted(' class=b/>')).toEqual(tagOf(9, { classValue: 'b/' }));
    expect(bounded(() => emailText('a<svg a="b"/>b'), 2_000)).toBe('ab');
    // `b/` is the value, and a browser leaves this `<svg>` open; read as closed, the words show.
    expect(bounded(() => emailText('a<svg a=b/>b'), 2_000)).toBe('ab');
  });

  it('keeps the first class, type and style, each in one pass', () => {
    const all = ' type=cite style="border:none" class=q>';
    expect(counted(all)).toEqual(
      tagOf(all.length - 1, { classValue: 'q', typeValue: 'cite', styleValue: 'border:none' }),
    );
    const twice = ' style=a style=b type type=x>';
    expect(counted(twice)).toEqual(tagOf(twice.length - 1, { typeValue: '', styleValue: 'a' }));
    const near = ' typex=1 styles=2 classy=3 typ=4>';
    expect(counted(near)).toEqual(tagOf(near.length - 1));
  });

  it('treats NUL and control characters as characters of a name or value, never as space', () => {
    expect(wrapped(' class="yahoo_quoted\0"')).toBe('w\nafter');
    expect(wrapped(' class=\x01yahoo_quoted')).toBe('w\nafter');
    expect(wrapped(' \x0bclass=yahoo_quoted')).toBe('w\nafter');
    expect(wrapped(' class="a\x0byahoo_quoted"')).toBe('w\nafter');
    expect(wrapped(' \0="x>" class=yahoo_quoted')).toBe('> w\nafter');
    expect(bounded(() => emailText('<div\0class=yahoo_quoted>w</div>'), 2_000)).toBe('w');
  });

  it('reads the class of a tag scanned from any index, the end of the email included', () => {
    expect(counted('', 0)).toEqual(tagOf(-1));
    expect(counted('<div>', 5)).toEqual(tagOf(-1));
    expect(counted('<div class=x>', 4).classValue).toBe('x');
  });
});

describe('scanTag’s shape', () => {
  it('moves its index only in its one loop’s header, and has no other loop', () => {
    // The file's own text: `scanTag.toString()` has the coverage's counters in it.
    const file = readFileSync(new URL('./emailText.ts', import.meta.url), 'utf8');
    const written = /^export function scanTag\([\s\S]*?^}$/m.exec(file)?.[0] ?? '';
    const source = written.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const header = /for \(let j = from; j < lower\.length; j\+\+\)/g;
    expect(source.match(header)).toHaveLength(1);
    const body = source.replace(header, '');
    expect(body).not.toMatch(/\bj\s*(?:[-+*/%&|^]|<<|>>>?|\?\?|&&|\|\|)?=(?!=)/); // j = …, j += …
    expect(body).not.toMatch(/\bj\s*(?:\+\+|--)|(?:\+\+|--)\s*j\b/);
    expect(body).not.toMatch(/\b(?:for|while|do)\b/);
  });
});

describe('scanTag on every short string', () => {
  /**
   * One symbol for each way its steps branch: `class` (spelled as one symbol, so it can sit in any
   * position), an ordinary character, and `=`, both quotes, a space, `>` and `/`. LF and tab take
   * the space's path, and `<`, NUL and every other character the ordinary one's.
   */
  const STEPS = ['class', 'x', '=', '"', "'", ' ', '>', '/'];
  /**
   * For the comparison with the standard, every kept name and the characters a browser reads
   * differently from an ordinary one in some state (`<`, NUL, LF), as well.
   */
  const NAMES = ['class', 'style', 'type', 'x', '<', '\0', '=', '"', "'", ' ', '\n', '>', '/'];
  /** How many strings of at most `n` symbols an alphabet spells, the empty string included. */
  const strings = (alphabet: readonly string[], n: number) =>
    (alphabet.length ** (n + 1) - 1) / (alphabet.length - 1);

  /** Calls `check` on every string of at most `max` symbols; returns how many it checked. */
  function everyString(alphabet: readonly string[], max: number, check: (s: string) => void) {
    let count = 0;
    const visit = (s: string, symbols: number) => {
      check(s);
      count++;
      if (symbols < max) for (const a of alphabet) visit(s + a, symbols + 1);
    };
    visit('', 0);
    return count;
  }

  /** `strings(n)`, for a test's name. */
  const all = (alphabet: readonly string[], n: number) =>
    `all ${strings(alphabet, n).toLocaleString('en-US')} strings of up to ${n} symbols`;

  it(`takes one step per character and stops, on ${all(STEPS, 6)}`, () => {
    const checked = bounded(() => everyString(STEPS, 6, (s) => counted(s)), 15_000);
    expect(checked).toBe(strings(STEPS, 6));
  });

  it(`reads what the standard reads, on ${all(NAMES, 5)}`, () => {
    const checked = bounded(
      () =>
        everyString(NAMES, 5, (s) => {
          const tag = counted(s);
          const want = oracle(s);
          if (!same(asBrowser(tag), want)) {
            throw new Error(
              `${JSON.stringify(s)}: ${JSON.stringify(tag)}, not ${JSON.stringify(want)}`,
            );
          }
          // Whatever follows a tag's `>` is not the tag's.
          if (
            tag.end >= 0 &&
            tag.end < s.length - 1 &&
            !same(scanTag(s.slice(0, tag.end + 1), 0), tag)
          ) {
            throw new Error(`${JSON.stringify(s)} read past its end`);
          }
        }),
      15_000,
    );
    expect(checked).toBe(strings(NAMES, 5));
  });

  it(`and emailText ends on ${all(STEPS, 5)}, as a div's or a blockquote's attributes`, () => {
    const checked = bounded(
      () =>
        everyString(STEPS, 5, (s) => {
          emailText(`<div${s}>w</div>a`);
          emailText(`<blockquote${s}>w</blockquote>a`);
          emailText(`<svg${s}>w<div>a</div>`);
        }),
      15_000,
    );
    expect(checked).toBe(strings(STEPS, 5));
  });
});

describe('scanTag stays linear on a megabyte of attribute soup', () => {
  const MB = 1_000_000;
  const cases: Record<string, string> = {
    'the review’s attribute, repeated': `<div${' a=b=" > "'.repeat(MB / 11)} class=yahoo_quoted>x`,
    'equals signs': `<div ${'='.repeat(MB)}>x`,
    'equals and spaces': `<div ${'= '.repeat(MB / 2)}>x`,
    'double quotes': `<div ${'"'.repeat(MB)}>x`,
    'single quotes': `<div ${"'".repeat(MB)}>x`,
    'unquoted values opening quotes': `<div ${'a=b="'.repeat(MB / 5)}`,
    'values made of equals and quotes': `<div ${'a="="'.repeat(MB / 5)}>x`,
    slashes: `<div ${'/'.repeat(MB)}>x`,
    'NUL characters': `<div ${'\0'.repeat(MB)}>x`,
    'control characters': `<div ${'\x01\x0b'.repeat(MB / 2)}>x`,
    'class, over and over': `<div ${'class '.repeat(MB / 6)}>x`,
    'class=, over and over': `<div ${'class='.repeat(MB / 6)}>x`,
    'tags of soup': '<div a=b=" > "/=>'.repeat(MB / 17),
    'a wrapper class a megabyte long': `<div class="${'yahoo_quoted '.repeat(MB / 13)}">x`,
  };

  for (const [what, input] of Object.entries(cases)) {
    it(what, () => {
      const started = performance.now();
      bounded(() => emailText(input), 5_000);
      expect(performance.now() - started).toBeLessThan(5_000);
    });
  }
});
