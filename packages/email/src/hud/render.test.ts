import { describe, expect, it } from 'vitest';
import { FIXTURES, PREVIEW_ASSETS } from '../fixtures';
import { DARK, LIGHT } from './palette';
import { DEV_SUBJECT_PREFIX, hudSubject, renderHud } from './render';
import { DEV_BANNER, type HudSpec } from './spec';
import { renderHudText } from './text';

const ASSETS = PREVIEW_ASSETS;
const render = (spec: HudSpec) => renderHud(spec, ASSETS);

/** D3: no email calls ice safe, skateable or good to go — not even in its fixtures. */
const VERDICT = /\b(safe to|is safe|are safe|unsafe to skate|skateable|good to go|all clear)\b/i;

describe('every email', () => {
  for (const [name, spec] of Object.entries(FIXTURES)) {
    it(`${name}: renders HTML and text with its subject, REF and footer`, async () => {
      const r = await render(spec);
      expect(r.html.startsWith('<!DOCTYPE html')).toBe(true);
      expect(r.subject).toBe(hudSubject(spec));
      // Both modes: the light colors inline, the dark ones in the scheme's media query.
      expect(r.html).toContain(LIGHT.card);
      expect(r.html).toContain('@media (prefers-color-scheme: dark)');
      expect(r.html).toContain(DARK.card);
      expect(r.html).toContain('name="color-scheme" content="light dark"');
      // The REF is on the card variant's meta line, in both parts.
      if (spec.ref && spec.variant !== 'light') {
        expect(r.html).toContain(`REF ${spec.ref}`);
        expect(r.text).toContain(`REF ${spec.ref}`);
      }
      expect(r.text).toContain(spec.footer.text);
      expect(r.text).not.toMatch(/<[a-z]/i);
      // The terms are the one exception: their disclaimer names the verdict in order to refuse it
      // ("It does not tell you whether ice is safe").
      if (name !== 'termsCopy') expect(`${r.subject}\n${r.text}`).not.toMatch(VERDICT);
    });
  }
});

describe('the layout', () => {
  it('an image scales with its width and keeps its shape: no fixed height', async () => {
    const r = await render(FIXTURES.groupPost);
    const imgs = r.html.match(/<img[^>]*alt="Map of[^"]*"[^>]*>/g) ?? [];
    expect(imgs.length).toBeGreaterThan(0);
    for (const img of imgs) {
      expect(img).toMatch(/width="\d+"/);
      expect(img).not.toMatch(/\sheight="/);
      expect(img).toMatch(/height:\s*auto/);
      expect(img).toMatch(/width:\s*100%/);
    }
  });

  it('escapes a stranger’s words: a quote can’t become markup', async () => {
    const spec: HudSpec = {
      ...FIXTURES.safetyTicket,
      blocks: [{ kind: 'quote', label: 'THEIR MESSAGE', text: '<script>alert(1)</script> & "x"' }],
    };
    const r = await render(spec);
    expect(r.html).not.toContain('<script>alert');
    expect(r.html).toContain('&lt;script&gt;');
    expect(r.text).toContain('> <script>alert(1)</script> & "x"');
  });

  it('loads its fonts and logo from the assets base', async () => {
    const r = await renderHud(FIXTURES.test, { base: 'https://dev.example' });
    expect(r.html).toContain('https://dev.example/email/saira.woff2');
    expect(r.html).toContain('https://dev.example/email/martian-mono.woff2');
    expect(r.html).toContain('https://dev.example/email/gli-logo-light.png');
    expect(r.html).toContain('https://dev.example/email/gli-logo-dark.png');
  });

  it('tones the safety kinds red and the rest ice', async () => {
    const safety = await render(FIXTURES.safetyFlag);
    const ice = await render(FIXTURES.test);
    expect(safety.html).toContain(`2px solid ${LIGHT.bad}`);
    expect(ice.html).not.toContain(`2px solid ${LIGHT.bad}`);
    expect(ice.html).toContain(`2px solid ${LIGHT.acc}`);
  });

  it('draws the light variant with no REF, brackets or END OF MESSAGE', async () => {
    const spec: HudSpec = {
      ...FIXTURES.digest,
      variant: 'light',
      kicker: 'MASCOMA LAKE · SOUTH',
      byline: 'Pat Lacasse skated',
    };
    const r = await render(spec);
    expect(r.html).not.toContain('REF ');
    expect(r.html).not.toContain('END OF MESSAGE');
    expect(r.text).not.toContain('END OF MESSAGE');
    expect(r.text).toContain('MASCOMA LAKE · SOUTH');
    expect(r.text).toContain('Pat Lacasse skated');
  });

  it('opens on the first block when there is no heading, in both parts', async () => {
    const r = await render(FIXTURES.supportReply);
    expect(r.html).not.toContain('<h1');
    const text = renderHudText(FIXTURES.supportReply);
    // The meta line, then straight into the letter: no blank heading paragraph between them.
    expect(text).toMatch(/11:05 EST\n\nHi Pat,/);
    const titled = await render(FIXTURES.dataExport);
    expect(titled.html).toContain('<h1');
    // A byline with no title still reads under the kicker, alone.
    const bylineOnly = renderHudText({
      ...FIXTURES.supportReply,
      variant: 'light',
      kicker: 'MASCOMA LAKE',
      byline: 'Pat Lacasse skated',
    });
    expect(bylineOnly).toContain('MASCOMA LAKE\n\nPat Lacasse skated\n\nHi Pat,');
  });

  it('marks dev mail in the subject, the banner and the footer', async () => {
    const r = await render(FIXTURES.signInCodeDev);
    expect(r.subject.startsWith(DEV_SUBJECT_PREFIX)).toBe(true);
    expect(r.html).toContain(DEV_BANNER);
    // The mark breaks only between its parts, each kept whole in a span of its own.
    expect(r.html.replace(/<[^>]+>/g, '')).toContain('GLI · DEV · SKATING-APP-EIGHT.VERCEL.APP');
    expect(r.html).toContain(
      '<span style="white-space:nowrap">SKATING-APP-EIGHT.VERCEL.APP</span>',
    );
    expect(r.text).toContain(DEV_BANNER);
    expect(r.text).toContain('GLI · DEV · SKATING-APP-EIGHT.VERCEL.APP');
    const prod = await render(FIXTURES.signInCode);
    expect(prod.subject.startsWith(DEV_SUBJECT_PREFIX)).toBe(false);
    expect(prod.html).not.toContain(DEV_BANNER);
  });

  it('draws the terms’ bold and leaves a stray ** as typed', async () => {
    const spec: HudSpec = {
      ...FIXTURES.termsCopy,
      blocks: [
        {
          kind: 'terms',
          sections: [{ num: '01', title: 'T', runs: [{ kind: 'p', text: 'a **b** c ** d' }] }],
        },
      ],
    };
    const r = await render(spec);
    expect(r.html).toMatch(/<strong[^>]*>b<\/strong>/);
    expect(r.html).toContain(' c ** d');
  });
});

describe('the plain text', () => {
  it('reads every block kind', () => {
    const spec: HudSpec = {
      subject: 's',
      preview: 'p',
      channel: 'C',
      meta: ['M'],
      title: 'Title',
      blocks: [
        { kind: 'heading', text: 'Head' },
        { kind: 'paragraph', text: 'Para' },
        { kind: 'list', items: ['one', 'two'] },
        { kind: 'facts', rows: [{ label: 'Who', value: 'Riley', note: ' (soon)', sub: 'user_1' }] },
        { kind: 'quote', text: 'line 1\nline 2' },
        { kind: 'code', digits: '123' },
        { kind: 'link', label: 'Comment', href: 'https://x.test/c' },
        { kind: 'table', columns: ['A', 'B'], rows: [['a', 'b']] },
        { kind: 'report', who: 'Joy', when: 'NOW', quote: 'Snowy' },
        { kind: 'letter', paragraphs: ['Hi'], signoff: 'T' },
        {
          kind: 'image',
          src: 'https://x.test/i.png',
          alt: 'Map',
          width: 10,
          height: 10,
          caption: 'TRACK',
        },
        { kind: 'image', src: 'https://x.test/j.png', alt: 'Plain', width: 10, height: 10 },
        { kind: 'thumbs', items: [{ n: 1, src: 'https://x.test/1.png', alt: 'Ice' }], more: 2 },
        { kind: 'thumbs', items: [{ n: 2, src: 'https://x.test/2.png', alt: 'Shore' }] },
        { kind: 'chips', label: "Pat's call", items: ['Good'] },
      ],
      footer: { text: 'Why.', links: [{ label: 'Settings', href: 'https://x.test/s' }] },
    };
    const text = renderHudText(spec);
    for (const bit of [
      'HEAD',
      'Para',
      '- one',
      'WHO:',
      'Riley (soon)',
      'user_1',
      '> line 1\n> line 2',
      '123',
      'Comment: https://x.test/c',
      '01  a | b',
      'Joy — NOW',
      '> Snowy',
      'Hi\n\nT',
      '[Map] TRACK',
      '[Plain]',
      '[01] Ice\n+2 more',
      '[02] Shore',
      "PAT'S CALL: Good",
      'Settings: https://x.test/s',
      'GLI · SKATE.REPORT · END OF MESSAGE',
    ]) {
      expect(text).toContain(bit);
    }
  });

  it('carries no subject prefix outside dev', () => {
    expect(hudSubject({ subject: 'x' })).toBe('x');
    expect(hudSubject({ subject: 'x', dev: { host: 'h' } })).toBe(`${DEV_SUBJECT_PREFIX}x`);
  });
});

describe('the light variant’s blocks', () => {
  it('draws an image, its thumbnails and the skater’s call', async () => {
    const spec: HudSpec = {
      subject: 'Mascoma Lake, South · First real day',
      preview: 'p',
      variant: 'light',
      channel: 'SHARED FROM GLI',
      meta: ['TUE 16 DEC 2026'],
      kicker: 'MASCOMA LAKE · SOUTH',
      title: 'First real day',
      byline: 'Pat Lacasse skated Tue, Dec 16',
      blocks: [
        { kind: 'chips', label: "Pat's call", items: ['Experienced only', 'Good'] },
        {
          kind: 'image',
          src: 'https://x.test/map.png',
          alt: 'Track map',
          width: 520,
          height: 260,
          caption: 'TRACK 6.2 MI',
        },
        {
          kind: 'thumbs',
          items: [
            { n: 1, src: 'https://x.test/1.jpg', alt: 'Launch' },
            { n: 2, src: 'https://x.test/2.jpg', alt: 'Island' },
          ],
          more: 3,
        },
        {
          kind: 'link',
          label: "Comment on Pat's post in the app",
          href: 'https://x.test/r#comments',
        },
        { kind: 'heading', text: 'Conditions' },
        { kind: 'list', items: ['Black ice'] },
        { kind: 'caution', text: 'Check it yourself.', tone: 'safety' },
      ],
      footer: { text: 'Pat posted this from Gli and chose to share it here.' },
    };
    const r = await render(spec);
    expect(r.html).toContain('https://x.test/map.png');
    expect(r.html).toContain('TRACK 6.2 MI');
    expect(r.html).toMatch(/\+(<!-- -->)?3/);
    expect(r.html).toContain('Experienced only');
    expect(r.html).toContain(`2px solid ${LIGHT.bad}`);
  });
});

describe('on a phone', () => {
  it('a button that wraps reads as one label: 40 px of padding and line, not a 40 px line', async () => {
    const { html } = await render(FIXTURES.groupPost);
    const link = html.match(/<a href="[^"]*" class="gl-btn" style="([^"]*)"/)?.[1] ?? '';
    const px = (rule: RegExp) => Number(link.match(rule)?.[1]);
    const line = px(/line-height:(\d+)px/);
    expect(line).toBeLessThan(24);
    expect(line + 2 * px(/padding:(\d+)px 0/)).toBe(40);
    expect(link).toContain('display:inline-block');
  });

  it('shows three photos at most, counting the rest, and spaces the chips so they wrap', async () => {
    const items = [1, 2, 3, 4, 5].map((n) => ({ n, src: `https://x.test/${n}.jpg`, alt: `P${n}` }));
    const { html, text } = await renderHud(
      {
        subject: 's',
        preview: 'p',
        channel: 'C',
        meta: [],
        title: 't',
        blocks: [
          { kind: 'thumbs', items, more: 1 },
          { kind: 'chips', label: 'Seen', items: ['Black ice', 'Snow'] },
        ],
        footer: { text: 'f' },
      },
      { base: 'https://x.test' },
    );
    expect(html).toContain('https://x.test/3.jpg');
    expect(html).not.toContain('https://x.test/4.jpg');
    expect(html).toMatch(/\+(<!-- -->)?3/);
    expect(html).toMatch(/<\/span> <span[^>]*>Snow/);
    expect(text).toContain('[05] P5');
    expect(html).toContain('@media (max-width:480px){');
    // Between a phone and the card's width, the photos shrink too (three at full size don't fit).
    expect(html).toMatch(/@media \(max-width:620px\)\{[^}]*\}\.gl-thumb\{width:120px/);
  });

  it('lets a fact’s long ID break rather than widen the card', async () => {
    const id = 'user_2xQ9vLm4KpR7tYw3NcB8hJd6FsGz1Ae5';
    const { html } = await render({
      subject: 's',
      preview: 'p',
      channel: 'C',
      meta: [],
      title: 't',
      blocks: [{ kind: 'facts', rows: [{ label: 'Clerk user', value: id, mono: true, sub: id }] }],
      footer: { text: 'f' },
    });
    const cell = html.match(/<td class="gl-line gl-fg1" style="([^"]*)">[^<]*user_2x/);
    expect(cell?.[1]).toContain('overflow-wrap:anywhere');
    expect(cell?.[1]).toContain('word-break:break-word');
  });
});

describe('a lake shown in part, and the terms in plain text', () => {
  it('counts every report the lake had, and drops the bold marks from the text part', async () => {
    const { html, text } = await renderHud(
      {
        subject: 's',
        preview: 'p',
        channel: 'C',
        meta: [],
        title: 't',
        blocks: [
          {
            kind: 'lakes',
            lakes: [
              {
                name: 'Lake X',
                href: 'https://x.test/w',
                count: 8,
                reports: [{ who: 'Pat', time: '9:00 AM' }],
              },
            ],
          },
          {
            kind: 'terms',
            sections: [
              {
                num: '01',
                title: 'T',
                runs: [
                  { kind: 'p', text: 'You **must** look.' },
                  { kind: 'list', items: ['**Never** alone.'] },
                ],
              },
            ],
          },
        ],
        footer: { text: 'f' },
      },
      { base: 'https://x.test' },
    );
    expect(html).toMatch(/>8<\/td>/);
    expect(text).toContain('LAKE X (https://x.test/w), 8 reports');
    expect(text).toContain('You must look.');
    expect(text).toContain('- Never alone.');
    expect(text).not.toContain('**');
  });
});
