import { describe, expect, it } from 'vitest';
import { GROUP_POST_SPARSE, GROUP_POST_TWO_LAKES } from '../fixtures';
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
