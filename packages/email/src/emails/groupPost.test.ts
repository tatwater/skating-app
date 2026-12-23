import {
  THIN_ICE_IF_SOMEONE_GOES_IN,
  THIN_ICE_LINE,
  THIN_ICE_LINKS,
  THIN_ICE_NOT_ALL_CLEAR,
  THIN_ICE_POINTS,
  THIN_ICE_TITLE,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  GROUP_POST_SPARSE,
  GROUP_POST_THIN_ICE,
  GROUP_POST_TWO_LAKES,
  readingsOf,
} from '../fixtures';
import { renderHud } from '../hud/render';
import type { HudBlock } from '../hud/spec';
import { renderHudText } from '../hud/text';
import {
  type GroupPostInput,
  type GroupPostSection,
  groupPostByline,
  groupPostEmail,
  groupPostFooter,
  groupPostMeta,
  legendWords,
  sectionClock,
  sectionHead,
  sectionTime,
  THIN_ICE_ASIDE_LABEL,
  thinIcePreview,
} from './groupPost';

const NY = 'America/New_York';
const at = (h: number, m: number) => Date.UTC(2026, 11, 16, h + 5, m);
const kinds = (blocks: HudBlock[]) => blocks.map((b) => b.kind);
const ASSETS = { base: 'https://skate.report' };

describe('the group post', () => {
  it('is the light variant, from the post’s words, with the caution in its footer', () => {
    const spec = groupPostEmail(GROUP_POST_TWO_LAKES);
    expect(spec.variant).toBe('light');
    expect(spec.channel).toBe('SHARED FROM GLI');
    expect(spec.subject).toBe('Crystal Lake and Mascoma Lake · First real day');
    expect(spec.kicker).toBe('Crystal Lake and Mascoma Lake');
    expect(spec.title).toBe('First real day');
    expect(spec.byline).toBe('Pat Lacasse skated two lakes on Wed, Dec 16');
    expect(spec.meta).toEqual(['WED 16 DEC 2026', '07:15–11:40 EST']);
    expect(spec.footer.text).toBe(groupPostFooter('Pat'));
    expect(spec.footer.text).toMatch(/check it yourself/);
    expect(JSON.stringify(spec)).not.toMatch(/safe|Comment on/i);
  });

  it('gives each lake its own numbered section, map, legend, photos, facts and link', () => {
    const spec = groupPostEmail(GROUP_POST_TWO_LAKES);
    expect(kinds(spec.blocks)).toEqual([
      'paragraph',
      'section',
      'image',
      'legend',
      'facts',
      'button',
      'section',
      'image',
      'legend',
      'thumbs',
      'facts',
      'button',
    ]);
    const heads = spec.blocks.filter((b) => b.kind === 'section');
    expect(heads.map((b) => b.kind === 'section' && b.head)).toEqual([
      '01 · CRYSTAL LAKE',
      '02 · MASCOMA LAKE · SOUTH',
    ]);
    const buttons = spec.blocks.filter((b) => b.kind === 'button');
    expect(buttons.map((b) => b.kind === 'button' && b.label)).toEqual([
      'See Pat’s report on Crystal Lake',
      'See Pat’s report on Mascoma Lake',
    ]);
    const legends = spec.blocks.filter((b) => b.kind === 'legend');
    expect(legends[0]).toMatchObject({ hazards: '1 hazard' });
    expect(legends[0]).not.toHaveProperty('track');
    expect(legends[1]).toMatchObject({
      track: 'Track 6.2 mi',
      hazards: '2 hazards',
      photos: '5 photos',
    });
  });

  it('reads whole with nothing but a lake: no title, words, map or photos', () => {
    const spec = groupPostEmail(GROUP_POST_SPARSE);
    expect(spec.title).toBeUndefined();
    expect(spec.kicker).toBe('Crystal Lake');
    expect(spec.byline).toBe('Pat Lacasse skated Wed, Dec 16, 7:15–8:40 am');
    expect(kinds(spec.blocks)).toEqual(['section', 'facts', 'button']);
    const bare: GroupPostInput = {
      ...GROUP_POST_SPARSE,
      sections: [
        {
          ...(GROUP_POST_SPARSE.sections[0] as GroupPostSection),
          calls: {},
          facts: [],
          start: undefined,
        } as GroupPostSection,
      ],
    };
    const minimal = groupPostEmail(bare);
    expect(kinds(minimal.blocks)).toEqual(['section', 'button']);
    expect(minimal.blocks[0]).not.toHaveProperty('calls');
    expect(minimal.byline).toBe('Pat Lacasse skated Wed, Dec 16, 8:40 am');
  });

  it('renders in both modes, and as plain text', async () => {
    for (const input of [GROUP_POST_TWO_LAKES, GROUP_POST_SPARSE]) {
      const r = await renderHud(groupPostEmail(input), ASSETS);
      expect(r.html).toContain('@media (prefers-color-scheme: dark)');
      expect(r.html).toContain('See Pat’s report on Crystal Lake');
      expect(r.html).not.toContain('END OF MESSAGE');
      expect(r.text).toContain('01 · CRYSTAL LAKE');
      expect(r.text).toContain('https://skate.report/report/k57db9');
    }
    const text = renderHudText(groupPostEmail(GROUP_POST_TWO_LAKES));
    expect(text).toContain('Pat’s call: Experienced only · Good');
    expect(text).toContain('On the map: Track 6.2 mi, 2 hazards, 5 photos');
    expect(text).toContain('Explore in Gli: https://skate.report/water/w-mascoma');
    expect(text).toContain('Wind-roughened after noon');
  });
});

describe('its words', () => {
  it('tells the time as the boards do', () => {
    expect(sectionClock({ start: at(7, 15), end: at(8, 40) }, NY)).toBe('07:15–08:40');
    expect(sectionClock({ end: at(8, 40) }, NY)).toBe('08:40');
    expect(sectionClock({ start: at(9, 0), end: at(8, 0) }, NY)).toBe('08:00');
    expect(sectionTime({ start: at(7, 15), end: at(8, 40) }, NY)).toBe('7:15–8:40 am');
    expect(sectionTime({ start: at(11, 30), end: at(13, 10) }, NY)).toBe('11:30 am–1:10 pm');
    expect(sectionTime({ end: at(13, 10) }, NY)).toBe('1:10 pm');
  });

  it('heads a section with its number and where', () => {
    expect(sectionHead(1, { lake: 'Crystal Lake' })).toBe('01 · CRYSTAL LAKE');
    expect(sectionHead(12, { lake: 'Mascoma Lake', subArea: 'South' })).toBe(
      '12 · MASCOMA LAKE · SOUTH',
    );
  });

  it('says how many lakes and over which days', () => {
    const two = GROUP_POST_TWO_LAKES;
    const s0 = two.sections[0] as GroupPostSection;
    const s1 = two.sections[1] as GroupPostSection;
    expect(groupPostByline({ ...two, sections: [s0, { ...s1, lake: 'Crystal Lake' }] })).toBe(
      'Pat Lacasse skated one lake two times on Wed, Dec 16',
    );
    const nextDay = { ...s1, start: s1.end + 86_400_000, end: s1.end + 90_000_000 };
    expect(groupPostByline({ ...two, sections: [s0, nextDay] })).toBe(
      'Pat Lacasse skated two lakes, Wed, Dec 16 to Thu, Dec 17',
    );
    const many = Array.from({ length: 11 }, (_, i) => ({ ...s0, lake: `Pond ${i}` }));
    expect(groupPostByline({ ...two, sections: many })).toBe(
      'Pat Lacasse skated 11 lakes on Wed, Dec 16',
    );
    expect(groupPostMeta({ ...two, sections: [{ ...s0, start: undefined }] })).toEqual([
      'WED 16 DEC 2026',
      '08:40 EST',
    ]);
  });

  it('lists the legend for what the map shows, and photos without one', () => {
    const s1 = GROUP_POST_TWO_LAKES.sections[1] as GroupPostSection;
    const { map: _map, ...noMap } = s1;
    expect(legendWords(noMap as GroupPostSection)).toEqual({ photos: '5 photos' });
    expect(legendWords({ ...s1, photos: 1, hazards: 0 })).toEqual({
      track: 'Track 6.2 mi',
      photos: '1 photo',
    });
    const spec = groupPostEmail({ ...GROUP_POST_TWO_LAKES, sections: [noMap as GroupPostSection] });
    expect(kinds(spec.blocks)).toContain('legend');
    expect(kinds(spec.blocks)).not.toContain('image');
    // With no map, the text says how many photos, and never "on the map".
    const text = renderHudText(spec);
    expect(text).toContain('5 photos');
    expect(text).not.toContain('On the map');
  });

  it('a skater with no name to go by starts the footer and the calls with a capital', () => {
    const spec = groupPostEmail({ ...GROUP_POST_TWO_LAKES, first: 'the skater' });
    expect(spec.footer.text).toMatch(/^The skater posted this from Gli/);
    expect(renderHudText(spec)).toContain('The skater’s call: ');
    expect(JSON.stringify(spec)).toContain('See the skater’s report on');
  });

  it('a possessive for a name ending in s', () => {
    const spec = groupPostEmail({ ...GROUP_POST_SPARSE, first: 'James' });
    expect(JSON.stringify(spec)).toContain('James’ report');
  });
});

describe("a watch's device in the byline", () => {
  it('ends the byline on the first report’s device, strong, in both parts', async () => {
    const [first, ...rest] = GROUP_POST_TWO_LAKES.sections;
    const input: GroupPostInput = {
      ...GROUP_POST_TWO_LAKES,
      sections: [{ ...(first as GroupPostSection), credit: 'Garmin fēnix 8' }, ...rest],
    };
    const spec = groupPostEmail(input);
    expect(spec.bylineTail).toBe('Garmin fēnix 8');
    const r = await renderHud({ ...spec, ref: '0000-0000' }, ASSETS);
    // The byline's own weight, in the text color.
    expect(r.html).toMatch(
      // `gl-fg` recolors it in a dark client: the inline color alone is near black on near black.
      / · <span class="gl-fg" style="color:#[0-9a-f]{6}">Garmin fēnix 8<\/span>/i,
    );
    expect(r.text).toContain(`${spec.byline} · Garmin fēnix 8`);
  });

  it('centers the key’s line and squares on its capitals', async () => {
    const r = await renderHud({ ...groupPostEmail(GROUP_POST_TWO_LAKES), ref: '0' }, ASSETS);
    // `middle` centers on a lowercase x and sat low: a length from the baseline doesn't.
    expect(r.html).toMatch(/vertical-align:3px;background-color:[^;"]+;?"/);
    expect(r.html).toMatch(/width:8px;height:8px;vertical-align:0;/);
    expect(r.html).not.toMatch(/margin-right:6px;[^"]*vertical-align:middle/);
  });

  it('has no tail without a device', () => {
    expect(groupPostEmail(GROUP_POST_TWO_LAKES).bylineTail).toBeUndefined();
    expect(renderHudText(groupPostEmail(GROUP_POST_TWO_LAKES))).not.toContain(' · Garmin');
  });
});

describe('thin ice', () => {
  const [otter, tamarack] = GROUP_POST_THIN_ICE.sections as [GroupPostSection, GroupPostSection];
  /** The HTML's words, as a reader sees them: the head and the hidden preview dropped. */
  const words = (html: string) =>
    html
      .replace(/^[\s\S]*?<body/, '<body')
      .replace(/<!--.*?-->/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#x27;/g, '’')
      .replace(/\s+/g, ' ');
  const inOrder = (text: string, bits: string[]) => {
    let at = -1;
    for (const bit of bits) {
      const next = text.indexOf(bit, at + 1);
      expect(next, `“${bit}” after what comes before it`).toBeGreaterThan(at);
      at = next;
    }
  };
  const times = (text: string, bit: string) => text.split(bit).length - 1;

  it('warns under its own lake only, before the author’s words and photos', () => {
    const spec = groupPostEmail(GROUP_POST_THIN_ICE);
    expect(kinds(spec.blocks)).toEqual([
      'paragraph',
      'section',
      'caution',
      'paragraph',
      'legend',
      'thumbs',
      'facts',
      'button',
      'section',
      'paragraph',
      'image',
      'legend',
      'facts',
      'button',
    ]);
    expect(spec.blocks[2]).toEqual({
      kind: 'caution',
      tone: 'safety',
      lead: 'Thin ice reported: 1.5″.',
      text: THIN_ICE_LINE,
    });
  });

  it('says it all in the same order in the HTML and the text, the long part once', async () => {
    const r = await renderHud(groupPostEmail(GROUP_POST_THIN_ICE), ASSETS);
    const order = [
      '01 · LITTLE OTTER POND',
      'Thin ice reported: 1.5″.',
      THIN_ICE_LINE,
      'Clear black ice, the smoothest',
      '1.5″ (measured), held',
      '3 pokes (poke test)',
      'Didn’t hold',
      '3 readings, south end and north end',
      'Stayed near shore · with others · had ice claws, throw rope, dry clothes',
      '02 · TAMARACK LAKE',
      'See Robin’s report on Tamarack Lake',
    ];
    const after = [
      ...THIN_ICE_POINTS.flatMap((p) => [`${p.heading}.`, p.body]),
      THIN_ICE_IF_SOMEONE_GOES_IN,
      THIN_ICE_NOT_ALL_CLEAR,
      ...THIN_ICE_LINKS.map((l) => l.label),
      'Robin posted this from Gli',
    ];
    const html = words(r.html);
    inOrder(html, [...order, THIN_ICE_ASIDE_LABEL, THIN_ICE_TITLE, ...after]);
    inOrder(r.text, [...order, THIN_ICE_TITLE.toUpperCase(), THIN_ICE_ASIDE_LABEL, ...after]);
    for (const l of THIN_ICE_LINKS) {
      expect(r.html).toContain(`href="${l.url}"`);
      expect(r.text).toContain(`${l.label}: ${l.url}`);
    }
    // Each reading says where it was, and they line up over the line that counts them.
    expect(r.text).toMatch(
      /THICKNESS: {2}1\.5″ .*, south end\n {12}3 pokes .*\n {12}Didn’t hold, north end\n {12}3 readings/,
    );
    // The bold start is bold, and nothing folds or runs a script.
    expect(r.html).toMatch(/<strong[^>]*>Thin ice reported: 1\.5″\.<\/strong>/);
    expect(r.html).not.toMatch(/<(script|details|input)/);
  });

  it('gives each thin lake its line and the long part once', async () => {
    const both: GroupPostInput = {
      ...GROUP_POST_THIN_ICE,
      sections: [
        otter,
        { ...tamarack, thinIce: { underTwo: false, throughout: false, found: '2″' } },
      ],
    };
    const r = await renderHud(groupPostEmail(both), ASSETS);
    for (const part of [words(r.html), r.text]) {
      expect(times(part, THIN_ICE_LINE)).toBe(2);
      expect(times(part, THIN_ICE_IF_SOMEONE_GOES_IN)).toBe(1);
      expect(times(part, THIN_ICE_NOT_ALL_CLEAR)).toBe(1);
    }
  });

  it('leads the inbox preview with it, and leaves the subject the author’s', async () => {
    const spec = groupPostEmail(GROUP_POST_THIN_ICE);
    expect(spec.subject).toBe(GROUP_POST_THIN_ICE.subject);
    expect(spec.preview).toBe(
      'Thin ice reported on Little Otter Pond: 1.5″. Robin Ashby skated two lakes on Wed, Dec 16',
    );
    expect((await renderHud(spec, ASSETS)).html).toContain(spec.preview);
    // One report: the lake is already the subject.
    expect(groupPostEmail({ ...GROUP_POST_THIN_ICE, sections: [otter] }).preview).toMatch(
      /^Thin ice reported: 1\.5″\. Robin Ashby skated Wed/,
    );
  });

  it('names the thin lakes in the preview, each once, and counts past two', () => {
    const at = (lake: string): GroupPostSection => ({ ...otter, lake });
    const { thinIce: _thin, ...thick } = otter;
    expect(thinIcePreview([])).toBeNull();
    expect(thinIcePreview([thick, tamarack])).toBeNull();
    expect(thinIcePreview([at('A'), at('B')])).toBe('Thin ice reported on A and B.');
    expect(thinIcePreview([at('A'), at('A')])).toBe('Thin ice reported on A.');
    expect(thinIcePreview([at('A'), at('B'), at('C'), at('D'), tamarack])).toBe(
      'Thin ice reported on A, B and 2 more.',
    );
  });

  it('a pole through in two pokes is told by its pokes, never in inches', async () => {
    const poked: GroupPostInput = {
      ...GROUP_POST_THIN_ICE,
      sections: [
        {
          ...otter,
          ...readingsOf({ iceThickness: { readings: [{ method: 'poke', pokeCount: 2 }] } }),
        },
      ],
    };
    const spec = groupPostEmail(poked);
    const caution = spec.blocks.find((b) => b.kind === 'caution');
    expect(caution?.kind === 'caution' && caution.lead).toBe(
      'Thin ice reported: through in 2 pokes.',
    );
    expect(spec.preview).toMatch(/^Thin ice reported: through in 2 pokes\. /);
    const r = await renderHud(spec, ASSETS);
    // Everything the post says about this lake: the long part speaks of 2″ in general.
    const [post = ''] = r.text.split(THIN_ICE_TITLE.toUpperCase());
    expect(post).toContain('2 pokes (poke test)');
    expect(`${post}${spec.preview}`).not.toMatch(/″|\binch/i);
  });

  it('a spot that only didn’t hold warns too, with no figure', () => {
    const spec = groupPostEmail({
      ...GROUP_POST_THIN_ICE,
      sections: [
        {
          ...otter,
          ...readingsOf({
            iceThickness: { readings: [{ method: 'estimated', supportable: false }] },
          }),
        },
      ],
    });
    const text = renderHudText(spec);
    expect(text).toContain(`Thin ice reported: a spot that didn’t hold. ${THIN_ICE_LINE}`);
    expect(text).toMatch(/THICKNESS: +Didn’t hold/);
  });

  it('costs a few KB once, well under the size Gmail clips at', async () => {
    const GMAIL_CLIPS_AT = 102 * 1024;
    const size = async (input: GroupPostInput) =>
      Buffer.byteLength((await renderHud(groupPostEmail(input), ASSETS)).html);
    const { thinIce: _thin, ...thick } = otter;
    const pair = await size(GROUP_POST_THIN_ICE);
    const without = await size({ ...GROUP_POST_THIN_ICE, sections: [thick, tamarack] });
    expect(pair).toBeLessThan(GMAIL_CLIPS_AT / 2);
    // The whole warning costs a few KB, once, and little more for each further lake.
    expect(pair - without).toBeLessThan(7 * 1024);
    const oneMore = await size({ ...GROUP_POST_THIN_ICE, sections: [otter, tamarack, otter] });
    const oneMoreThick = await size({ ...GROUP_POST_THIN_ICE, sections: [otter, tamarack, thick] });
    expect(oneMore - oneMoreThick).toBeLessThan(1024);
  });
});
