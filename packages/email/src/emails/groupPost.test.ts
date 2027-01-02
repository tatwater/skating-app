import {
  ACCIDENT_OUTCOMES,
  type Accident,
  accidentWithoutOutcome,
  THIN_ICE_IF_SOMEONE_GOES_IN,
  THIN_ICE_LINE,
  THIN_ICE_LINKS,
  THIN_ICE_NOT_ALL_CLEAR,
  THIN_ICE_POINTS,
  THIN_ICE_TITLE,
  type ThinIce,
  thinIceOf,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  GROUP_POST_ACCIDENT,
  GROUP_POST_ACCIDENT_THIN_ICE,
  GROUP_POST_ACCIDENT_TWO_LAKES,
  GROUP_POST_ACCIDENT_WHO,
  GROUP_POST_ONE_LAKE,
  GROUP_POST_SPARSE,
  GROUP_POST_THIN_ICE,
  GROUP_POST_THIN_ICE_MARKED,
  GROUP_POST_TWO_LAKES,
  readingsOf,
} from '../fixtures';
import { renderHud } from '../hud/render';
import type { HudSpec } from '../hud/spec';
import { renderHudText } from '../hud/text';
import {
  accidentPreview,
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
const kinds = (blocks: HudSpec['blocks']) => blocks.map((b) => b.kind);
const ASSETS = { base: 'https://skate.report' };

describe('the group post', () => {
  it('is the light variant, from the post’s words, with the caution in its footer', () => {
    const spec = groupPostEmail(GROUP_POST_TWO_LAKES);
    expect(spec.variant).toBe('light');
    expect(spec.channel).toBe('SHARED FROM GLI');
    expect(spec.subject).toBe('Crystal Lake and Mascoma Lake · First real day');
    expect(spec.kicker).toBe('Crystal Lake and Mascoma Lake');
    expect(spec.title).toBe('First real day');
    expect(spec.byline).toBe('Pat Lacasse was on two lakes on Wed, Dec 16');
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
    expect(spec.byline).toBe('Pat Lacasse was on Crystal Lake on Wed, Dec 16, 7:15–8:40 am');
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
    expect(minimal.byline).toBe('Pat Lacasse was on Crystal Lake on Wed, Dec 16, 8:40 am');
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

  it('says someone was on the ice only when they were', () => {
    const one = GROUP_POST_ONE_LAKE;
    const seen = (observedFrom?: GroupPostSection['observedFrom']) =>
      groupPostByline({
        ...one,
        sections: [
          {
            ...(one.sections[0] as GroupPostSection),
            lake: 'Example Pond',
            start: at(7, 15),
            end: at(8, 40),
            ...(observedFrom !== undefined ? { observedFrom } : {}),
          },
        ],
      });
    const when = 'Wed, Dec 16, 7:15–8:40 am';
    expect(seen()).toBe(`${one.author} was on Example Pond on ${when}`);
    expect(seen('on_ice')).toBe(`${one.author} was on Example Pond on ${when}`);
    expect(seen('shore')).toBe(`${one.author} observed Example Pond on ${when}`);
    expect(seen('secondhand')).toBe(`${one.author} heard about Example Pond on ${when}`);
  });

  it('says how many lakes and over which days', () => {
    const two = GROUP_POST_TWO_LAKES;
    const s0 = two.sections[0] as GroupPostSection;
    const s1 = two.sections[1] as GroupPostSection;
    expect(groupPostByline({ ...two, sections: [s0, { ...s1, lake: 'Crystal Lake' }] })).toBe(
      'Pat Lacasse was on one lake two times on Wed, Dec 16',
    );
    const nextDay = { ...s1, start: s1.end + 86_400_000, end: s1.end + 90_000_000 };
    expect(groupPostByline({ ...two, sections: [s0, nextDay] })).toBe(
      'Pat Lacasse was on two lakes, Wed, Dec 16 to Thu, Dec 17',
    );
    const many = Array.from({ length: 11 }, (_, i) => ({ ...s0, lake: `Pond ${i}` }));
    expect(groupPostByline({ ...two, sections: many })).toBe(
      'Pat Lacasse was on 11 lakes on Wed, Dec 16',
    );
    // Seen another way on even one of them: nobody is said to have been on that one.
    expect(groupPostByline({ ...two, sections: [s0, { ...s1, observedFrom: 'shore' }] })).toBe(
      'Pat Lacasse reported on two lakes on Wed, Dec 16',
    );
    // Every lake seen the same way keeps that way's own word.
    const all = (observedFrom: GroupPostSection['observedFrom']) =>
      groupPostByline({
        ...two,
        sections: [
          { ...s0, observedFrom },
          { ...s1, observedFrom },
        ],
      });
    expect(all('on_ice')).toBe('Pat Lacasse was on two lakes on Wed, Dec 16');
    expect(all('shore')).toBe('Pat Lacasse observed two lakes on Wed, Dec 16');
    expect(all('secondhand')).toBe('Pat Lacasse heard about two lakes on Wed, Dec 16');
    // Left unsaid counts as on the ice, beside one that says so.
    expect(groupPostByline({ ...two, sections: [s0, { ...s1, observedFrom: 'on_ice' }] })).toBe(
      'Pat Lacasse was on two lakes on Wed, Dec 16',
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

describe('thin ice', () => {
  const [otter, tamarack] = GROUP_POST_THIN_ICE.sections as [GroupPostSection, GroupPostSection];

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
      '1.5″ (measured), held Robin on Dec 16',
      '3 pokes (poke test)',
      'Didn’t hold Robin on Dec 16',
      '1 measurement, 1 poke test, 1 spot',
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
      /THICKNESS: {2}1\.5″ .*, south end\n {12}3 pokes .*\n {12}Didn’t hold Robin on Dec 16, north end\n {12}1 measurement, 1 poke test, 1 spot/,
    );
    expect(r.html).toMatch(/<strong[^>]*>If someone goes in, call 911 first\.<\/strong>/);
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
      'Thin ice reported on Little Otter Pond: 1.5″. Robin Ashby was on two lakes on Wed, Dec 16',
    );
    expect((await renderHud(spec, ASSETS)).html).toContain(spec.preview);
    // One report: the lake is already the subject.
    expect(groupPostEmail({ ...GROUP_POST_THIN_ICE, sections: [otter] }).preview).toMatch(
      /^Thin ice reported: 1\.5″\. Robin Ashby was on/,
    );
  });

  it('says “up to” in the warning and the preview of a thickness given as “at most” (D715)', () => {
    const asTyped = { unit: 'in', low: '0', high: '1/2' } as const;
    const warned = (typed: boolean) => {
      const thinIce = thinIceOf({
        readings: [{ method: 'measured', minCm: 0, maxCm: 1.27, ...(typed ? { asTyped } : {}) }],
      }) as ThinIce;
      const spec = groupPostEmail({ ...GROUP_POST_THIN_ICE, sections: [{ ...otter, thinIce }] });
      return [spec.preview, spec.blocks.find((b) => b.kind === 'caution')];
    };
    expect(warned(true)).toEqual([
      expect.stringMatching(/^Thin ice reported: up to 1\/2″\. Robin Ashby was on/),
      {
        kind: 'caution',
        tone: 'safety',
        lead: 'Thin ice reported: up to 1/2″.',
        text: THIN_ICE_LINE,
      },
    ]);
    expect(warned(false)).toEqual([
      expect.stringMatching(/^Thin ice reported: under 0\.5″\. Robin Ashby was on/),
      {
        kind: 'caution',
        tone: 'safety',
        lead: 'Thin ice reported: under 0.5″.',
        text: THIN_ICE_LINE,
      },
    ]);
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

  it('warns for thin ice its author marked on the map, with no figure and no reading (D718)', async () => {
    const spec = groupPostEmail(GROUP_POST_THIN_ICE_MARKED);
    expect(spec.subject).toBe(GROUP_POST_THIN_ICE.subject);
    expect(spec.preview).toBe(
      'Thin ice marked on Little Otter Pond. Robin Ashby was on two lakes on Wed, Dec 16',
    );
    const r = await renderHud(spec, ASSETS);
    for (const part of [words(r.html), r.text]) {
      // The same line under its lake, and the same long part once, as a thin reading brings.
      expect(times(part, `Thin ice marked by Robin. ${THIN_ICE_LINE}`)).toBe(1);
      expect(times(part, THIN_ICE_IF_SOMEONE_GOES_IN)).toBe(1);
      expect(times(part, THIN_ICE_NOT_ALL_CLEAR)).toBe(1);
      expect(part).not.toMatch(/Thin ice reported/);
    }
    // One lake: it's already the subject.
    expect(
      groupPostEmail({
        ...GROUP_POST_THIN_ICE_MARKED,
        sections: GROUP_POST_THIN_ICE_MARKED.sections.slice(0, 1),
      }).preview,
    ).toMatch(/^Thin ice marked by Robin\. Robin Ashby was on/);
  });

  it('lakes that are all marked are said to be, and with a reading among them are reported', () => {
    const marked = GROUP_POST_THIN_ICE_MARKED.sections[0] as GroupPostSection;
    expect(thinIcePreview([otter, { ...marked, lake: 'Loon Pond' }])).toBe(
      'Thin ice reported on Little Otter Pond and Loon Pond.',
    );
    expect(thinIcePreview([marked, { ...marked, lake: 'Loon Pond' }])).toBe(
      'Thin ice marked on Little Otter Pond and Loon Pond.',
    );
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

describe('someone went through the ice', () => {
  const only = (section: Partial<GroupPostSection>, over: Partial<GroupPostInput> = {}) => ({
    ...GROUP_POST_ACCIDENT_WHO,
    ...over,
    sections: [{ ...(GROUP_POST_ACCIDENT_WHO.sections[0] as GroupPostSection), ...section }],
  });
  const DAY = 86_400_000;

  it('is the report’s usual email with one block added, first in that lake’s section, and the thin-ice advice', () => {
    const spec = groupPostEmail(GROUP_POST_ACCIDENT);
    const usual = groupPostEmail({
      ...GROUP_POST_ACCIDENT,
      sections: GROUP_POST_ACCIDENT.sections.map(({ accident: _it, ...rest }) => rest),
    });
    const { blocks, preview, aside, ...rest } = spec;
    expect(aside?.title).toBe(THIN_ICE_TITLE);
    expect(usual.aside).toBeUndefined();
    const { blocks: usualBlocks, preview: usualPreview, ...usualRest } = usual;
    expect(rest).toEqual(usualRest);
    expect(blocks.filter((b) => b.kind !== 'story')).toEqual(usualBlocks);
    expect(preview.endsWith(usualPreview)).toBe(true);
    expect(kinds(blocks).slice(0, 4)).toEqual(['paragraph', 'section', 'story', 'paragraph']);
    expect(spec.blocks[2]).toEqual({
      kind: 'story',
      title: 'What happened',
      lead: 'Pat went through the ice around noon on Saturday.',
      rows: [
        {
          label: 'Why it was weak there',
          value: 'Snow was hiding it, a current or a spring',
          note: 'The brook comes in on that side.\nThe snow was drifted over it, so it looked the same as everything else.',
        },
        {
          label: 'Getting out',
          value: 'On their own and with help from their group',
          note: 'I kicked hard and got my chest up on the ice. The others lay down and threw me a rope for the rest.',
        },
        {
          label: 'Who helped',
          note: 'The Example Pond volunteer fire department came out with a sled and drove me back to the cars.',
        },
      ],
      foot: 'Pat may add more later. The report on Gli is the latest version.',
    });
  });

  it('says it all in the same order in the HTML and the text', async () => {
    const r = await renderHud(groupPostEmail(GROUP_POST_ACCIDENT), ASSETS);
    const order = (caps: (label: string) => string) => [
      'Pat Skater was on Example Pond on Sat, Jan 9, 10:30 am–12:20 pm',
      '01 · EXAMPLE POND',
      caps('What happened'),
      'Pat went through the ice around noon on Saturday.',
      caps('Why it was weak there'),
      'Snow was hiding it, a current or a spring',
      'The brook comes in on that side.',
      caps('Getting out'),
      'On their own and with help from their group',
      'I kicked hard',
      caps('Who helped'),
      'The Example Pond volunteer fire department',
      'Pat may add more later. The report on Gli is the latest version.',
      'The wind roughened it up toward noon.',
      'See Pat’s report on Example Pond',
    ];
    inOrder(
      words(r.html),
      order((label) => label),
    );
    inOrder(
      r.text,
      order((label) => label.toUpperCase()),
    );
    expect(r.text).toContain('WHO HELPED: The Example Pond volunteer');
    // The panel is bordered in the safety red on all four sides, in both modes.
    expect(r.html).toMatch(/<td class="gl-panel gl-bad-bd" style="[^"]*border:2px solid #c80b23/);
    expect(r.html).toMatch(/<strong[^>]*>Pat went through the ice/);
  });

  it('with only who, says who of them it was and leaves no blank for the rest', () => {
    const spec = groupPostEmail(GROUP_POST_ACCIDENT_WHO);
    expect(kinds(spec.blocks)).toEqual(['section', 'story', 'button']);
    expect(spec.blocks[1]).toMatchObject({
      lead: 'Someone in Pat’s group went through the ice on Saturday.',
      rows: [],
    });
    expect(renderHudText(spec)).toContain(
      'WHAT HAPPENED\nSomeone in Pat’s group went through the ice on Saturday.\n\nPat may add more later.',
    );
    // They gave a time for getting off, so it is told as any skate's is.
    expect(spec.byline).toBe('Pat Skater was on Example Pond on Sat, Jan 9, 2:30 pm');
    expect(spec.meta).toEqual(['SAT 09 JAN 2027', '14:30 EST']);
  });

  it('never says how anyone is, or that the question was answered', async () => {
    const [section] = GROUP_POST_ACCIDENT.sections as [GroupPostSection];
    const { outcome: _none, ...rest } = section.accident as Accident;
    const mails = await Promise.all(
      [undefined, ...ACCIDENT_OUTCOMES].map((outcome) =>
        renderHud(
          groupPostEmail({
            ...GROUP_POST_ACCIDENT,
            sections: [
              {
                ...section,
                accident: accidentWithoutOutcome({
                  ...rest,
                  ...(outcome !== undefined ? { outcome } : {}),
                }),
              },
            ],
          }),
          ASSETS,
        ),
      ),
    );
    for (const mail of mails) expect(mail).toEqual(mails[0]);
    // And the type refuses the stored section, which still has the answer.
    // @ts-expect-error `outcome` never reaches the email's data
    const refused: GroupPostSection = { ...section, accident: rest as Accident };
    expect(refused).toBeDefined();
  });

  it('leads the inbox preview, then the thin ice, then the byline', () => {
    expect(groupPostEmail(GROUP_POST_ACCIDENT).preview).toMatch(
      /^Pat went through the ice on Example Pond around noon on Saturday\. Pat Skater was on/,
    );
    expect(groupPostEmail(GROUP_POST_ACCIDENT_THIN_ICE).preview).toBe(
      'Pat went through the ice on Example Pond around noon on Saturday. Thin ice reported: 1.5″. Pat Skater was on Example Pond on Sat, Jan 9',
    );
    expect(groupPostEmail(GROUP_POST_ACCIDENT_TWO_LAKES).preview).toBe(
      'Someone in Pat’s group went through the ice on Example Pond around 2:15 PM on Saturday. Pat Skater was on two lakes on Sat, Jan 9',
    );
    // A week on, the weekday alone could be two of them.
    expect(accidentPreview(only({}, { now: GROUP_POST_ACCIDENT_WHO.now + 7 * DAY }))).toBe(
      'Someone in Pat’s group went through the ice on Example Pond on Sat, Jan 9.',
    );
    expect(accidentPreview(GROUP_POST_TWO_LAKES)).toBeNull();
  });

  it('names the lakes alone in the preview when it happened on several', () => {
    const [section] = GROUP_POST_ACCIDENT_WHO.sections as [GroupPostSection];
    const on = (...lakes: string[]) =>
      accidentPreview({
        ...GROUP_POST_ACCIDENT_WHO,
        sections: lakes.map((lake) => ({ ...section, lake })),
      });
    expect(on('A', 'B')).toBe('Someone in Pat’s group went through the ice on A and B.');
    expect(on('A', 'B', 'C')).toBe(
      'Someone in Pat’s group went through the ice on A, B and 1 more.',
    );
    expect(on('A', 'A')).toBe('Someone in Pat’s group went through the ice on A on Saturday.');
  });

  it('gives the skate no time when the accident’s is the only one there is', () => {
    const spec = groupPostEmail(GROUP_POST_ACCIDENT_THIN_ICE);
    expect(spec.meta).toEqual(['SAT 09 JAN 2027']);
    expect(spec.byline).toBe('Pat Skater was on Example Pond on Sat, Jan 9');
    expect(spec.blocks[0]).not.toHaveProperty('time');
    expect(spec.blocks[1]).toMatchObject({
      lead: 'Pat went through the ice around noon on Saturday.',
    });
    // Among several lakes the span has no edge to give, and each lake's head says its own.
    const [first] = GROUP_POST_ACCIDENT_TWO_LAKES.sections as [GroupPostSection];
    const [rough] = GROUP_POST_ACCIDENT_THIN_ICE.sections as [GroupPostSection];
    const both = { ...GROUP_POST_ACCIDENT_TWO_LAKES, sections: [first, rough] };
    expect(groupPostMeta(both)).toEqual(['SAT 09 JAN 2027']);
    // A start, or another time for getting off, is a time they gave.
    const at = rough.end;
    const timed = (section: Partial<GroupPostSection>) =>
      groupPostMeta(only({ accident: { who: ['me'], at }, ...section }))[1];
    expect(timed({ end: at, start: at - 3_600_000 })).toBe('11:04–12:04 EST');
    expect(timed({ end: at + 60_000 })).toBe('12:05 EST');
  });

  it('keeps the thin-ice line where it always is, over the author’s words', () => {
    const spec = groupPostEmail(GROUP_POST_ACCIDENT_THIN_ICE);
    expect(kinds(spec.blocks)).toEqual([
      'section',
      'story',
      'caution',
      'paragraph',
      'facts',
      'button',
    ]);
    expect(spec.aside?.title).toBe(THIN_ICE_TITLE);
    // Someone going through says the ice was thin, so with no thin reading the long text still comes.
    const unmeasured = groupPostEmail(GROUP_POST_ACCIDENT);
    expect(kinds(unmeasured.blocks)).not.toContain('caution');
    expect(unmeasured.aside).toEqual(spec.aside);
    expect(groupPostEmail(GROUP_POST_ACCIDENT_TWO_LAKES).aside).toEqual(spec.aside);
  });

  it('marks its own lake only', () => {
    const spec = groupPostEmail(GROUP_POST_ACCIDENT_TWO_LAKES);
    expect(kinds(spec.blocks)).toEqual([
      'section',
      'paragraph',
      'facts',
      'button',
      'section',
      'story',
      'button',
    ]);
    expect(spec.byline).toBe('Pat Skater was on two lakes on Sat, Jan 9');
  });

  it('shows the author’s words as typed, and starts the foot with a capital for no name', async () => {
    const input = only(
      { accident: { who: ['me'], whyNote: '<b>thin</b> & wet\nall over' } },
      { first: 'the skater' },
    );
    const r = await renderHud(groupPostEmail(input), ASSETS);
    expect(r.html).toContain('&lt;b&gt;thin&lt;/b&gt; &amp; wet\nall over');
    expect(r.html).toMatch(/white-space:pre-line[^>]*>&lt;b&gt;thin/);
    expect(r.text).toContain('WHY IT WAS WEAK THERE: <b>thin</b> & wet\nall over');
    expect(r.text).toContain('\nThe skater may add more later.');
  });
});
