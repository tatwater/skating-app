import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_SITE_PATH, sitePath } from './sitePath';

describe('sitePath', () => {
  it.each([
    ['/report/r1', '/report/r1'],
    ['/water/abc?tab=hazards#map', '/water/abc?tab=hazards#map'],
    ['/admin/inbox?q=thin%20ice#t1', '/admin/inbox?q=thin%20ice#t1'],
    ['/', '/'],
    ['/u/ada?next=%2F%2Fnot-a-path', '/u/ada?next=%2F%2Fnot-a-path'],
    ['/search?q=50%25', '/search?q=50%25'],
    ['/a/../b', '/b'],
  ])('keeps a path on this site: %s', (path, kept) => expect(sitePath(path)).toBe(kept));

  it.each([
    ['nothing', ''],
    ['not a string', 42],
    ['another site', 'https://evil.example/x'],
    ['a protocol-relative host', '//evil.example/x'],
    ['three slashes', '///evil.example'],
    ['a host made by resolving dot segments', '/..//evil.example'],
    ['a host made by resolving, further in', '/a/../..//evil.example/x'],
    ['an encoded host made by resolving', '/./%2fevil.example'],
    ['a backslash host', '/\\evil.example'],
    ['a backslash further in', '/report\\..\\x'],
    ['a script', 'javascript:alert(1)'],
    ['a script behind a slash-less path', 'report/r1'],
    ['a tab that browsers drop', '/\t/evil.example'],
    ['a newline', '/report/r1\nSet-Cookie: x'],
    ['an encoded host', '/%2Fevil.example'],
    ['an encoded host, upper or lower', '/%2f%2Fevil.example'],
    ['an encoded backslash', '/%5Cevil.example'],
    ['a doubly encoded host', '/%252Fevil.example'],
    ['an encoded tab', '/%09/evil.example'],
    ['an encoded host behind a stray percent', '/%2Fevil.example%'],
    ['a host under five layers of encoding', '/%25252525252Fevil.example'],
    ['harmless text under too many layers', '/%252525252578'],
    ['too long', `/${'a'.repeat(MAX_SITE_PATH)}`],
  ])('refuses %s', (_, value) => expect(sitePath(value)).toBeNull());

  it('never returns anything that leaves this site, whatever it is handed', () => {
    const piece = fc.oneof(
      fc.constantFrom('/', '//', '\\', '%2F', '%2f', '%5C', '%5c', '%25', '%09', '%0A', ':', '@'),
      fc.constantFrom('javascript:', 'https:', 'evil.example', '..', '.', '?', '#', '\t', '\n'),
      fc.string({ maxLength: 4 }),
    );
    fc.assert(
      fc.property(
        fc.array(piece, { maxLength: 8 }).map((parts) => parts.join('')),
        (value) => {
          const kept = sitePath(value);
          if (kept === null) return;
          // What it returns resolves on our origin from any page of ours, and reads as a plain path.
          for (const from of ['https://skate.report/', 'https://skate.report/a/b?c#d']) {
            expect(new URL(kept, from).origin).toBe('https://skate.report');
          }
          expect(kept.startsWith('/')).toBe(true);
          expect(kept.startsWith('//')).toBe(false);
          expect(kept).not.toMatch(/\\|%5c/i);
          expect(sitePath(kept)).toBe(kept);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it('refuses every host, however it is dressed', () => {
    const dress = fc.constantFrom(
      (h: string) => `//${h}`,
      (h: string) => `/\\${h}`,
      (h: string) => `/%2F${h}`,
      (h: string) => `/%5C${h}`,
      (h: string) => `/%252F${h}`,
      (h: string) => `/%09/${h}`,
      (h: string) => `https://${h}/`,
      (h: string) => `javascript:${h}`,
    );
    fc.assert(
      fc.property(fc.domain(), dress, (host, dressed) => {
        expect(sitePath(dressed(host))).toBeNull();
      }),
    );
  });
});
