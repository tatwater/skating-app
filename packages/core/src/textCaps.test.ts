import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  externalIdFits,
  isSupportRoute,
  isSupportViewport,
  MAX_APPROACH_PATH_POINTS,
  MAX_EXTERNAL_ID_CHARS,
  MAX_FEEDBACK_LENGTH,
  MAX_PLACE_NAME_CHARS,
  MAX_SUPPORT_BODY_LENGTH,
  MAX_SUPPORT_CONTEXT_LABEL_LENGTH,
  MAX_SUPPORT_REPLY_LENGTH,
  MAX_SUPPORT_ROUTE_LENGTH,
  MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH,
  MAX_SUPPORT_VIEWPORT_LENGTH,
  nameTooLong,
  thinPath,
} from './textCaps';

describe('the text caps (B01-3h)', () => {
  it('a name at the cap passes; one past it says what and how long', () => {
    expect(nameTooLong('x'.repeat(MAX_PLACE_NAME_CHARS), 'A bay’s name')).toBeNull();
    // Measured as given: padding counts, since some writers store the string as it arrived.
    expect(nameTooLong(` ${'x'.repeat(MAX_PLACE_NAME_CHARS)} `, 'A bay’s name')).not.toBeNull();
    expect(nameTooLong('x'.repeat(MAX_PLACE_NAME_CHARS + 1), 'A bay’s name')).toBe(
      `A bay’s name is ${MAX_PLACE_NAME_CHARS + 1} characters; keep it to ${MAX_PLACE_NAME_CHARS}.`,
    );
  });

  it('an id at the cap fits; one past it does not', () => {
    expect(externalIdFits('n'.repeat(MAX_EXTERNAL_ID_CHARS))).toBe(true);
    expect(externalIdFits('n'.repeat(MAX_EXTERNAL_ID_CHARS + 1))).toBe(false);
  });

  it('a thinned walk keeps its ends and at most the cap, and a short one is untouched', () => {
    fc.assert(
      fc.property(fc.array(fc.integer(), { minLength: 1, maxLength: 2_000 }), (path) => {
        const thin = thinPath(path);
        expect(thin.length).toBeLessThanOrEqual(MAX_APPROACH_PATH_POINTS);
        expect(thin[0]).toBe(path[0]);
        expect(thin.at(-1)).toBe(path.at(-1));
        if (path.length <= MAX_APPROACH_PATH_POINTS) expect(thin).toEqual(path);
      }),
    );
  });
});

describe('a support ticket’s caps and what it attaches (B06)', () => {
  it('holds Feedback under the ticket body’s cap, and a reply to the body’s', () => {
    expect(MAX_SUPPORT_BODY_LENGTH).toBe(5_000);
    expect(MAX_FEEDBACK_LENGTH).toBe(2_000);
    expect(MAX_FEEDBACK_LENGTH).toBeLessThan(MAX_SUPPORT_BODY_LENGTH);
    expect(MAX_SUPPORT_REPLY_LENGTH).toBe(MAX_SUPPORT_BODY_LENGTH);
  });

  it('takes a bare pathname up to its cap, and nothing past it', () => {
    expect(isSupportRoute('/')).toBe(true);
    expect(isSupportRoute('/lakes/round-pond')).toBe(true);
    expect(isSupportRoute(`/${'a'.repeat(MAX_SUPPORT_ROUTE_LENGTH - 1)}`)).toBe(true);
    expect(isSupportRoute(`/${'a'.repeat(MAX_SUPPORT_ROUTE_LENGTH)}`)).toBe(false);
    expect(isSupportRoute('')).toBe(false);
    expect(isSupportRoute('lakes')).toBe(false);
    expect(isSupportRoute('https://skate.report/lakes')).toBe(false);
    expect(isSupportRoute('/lakes?q=me')).toBe(false);
    expect(isSupportRoute('/lakes#top')).toBe(false);
  });

  it('never takes a route another host could hide in, nor one carrying a space or a control character', () => {
    // Two slashes are a host to a browser; a backslash is a slash to some.
    expect(isSupportRoute('//evil.example/x')).toBe(false);
    expect(isSupportRoute('/\\evil.example/x')).toBe(false);
    expect(isSupportRoute('/lakes\\round-pond')).toBe(false);
    expect(isSupportRoute('/lakes/round pond')).toBe(false);
    expect(isSupportRoute('/lakes\tpond')).toBe(false);
    expect(isSupportRoute('/lakes\npond')).toBe(false);
    expect(isSupportRoute('/lakes\rpond')).toBe(false);
    expect(isSupportRoute('/lakes\u0000')).toBe(false);
    expect(isSupportRoute('/lakes\u001f')).toBe(false);
    expect(isSupportRoute('/lakes\u007f')).toBe(false);
    expect(isSupportRoute('/lakes\u00a0pond')).toBe(false);
    // C1 controls, past DEL.
    expect(isSupportRoute('/lakes\u0080')).toBe(false);
    expect(isSupportRoute('/lakes\u0085pond')).toBe(false);
    expect(isSupportRoute('/lakes\u009f')).toBe(false);
  });

  it('never takes a format character: a bidi override that would read the path line reversed, or one that hides', () => {
    for (const c of [
      '\u202a',
      '\u202b',
      '\u202c',
      '\u202d',
      '\u202e',
      '\u2066',
      '\u2067',
      '\u2068',
      '\u2069',
      '\u200e',
      '\u200f',
      '\u061c',
      '\u200b',
      '\u200d',
      '\u2060',
      '\ufeff',
      '\u00ad',
    ]) {
      expect(isSupportRoute(`/u/${c}`)).toBe(false);
      expect(isSupportRoute(`/lakes/${c}round-pond`)).toBe(false);
    }
    // Letters from any script are a path, as an accent is.
    expect(isSupportRoute('/u/åsa')).toBe(true);
    expect(isSupportRoute('/u/عمر')).toBe(true);
    // A slash later on is a path, as is an encoded space.
    expect(isSupportRoute('/lakes//round-pond')).toBe(true);
    expect(isSupportRoute('/lakes/round%20pond')).toBe(true);
  });

  it('anything it takes starts with one slash and holds nothing it forbids', () => {
    const forbidden = /[\\\s\p{Cc}\p{Cf}?#]/u;
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ maxLength: MAX_SUPPORT_ROUTE_LENGTH + 5 }),
          fc.string({ maxLength: MAX_SUPPORT_ROUTE_LENGTH, unit: 'binary' }).map((s) => `/${s}`),
          fc
            .array(
              fc.constantFrom(
                ...['/', '\\', ' ', '\n', '\u0000', '\u007f', '\u0085', '\u009f', '?', '#'],
                ...['\u202e', '\u2066', '\u200b', '\ufeff', '\u00ad', 'a', '-', 'å'],
              ),
              { maxLength: 12 },
            )
            .map((cs) => cs.join('')),
        ),
        (s) => {
          if (!isSupportRoute(s)) return;
          expect(s.startsWith('/')).toBe(true);
          expect(s.startsWith('//')).toBe(false);
          expect(s).not.toMatch(forbidden);
          expect(s.length).toBeLessThanOrEqual(MAX_SUPPORT_ROUTE_LENGTH);
        },
      ),
    );
  });

  it('never takes a page carrying a query string or a hash, whatever else it holds', () => {
    fc.assert(
      fc.property(fc.string(), fc.constantFrom('?', '#'), fc.string(), (a, mark, b) => {
        expect(isSupportRoute(`/${a}${mark}${b}`)).toBe(false);
      }),
    );
  });

  it('takes a route exactly when it is a single-slash-led pathname of allowed characters within the cap', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: MAX_SUPPORT_ROUTE_LENGTH + 20 }), (s) => {
        const expected =
          s.startsWith('/') &&
          !s.startsWith('//') &&
          s.length <= MAX_SUPPORT_ROUTE_LENGTH &&
          ![...s].some(
            (c) => '?#\\'.includes(c) || /\s/.test(c) || c <= '\u001f' || c === '\u007f',
          );
        expect(isSupportRoute(s)).toBe(expected);
      }),
    );
  });

  it('takes a screen size as <width>x<height>, digits only, up to its cap', () => {
    expect(isSupportViewport('1280x720')).toBe(true);
    expect(isSupportViewport('99999x99999')).toBe(true);
    expect('99999x99999'.length).toBe(MAX_SUPPORT_VIEWPORT_LENGTH);
    expect(isSupportViewport('999999x99999')).toBe(false);
    expect(isSupportViewport('1280X720')).toBe(false);
    expect(isSupportViewport('1280x')).toBe(false);
    expect(isSupportViewport('x720')).toBe(false);
    expect(isSupportViewport('1280 x 720')).toBe(false);
    expect(isSupportViewport('-1x720')).toBe(false);
    expect(isSupportViewport('1280.5x720')).toBe(false);
    expect(isSupportViewport('1280x720\n')).toBe(false);
    expect(isSupportViewport('')).toBe(false);
  });

  it('takes any two numbers that fit, and never anything with a non-digit beside the x', () => {
    fc.assert(
      fc.property(fc.nat({ max: 99_999 }), fc.nat({ max: 99_999 }), (w, h) => {
        expect(isSupportViewport(`${w}x${h}`)).toBe(true);
      }),
    );
    fc.assert(
      fc.property(fc.string({ maxLength: 11 }), (s) => {
        if (!/^[0-9]+x[0-9]+$/.test(s)) expect(isSupportViewport(s)).toBe(false);
      }),
    );
  });

  it('leaves room for every real context label and a Sentry event id, dashed or not', () => {
    expect(MAX_SUPPORT_CONTEXT_LABEL_LENGTH).toBe(100);
    expect(MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH).toBe(64);
    const eventId = crypto.randomUUID();
    expect(eventId.length).toBeLessThanOrEqual(MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH);
    expect(eventId.replaceAll('-', '')).toHaveLength(32);
  });
});
