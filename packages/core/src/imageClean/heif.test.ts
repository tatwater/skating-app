import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { account, be16, be32, concat, latin1, meter, sameBytes, u32be } from './bytes';
import { detailOf, type RefusalWhere } from './details';
import {
  cleanHeif,
  MAX_AUX_TYPE,
  MAX_BOXES,
  MAX_CONFIGURATIONS,
  MAX_EXTENTS,
  MAX_GRID_TRIM,
  MAX_HVCC_BOX,
  MAX_IPMA_BOXES,
  MAX_KEYED,
  MAX_MDATS,
  MAX_PPS_BYTES,
  MAX_SPS_BYTES,
  MAX_TILES,
  MAX_TRAILING_ZEROS,
  MAX_VPS_BYTES,
  verifyHeif,
} from './heif';
import { MAX_ICC_INPUT, rebuildIcc } from './icc';
import { cleanImage, sniffImage, verifyCleanImage } from './index';
import {
  heicIpmaBoxes,
  heicManyAtCaps,
  heicManyConfigurations,
  heicManyProfiles,
  heicSecondSps,
  spsArrays,
  zeroFree,
} from './testing/attacks';
import {
  box,
  colrProfile,
  fullBox,
  gridDescriptor,
  type HeifItem,
  type HeifSpec,
  hvcC,
  hvcCBox,
  imir,
  irot,
  ispe,
  MAKER_PPS,
  MAKER_VPS,
  makeHeif,
  nal,
  nclx,
  picture,
  pixi,
  type SpsSpec,
  slice,
  spsUnit,
  units,
  userDataSei,
} from './testing/containerMakers';
import {
  holdsToken,
  indexOf,
  makeIcc,
  makeToken,
  plantedTiff,
  plantedXmp,
  randomBytes,
} from './testing/plant';

const TOKEN = makeToken(4);
const sei = userDataSei(latin1(`SEI user data ${TOKEN}`));

/** An iPhone-shaped HEIC: a grid of four tiles, EXIF, XMP, a thumbnail and a depth map. */
function phoneSpec(): HeifSpec {
  const properties = [
    hvcCBox([{ type: 39, units: [nal(39, sei)] }], [512, 512]), // 1 tiles' config, with an SEI array
    ispe(512, 512), // 2
    ispe(1000, 900), // 3
    colrProfile(makeIcc({ token: TOKEN })), // 4
    nclx(), // 5
    irot(1), // 6
    imir(0), // 7
    pixi(), // 8
    fullBox('auxC', 0, 0, latin1(`urn:com:apple:photo:2020:aux:hdrgainmap\0${TOKEN}`)), // 9
    fullBox('udes', 0, 0, latin1(`en\0${TOKEN}\0\0\0`)), // 10
    hvcCBox(undefined, [320, 240]), // 11 thumbnail config
    ispe(320, 240), // 12
  ];
  const tile = (id: number): HeifItem => ({
    id,
    type: 'hvc1',
    hidden: true,
    data: picture(id * 10, id === 2 ? sei : undefined),
    props: ['!1', 2, 8],
  });
  return {
    primary: 1,
    properties,
    items: [
      {
        id: 1,
        type: 'grid',
        name: TOKEN,
        data: gridDescriptor(2, 2, 1000, 900),
        inIdat: true,
        props: [3, '!6', '!7', 4, 5, 8, 10],
      },
      tile(2),
      tile(3),
      tile(4),
      tile(5),
      {
        id: 6,
        type: 'Exif',
        hidden: true,
        data: concat([be32(6), latin1('Exif\0\0'), plantedTiff(6, TOKEN)]),
      },
      { id: 7, type: 'mime', hidden: true, name: 'XMP', data: latin1(plantedXmp(TOKEN)) },
      { id: 8, type: 'hvc1', hidden: true, data: picture(80, sei), props: ['!11', 12] },
      { id: 9, type: 'hvc1', hidden: true, data: picture(90), props: ['!1', 2, 9] },
    ],
    refs: [
      { type: 'dimg', from: 1, to: [2, 3, 4, 5] },
      { type: 'thmb', from: 8, to: [1] },
      { type: 'cdsc', from: 6, to: [1] },
      { type: 'cdsc', from: 7, to: [1] },
      { type: 'auxl', from: 9, to: [1] },
    ],
    before: [box('free', latin1(TOKEN))],
    after: [box('uuid', randomBytes(16, 1), latin1(`c2pa ${TOKEN}`)), box('udta', latin1(TOKEN))],
    mdatJunk: latin1(`unreferenced ${TOKEN}`),
  };
}

/** A one-picture HEIC, turned and mirrored. */
function singleSpec(over: Partial<HeifSpec> = {}): HeifSpec {
  return {
    primary: 1,
    properties: [hvcCBox(undefined, [64, 48]), ispe(64, 48), irot(3), imir(1), nclx()],
    items: [
      { id: 1, type: 'hvc1', data: picture(1, sei), props: ['!1', 2, '!3', '!4', 5] },
      { id: 2, type: 'Exif', data: concat([be32(6), latin1('Exif\0\0'), plantedTiff(3, TOKEN)]) },
    ],
    refs: [{ type: 'cdsc', from: 2, to: [1] }],
    ...over,
  };
}

/** The VCL units of an item's data (SEI and every other non-picture unit left out). */
function vclOnly(d: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [];
  for (let at = 0; at < d.length; ) {
    const len = u32be(d, at);
    const t = ((d[at + 4] as number) >> 1) & 0x3f;
    if (t < 32) out.push(d.subarray(at, at + 4 + len));
    at += 4 + len;
  }
  return concat(out);
}

const mdatOf = (b: Uint8Array) => {
  const at = indexOf(b, latin1('mdat')) - 4;
  return b.subarray(at + 8, at + u32be(b, at));
};

describe('cleanHeif: the picture is kept, everything else is gone', () => {
  it('an iPhone-shaped grid: EXIF, XMP, thumbnail, depth map, SEI, names, C2PA, free and unused bytes', () => {
    const spec = phoneSpec();
    const b = makeHeif(spec);
    expect(sniffImage(b)).toBe('heic');
    const r = cleanImage(b);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([r.width, r.height]).toEqual([1000, 900]);
    expect(holdsToken(r.bytes, TOKEN)).toBe(false);
    expect(verifyCleanImage('heic', r.bytes)).toBeNull();
    const tiles = concat(
      [2, 3, 4, 5].map((id) => vclOnly(spec.items.find((i) => i.id === id)?.data as Uint8Array)),
    );
    expect(mdatOf(r.bytes)).toEqual(tiles);
    for (const gone of [
      'Exif',
      'mime',
      'thmb',
      'cdsc',
      'auxl',
      'auxC',
      'udes',
      'uuid',
      'udta',
      'free',
    ]) {
      expect(indexOf(r.bytes, latin1(gone))).toBe(-1);
    }
    for (const kept of ['irot', 'imir', 'nclx', 'pixi', 'grid', 'idat', 'dimg'])
      expect(indexOf(r.bytes, latin1(kept))).toBeGreaterThan(0);
    expect(indexOf(r.bytes, latin1('Color profile'))).toBeGreaterThan(0);
    // Idempotent: the cleaned file cleans to itself.
    expect(cleanHeif(r.bytes).bytes).toEqual(r.bytes);
  });

  it('a single picture keeps its turn and mirror, its data split over extents read where it lies', () => {
    const spec = singleSpec();
    (spec.items[0] as HeifItem).extents = 3;
    const r = cleanImage(makeHeif(spec));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(holdsToken(r.bytes, TOKEN)).toBe(false);
    expect(mdatOf(r.bytes)).toEqual(vclOnly(spec.items[0]?.data as Uint8Array));
    const at = indexOf(r.bytes, latin1('irot'));
    expect(r.bytes[at + 4]).toBe(3);
    expect(r.bytes[indexOf(r.bytes, latin1('imir')) + 4]).toBe(1);
    // Nothing is joined: the call holds, at its peak and at its end, what a one-extent file's does.
    const held = (extents: number) => {
      (spec.items[0] as HeifItem).extents = extents;
      const input = makeHeif(spec);
      cleanHeif(input);
      return [account.peak - input.length, account.live - input.length];
    };
    expect(held(3)).toEqual(held(1));
  });

  it('holds no more for a configuration that cleans to one already written than for one shared', () => {
    // Each tile's own configuration, cleaned to the same bytes as the first's, lets go of its
    // cleaned copy, its box and the pieces it was built from: the call ends holding exactly what it
    // does when every tile names the first configuration.
    const held = (b: Uint8Array) => {
      const r = cleanHeif(b);
      return account.live - b.length - r.bytes.length;
    };
    for (const side of [2, 4]) {
      expect(held(heicManyAtCaps(side))).toBe(held(heicManyAtCaps(side, true)));
    }
  });

  it('holds iloc’s index field to 0, 4 or 8 bytes, as its other fields', () => {
    // Every real file's is 0 (140 at version 1 or 2; 116 at version 0, which has none).
    const plain = cleanImage(makeHeif(singleSpec()));
    for (const v of [1, 2] as const) {
      for (const size of [4, 8]) {
        const r = cleanImage(makeHeif(singleSpec({ ilocVersion: v, ilocIndexSize: size })));
        expect(r.ok && plain.ok && sameBytes(r.bytes, plain.bytes), `${v} ${size}`).toBe(true);
      }
      for (const size of [1, 2, 3, 5, 6, 7, 9, 15]) {
        const b = makeHeif(singleSpec({ ilocVersion: v, ilocIndexSize: size }));
        expect(
          whyNot(() => cleanHeif(b)),
          `${v} ${size}`,
        ).toBe('iloc field');
      }
    }
  });

  it('reads every layout phones write: iloc v0 and v2, iinf v1, 32-bit ids, heix', () => {
    for (const over of [
      { ilocVersion: 0 as const },
      { ilocVersion: 2 as const },
      { iinfVersion: 1 as const },
      { wideIds: true },
      { brands: ['heix', 'mif1', 'heix'] },
      { brands: ['mif1', 'mif1', 'heic'] },
    ]) {
      const r = cleanImage(makeHeif(singleSpec(over)));
      expect(r.ok && !holdsToken(r.bytes, TOKEN)).toBe(true);
    }
    // A grid with its tiles, thumbnail and depth map named by 32-bit ids, cleaned to the same file.
    const wide = cleanImage(makeHeif({ ...phoneSpec(), wideIds: true }));
    const narrow = cleanImage(makeHeif(phoneSpec()));
    expect(wide.ok && narrow.ok && sameBytes(wide.bytes, narrow.bytes)).toBe(true);
  });

  it('refuses unit lengths of 1 or 2 bytes, which no encoder writes, and of 3, which H.265 has not', () => {
    for (const [minusOne, why] of [
      [0, 'NAL lengths other than 4 bytes'],
      [1, 'NAL lengths other than 4 bytes'],
      [2, 'NAL length size'],
    ] as const) {
      const spec = singleSpec();
      spec.properties[0] = box('hvcC', hvcC([], minusOne, [64, 48]));
      const n = minusOne + 1;
      const unit = slice(randomBytes(60, 3));
      (spec.items[0] as HeifItem).data = concat([be32(unit.length).subarray(4 - n), unit]);
      expect({ minusOne, got: whyNot(() => cleanHeif(makeHeif(spec))) }).toEqual({
        minusOne,
        got: why,
      });
    }
    const spec = singleSpec();
    spec.properties[0] = box('hvcC', hvcC([], 1, [64, 48]));
    expect(cleanImage(makeHeif(spec))).toMatchObject({
      why: 'unsupported',
      detail: 'heif.nalLengthsOtherThan4Bytes',
    });
  });

  it('the verifier refuses a cleaned file whose configuration says 1- or 2-byte lengths', () => {
    const kept = cleanImage(makeHeif(singleSpec()));
    if (!kept.ok) throw new Error(kept.why);
    const at = indexOf(kept.bytes, latin1('hvcC')) + 4 + 21;
    expect(kept.bytes[at]).toBe(0x0f);
    expect(verifyHeif(kept.bytes)).toBeNull();
    expect(verifyHeif(poke(kept.bytes, at, 0x0d))).toBe('NAL lengths other than 4 bytes');
    expect(verifyHeif(poke(kept.bytes, at, 0x0c))).toBe('NAL lengths other than 4 bytes');
    expect(verifyHeif(poke(kept.bytes, at, 0x0e))).toBe('NAL length size');
  });

  it('drops a profile it can’t rebuild', () => {
    const spec = phoneSpec();
    // Its SPS read to the end of the VUI, which names no color (a dropped profile's rule, below).
    spec.properties[0] = hvcCBox([{ type: 39, units: [nal(39, sei)] }], [512, 512], {});
    spec.properties.push(colrProfile(makeIcc({ token: TOKEN, pcs: 'Lab ' })));
    (spec.items[0] as HeifItem).props = [3, 13, 5];
    const r = cleanImage(makeHeif(spec));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(indexOf(r.bytes, latin1('irot'))).toBe(-1);
      expect(indexOf(r.bytes, latin1('prof'))).toBe(-1);
    }
  });

  it('refuses a grid with a decoder configuration of its own, essential or not: no encoder writes one', () => {
    for (const hvcc of [1, '!1'] as const) {
      const spec = phoneSpec();
      (spec.items[0] as HeifItem).props = [3, hvcc, 5];
      expect(whyNot(() => cleanHeif(makeHeif(spec)))).toBe('a grid with a decoder configuration');
    }
  });

  it('refuses a tile turned, mirrored or cropped on its own: drawn before the grid’s, no encoder writes one', () => {
    for (const own of [irot(2), imir(1), clap(512, 512)]) {
      const spec = phoneSpec();
      spec.properties.push(own);
      for (const it of spec.items) if (it.id >= 2 && it.id <= 5) it.props = ['!1', 2, '!13'];
      expect(whyNot(() => cleanHeif(makeHeif(spec)))).toBe('a tile with a transformation');
    }
  });
});

describe('cleanHeif: the item list, read as a decoder reads it', () => {
  const at = (b: Uint8Array, type: string, k = 1) => {
    let i = -1;
    for (let n = 0; n < k; n++) i = indexOf(b, latin1(type), i + 1);
    return i + 4;
  };

  it('refuses an iinf whose count is not its boxes, or that holds a box of another kind', () => {
    for (const iinfVersion of [0, 1] as const) {
      const b = makeHeif(singleSpec({ iinfVersion }));
      const count = at(b, 'iinf') + 4 + (iinfVersion === 0 ? 1 : 3);
      expect(cleanImage(b).ok).toBe(true);
      for (const n of [1, 3, 0]) {
        expect(whyNot(() => cleanHeif(poke(b, count, n)))).toBe('iinf entries');
      }
      expect(whyNot(() => cleanHeif(poke(b, at(b, 'infe', 2) - 1, 0x78)))).toBe('iinf entries');
    }
  });

  it('refuses an infe of a version past 3, or a meta of a version past 0', () => {
    const b = makeHeif(singleSpec());
    expect(whyNot(() => cleanHeif(poke(b, at(b, 'infe'), 4)))).toBe('infe version');
    expect(whyNot(() => cleanHeif(poke(b, at(b, 'infe'), 1)))).toBe('infe version');
    expect(whyNot(() => cleanHeif(poke(b, at(b, 'meta'), 1)))).toBe('meta version');
  });
});

describe('cleanHeif: references from the pictures it keeps', () => {
  it('keeps a grid’s tiles and references to the picture, and refuses one from the primary otherwise', () => {
    // Every reference phones write points at the primary, or is the grid's to its tiles.
    expect(cleanImage(makeHeif(phoneSpec())).ok).toBe(true);
    for (const type of ['prem', 'thmb', 'cdsc', 'auxl', 'base', 'zzzz', 'dimg']) {
      const spec = singleSpec();
      spec.refs = [...(spec.refs ?? []), { type, from: 1, to: [2] }];
      expect(whyNot(() => cleanHeif(makeHeif(spec)))).toBe('a reference from the primary');
    }
    // From a grid, any kind but its tiles' list.
    const grid = phoneSpec();
    grid.refs = [...(grid.refs ?? []), { type: 'prem', from: 1, to: [9] }];
    expect(whyNot(() => cleanHeif(makeHeif(grid)))).toBe('a reference from the primary');
    // A primary of a kind not kept is refused for its kind, whatever it refers to.
    const overlay = singleSpec();
    (overlay.items[0] as HeifItem).type = 'iovl';
    overlay.refs = [{ type: 'dimg', from: 1, to: [2] }];
    expect(whyNot(() => cleanHeif(makeHeif(overlay)))).toBe('not an HEVC picture');
  });

  it('refuses a reference from a tile, of any kind', () => {
    for (const type of ['prem', 'auxl', 'thmb', 'dimg']) {
      const spec = phoneSpec();
      spec.refs = [...(spec.refs ?? []), { type, from: 3, to: [9] }];
      expect(whyNot(() => cleanHeif(makeHeif(spec)))).toBe('a reference from a tile');
    }
  });
});

describe('cleanHeif: what it refuses', () => {
  const refuse = (spec: HeifSpec, why: string, extra?: (b: Uint8Array) => Uint8Array) => {
    const b = makeHeif(spec);
    expect(cleanImage(extra ? extra(b) : b)).toMatchObject({ ok: false, why });
  };

  it('unsupported: a sequence or Live Photo, another kind of primary, protection, layers; AVIF is no HEIC', () => {
    refuse(singleSpec({ after: [box('moov', new Uint8Array(8))] }), 'unsupported');
    // A sequence's brands (ImageIO's `.heics`), with a still brand or without one.
    refuse(singleSpec({ brands: ['msf1', 'mif1', 'hevc'] }), 'unsupported');
    refuse(singleSpec({ brands: ['hevc', 'mif1', 'heic'] }), 'unsupported');
    refuse(singleSpec({ brands: ['mif1', 'heis'] }), 'unsupported');
    refuse(singleSpec({ brands: ['avif', 'mif1', 'avif'] }), 'notAnImage');
    refuse(singleSpec({ brands: ['mif1', 'mif1', 'miaf'] }), 'notAnImage');
    const iden = singleSpec();
    (iden.items[0] as HeifItem).type = 'iden';
    refuse(iden, 'unsupported');
    const prot = singleSpec();
    (prot.items[0] as HeifItem).protection = 1;
    refuse(prot, 'unsupported');
    const layered = singleSpec();
    (layered.items[0] as HeifItem).data = units([
      concat([Uint8Array.of(19 << 1, 0x09), randomBytes(20, 1)]),
    ]);
    refuse(layered, 'unsupported');
    const av1Tile = phoneSpec();
    (av1Tile.items[1] as HeifItem).type = 'av01';
    refuse(av1Tile, 'unsupported');
  });

  it('damage is malformed', () => {
    const cases: [string, HeifSpec, ((b: Uint8Array) => Uint8Array)?][] = [];
    const s = () => singleSpec();
    const edit = (f: (x: HeifSpec) => void) => {
      const x = s();
      f(x);
      return x;
    };
    cases.push(['no primary item', s(), (b) => poke(b, indexOf(b, latin1('pitm')) + 9, 7)]);
    cases.push([
      'a handler that is not pict',
      s(),
      (b) => replaceAt(b, indexOf(b, latin1('pict')), latin1('vide')),
    ]);
    cases.push(['infe version 1', s(), (b) => poke(b, indexOf(b, latin1('infe')) + 4, 1)]);
    cases.push(['a duplicate item', edit((x) => ((x.items[1] as HeifItem).id = 1))]);
    cases.push(['iloc version 3', s(), (b) => poke(b, indexOf(b, latin1('iloc')) + 4, 3)]);
    cases.push([
      'an extent outside the data',
      s(),
      (b) => poke(b, indexOf(b, latin1('iloc')) + 4 + 4 + 2 + 2 + 2 + 2 + 2 + 2, 0x7f),
    ]);
    cases.push([
      'external data',
      s(),
      (b) => poke(b, indexOf(b, latin1('iloc')) + 4 + 4 + 2 + 2 + 2 + 2 + 1, 1),
    ]);
    cases.push([
      'construction method 2',
      s(),
      (b) => poke(b, indexOf(b, latin1('iloc')) + 4 + 4 + 2 + 2 + 2 + 1, 2),
    ]);
    const grid = phoneSpec();
    (grid.items[0] as HeifItem).data = gridDescriptor(3, 2, 1000, 900);
    cases.push(['a grid that disagrees with its tiles', grid]);
    cases.push(['no picture size', edit((x) => ((x.items[0] as HeifItem).props = ['!1']))]);
    cases.push([
      'a picture with no configuration',
      edit((x) => ((x.items[0] as HeifItem).props = [2])),
    ]);
    cases.push([
      'a property index past the list',
      edit((x) => ((x.items[0] as HeifItem).props = ['!1', 2, 9])),
    ]);
    cases.push([
      'a unit running past its item',
      edit((x) => ((x.items[0] as HeifItem).data = concat([be32(100), slice(randomBytes(10, 1))]))),
    ]);
    cases.push([
      'a forbidden bit',
      edit(
        (x) =>
          ((x.items[0] as HeifItem).data = units([
            concat([Uint8Array.of(0x80 | (19 << 1), 1), randomBytes(10, 1)]),
          ])),
      ),
    ]);
    cases.push([
      'temporal id 0',
      edit(
        (x) =>
          ((x.items[0] as HeifItem).data = units([
            concat([Uint8Array.of(19 << 1, 0), randomBytes(10, 1)]),
          ])),
      ),
    ]);
    cases.push([
      'no picture data at all',
      edit((x) => ((x.items[0] as HeifItem).data = units([nal(39, sei)]))),
    ]);
    cases.push([
      'a parameter set missing',
      edit((x) => (x.properties[0] = box('hvcC', hvcC().subarray(0, 23)))),
    ]);
    cases.push(['two metas', singleSpec({ after: [fullBox('meta', 0, 0)] })]);
    cases.push([
      'a tile twice',
      (() => {
        const x = phoneSpec();
        (x.refs as { type: string; from: number; to: number[] }[])[0] = {
          type: 'dimg',
          from: 1,
          to: [2, 2, 3, 4],
        };
        return x;
      })(),
    ]);
    cases.push([
      'a grid with no tiles',
      (() => {
        const x = phoneSpec();
        x.refs = [];
        return x;
      })(),
    ]);
    for (const [name, spec, f] of cases) {
      const b = makeHeif(spec);
      const r = cleanImage(f ? f(b) : b);
      expect(r, name).toMatchObject({ ok: false, why: 'malformed' });
    }
    // Item data shared with an item that is dropped would outlive it.
    const shared = makeHeif(singleSpec());
    const iloc = indexOf(shared, latin1('iloc'));
    const second = iloc + 4 + 4 + 2 + 2 + 16;
    const firstOffset = shared.subarray(
      iloc + 4 + 4 + 2 + 2 + 2 + 2 + 2 + 2,
      iloc + 4 + 4 + 2 + 2 + 2 + 2 + 2 + 2 + 4,
    );
    expect(cleanImage(replaceAt(shared, second + 8, firstOffset))).toMatchObject({
      ok: false,
      why: 'malformed',
    });
  });
});

describe('cleanHeif: what structure alone can’t see', () => {
  it('damage that turns an SEI unit into a slice carries its bytes through as picture data, and nowhere else', () => {
    // The residual the module's head names: HEVC slices aren't decoded, so a flipped NAL header
    // makes metadata read as a picture. The bytes stay inside the picture's data; the container holds
    // none of them.
    // An SEI unit after the picture's first slice, flipped to a later slice of the same kind.
    const spec = singleSpec();
    (spec.items[0] as HeifItem).data = units([slice(randomBytes(60, 1)), nal(39, sei)]);
    const b = makeHeif(spec);
    const seiAt = indexOf(b, sei) - 2;
    const flipped = b.slice();
    flipped[seiAt] = 19 << 1;
    const r = cleanImage(flipped);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const mdat = indexOf(r.bytes, latin1('mdat')) + 4;
    expect(indexOf(r.bytes, latin1(TOKEN))).toBeGreaterThan(mdat);
    expect(holdsToken(r.bytes.subarray(0, mdat), TOKEN)).toBe(false);
  });

  it('binary metadata swallowed into a slice breaks emulation prevention, and is refused', () => {
    const spec = singleSpec();
    (spec.items[0] as HeifItem).data = units([
      slice(concat([randomBytes(20, 1), plantedTiff(6, TOKEN)])),
    ]);
    expect(cleanImage(makeHeif(spec))).toMatchObject({ ok: false, why: 'malformed' });
  });
});

describe('verifyHeif: the grammar of a cleaned file, and nothing else', () => {
  const grid = cleanHeif(makeHeif(phoneSpec())).bytes;
  const single = cleanHeif(makeHeif(singleSpec())).bytes;
  const find = (b: Uint8Array, s: string, from = 0) => indexOf(b, latin1(s), from);

  it('accepts what the cleaner wrote', () => {
    expect(verifyHeif(grid)).toBeNull();
    expect(verifyHeif(single)).toBeNull();
  });

  it('carries miaf among the compatible brands exactly when the source names it, and nothing else of its ftyp', () => {
    const ftypOfClean = (brands: string[]) => {
      const out = cleanHeif(makeHeif(singleSpec({ brands }))).bytes;
      const n = u32be(out, 0);
      expect(verifyHeif(out)).toBeNull();
      return new TextDecoder('latin1').decode(out.subarray(8, n));
    };
    expect(ftypOfClean(['heic', 'mif1', 'heic', 'miaf'])).toBe('heic\0\0\0\0mif1heicmiaf');
    expect(ftypOfClean(['heic', 'miaf', 'MiHE', 'MiPr', 'tmap'])).toBe('heic\0\0\0\0mif1heicmiaf');
    expect(ftypOfClean(['heix', 'mif1', 'heix', 'miaf'])).toBe('heix\0\0\0\0mif1heixmiaf');
    // No miaf, one in other letters, or miaf only as the major brand: none carried.
    expect(ftypOfClean(['heic', 'mif1', 'heic', 'MiHE'])).toBe('heic\0\0\0\0mif1heic');
    expect(ftypOfClean(['heic', 'mif1', 'MIAF'])).toBe('heic\0\0\0\0mif1heic');
    expect(ftypOfClean(['miaf', 'mif1', 'heic'])).toBe('heic\0\0\0\0mif1heic');
    // The verifier accepts exactly the two lists for each major brand: miaf last or not at all.
    const withMiaf = cleanHeif(makeHeif(singleSpec({ brands: ['heic', 'mif1', 'miaf'] }))).bytes;
    const ftypLen = u32be(withMiaf, 0);
    const rest = withMiaf.subarray(ftypLen);
    const reftyp = (brands: string[]) => {
      const body = concat([latin1('heic'), be32(0), ...brands.map((x) => latin1(x))]);
      return concat([be32(8 + body.length), latin1('ftyp'), body]);
    };
    // The same length as the cleaner's, so every offset after it still holds.
    for (const brands of [
      ['mif1', 'heic', 'MiHE'],
      ['mif1', 'heic', 'MIAF'],
      ['miaf', 'heic', 'mif1'],
      ['mif1', 'miaf', 'heic'],
      ['mif1', 'heic', 'heic'],
      ['mif1', 'heic', 'mif1'],
    ]) {
      expect(verifyHeif(concat([reftyp(brands), rest])), brands.join()).toBe('ftyp');
    }
    expect(verifyHeif(concat([reftyp(['mif1', 'heic', 'miaf']), rest]))).toBeNull();
  });

  const ipmaAt = find(single, 'ipma');
  const REFUSED: Record<string, Uint8Array> = {
    'a fourth top-level box': concat([single, box('free', new Uint8Array(0))]),
    'a byte after mdat': concat([single, Uint8Array.of(0)]),
    'top-level boxes renamed': replaceAt(single, find(single, 'mdat'), latin1('free')),
    'another ftyp': replaceAt(single, find(single, 'mif1'), latin1('miaf')),
    'a meta version': poke(single, find(single, 'meta') + 4, 1),
    'a handler that is not the fixed one': poke(single, find(single, 'hdlr') + 16, 1),
    'a primary of 2': poke(single, find(single, 'pitm') + 9, 2),
    'an item name': poke(single, find(single, 'infe') + 16, 0x41),
    'an item protected': poke(single, find(single, 'infe') + 11, 1),
    'a hidden primary': poke(single, find(single, 'infe') + 7, 1),
    'an item of another type': replaceAt(single, find(single, 'hvc1'), latin1('hev1')),
    'an item count that disagrees': poke(single, find(single, 'iinf') + 9, 2),
    'tiles out of order': (() => {
      const at = find(grid, 'dimg') + 8;
      return replaceAt(grid, at, concat([be16(3), be16(2)]));
    })(),
    'an iloc field size': poke(single, find(single, 'iloc') + 8, 0x48),
    'an extent off by one': poke(
      single,
      find(single, 'iloc') + 4 + 4 + 2 + 2 + 8 + 3,
      (single[find(single, 'iloc') + 4 + 4 + 2 + 2 + 8 + 3] as number) + 1,
    ),
    'an extent one short': poke(
      single,
      find(single, 'iloc') + 4 + 4 + 2 + 2 + 12 + 3,
      (single[find(single, 'iloc') + 4 + 4 + 2 + 2 + 12 + 3] as number) - 1,
    ),
    'a property of a type never kept': replaceAt(single, find(single, 'irot'), latin1('auxC')),
    'a turn of 4': poke(single, find(single, 'irot') + 4, 4),
    'a property index used twice by one item': poke(single, ipmaAt + 4 + 4 + 4 + 2 + 1 + 1, 0x81),
    'a turn on a tile': (() => {
      const props = find(grid, 'ipco');
      const irotIndex = (() => {
        let i = props + 4;
        let k = 0;
        while (true) {
          k++;
          if (find(grid, 'irot', i) === i + 4) return k;
          i += u32be(grid, i);
        }
      })();
      const tileAssoc = find(grid, 'ipma') + 4 + 4 + 4;
      let p = tileAssoc + 2 + 1 + (grid[tileAssoc + 2] as number);
      p += 2 + 1;
      return poke(grid, p, irotIndex);
    })(),
    'a non-picture unit in the data': poke(single, find(single, 'mdat') + 4 + 4, 39 << 1),
    'a full-range bit’s reserved neighbors': poke(single, find(single, 'nclx') + 10, 0x81),
    'an ispe version': poke(single, find(single, 'ispe') + 4, 1),
    'an hvcC array count': poke(single, find(single, 'hvcC') + 4 + 22, 4),
    'not a HEIC': latin1('ftypheic'),
    'a uuid box': replaceAt(single, find(single, 'mdat'), latin1('uuid')),
    'a meta child renamed': replaceAt(single, find(single, 'iinf'), latin1('iinx')),
    'a reference of another kind': replaceAt(grid, find(grid, 'dimg'), latin1('thmb')),
    'tiles of another item': poke(grid, find(grid, 'dimg') + 5, 2),
    'a construction method': poke(single, find(single, 'iloc') + 15, 1),
    'an empty extent': replaceAt(single, find(single, 'iloc') + 24, new Uint8Array(4)),
    'a grid extent off its idat': poke(grid, find(grid, 'iloc') + 23, 1),
    'an iprp child renamed': replaceAt(single, find(single, 'ipma'), latin1('ipmb')),
    'an association count': poke(single, find(single, 'ipma') + 11, 2),
    'associations out of order': poke(single, find(single, 'ipma') + 13, 2),
    'a turn twice': replaceAt(single, find(single, 'imir'), latin1('irot')),
    'a mirror before its turn': swapTransforms(single),
    'a grid that disagrees with its tiles': poke(grid, find(grid, 'idat') + 6, 2),
    'a color of another kind': replaceAt(single, find(single, 'nclx'), latin1('rICC')),
    'a property nobody uses': tileAssociations(grid, (list) =>
      list.map((x, i) => (i === 1 ? 1 : x)),
    ),
    'a tile without its size': tileAssociations(grid, (list) =>
      list.map((x, i) => (i === 1 ? 5 : x)),
    ),
    'a decoder configuration not in its cleaned form': poke(
      single,
      find(single, 'hvcC') + 4 + 23,
      32,
    ),
  };
  /** The rule each one breaks: a loosened rule changes the answer, so a test fails. */
  const RULE: Record<string, string> = {
    'a byte after mdat': 'box header past its parent',
    'a fourth top-level box': 'top-level boxes',
    'a full-range bit’s reserved neighbors': 'colr nclx',
    'a handler that is not the fixed one': 'hdlr',
    'a hidden primary': 'infe version',
    'a meta version': 'meta version',
    'a non-picture unit in the data': 'a unit that is not picture data',
    'a primary of 2': 'pitm',
    'a profile not rebuilt': 'colr profile',
    'a property of a type never kept': 'a property a cleaned file never holds',
    'a turn of 4': 'irot',
    'a turn on a tile': 'a property this item never carries',
    'an extent off by one': 'extents leave a gap or overlap',
    'an extent one short': 'mdat holds bytes no item uses',
    'an hvcC array count': 'hvcC array',
    'an iloc field size': 'iloc sizes',
    'an ispe version': 'ispe version',
    'an item count that disagrees': 'iinf count',
    'an item name': 'infe',
    'an item of another type': 'infe',
    'an item protected': 'infe',
    'another ftyp': 'ftyp',
    'not a HEIC': 'box size',
    'tiles out of order': 'dimg order',
    'top-level boxes renamed': 'top-level boxes',
    'a uuid box': 'a large or uuid box',
    'a meta child renamed': 'meta boxes',
    'a reference of another kind': 'iref',
    'tiles of another item': 'dimg',
    'a construction method': 'iloc entry',
    'an empty extent': 'an empty extent',
    'a grid extent off its idat': 'grid extent',
    'an iprp child renamed': 'iprp',
    'an association count': 'ipma count',
    'associations out of order': 'ipma order',
    'a turn twice': 'transformations out of their order',
    'a mirror before its turn': 'transformations out of their order',
    'a grid that disagrees with its tiles': 'grid and tiles disagree',
    'a color of another kind': 'colr type',
    'a decoder configuration not in its cleaned form': 'hvcC form',
    'a property index used twice by one item': 'property index',
    'a property nobody uses': 'a property nobody uses',
    'a tile without its size': 'an item without its required properties',
  };
  // A profile changed after the rebuild, at the same length.
  REFUSED['a profile not rebuilt'] = (() => {
    const spec = singleSpec();
    spec.properties.push(colrProfile(makeIcc({ token: TOKEN })));
    (spec.items[0] as HeifItem).props = ['!1', 2, '!3', '!4', 5, 6];
    const cleaned = cleanHeif(makeHeif(spec)).bytes;
    const prof = find(cleaned, 'prof');
    // Swap the rebuilt description for another of the same length.
    const desc = find(cleaned, 'Color profile', prof);
    return replaceAt(cleaned, desc, latin1('Other profile'));
  })();
  for (const [name, b] of Object.entries(REFUSED)) {
    it(`refuses ${name}`, () =>
      expect(verifyHeif(b)).toBe(RULE[name] ?? 'a rule named for this case'));
  }
});

/** A cleaned grid with every tile's property list rewritten (same length) by `f`. */
function tileAssociations(b: Uint8Array, f: (list: number[]) => number[]): Uint8Array {
  const c = b.slice();
  let p = indexOf(c, latin1('ipma')) + 4 + 4;
  const n = u32be(c, p);
  p += 4;
  for (let k = 0; k < n; k++) {
    const count = c[p + 2] as number;
    if (k > 0) c.set(f([...c.subarray(p + 3, p + 3 + count)]), p + 3);
    p += 3 + count;
  }
  return c;
}

function poke(b: Uint8Array, i: number, v: number): Uint8Array {
  const c = b.slice();
  c[i] = v & 255;
  return c;
}

/** A cleaned file with its `irot` and `imir` boxes (nine bytes each) swapped in `ipco`. */
function swapTransforms(b: Uint8Array): Uint8Array {
  const turn = indexOf(b, latin1('irot')) - 4;
  const mirror = indexOf(b, latin1('imir')) - 4;
  const c = b.slice();
  c.set(b.subarray(turn, turn + 9), mirror);
  c.set(b.subarray(mirror, mirror + 9), turn);
  return c;
}

function replaceAt(b: Uint8Array, i: number, x: Uint8Array): Uint8Array {
  const c = b.slice();
  c.set(x, i);
  return c;
}

// ── The verifier on files the cleaner never wrote ─────────────────────────────────────────────────

type CanonicalOptions = {
  /** Items after the picture: their type, data (in `mdat`), and a reference to the picture. */
  items?: { type: string; data: Uint8Array; ref: string }[];
  /** The picture's name (a cleaned file's is empty). */
  name?: string;
  /** Properties after `hvcC` and `ispe`, each associated with the picture. */
  props?: Uint8Array[];
  hvcc?: Uint8Array;
  data?: Uint8Array;
  /** Boxes before `meta`, inside it after `iprp`, and after `mdat`; bytes at `mdat`'s end. */
  before?: Uint8Array[];
  inMeta?: Uint8Array[];
  after?: Uint8Array[];
  mdatTail?: Uint8Array;
};

/**
 * **A one-picture HEIC in the form the verifier's grammar names, written by hand** from that grammar
 * (`heif.ts`'s head), not by the cleaner: `ftyp meta mdat`; `meta` holding `hdlr pitm iloc iinf iprp`;
 * one `hvc1` item, its `hvcC` and `ispe`, its one extent the whole of `mdat`. With options, the same
 * file carrying something a cleaned file never does.
 */
function canonicalHeic(o: CanonicalOptions = {}): Uint8Array<ArrayBuffer> {
  const extra = o.items ?? [];
  const n = 1 + extra.length;
  const ftyp = box('ftyp', latin1('heic'), be32(0), latin1('mif1'), latin1('heic'));
  const hdlr = fullBox('hdlr', 0, 0, be32(0), latin1('pict'), new Uint8Array(13));
  const pitm = fullBox('pitm', 0, 0, be16(1));
  const name = latin1(`${o.name ?? ''}\0`);
  const infes = [fullBox('infe', 2, 0, be16(1), be16(0), latin1('hvc1'), name)];
  extra.forEach((it, k) => {
    infes.push(fullBox('infe', 2, 1, be16(k + 2), be16(0), latin1(it.type), Uint8Array.of(0)));
  });
  const iinf = fullBox('iinf', 0, 0, be16(n), ...infes);
  const props = [box('hvcC', o.hvcc ?? hvcC([], 3, [64, 48])), ispe(64, 48), ...(o.props ?? [])];
  const assoc = props.map((_, k) => (k === 0 ? 0x81 : k + 1));
  const ipma = fullBox(
    'ipma',
    0,
    0,
    be32(n),
    be16(1),
    Uint8Array.of(assoc.length, ...assoc),
    ...extra.map((_, k) => concat([be16(k + 2), Uint8Array.of(0)])),
  );
  const iprp = box('iprp', box('ipco', ...props), ipma);
  const iref =
    extra.length === 0
      ? []
      : [
          fullBox(
            'iref',
            0,
            0,
            ...extra.map((it, k) => box(it.ref, be16(k + 2), be16(1), be16(1))),
          ),
        ];
  const pictureData = o.data ?? picture(3);
  const datas = [pictureData, ...extra.map((it) => it.data)];
  const iloc = (start: number) => {
    const entries: Uint8Array[] = [];
    let at = start;
    datas.forEach((d, k) => {
      entries.push(be16(k + 1), be16(0), be16(0), be16(1), be32(at), be32(d.length));
      at += d.length;
    });
    return fullBox('iloc', 1, 0, Uint8Array.of(0x44, 0), be16(n), ...entries);
  };
  const meta = (start: number) =>
    fullBox('meta', 0, 0, hdlr, pitm, iloc(start), iinf, ...iref, iprp, ...(o.inMeta ?? []));
  const head = concat([...(o.before ?? []), ftyp]);
  const start = head.length + meta(0).length + 8;
  return concat([
    head,
    meta(start),
    box('mdat', ...datas, o.mdatTail ?? new Uint8Array(0)),
    ...(o.after ?? []),
  ]);
}

describe('verifyHeif: refuses every carrier in a file the cleaner never wrote', () => {
  it('passes the hand-built file, so each refusal below is its carrier’s', () => {
    expect(verifyHeif(canonicalHeic())).toBeNull();
    expect(cleanImage(canonicalHeic())).toMatchObject({ ok: true, bytes: canonicalHeic() });
  });

  const exifData = concat([be32(6), latin1('Exif\0\0'), plantedTiff(1, TOKEN)]);
  const carriers: Record<string, CanonicalOptions> = {
    'an EXIF item with GPS': { items: [{ type: 'Exif', data: exifData, ref: 'cdsc' }] },
    'an XMP item': { items: [{ type: 'mime', data: latin1(plantedXmp(TOKEN)), ref: 'cdsc' }] },
    'a thumbnail': { items: [{ type: 'hvc1', data: picture(9, sei), ref: 'thmb' }] },
    'a depth map': { items: [{ type: 'hvc1', data: picture(8), ref: 'auxl' }] },
    'an item name': { name: TOKEN },
    'a user description property': { props: [fullBox('udes', 0, 0, latin1(`en\0${TOKEN}\0\0\0`))] },
    'a profile not rebuilt': { props: [colrProfile(makeIcc({ token: TOKEN }))] },
    'an SEI unit in the picture': { data: concat([picture(3), units([nal(39, sei)])]) },
    'an SEI array in the configuration': {
      hvcc: hvcC([{ type: 39, units: [nal(39, sei)] }], 3, [64, 48]),
    },
    'a C2PA box': { after: [box('uuid', randomBytes(16, 1), latin1(`c2pa ${TOKEN}`))] },
    'a free box': { before: [box('free', latin1(TOKEN))] },
    'user data in meta': { inMeta: [box('udta', latin1(TOKEN))] },
    'mdat bytes no item uses': { mdatTail: latin1(`unreferenced ${TOKEN}`) },
  };
  for (const [name, o] of Object.entries(carriers)) {
    it(name, () => {
      const b = canonicalHeic(o);
      expect(holdsToken(b, TOKEN) || name === 'a depth map').toBe(true);
      expect(verifyHeif(b)).not.toBeNull();
      // And the cleaner, given the same file, writes one without it.
      const r = cleanImage(b);
      if (r.ok) {
        expect(holdsToken(r.bytes, TOKEN)).toBe(false);
        expect(verifyHeif(r.bytes)).toBeNull();
      }
    });
  }

  it('refuses a color property of a kind it doesn’t know, and a parameter set under another’s name', () => {
    // QuickTime's `nclc`, which libheif draws by, and any other kind.
    for (const kind of ['nclc', 'abcd']) {
      const colr = box('colr', latin1(kind), Uint8Array.of(0, 9, 0, 16, 0, 9));
      expect(whyNot(() => cleanHeif(canonicalHeic({ props: [colr] })))).toBe(
        'a color of another kind',
      );
    }
    const misnamed = hvcC([{ type: 33, units: [nal(32, Uint8Array.of(1, 2))] }]);
    expect(() => cleanHeif(canonicalHeic({ hvcc: misnamed }))).toThrow('hvcC unit header');
  });

  it('bytes after the last box', () => {
    expect(verifyHeif(concat([canonicalHeic(), latin1(TOKEN)]))).not.toBeNull();
  });
});

/**
 * **A grid of `rows` x `cols` tiles in the verifier's grammar, written by hand**: the grid item 1
 * (its descriptor in `idat`), tiles 2… (hidden, each its own `hvc1` data in `mdat`), `dimg` naming
 * them in order, one shared `hvcC`.
 */
function canonicalGrid(rows: number, cols: number): Uint8Array<ArrayBuffer> {
  const tiles = rows * cols;
  const n = tiles + 1;
  const ftyp = box('ftyp', latin1('heic'), be32(0), latin1('mif1'), latin1('heic'));
  const hdlr = fullBox('hdlr', 0, 0, be32(0), latin1('pict'), new Uint8Array(13));
  const pitm = fullBox('pitm', 0, 0, be16(1));
  const infes = [fullBox('infe', 2, 0, be16(1), be16(0), latin1('grid'), Uint8Array.of(0))];
  const refs: Uint8Array[] = [];
  const assoc = [concat([be16(1), Uint8Array.of(1, 3)])];
  const datas: Uint8Array[] = [];
  for (let k = 0; k < tiles; k++) {
    infes.push(fullBox('infe', 2, 1, be16(k + 2), be16(0), latin1('hvc1'), Uint8Array.of(0)));
    refs.push(be16(k + 2));
    assoc.push(concat([be16(k + 2), Uint8Array.of(2, 0x81, 2)]));
    datas.push(picture(k));
  }
  const iinf = fullBox('iinf', 0, 0, be16(n), ...infes);
  const iref = fullBox('iref', 0, 0, box('dimg', be16(1), be16(tiles), ...refs));
  const iprp = box(
    'iprp',
    box('ipco', box('hvcC', hvcC()), ispe(64, 64), ispe(cols * 64, rows * 64)),
    fullBox('ipma', 0, 0, be32(n), ...assoc),
  );
  const grid = gridDescriptor(rows, cols, cols * 64, rows * 64);
  const idat = box('idat', grid);
  const iloc = (start: number) => {
    const entries = [concat([be16(1), be16(1), be16(0), be16(1), be32(0), be32(grid.length)])];
    let at = start;
    datas.forEach((d, k) => {
      entries.push(concat([be16(k + 2), be16(0), be16(0), be16(1), be32(at), be32(d.length)]));
      at += d.length;
    });
    return fullBox('iloc', 1, 0, Uint8Array.of(0x44, 0), be16(n), ...entries);
  };
  const meta = (start: number) =>
    fullBox('meta', 0, 0, hdlr, pitm, iloc(start), iinf, iref, iprp, idat);
  const start = ftyp.length + meta(0).length + 8;
  return concat([ftyp, meta(start), box('mdat', ...datas)]);
}

describe('verifyHeif: the cap on a grid’s tiles', () => {
  it('passes a hand-built grid at the cap, and refuses one tile more', () => {
    const at = canonicalGrid(32, 32);
    expect(32 * 32).toBe(MAX_TILES);
    expect(verifyHeif(at)).toBeNull();
    expect(verifyHeif(canonicalGrid(25, 41))).toBe('item count');
  });
});

/** Why `f` refused: the reason it threw, or `null` if it returned. */
function whyNot(f: () => unknown): string | null {
  try {
    f();
    return null;
  } catch (err) {
    return (err as { where?: string }).where ?? String(err);
  }
}

/** A single 1024 x 768 picture with these properties after its `hvcC` and `ispe`. */
function single(extra: Uint8Array[], config = hvcCBox(undefined, [1024, 768])): Uint8Array {
  return makeHeif({
    primary: 1,
    properties: [config, ispe(1024, 768), ...extra],
    items: [
      {
        id: 1,
        type: 'hvc1',
        data: picture(1),
        props: ['!1', 2, ...extra.map((_, k) => `!${k + 3}` as const)],
      },
    ],
  });
}

/** A `clap` of `w` x `h` moved by `dx`, `dy` halves of a pixel from the center (each over 2). */
const clap = (w: number, h: number, dx = 0, dy = 0) =>
  box('clap', be32(w), be32(1), be32(h), be32(1), be32(dx), be32(2), be32(dy), be32(2));
/** A `clap`'s eight numbers as given (offsets signed). */
const clapOf = (...v: number[]) => box('clap', ...v.map((x) => be32(x >>> 0)));

describe('cleanHeif: a crop that hides picture', () => {
  it('keeps a crop of encoder padding, under 64 pixels an axis, and refuses one that hides more', () => {
    for (const [w, h, dx, dy] of [
      [1024 - 63, 768, -63, 0],
      [1024, 768 - 63, 0, -63],
      [1024 - 63, 768, 63, 0],
      [1024 - 31, 768 - 31, -31, 31],
      [1024 - 32, 768 - 16, 0, 0],
      [1024, 768, 0, 0],
    ] as const) {
      const r = cleanImage(single([clap(w, h, dx, dy)]));
      expect({ w, h, dx, dy, ok: r.ok }).toEqual({ w, h, dx, dy, ok: true });
      // The crop is kept: it is how the picture is shown.
      if (r.ok) expect(indexOf(r.bytes, latin1('clap'))).not.toBe(-1);
    }
    for (const [w, h, dx, dy] of [
      [1024 - 64, 768, -64, 0],
      [1024, 768 - 64, 0, 64],
      [512, 384, 0, 0],
      [2, 2, 0, 0],
    ] as const) {
      expect(cleanImage(single([clap(w, h, dx, dy)]))).toMatchObject({
        ok: false,
        why: 'croppedContent',
        detail: 'heif.cropThatHidesPicture',
      });
    }
    // A zero denominator or size is no crop at all.
    expect(whyNot(() => cleanHeif(single([box('clap', new Uint8Array(32))])))).toBe('clap');
  });

  it('keeps only the form every encoder writes: whole pixels shown, half-pixel offsets, the aperture inside', () => {
    // libheif's (over 2) and ImageIO's (a half as 4,194,304 / 8,388,608) forms of one crop.
    expect(cleanImage(single([clapOf(1023, 1, 767, 1, -1, 2, -1, 2)])).ok).toBe(true);
    expect(
      cleanImage(single([clapOf(1023, 1, 767, 1, -(2 ** 22), 2 ** 23, -(2 ** 22), 2 ** 23)])).ok,
    ).toBe(true);
    expect(cleanImage(single([clapOf(1024, 1, 767, 1, 0, 1, -1, 2)])).ok).toBe(true);
    const other: Record<string, number[]> = {
      'a half-pixel start': [1023, 1, 768, 1, 0, 1, 0, 1],
      'a width over 2': [2047, 2, 768, 1, 0, 1, 0, 1],
      'a height over 2': [1024, 1, 1535, 2, 0, 1, 0, 1],
      'an offset over 3': [1024, 1, 768, 1, 0, 3, 0, 1],
      'an offset over 4': [1020, 1, 768, 1, 2, 4, 0, 1],
      'an offset over 2^23 not a half': [1023, 1, 768, 1, -1, 2 ** 23, 0, 1],
      'an offset over 2^24': [1023, 1, 768, 1, -(2 ** 23), 2 ** 24, 0, 1],
      'a width past the picture': [1025, 1, 768, 1, 0, 1, 0, 1],
      'a width past 2^31': [2 ** 31 + 1024, 1, 768, 1, 0, 1, 0, 1],
      'the aperture past the right': [1024, 1, 768, 1, 1, 1, 0, 1],
      'the aperture past the top': [1024, 1, 704, 1, 0, 1, -33, 1],
      'the aperture far past the left': [1024, 1, 768, 1, -5000, 1, 0, 1],
      'an offset of -2^31 over 2^31': [1024, 1, 768, 1, -(2 ** 31), 2 ** 31, 0, 1],
    };
    for (const [name, v] of Object.entries(other)) {
      expect({ name, got: whyNot(() => cleanHeif(single([clapOf(...v)]))) }).toEqual({
        name,
        got: 'a crop of another form',
      });
    }
    expect(
      cleanImage(single([clapOf(...(other['a half-pixel start'] as number[]))])),
    ).toMatchObject({
      why: 'unsupported',
      detail: 'heif.cropOfAnotherForm',
    });
  });

  it('the verifier refuses a cleaned file whose crop hides more, or is of another form', () => {
    const r = cleanImage(single([clap(1024 - 63, 768, -63)]));
    if (!r.ok) throw new Error('not kept');
    const at = indexOf(r.bytes, latin1('clap')) + 4;
    expect(verifyHeif(r.bytes)).toBeNull();
    expect(verifyHeif(replaceAt(r.bytes, at, be32(512)))).toBe('a crop of another form');
    expect(
      verifyHeif(
        replaceAt(
          r.bytes,
          at,
          concat([be32(512), be32(1), be32(768), be32(1), be32(-512 >>> 0), be32(2)]),
        ),
      ),
    ).toBe('a crop that hides picture');
    expect(verifyHeif(replaceAt(r.bytes, at + 20, be32(3)))).toBe('a crop of another form');
    expect(verifyHeif(replaceAt(r.bytes, at + 4, be32(2)))).toBe('a crop of another form');
  });
});

describe('cleanHeif: each picture the size its SPS outputs', () => {
  /** A one-picture HEIC: an SPS of `sps`, an `ispe` of `size`, and these other properties. */
  const one = (sps: SpsSpec, size: [number, number], extra: Uint8Array[] = []) =>
    makeHeif({
      primary: 1,
      properties: [
        box('hvcC', hvcC().subarray(0, 23), spsArrays(spsUnit(sps))),
        ispe(...size),
        ...extra,
      ],
      items: [
        {
          id: 1,
          type: 'hvc1',
          data: picture(1),
          props: ['!1', 2, ...extra.map((_, k) => `!${k + 3}` as const)],
        },
      ],
    });
  /** A grid of 2 x 1 tiles: their SPS and `ispe`, the grid's `ispe` and its descriptor's size. */
  const grid = (o: {
    sps?: SpsSpec;
    tile?: [number, number];
    size?: [number, number];
    drawn?: [number, number];
    extra?: Uint8Array[];
  }) =>
    makeHeif({
      primary: 1,
      properties: [
        box('hvcC', hvcC().subarray(0, 23), spsArrays(spsUnit(o.sps ?? { width: 64, height: 64 }))),
        ispe(...(o.tile ?? [64, 64])),
        ispe(...(o.size ?? [128, 64])),
        ...(o.extra ?? []),
      ],
      items: [
        {
          id: 1,
          type: 'grid',
          data: gridDescriptor(1, 2, ...(o.drawn ?? o.size ?? [128, 64])),
          inIdat: true,
          props: [3, ...(o.extra ?? []).map((_, k) => `!${k + 4}` as const)],
        },
        { id: 2, type: 'hvc1', hidden: true, data: picture(2), props: ['!1', 2] },
        { id: 3, type: 'hvc1', hidden: true, data: picture(3), props: ['!1', 2] },
      ],
      refs: [{ type: 'dimg', from: 1, to: [2, 3] }],
    });
  const refused = (b: Uint8Array) => ({ why: whyNot(() => cleanHeif(b)), answer: cleanImage(b) });
  const cropped = (where: RefusalWhere) => ({
    why: where,
    answer: { ok: false, why: 'croppedContent', detail: detailOf(where) },
  });

  it('keeps a picture whose ispe is its SPS’s size less its window', () => {
    expect(cleanImage(one({ width: 64, height: 64 }, [64, 64])).ok).toBe(true);
    // 4:2:0: offsets in pairs of pixels.
    expect(cleanImage(one({ width: 128, height: 64, window: [0, 31, 0, 2] }, [66, 60])).ok).toBe(
      true,
    );
    expect(cleanImage(grid({})).ok).toBe(true);
  });

  it('refuses an ispe smaller or larger than the picture, on the picture and on a tile', () => {
    // The review's A2 and A1: a 512 x 512 picture said to be 64 x 64, with and without a crop.
    expect(refused(one({ width: 512, height: 512 }, [64, 64]))).toEqual(
      cropped('a size other than its picture'),
    );
    expect(refused(one({ width: 512, height: 512 }, [64, 64], [clap(64, 64)]))).toEqual(
      cropped('a size other than its picture'),
    );
    for (const size of [
      [64, 63],
      [63, 64],
      [65, 64],
      [64, 65],
    ] as [number, number][]) {
      expect(refused(one({ width: 64, height: 64 }, size))).toEqual(
        cropped('a size other than its picture'),
      );
      expect(refused(grid({ tile: size, size: [2 * size[0], size[1]] }))).toEqual(
        cropped('a size other than its picture'),
      );
    }
  });

  it('refuses a window that hides 64 pixels or more on an axis', () => {
    // 4:2:0 (2 x 2 a sample), monochrome and 4:4:4 (1 x 1).
    const at = (sps: Partial<SpsSpec>, size: [number, number]) =>
      refused(one({ width: 192, height: 128, ...sps }, size));
    expect(at({ window: [0, 31, 0, 0] }, [130, 128]).why).toBeNull();
    expect(at({ window: [0, 32, 0, 0] }, [128, 128])).toEqual(
      cropped('a conformance window that hides picture'),
    );
    expect(at({ window: [10, 0, 21, 10] }, [172, 66]).why).toBeNull();
    expect(at({ window: [0, 0, 22, 10] }, [192, 64])).toEqual(
      cropped('a conformance window that hides picture'),
    );
    for (const chroma of [0, 3]) {
      expect(at({ chroma, window: [63, 0, 0, 0] }, [129, 128]).why).toBeNull();
      expect(at({ chroma, window: [63, 1, 0, 0] }, [128, 128])).toEqual(
        cropped('a conformance window that hides picture'),
      );
      expect(at({ chroma, window: [0, 0, 1, 63] }, [192, 64])).toEqual(
        cropped('a conformance window that hides picture'),
      );
    }
    expect(
      refused(grid({ sps: { width: 64, height: 128, window: [0, 0, 0, 32] }, tile: [64, 64] })),
    ).toEqual(cropped('a conformance window that hides picture'));
  });

  it('refuses a grid whose ispe isn’t the size its descriptor draws, and keeps one that trims its tiles', () => {
    // The review's B2 and B1: a 128 x 64 grid said to be 64 x 64, with and without a crop.
    expect(refused(grid({ size: [64, 64], drawn: [128, 64] }))).toEqual(
      cropped('a grid size other than its picture'),
    );
    expect(refused(grid({ size: [64, 64], drawn: [128, 64], extra: [clap(64, 64)] }))).toEqual(
      cropped('a grid size other than its picture'),
    );
    expect(refused(grid({ size: [128, 64], drawn: [127, 64] }))).toEqual(
      cropped('a grid size other than its picture'),
    );
    // Its height held the same way: drawn 63 high, said to be 64.
    expect(refused(grid({ size: [128, 64], drawn: [128, 63] }))).toEqual(
      cropped('a grid size other than its picture'),
    );
    // The descriptor's own trim, as before: up to a pixel less than a tile off its right and bottom.
    const trimmed = cleanImage(grid({ size: [65, 1], drawn: [65, 1] }));
    expect(trimmed).toMatchObject({ ok: true, width: 65, height: 1 });
  });

  it('holds only the pictures it keeps: a thumbnail of another size is dropped as before', () => {
    // Sony's and Canon's shape: a thumbnail whose ispe is smaller than its coded picture.
    const b = makeHeif({
      primary: 1,
      properties: [
        hvcCBox(),
        ispe(64, 64),
        box('hvcC', hvcC().subarray(0, 23), spsArrays(spsUnit({ width: 320, height: 256 }))),
        ispe(320, 212),
      ],
      items: [
        { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] },
        { id: 2, type: 'hvc1', data: picture(2), props: ['!3', 4] },
      ],
      refs: [{ type: 'thmb', from: 2, to: [1] }],
    });
    expect(cleanImage(b)).toMatchObject({ ok: true, width: 64, height: 64 });
  });

  describe('the verifier holds a cleaned file to the same', () => {
    /** The `n`-th `ispe` box's payload offset in `b`. */
    const nthIspe = (b: Uint8Array, n: number) => {
      let at = indexOf(b, latin1('ispe'));
      for (let k = 0; k < n; k++) at = indexOf(b, latin1('ispe'), at + 1);
      return at + 4;
    };
    const cleaned = (b: Uint8Array) => {
      const r = cleanImage(b);
      if (!r.ok) throw new Error(r.why);
      expect(verifyHeif(r.bytes)).toBeNull();
      return r.bytes.slice();
    };

    it('a picture’s ispe, a tile’s ispe and the grid’s descriptor', () => {
      const single = cleaned(one({ width: 64, height: 64 }, [64, 64]));
      single.set(be32(48), nthIspe(single, 0) + 8);
      expect(verifyHeif(single)).toBe('a size other than its picture');
      // The grid's ispe is its first property, the tiles' its third.
      const tiles = cleaned(grid({}));
      tiles.set(be32(32), nthIspe(tiles, 1) + 4);
      expect(verifyHeif(tiles)).toBe('a size other than its picture');
      const drawn = cleaned(grid({}));
      drawn.set(be32(127), nthIspe(drawn, 0) + 4);
      expect(verifyHeif(drawn)).toBe('a grid size other than its picture');
      const descriptor = cleaned(grid({}));
      const idat = indexOf(descriptor, latin1('idat')) + 4;
      descriptor.set(be16(127), idat + 4);
      expect(verifyHeif(descriptor)).toBe('a grid size other than its picture');
    });

    it('an SPS whose window hides 64 pixels', () => {
      // Two SPSs of one length: a window of 62 pixels and one of 64, in the same configuration.
      const kept = spsUnit({ width: 192, height: 64, window: [0, 31, 0, 0], length: 24 });
      const hiding = spsUnit({ width: 192, height: 64, window: [0, 32, 0, 0], length: 24 });
      const b = makeHeif({
        primary: 1,
        properties: [box('hvcC', hvcC().subarray(0, 23), spsArrays(kept)), ispe(130, 64)],
        items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }],
      });
      const out = cleaned(b);
      const at = indexOf(out, kept);
      out.set(hiding, at);
      out.set(be32(128), nthIspe(out, 0) + 4);
      expect(verifyHeif(out)).toBe('a conformance window that hides picture');
      // An SPS it can't read.
      out.set(spsUnit({ width: 192, height: 64, id: 16, length: 24 }), at);
      expect(verifyHeif(out)).toBe('an SPS field out of its range');
    });

    it('every tile’s picture, not only the first: tile 2 and the last held alike', () => {
      // Four tiles, each its own configuration (their PPSs differ), so each SPS is its own bytes.
      const kept = spsUnit({ width: 64, height: 64, length: 24 });
      const array = (type: number, u: Uint8Array) =>
        concat([Uint8Array.of(0x80 | type), be16(1), be16(u.length), u]);
      const configs = [0, 1, 2, 3].map((k) =>
        box(
          'hvcC',
          hvcC().subarray(0, 23),
          array(32, nal(32, Uint8Array.of(0x11))),
          array(33, kept),
          array(34, nal(34, Uint8Array.of(0xc1, k + 1))),
        ),
      );
      const out = cleaned(
        makeHeif({
          primary: 1,
          properties: [ispe(128, 128), ispe(64, 64), ...configs],
          items: [
            { id: 1, type: 'grid', data: gridDescriptor(2, 2, 128, 128), inIdat: true, props: [1] },
            ...[0, 1, 2, 3].map((k) => ({
              id: k + 2,
              type: 'hvc1',
              data: picture(k + 2),
              props: [`!${k + 3}`, 2] as (number | `!${number}`)[],
            })),
          ],
          refs: [{ type: 'dimg', from: 1, to: [2, 3, 4, 5] }],
        }),
      );
      const spsAt: number[] = [];
      for (let at = indexOf(out, kept); at !== -1; at = indexOf(out, kept, at + 1)) spsAt.push(at);
      expect(spsAt).toHaveLength(4);
      // A window that hides 64 pixels, or a picture other than its 64 x 64 `ispe`.
      const hiding = spsUnit({ width: 128, height: 64, window: [0, 32, 0, 0], length: 24 });
      const narrow = spsUnit({ width: 32, height: 64, length: 24 });
      for (const tile of [1, 3]) {
        const at = spsAt[tile] as number;
        expect(verifyHeif(replaceAt(out, at, hiding))).toBe(
          'a conformance window that hides picture',
        );
        expect(verifyHeif(replaceAt(out, at, narrow))).toBe('a size other than its picture');
      }
    });
  });
});

describe('cleanHeif: a grid’s tiles, one shape, reaching past its output by less than a tile', () => {
  const array = (type: number, u: Uint8Array) =>
    concat([Uint8Array.of(0x80 | type), be16(1), be16(u.length), u]);
  /** A configuration of this SPS, its PPS told apart by `k`, its header's bytes 16 to 18 as given. */
  const config = (sps: Uint8Array, k: number, head = [0xfd, 0xf8, 0xf8]) => {
    const h = hvcC().subarray(0, 23).slice();
    h.set(head, 16);
    return box(
      'hvcC',
      h,
      array(32, nal(32, Uint8Array.of(0x11))),
      array(33, sps),
      array(34, nal(34, Uint8Array.of(0xc1, k + 1))),
    );
  };
  const SPS = spsUnit({ width: 64, height: 64, length: 24 });
  type Tile = { sps?: Uint8Array; ispe?: [number, number]; head?: number[] };
  /** A grid of `rows` x `columns` 64 x 64 tiles drawn at `drawn`, each its own configuration and size. */
  const spec = (
    o: { rows?: number; columns?: number; drawn?: [number, number]; tiles?: Tile[] } = {},
  ): HeifSpec => {
    const rows = o.rows ?? 1;
    const columns = o.columns ?? 2;
    const tiles = Array.from({ length: rows * columns }, (_, k) => o.tiles?.[k] ?? {});
    const [w, h] = tiles[0]?.ispe ?? [64, 64];
    const drawn = o.drawn ?? [columns * w, rows * h];
    return {
      primary: 1,
      properties: [
        ispe(...drawn),
        ...tiles.flatMap((t, k) => [
          config(t.sps ?? SPS, k, t.head),
          ispe(...(t.ispe ?? [64, 64])),
        ]),
      ],
      items: [
        {
          id: 1,
          type: 'grid',
          data: gridDescriptor(rows, columns, ...drawn),
          inIdat: true,
          props: [1],
        },
        ...tiles.map((_, k) => ({
          id: k + 2,
          type: 'hvc1',
          data: picture(k + 2),
          props: [`!${2 * k + 2}`, 2 * k + 3] as (number | `!${number}`)[],
        })),
      ],
      refs: [{ type: 'dimg', from: 1, to: tiles.map((_, k) => k + 2) }],
    };
  };
  const tiled = (o: Parameters<typeof spec>[0] = {}) => makeHeif(spec(o));
  const answer = (b: Uint8Array) => {
    const r = cleanImage(b);
    return r.ok
      ? { kept: [r.width, r.height] }
      : { why: whyNot(() => cleanHeif(b)), detail: r.detail };
  };
  const refused = (where: RefusalWhere) => ({ why: where, detail: detailOf(where) });
  const cleaned = (b: Uint8Array) => {
    const r = cleanImage(b);
    if (!r.ok) throw new Error(r.why);
    expect(verifyHeif(r.bytes)).toBeNull();
    return r.bytes.slice();
  };

  it('keeps tiles of one shape, each its own configuration', () => {
    expect(answer(tiled())).toEqual({ kept: [128, 64] });
    expect(answer(tiled({ rows: 2, columns: 2 }))).toEqual({ kept: [128, 128] });
  });

  it('refuses a tile of another size, coded size, chroma format or bit depth: second or last', () => {
    // The other tiles' shape, and the one tile's, which differs from it in one way.
    const sps = (o: Partial<SpsSpec>) => spsUnit({ width: 64, height: 64, length: 24, ...o });
    const other: Record<string, [Tile, Tile]> = {
      size: [{}, { sps: sps({ width: 32 }), ispe: [32, 64] }],
      'size, of one coded size': [{}, { sps: sps({ window: [0, 1, 0, 0] }), ispe: [62, 64] }],
      'coded size': [{}, { sps: sps({ width: 66, window: [0, 1, 0, 0] }) }],
      'chroma format': [{}, { sps: sps({ chroma: 2 }) }],
      'planes coded apart': [
        { sps: sps({ chroma: 3 }) },
        { sps: sps({ chroma: 3, separate: true }) },
      ],
      "configuration's chroma": [{}, { head: [0xfe, 0xf8, 0xf8] }],
      "configuration's luma depth": [{}, { head: [0xfd, 0xf9, 0xf8] }],
      "configuration's chroma depth": [{}, { head: [0xfd, 0xf8, 0xf9] }],
    };
    for (const [name, [base, t]] of Object.entries(other)) {
      // Each kept as every tile's shape.
      for (const one of [base, t]) {
        expect({ name, all: answer(tiled({ tiles: [one, one] })) }).toEqual({
          name,
          all: { kept: [(one.ispe?.[0] ?? 64) * 2, 64] },
        });
      }
      for (const tiles of [
        [base, t],
        [base, base, base, t],
      ]) {
        expect({ name, got: answer(tiled({ rows: tiles.length / 2, columns: 2, tiles })) }).toEqual(
          { name, got: refused('tiles of different shapes') },
        );
      }
    }
  });

  it('refuses a grid trimmed by a whole tile on an axis, or its tiles short of it', () => {
    // Less than a tile off each axis kept.
    expect(answer(tiled({ drawn: [65, 64] }))).toEqual({ kept: [65, 64] });
    expect(answer(tiled({ drawn: [65, 1] }))).toEqual({ kept: [65, 1] });
    expect(answer(tiled({ rows: 2, columns: 1, drawn: [1, 65] }))).toEqual({ kept: [1, 65] });
    // A whole column or row of tiles drawn nowhere.
    expect(answer(tiled({ drawn: [64, 64] }))).toEqual(refused('a grid trim of a whole tile'));
    expect(answer(tiled({ rows: 2, columns: 1, drawn: [64, 64] }))).toEqual(
      refused('a grid trim of a whole tile'),
    );
    expect(answer(tiled({ rows: 2, columns: 2, drawn: [128, 64] }))).toEqual(
      refused('a grid trim of a whole tile'),
    );
    // An output the tiles don't reach, on either axis.
    expect(answer(tiled({ drawn: [129, 64] }))).toEqual(refused('a grid its tiles do not cover'));
    expect(answer(tiled({ drawn: [128, 65] }))).toEqual(refused('a grid its tiles do not cover'));
    expect(cleanImage(tiled({ drawn: [64, 64] }))).toMatchObject({ why: 'croppedContent' });
    expect(cleanImage(tiled({ drawn: [129, 64] }))).toMatchObject({ why: 'malformed' });
  });

  /** One tile twice the trim cap on a side, or a 1 x 2 grid of them, drawn at `drawn`. */
  const T = 2 * MAX_GRID_TRIM;
  const BIG: Tile = { sps: spsUnit({ width: T, height: T, length: 28 }), ispe: [T, T] };
  const big = (drawn: [number, number], columns = 1) =>
    tiled({ rows: 1, columns, drawn, tiles: [BIG, BIG] });
  /** A grid of `columns` x `rows` 640 x 896 tiles, an iPhone 15's, drawn at `drawn`. */
  const IPHONE: Tile = { sps: spsUnit({ width: 640, height: 896, length: 28 }), ispe: [640, 896] };
  const iphone = (drawn: [number, number], columns: number, rows: number) =>
    tiled({ rows, columns, drawn, tiles: Array<Tile>(rows * columns).fill(IPHONE) });

  it('refuses a grid trim of MAX_GRID_TRIM pixels or more on an axis, whatever the tile size', () => {
    // One tile drawn at 64 x 64, nearly all of it never shown.
    expect(answer(big([64, 64]))).toEqual(refused('a grid trim past the cap'));
    expect(cleanImage(big([64, 64]))).toMatchObject({ why: 'croppedContent' });
    // Under the cap on each axis kept; at it on either axis refused.
    const under = T - MAX_GRID_TRIM + 1;
    expect(answer(big([under, under]))).toEqual({ kept: [under, under] });
    expect(answer(big([under, T]))).toEqual({ kept: [under, T] });
    expect(answer(big([under - 1, T]))).toEqual(refused('a grid trim past the cap'));
    expect(answer(big([T, under - 1]))).toEqual(refused('a grid trim past the cap'));
    expect(answer(big([2 * T - (MAX_GRID_TRIM - 1), T], 2))).toEqual({
      kept: [2 * T - (MAX_GRID_TRIM - 1), T],
    });
    expect(answer(big([2 * T - MAX_GRID_TRIM, T], 2))).toEqual(refused('a grid trim past the cap'));
    // A whole tile is still that, at any size.
    expect(answer(big([T, T], 2))).toEqual(refused('a grid trim of a whole tile'));
  });

  it('keeps what ImageIO writes re-saving an iPhone 15 photo in its own tiles, and refuses at 1,024', () => {
    // The cap as ruled, and the honest files it is for: 640 x 896 tiles drawn at 700 x 100 trim
    // 580 and 796 pixels, and at 641 x 900, 639 and 892 (ImageIO's re-saves, measured).
    expect(MAX_GRID_TRIM).toBe(1024);
    expect(answer(iphone([700, 100], 2, 1))).toEqual({ kept: [700, 100] });
    expect(answer(iphone([641, 900], 2, 2))).toEqual({ kept: [641, 900] });
    // A trim of exactly 1,024 pixels, less than one 2,048-pixel tile, is refused.
    const tile: Tile = {
      sps: spsUnit({ width: 2048, height: 2048, length: 28 }),
      ispe: [2048, 2048],
    };
    expect(answer(tiled({ rows: 1, columns: 1, drawn: [1024, 2048], tiles: [tile] }))).toEqual(
      refused('a grid trim past the cap'),
    );
    expect(answer(tiled({ rows: 1, columns: 1, drawn: [1025, 2048], tiles: [tile] }))).toEqual({
      kept: [1025, 2048],
    });
  });

  it('the verifier holds a cleaned grid to the trim cap', () => {
    const under = T - MAX_GRID_TRIM + 1;
    const out = cleaned(big([under, under]));
    const ispeAt = indexOf(out, latin1('ispe')) + 8;
    const idat = indexOf(out, latin1('idat')) + 4;
    const drawn = (w: number, h: number) => {
      const c = out.slice();
      c.set(concat([be32(w), be32(h)]), ispeAt);
      c.set(concat([be16(w), be16(h)]), idat + 4);
      return c;
    };
    expect(verifyHeif(drawn(under, T))).toBeNull();
    expect(verifyHeif(drawn(under - 1, T))).toBe('a grid trim past the cap');
    expect(verifyHeif(drawn(T, under - 1))).toBe('a grid trim past the cap');
  });

  it('refuses two iref boxes, the second one the same as the first', () => {
    const b = makeHeif({ ...spec(), mdatJunk: new Uint8Array(64).fill(0x11) });
    expect(answer(b)).toEqual({ kept: [128, 64] });
    // The second written straight after the first, and as many of mdat's unused bytes dropped, so
    // every item's data is where its location says.
    const iref = indexOf(b, latin1('iref')) - 4;
    const n = u32be(b, iref);
    const meta = indexOf(b, latin1('meta')) - 4;
    const mdat = indexOf(b, latin1('mdat')) - 4;
    const two = concat([
      b.subarray(0, iref + n),
      b.subarray(iref, iref + n),
      b.subarray(iref + n, mdat),
      be32(u32be(b, mdat) - n),
      latin1('mdat'),
      b.subarray(mdat + 8 + n),
    ]);
    two.set(be32(u32be(b, meta) + n), meta);
    expect(two.length).toBe(b.length);
    expect(answer(two)).toEqual(refused('two iref boxes'));
  });

  it('the verifier holds a cleaned file to the same', () => {
    const out = cleaned(tiled({ rows: 2, columns: 2 }));
    const configs: number[] = [];
    for (
      let at = indexOf(out, latin1('hvcC'));
      at !== -1;
      at = indexOf(out, latin1('hvcC'), at + 1)
    )
      configs.push(at + 4);
    expect(configs).toHaveLength(4);
    // The last tile's configuration of another chroma; the second tile's SPS of another coded size.
    expect(verifyHeif(poke(out, (configs[3] as number) + 16, 0xfe))).toBe(
      'tiles of different shapes',
    );
    const coded = spsUnit({ width: 66, height: 64, window: [0, 1, 0, 0], length: 24 });
    expect(verifyHeif(replaceAt(out, indexOf(out, SPS, configs[1]), coded))).toBe(
      'tiles of different shapes',
    );
    // The grid's descriptor and its ispe drawn a tile shorter, a pixel taller or wider than its tiles.
    const ispeAt = indexOf(out, latin1('ispe')) + 8;
    const idat = indexOf(out, latin1('idat')) + 4;
    const drawn = (w: number, h: number) => {
      const c = out.slice();
      c.set(concat([be32(w), be32(h)]), ispeAt);
      c.set(concat([be16(w), be16(h)]), idat + 4);
      return c;
    };
    expect(verifyHeif(drawn(65, 65))).toBeNull();
    expect(verifyHeif(drawn(128, 64))).toBe('a grid trim of a whole tile');
    expect(verifyHeif(drawn(64, 128))).toBe('a grid trim of a whole tile');
    expect(verifyHeif(drawn(128, 129))).toBe('a grid its tiles do not cover');
    expect(verifyHeif(drawn(129, 128))).toBe('a grid its tiles do not cover');
  });
});

describe('cleanHeif: auxiliary images', () => {
  /** A picture with one auxiliary image (of `tile`'s picture, if given), typed by these `auxC` bytes. */
  const withAux = (type: Uint8Array | null, of = 1) =>
    makeHeif({
      primary: 1,
      properties: [
        hvcCBox(undefined, [64, 48]),
        ispe(64, 48),
        ...(type === null ? [] : [fullBox('auxC', 0, 0, type)]),
      ],
      items: [
        { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] },
        {
          id: 2,
          type: 'hvc1',
          data: picture(2),
          props: ['!1', 2, ...(type ? ['!3' as const] : [])],
        },
      ],
      refs: [{ type: 'auxl', from: 2, to: [of] }],
    });

  /** The picture kept alone: no `auxC`, and nothing of the auxiliary image's type or subtype. */
  const keptAlone = (b: Uint8Array) => {
    const r = cleanImage(b);
    expect(r).toMatchObject({ ok: true, width: 64, height: 48 });
    if (r.ok) {
      expect(indexOf(r.bytes, latin1('auxC'))).toBe(-1);
      expect(holdsToken(r.bytes, TOKEN)).toBe(false);
      // The same file whatever the dropped image's type said.
      const alone = cleanImage(withAux(latin1('urn:mpeg:hevc:2015:auxid:2\0')));
      expect(alone.ok && sameBytes(alone.bytes, r.bytes)).toBe(true);
    }
  };

  it('drops every kind but an alpha plane — depth, mattes, gain maps, kinds no one names — and keeps the picture alone', () => {
    for (const urn of [
      'urn:mpeg:hevc:2015:auxid:2',
      'urn:mpeg:mpegB:cicp:systems:auxiliary:depth',
      'urn:com:apple:photo:2018:aux:portraiteffectsmatte',
      'urn:com:apple:photo:2019:aux:semanticskinmatte',
      'urn:com:apple:photo:2020:aux:hdrgainmap',
      // Samsung's S24 Ultra (the review's real file).
      'urn:com:samsung:photo:2024:aux:hdrgainmap',
      'urn:example:nothing',
      'junk',
      // Not alpha: another id (a digit after `auxid:1`), a name cut short, or another case.
      'urn:mpeg:hevc:2015:auxid:10',
      'urn:mpeg:hevc:2015:auxid:19',
      'urn:mpeg:hevc:2015:auxid:100',
      'urn:mpeg:avc:2015:auxid:11',
      'urn:mpeg:hevc:2015:auxid:',
      'urn:mpeg:hevc:2015:auxid',
      'URN:MPEG:HEVC:2015:AUXID:1',
      'urn:mpeg:mpegB:cicp:systems:auxiliary:alph',
      'urn:mpeg:mpegB:cicp:systems:auxiliary:Alpha',
    ]) {
      keptAlone(withAux(latin1(`${urn}\0${TOKEN}`)));
      keptAlone(withAux(latin1(urn)));
    }
    // Each digit after `auxid:1` is another id, in either name.
    for (let d = 0; d <= 9; d++) {
      keptAlone(withAux(latin1(`urn:mpeg:hevc:2015:auxid:1${d}`)));
      keptAlone(withAux(latin1(`urn:mpeg:avc:2015:auxid:1${d}\0`)));
    }
  });

  it('refuses an alpha plane by any of its three names, whatever follows the name but a digit', () => {
    for (const urn of [
      'urn:mpeg:hevc:2015:auxid:1',
      'urn:mpeg:avc:2015:auxid:1',
      'urn:mpeg:mpegB:cicp:systems:auxiliary:alpha',
    ]) {
      for (const type of [
        `${urn}\0`,
        `${urn}\0${TOKEN}`,
        urn,
        `${urn}\0\0`,
        // A NUL ends the name, so a digit after it is a subtype.
        `${urn}\x007`,
        // More bytes, no NUL: a decoder comparing the name's length of bytes reads it as alpha.
        `${urn}x`,
        // The bytes either side of the digits.
        `${urn}/`,
        `${urn}:`,
        // Past the bound, no NUL.
        `${urn}${TOKEN.repeat(8)}`,
      ]) {
        expect(whyNot(() => cleanHeif(withAux(latin1(type))))).toBe('an alpha plane');
        expect(cleanImage(withAux(latin1(type)))).toMatchObject({ ok: false, why: 'unsupported' });
      }
    }
    // MPEG-B's name ends in a letter, so even a digit after it leaves it alpha.
    expect(
      whyNot(() => cleanHeif(withAux(latin1('urn:mpeg:mpegB:cicp:systems:auxiliary:alpha2')))),
    ).toBe('an alpha plane');
    // An alpha plane of a tile is refused too.
    const grid = phoneSpec();
    grid.properties.push(fullBox('auxC', 0, 0, latin1('urn:mpeg:hevc:2015:auxid:1\0')));
    (grid.items[8] as HeifItem).props = ['!1', 2, '!13'];
    grid.refs = grid.refs?.map((r) => (r.type === 'auxl' ? { ...r, to: [3] } : r));
    expect(whyNot(() => cleanHeif(makeHeif(grid)))).toBe('an alpha plane');
    // One of two types an alpha plane is enough.
    const two = makeHeif({
      primary: 1,
      properties: [
        hvcCBox(undefined, [64, 48]),
        ispe(64, 48),
        fullBox('auxC', 0, 0, latin1('urn:mpeg:hevc:2015:auxid:2\0')),
        fullBox('auxC', 0, 0, latin1('urn:mpeg:hevc:2015:auxid:1\0')),
      ],
      items: [
        { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] },
        { id: 2, type: 'hvc1', data: picture(2), props: ['!1', 2, 3, 4] },
      ],
      refs: [{ type: 'auxl', from: 2, to: [1] }],
    });
    expect(whyNot(() => cleanHeif(two))).toBe('an alpha plane');
  });

  it('refuses an auxiliary image whose kind is unnamed: no auxC, one too short, an empty type', () => {
    expect(whyNot(() => cleanHeif(withAux(null)))).toBe('an auxiliary image of no kind');
    expect(whyNot(() => cleanHeif(withAux(new Uint8Array(0))))).toBe(
      'an auxiliary image of no kind',
    );
    expect(whyNot(() => cleanHeif(withAux(latin1(`\0${TOKEN}`))))).toBe(
      'an auxiliary image of no kind',
    );
    // An `auxC` too short for its version and flags.
    expect(
      whyNot(() =>
        cleanHeif(
          makeHeif({
            primary: 1,
            properties: [
              hvcCBox(undefined, [64, 48]),
              ispe(64, 48),
              box('auxC', Uint8Array.of(0, 0)),
            ],
            items: [
              { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] },
              { id: 2, type: 'hvc1', data: picture(2), props: ['!1', 2, '!3'] },
            ],
            refs: [{ type: 'auxl', from: 2, to: [1] }],
          }),
        ),
      ),
    ).toBe('an auxiliary image of no kind');
    expect(cleanImage(withAux(null))).toMatchObject({ ok: false, why: 'unsupported' });
  });

  it('reads at most 64 bytes of a type, however long its auxC and however many associations name it', () => {
    // The review's file: one auxC of 3 MB, its type with no NUL, made a string once an association.
    meter.auxTypeBytes = 0;
    const long = withAux(new Uint8Array(3_000_000).fill(0x78));
    expect(cleanImage(long)).toMatchObject({ ok: true, width: 64, height: 48 });
    expect(meter.auxTypeBytes).toBe(MAX_AUX_TYPE);
    // And one of an allowed type, its subtype 30 KB, named 32 times by each of 100 images.
    const auxC = fullBox(
      'auxC',
      0,
      0,
      latin1('urn:mpeg:hevc:2015:auxid:2\0'),
      new Uint8Array(30_000).fill(0x78),
    );
    const ids = Array.from({ length: 100 }, (_, k) => k + 2);
    const many = makeHeif({
      primary: 1,
      properties: [hvcCBox(undefined, [64, 48]), ispe(64, 48), auxC],
      items: [
        { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] },
        ...ids.map((id) => ({
          id,
          type: 'hvc1',
          data: picture(id),
          props: new Array(32).fill('!3') as `!${number}`[],
        })),
      ],
      refs: ids.map((id) => ({ type: 'auxl', from: id, to: [1] })),
    });
    meter.auxTypeBytes = 0;
    expect(cleanImage(many)).toMatchObject({ ok: true, width: 64, height: 48 });
    expect(meter.auxTypeBytes).toBe(100 * 32 * MAX_AUX_TYPE);
  });
});

describe('cleanHeif: a picture’s transformations, in their one order', () => {
  const CROP = clap(1024 - 32, 768 - 16);

  it('keeps the crop, the turn and the mirror in that order, any of them left out', () => {
    for (const [props, orientation] of [
      [[CROP, irot(1), imir(0)], 5],
      [[CROP, irot(1)], 8],
      [[CROP, imir(1)], 2],
      [[irot(1), imir(1)], 7],
      [[CROP], 1],
      [[irot(2)], 3],
    ] as const) {
      const r = cleanImage(single([...props]));
      expect(r).toMatchObject({ ok: true, width: 1024, height: 768, orientation });
      if (r.ok) expect(verifyHeif(r.bytes)).toBeNull();
    }
  });

  it('refuses any other order, and any of them twice (the review’s crop after a turn)', () => {
    for (const props of [
      [irot(1), CROP],
      [imir(0), irot(1)],
      [imir(1), CROP],
      [irot(1), imir(0), CROP],
      [irot(1), irot(1)],
      [imir(0), imir(0)],
      [CROP, CROP],
      [CROP, irot(1), irot(3)],
    ]) {
      expect(whyNot(() => cleanHeif(single(props)))).toBe('transformations out of their order');
      expect(cleanImage(single(props))).toMatchObject({ ok: false, why: 'unsupported' });
    }
  });

  it('holds a grid to the same order', () => {
    const spec = phoneSpec();
    (spec.items[0] as HeifItem).props = [3, '!7', '!6', 4, 5, 8];
    expect(whyNot(() => cleanHeif(makeHeif(spec)))).toBe('transformations out of their order');
  });
});

describe('cleanHeif: a color a dropped profile hid', () => {
  const ignored = colrProfile(makeIcc({ token: TOKEN, pcs: 'Lab ' }));
  const kept = colrProfile(makeIcc({ token: TOKEN }));
  const colorNclx = (cp: number, tc: number) =>
    box('colr', latin1('nclx'), be16(cp), be16(tc), be16(6), Uint8Array.of(0x80));
  /** One picture, its SPS with no VUI, a VUI naming no color (`'none'`) or `vui`; and `colr`. */
  const spec = (colr: Uint8Array[], vui?: [number, number] | 'none') =>
    makeHeif({
      primary: 1,
      properties: [
        hvcCBox(undefined, [64, 48], {
          vui: vui === 'none' ? {} : vui === undefined ? undefined : { color: [...vui, 9] },
        }),
        ispe(64, 48),
        ...colr,
      ],
      items: [
        { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2, ...colr.map((_, k) => k + 3)] },
      ],
    });
  const refused = (b: Uint8Array) => whyNot(() => cleanHeif(b));

  it('answers a profile past 1 MiB as every format does: refused when ImageIO draws it', () => {
    const padded = (deviceClass: string) => {
      const p = new Uint8Array(MAX_ICC_INPUT + 4);
      p.set(makeIcc({ token: TOKEN }));
      p.set(be32(p.length), 0);
      p.set(latin1(deviceClass), 12);
      return p;
    };
    expect(cleanImage(spec([colrProfile(padded('mntr'))]))).toEqual({
      ok: false,
      why: 'tooLarge',
      detail: 'icc.colorProfilePast1Mib',
    });
    // A device link's is dropped, as at any size: the SPS names no color, so the file is kept.
    const link = cleanImage(spec([colrProfile(padded('link'))]));
    expect(link.ok && indexOf(link.bytes, latin1('prof')) === -1).toBe(true);
  });

  it('refuses a dropped profile over a VUI or an nclx ImageIO would then draw by', () => {
    // BT.2020 and PQ, HLG, Display P3 with sRGB's curve, BT.709's primaries with no curve named.
    for (const vui of [
      [9, 16],
      [9, 18],
      [12, 13],
      [1, 2],
      [2, 13],
      [0, 6],
    ] as [number, number][]) {
      expect(refused(spec([ignored], vui))).toBe('a color a dropped profile hid');
    }
    expect(detailOf('a color a dropped profile hid')).toBe('heif.colorADroppedProfileHid');
    expect(cleanImage(spec([ignored], [9, 16]))).toMatchObject({ ok: false, why: 'unsupported' });
    // A kept nclx of another color, the VUI naming none; or an sRGB nclx over a PQ VUI (refused
    // though ImageIO draws the nclx: every SPS is read).
    expect(refused(spec([ignored, colorNclx(9, 16)]))).toBe('a color a dropped profile hid');
    expect(refused(spec([ignored, colorNclx(1, 13)], [9, 16]))).toBe(
      'a color a dropped profile hid',
    );
  });

  it('refuses a dropped profile over an SPS whose reference picture sets decoders read apart', () => {
    // A predicted set moves a picture it keeps to 0: H.265 leaves it out, FFmpeg counts it, so
    // the VUI is read at a different bit by each. Unsure, whatever color the VUI names.
    const unsure = (colr: Uint8Array[], color?: [number, number, number]) =>
      makeHeif({
        primary: 1,
        properties: [
          hvcCBox(undefined, [64, 48], {
            shortTerm: { sets: 2, negative: 0, positive: 1, kinds: [0] },
            ...(color === undefined ? {} : { vui: { color } }),
          }),
          ispe(64, 48),
          ...colr,
        ],
        items: [
          { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2, ...colr.map((_, k) => k + 3)] },
        ],
      });
    expect(refused(unsure([ignored]))).toBe('a color a dropped profile hid');
    expect(refused(unsure([ignored], [1, 13, 1]))).toBe('a color a dropped profile hid');
    // Where no profile is dropped, the VUI isn't read.
    expect(refused(unsure([kept], [9, 16, 9]))).toBeNull();
    expect(refused(unsure([]))).toBeNull();
  });

  it('keeps one whose VUI and nclx are drawn as none, or whose profile is kept', () => {
    for (const vui of [undefined, 'none', [1, 13], [1, 1], [2, 2]] as const) {
      const r = cleanHeif(spec([ignored], vui === undefined || vui === 'none' ? vui : [...vui]));
      expect(indexOf(r.bytes, latin1('prof'))).toBe(-1);
    }
    for (const n of [colorNclx(1, 13), colorNclx(1, 1), colorNclx(2, 2)]) {
      expect(refused(spec([ignored, n], [2, 2]))).toBeNull();
    }
    // A profile the rebuild keeps goes on masking the VUI, so the VUI isn't read.
    expect(indexOf(cleanHeif(spec([kept], [9, 16])).bytes, latin1('prof'))).toBeGreaterThan(0);
    expect(refused(spec([kept]))).toBeNull();
    // No profile at all: the same VUI drawn in both files.
    expect(refused(spec([], [9, 16]))).toBeNull();
  });
});

describe('cleanHeif: an orientation only in EXIF', () => {
  const NO_MIAF = ['heic', 'mif1', 'heic'];
  const exifItem = (id: number, tiff: Uint8Array, over: Partial<HeifItem> = {}): HeifItem => ({
    id,
    type: 'Exif',
    data: concat([be32(6), latin1('Exif\0\0'), tiff]),
    ...over,
  });
  /** One picture, no `irot` or `imir` unless `turns` gives them, and `Exif` items describing it. */
  const spec = (
    o: {
      brands?: string[];
      turns?: Uint8Array[];
      exifs?: HeifItem[];
      refs?: { type: string; from: number; to: number[] }[];
    } = {},
  ) => {
    const exifs = o.exifs ?? [exifItem(2, plantedTiff(6, TOKEN))];
    return makeHeif({
      brands: o.brands ?? NO_MIAF,
      primary: 1,
      properties: [hvcCBox(undefined, [64, 48]), ispe(64, 48), ...(o.turns ?? [])],
      items: [
        {
          id: 1,
          type: 'hvc1',
          data: picture(1),
          props: ['!1', 2, ...(o.turns ?? []).map((_, k) => `!${k + 3}` as const)],
        },
        ...exifs,
      ],
      refs: o.refs ?? exifs.map((e) => ({ type: 'cdsc', from: e.id, to: [1] })),
    });
  };
  /** A bare big-endian TIFF block whose IFD0 holds one orientation entry of `type`. */
  const tiffWith = (type: number, value: number) =>
    concat(
      [latin1('MM'), be16(42), be32(8), be16(1), be16(0x0112), be16(type), be32(1)]
        .concat(type === 3 ? [be16(value), be16(0)] : [be32(value)])
        .concat([be32(0)]),
    );
  const refused = (b: Uint8Array) => whyNot(() => cleanHeif(b));
  const kept = (b: Uint8Array) => {
    const r = cleanHeif(b);
    expect(r.orientation).toBe(1);
    return r;
  };

  it('refuses a turn ImageIO takes from EXIF: no transform, no miaf among the compatible brands', () => {
    // A real iPhone 7 photo's shape, edited by a third-party app: ImageIO shows it turned.
    expect(refused(spec())).toBe('an orientation in EXIF');
    expect(detailOf('an orientation in EXIF')).toBe('heif.orientationInExif');
    expect(cleanImage(spec())).toMatchObject({ ok: false, why: 'unsupported' });
    for (const o of [3, 8, 2]) {
      expect(refused(spec({ exifs: [exifItem(2, plantedTiff(o, TOKEN))] }))).toBe(
        'an orientation in EXIF',
      );
    }
    // A major brand of miaf, or one in other letters, is not the compatible brand ImageIO reads.
    for (const brands of [
      ['miaf', 'mif1', 'heic'],
      ['heic', 'mif1', 'MIAF'],
      ['heic', 'mif1', 'MiHE'],
      ['heic', 'heic'],
    ]) {
      expect(refused(spec({ brands }))).toBe('an orientation in EXIF');
    }
    // The TIFF block straight after the offset, no `Exif` prefix: ImageIO reads it the same.
    expect(
      refused(
        spec({ exifs: [{ id: 2, type: 'Exif', data: concat([be32(0), plantedTiff(6, TOKEN)]) }] }),
      ),
    ).toBe('an orientation in EXIF');
    // A second Exif item describing the picture is read as the first is.
    const two = [exifItem(2, plantedTiff(1, TOKEN)), exifItem(3, plantedTiff(6, TOKEN))];
    expect(refused(spec({ exifs: two }))).toBe('an orientation in EXIF');
    // An Exif item ImageIO might read and the cleaner can't: in two extents, or its offset past it.
    expect(refused(spec({ exifs: [exifItem(2, plantedTiff(6, TOKEN), { extents: 2 })] }))).toBe(
      'an orientation in EXIF',
    );
    expect(
      refused(
        spec({
          exifs: [
            {
              id: 2,
              type: 'Exif',
              data: concat([be32(99), plantedTiff(1, TOKEN)]).subarray(0, 50),
            },
          ],
        }),
      ),
    ).toBe('an orientation in EXIF');
    expect(refused(spec({ exifs: [{ id: 2, type: 'Exif', data: Uint8Array.of(0, 0, 0) }] }))).toBe(
      'an orientation in EXIF',
    );
  });

  it('keeps the picture where ImageIO ignores the EXIF orientation', () => {
    // miaf among the compatible brands (a Galaxy S24 FE's real file, and every iPhone's).
    kept(spec({ brands: ['heic', 'mif1', 'heic', 'miaf'] }));
    kept(spec({ brands: ['heic', 'miaf'] }));
    // A transform of the picture's own, even one that turns nothing.
    expect(cleanHeif(spec({ turns: [irot(0)] })).orientation).toBe(1);
    expect(cleanHeif(spec({ turns: [imir(0)] })).orientation).toBe(4);
    // An orientation of 1, none ImageIO honors (a LONG, a value outside the eight), or no TIFF.
    kept(spec({ exifs: [exifItem(2, plantedTiff(1, TOKEN))] }));
    kept(spec({ exifs: [exifItem(2, tiffWith(3, 1))] }));
    expect(refused(spec({ exifs: [exifItem(2, tiffWith(3, 6))] }))).toBe('an orientation in EXIF');
    kept(spec({ exifs: [exifItem(2, tiffWith(4, 6))] }));
    kept(spec({ exifs: [exifItem(2, tiffWith(3, 9))] }));
    kept(spec({ exifs: [{ id: 2, type: 'Exif', data: concat([be32(0), latin1('Exif\0\0')]) }] }));
    // An Exif item with an extent of unknown length, which ImageIO never reads.
    kept(spec({ exifs: [exifItem(2, plantedTiff(6, TOKEN), { openEnded: 1 })] }));
    // One that describes the primary alone (or with a tone map), the primary turned by its own
    // `irot`: ImageIO ignores it (nine real phones' files).
    expect(cleanHeif(spec({ turns: [irot(1)] })).orientation).toBe(8);
    const tmap: HeifItem = { id: 3, type: 'tmap', data: new Uint8Array(8) };
    const withTmap = {
      turns: [irot(1)],
      exifs: [exifItem(2, plantedTiff(6, TOKEN)), tmap],
      refs: [{ type: 'cdsc', from: 2, to: [1, 3] }],
    };
    expect(cleanHeif(spec(withTmap)).orientation).toBe(8);
    // Without the turn, it is read as any other.
    expect(refused(spec({ ...withTmap, turns: [] }))).toBe('an orientation in EXIF');
  });

  it('without miaf, reads every Exif item, whatever it describes, and refuses one that turns', () => {
    // An Exif item that describes nothing, another item, or the picture under another reference.
    expect(refused(spec({ refs: [] }))).toBe('an orientation in EXIF');
    const two = [exifItem(2, plantedTiff(6, TOKEN)), exifItem(3, plantedTiff(1, TOKEN))];
    const otherItem = [
      { type: 'cdsc', from: 2, to: [3] },
      { type: 'cdsc', from: 3, to: [1] },
    ];
    expect(refused(spec({ exifs: two, refs: otherItem }))).toBe('an orientation in EXIF');
    expect(refused(spec({ refs: [{ type: 'thmb', from: 2, to: [1] }] }))).toBe(
      'an orientation in EXIF',
    );
    // With the primary turned by its own `irot`, an item that describes anything but the primary
    // is read all the same: a tile's turn is no turn of the primary's.
    expect(refused(spec({ turns: [irot(1)], refs: [] }))).toBe('an orientation in EXIF');
    expect(refused(spec({ turns: [irot(1)], exifs: two, refs: otherItem }))).toBe(
      'an orientation in EXIF',
    );
    expect(
      refused(
        spec({ turns: [irot(1)], exifs: two, refs: [{ type: 'cdsc', from: 2, to: [1, 3] }] }),
      ),
    ).toBe('an orientation in EXIF');
    // An unreadable one too, whatever it describes.
    expect(
      refused(
        spec({
          turns: [irot(1)],
          exifs: [exifItem(2, plantedTiff(6, TOKEN), { extents: 2 })],
          refs: [],
        }),
      ),
    ).toBe('an orientation in EXIF');
    // With miaf, none is read.
    kept(spec({ brands: ['heic', 'miaf'], refs: [] }));
    kept(spec({ brands: ['heic', 'miaf'], exifs: two, refs: otherItem }));
  });
});

describe('cleanHeif: an extent of length zero', () => {
  /** A picture with an EXIF item and an XMP item, any of them given zero-length extents. */
  const spec = (o: { picture?: number; exif?: number; xmp?: number; xmpData?: boolean } = {}) =>
    makeHeif({
      primary: 1,
      properties: [hvcCBox(undefined, [64, 48]), ispe(64, 48)],
      items: [
        { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2], openEnded: o.picture },
        {
          id: 2,
          type: 'Exif',
          data: concat([be32(6), latin1('Exif\0\0'), plantedTiff(3, TOKEN)]),
          openEnded: o.exif,
        },
        {
          id: 3,
          type: 'mime',
          name: 'XMP',
          data: o.xmpData === false ? new Uint8Array(0) : latin1(plantedXmp(TOKEN)),
          extents: o.xmpData === false ? 0 : 1,
          openEnded: o.xmp,
        },
      ],
      refs: [
        { type: 'cdsc', from: 2, to: [1] },
        { type: 'cdsc', from: 3, to: [1] },
      ],
    });

  it('skips one on an item it drops (Nikon’s empty XMP item), and writes the same file', () => {
    const plain = cleanImage(spec());
    if (!plain.ok) throw new Error(plain.why);
    for (const o of [{ xmp: 1, xmpData: false }, { xmp: 2 }, { exif: 1 }]) {
      const r = cleanImage(spec(o));
      expect(r.ok && sameBytes(r.bytes, plain.bytes)).toBe(true);
    }
    // An EXIF item with an extent of unknown length is not read for its facts.
    expect(cleanHeif(spec()).exif).not.toBeNull();
    expect(cleanHeif(spec({ exif: 1 })).exif).toBeNull();
  });

  it('refuses one on an item it keeps: the picture, a tile or the grid', () => {
    expect(whyNot(() => cleanHeif(spec({ picture: 1 })))).toBe('open-ended extent');
    expect(cleanImage(spec({ picture: 1 }))).toMatchObject({ ok: false, why: 'malformed' });
    const tile = phoneSpec();
    (tile.items[2] as HeifItem).openEnded = 1;
    expect(whyNot(() => cleanHeif(makeHeif(tile)))).toBe('open-ended extent');
    const grid = phoneSpec();
    (grid.items[0] as HeifItem).openEnded = 1;
    expect(whyNot(() => cleanHeif(makeHeif(grid)))).toBe('open-ended extent');
  });

  it('counts them against the extent cap', () => {
    expect(cleanImage(spec({ xmp: MAX_EXTENTS - 3 })).ok).toBe(true);
    expect(whyNot(() => cleanHeif(spec({ xmp: MAX_EXTENTS - 2 })))).toBe('too many extents');
  });
});

describe('cleanHeif: one picture an item', () => {
  const item = (data: Uint8Array) =>
    makeHeif({
      primary: 1,
      properties: [hvcCBox(undefined, [64, 48]), ispe(64, 48)],
      items: [{ id: 1, type: 'hvc1', data, props: ['!1', 2] }],
    });

  it('keeps a picture in several slices, the first marked first, of any random-access kind', () => {
    for (const type of [16, 17, 18, 19, 20, 21]) {
      const data = units([
        slice(randomBytes(40, 1), true, type),
        slice(randomBytes(40, 2), false, type),
        slice(randomBytes(40, 3), false, type),
      ]);
      const r = cleanImage(item(data));
      expect(r.ok).toBe(true);
      if (r.ok) expect(mdatOf(r.bytes)).toEqual(data);
    }
  });

  it('refuses a second picture, a slice of another kind, a picture that needs another, or no first slice', () => {
    const a = randomBytes(40, 1);
    const b = randomBytes(40, 2);
    for (const data of [
      // Two pictures, each with its first slice (the review's A over B).
      units([slice(a), slice(b)]),
      units([slice(a), slice(b, false), slice(a)]),
      // Slices of two kinds.
      units([slice(a, true, 19), slice(b, false, 20)]),
      // The first slice not marked first.
      units([slice(a, false), slice(b, false)]),
    ]) {
      expect(whyNot(() => cleanHeif(item(data)))).toBe('not one picture');
    }
    for (const type of [0, 1, 9]) {
      expect(whyNot(() => cleanHeif(item(units([slice(a, true, type)]))))).toBe(
        'a slice of a picture that needs another',
      );
    }
    // An SEI unit between two slices is dropped; the picture is still one.
    const r = cleanImage(item(units([slice(a), nal(39, sei), slice(b, false)])));
    expect(r.ok).toBe(true);
    if (r.ok) expect(mdatOf(r.bytes)).toEqual(units([slice(a), slice(b, false)]));
  });

  it('the verifier holds a cleaned file to it too', () => {
    const r = cleanImage(
      item(units([slice(randomBytes(40, 1)), slice(randomBytes(40, 2), false)])),
    );
    if (!r.ok) throw new Error('not kept');
    const second = indexOf(r.bytes, latin1('mdat')) + 4 + 4 + 40 + 2 + 4 + 2;
    expect(verifyHeif(poke(r.bytes, second, (r.bytes[second] as number) | 0x80))).toBe(
      'not one picture',
    );
    const kind = indexOf(r.bytes, latin1('mdat')) + 4 + 4 + 40 + 2 + 4;
    expect(verifyHeif(poke(r.bytes, kind, 20 << 1))).toBe('not one picture');
    expect(verifyHeif(poke(r.bytes, kind, 1 << 1))).toBe('a slice of a picture that needs another');
  });
});

describe('cleanHeif: the units dropped from a picture, each read for what it is', () => {
  const file = (
    data: Uint8Array,
    extra: { type: number; units: Uint8Array[] }[] = [],
    cuts?: number[],
  ) =>
    makeHeif({
      primary: 1,
      properties: [box('hvcC', hvcC(extra, 3, [64, 48])), ispe(64, 48)],
      items: [{ id: 1, type: 'hvc1', data, props: ['!1', 2], ...(cuts ? { cuts } : {}) }],
    });
  const a = randomBytes(40, 1);
  const seiOf = (...messages: number[][]) => nal(39, Uint8Array.from(messages.flat()));
  /** A message of `type` (written in runs of FF, H.265 7.3.5) with `payload`. */
  const message = (type: number, payload: number[]) => [
    ...Array<number>(Math.floor(type / 255)).fill(0xff),
    type % 255,
    payload.length,
    ...payload,
  ];

  it('drops a delimiter, filler, and SEI of the kinds that change no shown pixel', () => {
    for (const unit of [
      nal(35, Uint8Array.of(0x50)),
      nal(38, Uint8Array.of(0xff, 0xff, 0x80)),
      nal(36, new Uint8Array(0)),
      nal(37, new Uint8Array(0)),
      nal(39, sei),
      nal(40, sei),
      ...[0, 1, 3, 5, 6, 129, 130, 132, 136, 137, 144].map((t) =>
        seiOf(message(t, [1, 2]), [0x80]),
      ),
      // Two messages; the stop byte left off; a payload whose escape (`00 00 03`) is not counted.
      seiOf(message(5, [7]), message(132, [8, 9]), [0x80]),
      seiOf(message(1, [7])),
      seiOf(message(6, []), message(5, [1]), [0x80]),
      seiOf([5, 4, 0, 0, 3, 1, 2], [0x80]),
    ]) {
      const r = cleanImage(file(units([unit, slice(a)])));
      expect(r.ok).toBe(true);
      if (r.ok) expect(mdatOf(r.bytes)).toEqual(units([slice(a)]));
    }
  });

  it('refuses an SEI message a viewer might show the picture by, and one of a kind not named', () => {
    // Display orientation, no display, film grain, frame packing, tone mapping, HDR metadata, a
    // nested message, and kinds past one byte.
    for (const t of [2, 4, 19, 23, 45, 47, 135, 133, 147, 255, 260, 600]) {
      expect(whyNot(() => cleanHeif(file(units([seiOf(message(t, [1]), [0x80]), slice(a)]))))).toBe(
        'an SEI message we do not drop',
      );
    }
    // One after an allowed one, and in a suffix unit after the slices.
    expect(
      whyNot(() => cleanHeif(file(units([seiOf(message(5, [1]), message(47, [1])), slice(a)])))),
    ).toBe('an SEI message we do not drop');
    expect(whyNot(() => cleanHeif(file(units([slice(a), nal(40, Uint8Array.of(47, 1, 1))]))))).toBe(
      'an SEI message we do not drop',
    );
    // A stop byte ends the unit only as its last byte: alone, or before another message (even one
    // of a kind dropped), it is a message of type 128, as a decoder reads it.
    for (const sei of [
      nal(39, Uint8Array.of(0x80)),
      seiOf(message(5, [1]), [0x80], message(5, [1]), [0x80]),
      seiOf(message(5, [1]), [0x80], message(5, [1])),
    ]) {
      expect(whyNot(() => cleanHeif(file(units([sei, slice(a)]))))).toBe(
        'an SEI message we do not drop',
      );
    }
  });

  it('refuses an SEI unit of no message, or whose header is not on layer 0 with temporal id 0', () => {
    // A header alone: no real file writes one, and a reader may take it for damage.
    expect(whyNot(() => cleanHeif(file(units([nal(39, new Uint8Array(0)), slice(a)]))))).toBe(
      'an SEI unit',
    );
    // Every real file's SEI header ends in 01: a temporal id of 0, on layer 0. A zero there would
    // let a reader that strips escapes over the whole unit find one this reading doesn't.
    const sei = (h1: number, h0 = 39 << 1) => concat([be32(5), Uint8Array.of(h0, h1, 5, 1, 7)]);
    for (const h1 of [0, 2, 7]) {
      expect(whyNot(() => cleanHeif(file(concat([sei(h1), units([slice(a)])]))))).toBe(
        'an SEI temporal id',
      );
    }
    expect(whyNot(() => cleanHeif(file(concat([sei(0x09), units([slice(a)])]))))).toBe(
      'a layered stream',
    );
    expect(whyNot(() => cleanHeif(file(concat([sei(1, (39 << 1) | 1), units([slice(a)])]))))).toBe(
      'a layered stream',
    );
    expect(cleanImage(file(concat([sei(1), units([slice(a)])]))).ok).toBe(true);
  });

  it('refuses an SEI unit that does not parse', () => {
    for (const body of [
      // A payload past the unit; a size cut off; a type cut off. (A stop byte alone, or one before
      // more bytes, reads as a message of type 128, refused as a kind not named.)
      [5, 9, 1, 2],
      [5],
      [5, 0xff],
      [0xff],
    ]) {
      expect(whyNot(() => cleanHeif(file(units([nal(39, Uint8Array.from(body)), slice(a)]))))).toBe(
        'an SEI unit',
      );
    }
    // The escape is not a payload byte: a size of 5 over `00 00 03 01 02` runs past the unit.
    expect(whyNot(() => cleanHeif(file(units([seiOf([5, 5, 0, 0, 3, 1, 2]), slice(a)]))))).toBe(
      'an SEI unit',
    );
  });

  it('reads an SEI unit across extents, at every cut', () => {
    // Each unit's answer is the one it gets in one piece, wherever the data is cut.
    for (const unit of [
      seiOf([5, 5, 0, 0, 3, 1, 2, 3], message(47, [1]), [0x80]),
      seiOf([5, 5, 0, 0, 3, 1, 2, 3], [0x80]),
      seiOf([5, 6, 0, 0, 3, 1, 2, 3], [0x80]),
      seiOf([0xff, 0xff, 7, 1, 0, 0, 3]),
      seiOf(message(1, [0, 0, 3, 0, 0, 3]), [0x80]),
    ]) {
      const data = units([unit, slice(a)]);
      const whole = whyNot(() => cleanHeif(file(data)));
      for (let cut = 1; cut < unit.length + 4; cut++) {
        expect(whyNot(() => cleanHeif(file(data, [], [cut])))).toBe(whole);
      }
    }
    expect(
      whyNot(() => cleanHeif(file(units([seiOf([5, 5, 0, 0, 3, 1, 2, 3], [0x80]), slice(a)])))),
    ).toBe(null);
  });

  it("drops a parameter set in the data only when it is the configuration's own, byte for byte", () => {
    const own = [MAKER_VPS, spsUnit({ width: 64, height: 48 }), MAKER_PPS];
    const data = units([...own, slice(a)]);
    for (const cuts of [undefined, [3], [17], [30]]) {
      const r = cleanImage(file(data, [], cuts));
      expect(r.ok).toBe(true);
      if (r.ok) expect(mdatOf(r.bytes)).toEqual(units([slice(a)]));
    }
    // An SPS of another size, a PPS one byte longer, a VPS one byte different: a decoder that reads
    // one decodes the slices after it by that one.
    for (const other of [
      spsUnit({ width: 64, height: 64 }),
      nal(34, Uint8Array.of(0xc1, 0x72, 0x11)),
      nal(32, Uint8Array.of(0x0c, 0x01, 0xfe)),
    ]) {
      expect(whyNot(() => cleanHeif(file(units([other, slice(a)]))))).toBe(
        'a parameter set in the picture data',
      );
    }
  });

  it('reads a unit of its header alone, and refuses a shorter one or a slice of no more', () => {
    expect(cleanImage(file(units([slice(a), nal(36, new Uint8Array(0))]))).ok).toBe(true);
    for (const unit of [Uint8Array.of(19 << 1), nal(19, new Uint8Array(0)), new Uint8Array(0)]) {
      expect(whyNot(() => cleanHeif(file(units([slice(a), unit]))))).toBe(
        'unit runs past its item',
      );
    }
  });

  it('refuses a unit of a reserved or unspecified kind', () => {
    for (const type of [10, 15, 22, 23, 31, 41, 47, 48, 62, 63]) {
      expect(
        whyNot(() => cleanHeif(file(units([nal(type, Uint8Array.of(1, 0x80)), slice(a)])))),
      ).toBe('a unit of a reserved kind');
    }
  });

  it('holds a configuration to parameter sets and SEI it drops, and nothing else', () => {
    expect(cleanImage(file(units([slice(a)]), [{ type: 39, units: [nal(39, sei)] }])).ok).toBe(
      true,
    );
    expect(cleanImage(file(units([slice(a)]), [{ type: 40, units: [nal(40, sei)] }])).ok).toBe(
      true,
    );
    expect(
      whyNot(() =>
        cleanHeif(file(units([slice(a)]), [{ type: 39, units: [seiOf(message(47, [1]))] }])),
      ),
    ).toBe('an SEI message we do not drop');
    expect(
      whyNot(() => cleanHeif(file(units([slice(a)]), [{ type: 39, units: [seiOf([5, 9, 1])] }]))),
    ).toBe('an SEI unit');
    for (const type of [35, 38, 41, 19, 62]) {
      expect(
        whyNot(() =>
          cleanHeif(
            file(units([slice(a)]), [{ type, units: [nal(type, Uint8Array.of(1, 0x80))] }]),
          ),
        ),
      ).toBe('a configuration unit of another kind');
    }
  });
});

describe('cleanHeif: the decoder configuration', () => {
  /** An `hvcC` of these arrays after the maker's header. */
  const config = (arrays: [number, Uint8Array[]][], header = hvcC().subarray(0, 22)) =>
    box(
      'hvcC',
      header,
      Uint8Array.of(arrays.length),
      ...arrays.map(([type, us]) =>
        concat([
          Uint8Array.of(0x80 | type),
          be16(us.length),
          ...us.map((u) => concat([be16(u.length), u])),
        ]),
      ),
    );
  const vps = nal(32, Uint8Array.of(0x0c, 0x01, 0xff));
  const sps = (n: number) => spsUnit({ width: 1024, height: 768, length: n });
  const pps = nal(34, Uint8Array.of(0xc1, 0x72));

  it('keeps one VPS, one SPS and up to four PPS, each within its length', () => {
    const longPps = nal(34, new Uint8Array(MAX_PPS_BYTES - 2).fill(0x11));
    const at = config([
      [32, [nal(32, new Uint8Array(MAX_VPS_BYTES - 2).fill(0x11))]],
      [33, [sps(MAX_SPS_BYTES)]],
      [34, [longPps, longPps, longPps, longPps]],
    ]);
    // The longest configuration there is, kept and keyed whole (MAX_KEYED).
    expect(at.length).toBe(MAX_HVCC_BOX);
    expect(MAX_KEYED).toBeGreaterThanOrEqual(MAX_HVCC_BOX);
    const r = cleanImage(single([], at));
    expect(r.ok).toBe(true);
    if (r.ok) expect(u32be(r.bytes, indexOf(r.bytes, latin1('hvcC')) - 4)).toBe(MAX_HVCC_BOX);
    const refuse = (c: Uint8Array<ArrayBuffer>) => whyNot(() => cleanHeif(single([], c)));
    expect(
      refuse(
        config([
          [32, [nal(32, new Uint8Array(MAX_VPS_BYTES - 1).fill(1))]],
          [33, [sps(40)]],
          [34, [pps]],
        ]),
      ),
    ).toBe('a parameter set too long');
    expect(
      refuse(
        config([
          [32, [vps]],
          [33, [sps(MAX_SPS_BYTES + 1)]],
          [34, [pps]],
        ]),
      ),
    ).toBe('a parameter set too long');
    expect(
      refuse(
        config([
          [32, [vps]],
          [33, [sps(40)]],
          [34, [nal(34, new Uint8Array(MAX_PPS_BYTES - 1).fill(1))]],
        ]),
      ),
    ).toBe('a parameter set too long');
    expect(
      refuse(
        config([
          [32, [vps, vps]],
          [33, [sps(40)]],
          [34, [pps]],
        ]),
      ),
    ).toBe('too many parameter sets of a kind');
    expect(
      refuse(
        config([
          [32, [vps]],
          [33, [sps(40), sps(40)]],
          [34, [pps]],
        ]),
      ),
    ).toBe('too many parameter sets of a kind');
    expect(
      refuse(
        config([
          [32, [vps]],
          [33, [sps(40)]],
          [34, [pps, pps, pps, pps, pps]],
        ]),
      ),
    ).toBe('too many parameter sets of a kind');
    // The review's second SPS of planted text.
    expect(cleanImage(heicSecondSps(plantedXmp(TOKEN).repeat(40)))).toMatchObject({
      ok: false,
      why: 'malformed',
    });
  });

  it('drops every other array, and writes the header’s hints as the format’s fixed values', () => {
    const header = hvcC().subarray(0, 22).slice();
    header[13] = 0x0a; // reserved bits cleared, a segmentation hint
    header[14] = 0xbc;
    header[15] = 0x03; // parallelism
    header[16] = 0x01; // reserved bits cleared, 4:2:0
    header[17] = 0x02;
    header[18] = 0x02;
    header[19] = 0x12; // a frame rate
    header[20] = 0x34;
    header[21] = 0xc0 | 0x0b; // a constant frame rate; one layer, not nested, 4-byte lengths
    const r = cleanImage(
      single(
        [],
        config(
          [
            [32, [vps]],
            [33, [sps(40)]],
            [34, [pps]],
            [39, [nal(39, sei)]],
          ],
          header,
        ),
      ),
    );
    if (!r.ok) throw new Error(r.why);
    const at = indexOf(r.bytes, latin1('hvcC')) + 4;
    const out = r.bytes.subarray(at, at + 23);
    // The profile, tier and level numbers as they were; the hints fixed; three arrays.
    expect([...out.subarray(0, 13)]).toEqual([...header.subarray(0, 13)]);
    expect([...out.subarray(13)]).toEqual([0xf0, 0, 0xfc, 0xfd, 0xfa, 0xfa, 0, 0, 0x0b, 3]);
    expect(holdsToken(r.bytes, TOKEN)).toBe(false);
  });
});

describe('cleanHeif: what a grid may repeat', () => {
  it('writes the same configuration once however many tiles carry their own copy, and caps distinct ones', () => {
    // libheif's shape: a configuration and a size per tile, 385 properties for 192 tiles.
    const b = heicManyConfigurations(192, 40, true);
    const r = cleanImage(b);
    expect(r).toMatchObject({ ok: true, width: 16 * 64, height: 12 * 64 });
    if (r.ok) {
      let n = 0;
      for (
        let at = indexOf(r.bytes, latin1('hvcC'));
        at !== -1;
        at = indexOf(r.bytes, latin1('hvcC'), at + 1)
      )
        n++;
      expect(n).toBe(1);
    }
    // One configuration in 192 properties of the same bytes: cleaned and its SPS read once.
    const before = meter.spsBytes;
    cleanHeif(b);
    expect(meter.spsBytes - before).toBeLessThanOrEqual(20);
    // 192 that differ only in a hint cleaning sets (the frame rate): each its own, and still one
    // written; each compared with the few held, not with every one before it.
    const hints = heicManyConfigurations(192, 40, true);
    let k = 0;
    for (
      let at = indexOf(hints, latin1('hvcC'));
      at !== -1;
      at = indexOf(hints, latin1('hvcC'), at + 1)
    ) {
      hints[at + 4 + 19] = k++;
    }
    expect(k).toBe(192);
    const compares = meter.configCompares;
    const many = cleanImage(hints);
    expect(many).toMatchObject({ ok: true, width: 16 * 64, height: 12 * 64 });
    if (many.ok)
      expect(indexOf(many.bytes, latin1('hvcC'), indexOf(many.bytes, latin1('hvcC')) + 1)).toBe(-1);
    // The cleaner's run (the verifier compares none).
    expect(meter.configCompares - compares).toBeLessThanOrEqual(192 * MAX_CONFIGURATIONS);
    expect(cleanImage(heicManyConfigurations(MAX_CONFIGURATIONS)).ok).toBe(true);
    expect(whyNot(() => cleanHeif(heicManyConfigurations(MAX_CONFIGURATIONS + 1)))).toBe(
      'too many decoder configurations',
    );
  });

  it('rebuilds one color profile however many properties hold it, and refuses a second', () => {
    const kept = cleanImage(heicManyProfiles(16, 4096, true));
    // The profile is rebuilt and kept, not dropped as one no reader reads.
    expect(kept.ok && indexOf(kept.bytes, latin1('prof')) > 0).toBe(true);
    expect(whyNot(() => cleanHeif(heicManyProfiles(2)))).toBe('more than one color profile');
  });

  it('a grid of 192 tiles in the wide association form, as libheif writes it', () => {
    const b = heicManyConfigurations(192, 40, true);
    // Past 127 properties, the wide form: flags 1.
    const ipma = indexOf(b, latin1('ipma'));
    expect(b[ipma + 7]).toBe(1);
    const r = cleanImage(b);
    if (!r.ok) throw new Error(r.why);
    expect(verifyHeif(r.bytes)).toBeNull();
    expect(cleanImage(r.bytes)).toMatchObject({ ok: true, bytes: r.bytes });
  });

  it('writes the wide form itself past 127 distinct properties, and the verifier reads it', () => {
    // 130 tiles, each a light level of its own: 133 distinct properties to write.
    const tiles = 130;
    const [rows, side] = [10, 13];
    const b = makeHeif({
      primary: 1,
      properties: [
        ispe(side * 64, rows * 64),
        hvcCBox(),
        ...Array.from({ length: tiles }, (_, k) => box('clli', be16(100 + k), be16(50))),
        ispe(64, 64),
      ],
      items: [
        {
          id: 1,
          type: 'grid',
          data: gridDescriptor(rows, side, side * 64, rows * 64),
          inIdat: true,
          props: [1],
        },
        ...Array.from({ length: tiles }, (_, k) => ({
          id: k + 2,
          type: 'hvc1',
          data: units([slice(zeroFree(8, k))]),
          props: ['!2', tiles + 3, k + 3] as (number | `!${number}`)[],
        })),
      ],
      refs: [{ type: 'dimg', from: 1, to: Array.from({ length: tiles }, (_, k) => k + 2) }],
    });
    const r = cleanImage(b);
    if (!r.ok) throw new Error(r.why);
    const ipma = indexOf(r.bytes, latin1('ipma'));
    expect(r.bytes[ipma + 7]).toBe(1);
    expect(verifyHeif(r.bytes)).toBeNull();
    expect(cleanImage(r.bytes)).toMatchObject({ ok: true, bytes: r.bytes });
    // Two of its light levels made the same: a property written twice, which the cleaner never writes.
    const first = indexOf(r.bytes, latin1('clli'));
    const second = indexOf(r.bytes, latin1('clli'), first + 1);
    const twice = r.bytes.slice();
    twice.set(r.bytes.subarray(first, first + 8), second);
    expect(verifyHeif(twice)).toBe('a property written twice');
  });

  it('the verifier holds a cleaned file to one color profile and four configurations', () => {
    // Two rebuilt profiles of one length (476 bytes as a box), and configurations padded to it, so
    // one property can stand in another's place in a cleaned file without moving a byte after it.
    const profile = (spec: Partial<Parameters<typeof makeIcc>[0]>) =>
      colrProfile(rebuildIcc(makeIcc({ token: TOKEN, ...spec })) as Uint8Array);
    const p1 = profile({});
    const p2 = profile({ curve: { para: 0 } });
    expect([p1.length, p2.length, sameBytes(p1, p2)]).toEqual([476, 476, false]);
    const hvccArray = (type: number, us: Uint8Array[]) =>
      concat([
        Uint8Array.of(0x80 | type),
        be16(us.length),
        ...us.map((u) => concat([be16(u.length), u])),
      ]);
    const padded = (k: number) => {
      const sps = spsUnit({ width: 64, height: 64, length: 192 });
      sps[191] = k + 1;
      return box(
        'hvcC',
        hvcC().subarray(0, 22),
        Uint8Array.of(3),
        hvccArray(32, [nal(32, new Uint8Array(94).fill(0x11))]),
        hvccArray(33, [sps]),
        hvccArray(
          34,
          Array.from({ length: 4 }, () => nal(34, new Uint8Array(32).fill(0x11))),
        ),
      );
    };
    expect(padded(0).length).toBe(476);
    const grid = (configs: Uint8Array[]) => {
      const tiles = configs.length;
      const r = cleanImage(
        makeHeif({
          primary: 1,
          properties: [ispe(tiles * 64, 64), ispe(64, 64), p1, ...configs],
          items: [
            {
              id: 1,
              type: 'grid',
              data: gridDescriptor(1, tiles, tiles * 64, 64),
              inIdat: true,
              props: [1, '!3'],
            },
            ...configs.map((_, k) => ({
              id: k + 2,
              type: 'hvc1',
              data: units([slice(zeroFree(8, k))]),
              props: [`!${k + 4}`, 2] as (number | `!${number}`)[],
            })),
          ],
          refs: [{ type: 'dimg', from: 1, to: configs.map((_, k) => k + 2) }],
        }),
      );
      if (!r.ok) throw new Error(r.why);
      return r.bytes;
    };
    /** The cleaned file with the box `from` holds written over the box at `at` (its type's offset). */
    const over = (b: Uint8Array, at: number, from: Uint8Array) => {
      const out = b.slice();
      out.set(from, at - 4);
      return out;
    };
    // A second distinct profile, in a configuration's place.
    const two = grid([hvcCBox(), padded(0)]);
    expect(verifyHeif(two)).toBeNull();
    let at = indexOf(two, latin1('hvcC'));
    while (u32be(two, at - 4) !== 476) at = indexOf(two, latin1('hvcC'), at + 1);
    expect(verifyHeif(over(two, at, p2))).toBe('more than one color profile');
    // A fifth distinct configuration, in the profile's place.
    const four = grid([0, 1, 2, 3].map(padded));
    expect(verifyHeif(four)).toBeNull();
    const prof = indexOf(four, latin1('colr'));
    expect(verifyHeif(over(four, prof, padded(4)))).toBe('too many decoder configurations');
  });
});

describe('cleanHeif: totals across repeated boxes', () => {
  it('refuses an association for an item no box declares, before it counts one', () => {
    expect(whyNot(() => cleanHeif(heicIpmaBoxes(1, 1)))).toBe('an association for no item');
  });

  it('allows one association box for each version and flags pair, and their entries together up to the item cap', () => {
    expect(whyNot(() => cleanHeif(heicIpmaBoxes(MAX_IPMA_BOXES + 1, 0)))).toBe(
      'too many ipma boxes',
    );
    expect(whyNot(() => cleanHeif(heicIpmaBoxes(MAX_IPMA_BOXES, 0)))).not.toBe(
      'too many ipma boxes',
    );
    // Entries count across the boxes: two of half the cap and one more are past it, though each
    // box alone is within it and every id is a declared item.
    const half = MAX_BOXES / 2;
    expect(whyNot(() => cleanHeif(heicIpmaBoxes(2, half, 1, MAX_BOXES)))).not.toBe('ipma count');
    const over = heicIpmaBoxes(2, half, 1, MAX_BOXES);
    const second = indexOf(over, latin1('ipma'), indexOf(over, latin1('ipma')) + 1);
    over.set(be32(half + 1), second + 8);
    expect(whyNot(() => cleanHeif(over))).toBe('ipma count');
  });

  it('caps the mdat boxes every extent is checked against', () => {
    const spec = (n: number): HeifSpec => ({
      primary: 1,
      properties: [hvcCBox(undefined, [8, 8]), ispe(8, 8)],
      items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }],
      after: Array.from({ length: n }, () => box('mdat', new Uint8Array(0))),
    });
    expect(cleanImage(makeHeif(spec(MAX_MDATS - 1))).ok).toBe(true);
    expect(whyNot(() => cleanHeif(makeHeif(spec(MAX_MDATS))))).toBe('too many mdat boxes');
  });
});

describe('cleanHeif: a parameter set every decoder reads alike', () => {
  const KINDS = [
    { name: 'VPS', type: 32 },
    { name: 'SPS', type: 33 },
    { name: 'PPS', type: 34 },
  ] as const;
  const VPS = nal(32, Uint8Array.of(0x0c, 0x01, 0xff));
  const PPS = nal(34, Uint8Array.of(0xc1, 0x72));
  const array = (type: number, u: Uint8Array) =>
    concat([Uint8Array.of(0x80 | type), be16(1), be16(u.length), u]);
  /** An `hvcC` of a `w` x `h` picture, the unit of kind `type` (or every unit) made by `f`. */
  const config = (w: number, h: number, type?: number, f = (u: Uint8Array) => u) => {
    const unit = (t: number, u: Uint8Array) =>
      array(t, type === undefined || t === type ? f(u) : u);
    return box(
      'hvcC',
      hvcC().subarray(0, 22),
      Uint8Array.of(3),
      unit(32, VPS),
      unit(33, spsUnit({ width: w, height: h })),
      unit(34, PPS),
    );
  };
  /** The review's straddle: the header's second byte 0, then `00 03` before the real payload. */
  const straddle = (u: Uint8Array) =>
    Uint8Array.of(u[0] as number, 0x00, 0x00, 0x03, ...u.subarray(2));
  const withTail = (tail: number[]) => (u: Uint8Array) => concat([u, Uint8Array.from(tail)]);
  const primary = (type?: number, f?: (u: Uint8Array) => Uint8Array) =>
    single([], config(1024, 768, type, f));
  const tiles = (type?: number, f?: (u: Uint8Array) => Uint8Array) => {
    const x = phoneSpec();
    x.properties[0] = config(512, 512, type, f);
    return makeHeif(x);
  };

  it('keeps the honest units of each kind, on a picture and on the tiles', () => {
    expect(cleanImage(primary())).toMatchObject({ ok: true, width: 1024, height: 768 });
    expect(cleanImage(tiles())).toMatchObject({ ok: true, width: 1000, height: 900 });
  });

  it('refuses a temporal id other than 0 — the straddle, and a temporal id of 1 — on every kind', () => {
    for (const { type } of KINDS) {
      for (const make of [primary, tiles]) {
        expect(whyNot(() => cleanHeif(make(type, straddle)))).toBe('a parameter set temporal id');
        const tid1 = (u: Uint8Array) => Uint8Array.of(u[0] as number, 0x02, ...u.subarray(2));
        expect(whyNot(() => cleanHeif(make(type, tid1)))).toBe('a parameter set temporal id');
        expect(cleanImage(make(type, straddle))).toMatchObject({
          ok: false,
          why: 'malformed',
          detail: 'heif.parameterSetTemporalId',
        });
      }
    }
  });

  it('holds every kind to the escaping rule: no 00 00 00–02, 00 00 03 only before 0–3 or at the end, no final 00', () => {
    for (const { type } of KINDS) {
      for (const make of [primary, tiles]) {
        for (const tail of [
          [0, 0, 0, 0x11],
          [0, 0, 1, 0x11],
          [0, 0, 2, 0x11],
          [0, 0, 3, 4],
          [0, 0, 3, 0xff],
        ]) {
          expect(whyNot(() => cleanHeif(make(type, withTail(tail))))).toBe('emulation prevention');
        }
        for (const tail of [[0x11, 0], [0]]) {
          expect(whyNot(() => cleanHeif(make(type, withTail(tail))))).toBe(
            'a unit that ends in zero',
          );
        }
        // What the rule allows: an escape before a byte of 3 or less, and one that ends the unit.
        for (const tail of [
          [0, 0, 3, 0, 0x11],
          [0, 0, 3, 3, 0x11],
          [0, 0, 3],
        ]) {
          expect(cleanImage(make(type, withTail(tail))).ok).toBe(true);
        }
      }
    }
  });

  it('the verifier refuses the same in a cleaned file, each kind, on a picture and on the tiles', () => {
    for (const make of [primary, tiles]) verifierRefuses(make);
  });

  function verifierRefuses(make: typeof primary) {
    // Every unit with a few bytes past its fields, so a patch inside one leaves its header and end.
    const kept = cleanImage(make(undefined, withTail([0x11, 0x11, 0x11, 0x11])));
    if (!kept.ok) throw new Error(kept.why);
    for (const { type } of KINDS) {
      const at = indexOf(kept.bytes, Uint8Array.of(0x80 | type, 0x00, 0x01)) + 5;
      const len = (kept.bytes[at - 2] as number) * 256 + (kept.bytes[at - 1] as number);
      const patched = (f: (b: Uint8Array) => void) => {
        const b = Uint8Array.from(kept.bytes);
        f(b);
        return b;
      };
      expect(verifyHeif(patched((b) => (b[at + 1] = 0)))).toBe('a parameter set temporal id');
      expect(verifyHeif(patched((b) => (b[at + 1] = 2)))).toBe('a parameter set temporal id');
      expect(verifyHeif(patched((b) => (b[at + len - 1] = 0)))).toBe('a unit that ends in zero');
      for (const bytes of [
        [0, 0, 0],
        [0, 0, 1],
        [0, 0, 2],
        [0, 0, 3, 4],
      ]) {
        expect(verifyHeif(patched((b) => b.set(bytes, at + len - 4)))).toBe('emulation prevention');
      }
    }
    expect(verifyHeif(kept.bytes)).toBeNull();
  }

  it('holds every slice it keeps to the same header: no forbidden bit, layer 0, temporal id 0, no final 00', () => {
    const withData = (data: Uint8Array) =>
      makeHeif({
        primary: 1,
        properties: [config(1024, 768), ispe(1024, 768)],
        items: [{ id: 1, type: 'hvc1', data, props: ['!1', 2] }],
      });
    // No zero byte, and the first-slice flag set.
    const body = randomBytes(20, 7).map((v) => v | 0xc1);
    const unit = (h0: number, h1: number, tail: number[] = []) =>
      units([concat([Uint8Array.of(h0, h1), body, Uint8Array.from(tail)])]);
    const IDR = 19 << 1;
    expect(cleanImage(withData(unit(IDR, 1))).ok).toBe(true);
    expect(whyNot(() => cleanHeif(withData(unit(IDR | 0x80, 1))))).toBe('forbidden bit');
    expect(whyNot(() => cleanHeif(withData(unit(IDR | 1, 1))))).toBe('a layered stream');
    expect(whyNot(() => cleanHeif(withData(unit(IDR, 0x09))))).toBe('a layered stream');
    expect(whyNot(() => cleanHeif(withData(unit(IDR, 0))))).toBe('temporal id');
    expect(whyNot(() => cleanHeif(withData(unit(IDR, 2))))).toBe('temporal id');
    // A final zero is left out (HeifWriter's), past the cap refused.
    expect(cleanImage(withData(unit(IDR, 1, [0])))).toEqual(cleanImage(withData(unit(IDR, 1))));
    expect(
      whyNot(() => cleanHeif(withData(unit(IDR, 1, Array(MAX_TRAILING_ZEROS + 1).fill(0))))),
    ).toBe('a unit that ends in zero');
    expect(whyNot(() => cleanHeif(withData(unit(IDR, 1, [0, 0, 1, 0x41]))))).toBe(
      'emulation prevention',
    );
    // The verifier, the same on a cleaned file's slice.
    const kept = cleanImage(withData(unit(IDR, 1)));
    if (!kept.ok) throw new Error(kept.why);
    const at = indexOf(kept.bytes, concat([Uint8Array.of(IDR, 1), body]));
    const patched = (k: number, v: number) => poke(kept.bytes, at + k, v);
    expect(verifyHeif(kept.bytes)).toBeNull();
    expect(verifyHeif(patched(0, IDR | 0x80))).toBe('forbidden bit');
    expect(verifyHeif(patched(0, IDR | 1))).toBe('a layered stream');
    expect(verifyHeif(patched(1, 0))).toBe('temporal id');
    expect(verifyHeif(patched(1, 2))).toBe('temporal id');
    expect(verifyHeif(patched(21, 0))).toBe('a unit that ends in zero');
  });

  it('a parameter set in a layer other than 0 is a layered stream', () => {
    for (const { type } of KINDS) {
      const layered = (u: Uint8Array) =>
        Uint8Array.of((u[0] as number) | 1, u[1] as number, ...u.subarray(2));
      expect(whyNot(() => cleanHeif(primary(type, layered)))).toBe('a layered stream');
    }
  });
});

describe('cleanHeif: what decoders could read otherwise is refused, never chosen between', () => {
  const clli = () => box('clli', be16(1000), be16(400));
  const mdcv = () => box('mdcv', new Uint8Array(24).fill(0x11));
  const pasp = (h: number, v: number) => box('pasp', be32(h), be32(v));
  const pixi10 = () => fullBox('pixi', 0, 0, Uint8Array.of(3, 10, 10, 10));
  /** A 2 x 1 grid of 64 x 64 tiles sharing one configuration, the grid and tiles with `extra`. */
  const grid = (o: { onGrid?: Uint8Array[]; onTile?: Uint8Array[] } = {}) => {
    const onGrid = o.onGrid ?? [];
    const onTile = o.onTile ?? [];
    const at = (list: Uint8Array[], from: number) => list.map((_, k) => from + k);
    return makeHeif({
      primary: 1,
      properties: [hvcCBox(), ispe(64, 64), ispe(128, 64), ...onGrid, ...onTile],
      items: [
        {
          id: 1,
          type: 'grid',
          data: gridDescriptor(1, 2, 128, 64),
          inIdat: true,
          props: [3, ...at(onGrid, 4)],
        },
        ...[2, 3].map((id) => ({
          id,
          type: 'hvc1',
          hidden: true,
          data: picture(id),
          props: ['!1', 2, ...at(onTile, 4 + onGrid.length)] as (number | `!${number}`)[],
        })),
      ],
      refs: [{ type: 'dimg', from: 1, to: [2, 3] }],
    });
  };

  it('a second property of one kind on any kept item: ImageIO and libheif read the last ispe', () => {
    const twice: Record<string, [Uint8Array, Uint8Array]> = {
      ispe: [ispe(1024, 768), ispe(512, 384)],
      'the same ispe': [ispe(1024, 768), ispe(1024, 768)],
      hvcC: [hvcCBox(undefined, [1024, 768]), hvcCBox(undefined, [1024, 768])],
      nclx: [nclx(), nclx()],
      profile: [colrProfile(makeIcc({ token: TOKEN })), colrProfile(makeIcc({ token: TOKEN }))],
      pixi: [pixi(), pixi10()],
      clli: [clli(), clli()],
      mdcv: [mdcv(), mdcv()],
      pasp: [pasp(1, 1), pasp(1, 1)],
    };
    for (const [name, [first, second]] of Object.entries(twice)) {
      const extra =
        name === 'ispe' || name.endsWith('ispe') || name === 'hvcC' ? [second] : [first, second];
      expect({ name, got: whyNot(() => cleanHeif(single(extra))) }).toEqual({
        name,
        got: 'a property twice',
      });
      expect(cleanImage(single(extra))).toMatchObject({
        why: 'malformed',
        detail: 'heif.propertyTwice',
      });
    }
    // One of each, and a profile beside an nclx (two forms of colr), kept.
    expect(
      cleanImage(single([nclx(), colrProfile(makeIcc({ token: TOKEN })), pixi(), clli(), mdcv()]))
        .ok,
    ).toBe(true);
    // On the grid and on a tile alike.
    expect(cleanImage(grid({ onGrid: [pixi()], onTile: [clli()] })).ok).toBe(true);
    expect(whyNot(() => cleanHeif(grid({ onGrid: [pixi(), pixi10()] })))).toBe('a property twice');
    expect(whyNot(() => cleanHeif(grid({ onGrid: [ispe(128, 64)] })))).toBe('a property twice');
    expect(whyNot(() => cleanHeif(grid({ onTile: [clli(), clli()] })))).toBe('a property twice');
    expect(whyNot(() => cleanHeif(grid({ onTile: [ispe(64, 64)] })))).toBe('a property twice');
  });

  it('the verifier refuses a cleaned file whose item carries two of a kind', () => {
    const kept = cleanImage(single([pixi(), pasp(1, 1)]));
    if (!kept.ok) throw new Error(kept.why);
    expect(verifyHeif(kept.bytes)).toBeNull();
    // The `pasp` box (16 bytes) made a second `pixi` of other bytes.
    const at = indexOf(kept.bytes, latin1('pasp')) - 4;
    expect(verifyHeif(replaceAt(kept.bytes, at, pixi10()))).toBe('a property twice');
  });
});

describe('cleanHeif: the hidden flag, on the primary and on each tile', () => {
  const tiles = (hidden: (boolean | undefined)[]) =>
    makeHeif({
      primary: 1,
      properties: [hvcCBox(), ispe(64, 64), ispe(64 * hidden.length, 64)],
      items: [
        {
          id: 1,
          type: 'grid',
          data: gridDescriptor(1, hidden.length, 64 * hidden.length, 64),
          inIdat: true,
          props: [3],
        },
        ...hidden.map((h, k) => ({
          id: k + 2,
          type: 'hvc1',
          hidden: h,
          data: picture(k + 2),
          props: ['!1', 2] as `!${number}`[],
        })),
      ],
      refs: [{ type: 'dimg', from: 1, to: hidden.map((_, k) => k + 2) }],
    });

  it('refuses a hidden primary: ImageIO shows nothing, or another item in its place', () => {
    expect(cleanImage(makeHeif(singleSpec())).ok).toBe(true);
    const [picture1, exif] = singleSpec().items as [HeifItem, HeifItem];
    const hidden = makeHeif(singleSpec({ items: [{ ...picture1, hidden: true }, exif] }));
    expect(whyNot(() => cleanHeif(hidden))).toBe('a hidden primary');
    expect(cleanImage(hidden)).toMatchObject({ why: 'unsupported', detail: 'heif.hiddenPrimary' });
    const grid = tiles([true, true]);
    expect(cleanImage(grid).ok).toBe(true);
    // The grid hidden, the same.
    const at = indexOf(grid, latin1('infe')) + 7;
    expect(whyNot(() => cleanHeif(poke(grid, at, 1)))).toBe('a hidden primary');
  });

  it('refuses a tile not hidden, first or last: ImageIO and libheif show it as a picture of its own', () => {
    expect(cleanImage(tiles([true, true, true])).ok).toBe(true);
    for (const hidden of [
      [false, true, true],
      [true, true, false],
    ]) {
      expect(whyNot(() => cleanHeif(tiles(hidden)))).toBe('a tile that is not hidden');
      expect(cleanImage(tiles(hidden))).toMatchObject({
        why: 'unsupported',
        detail: 'heif.tileThatIsNotHidden',
      });
    }
  });

  it('writes every tile hidden and the primary shown, and the verifier holds a cleaned file to it', () => {
    const kept = cleanImage(tiles([true, true]));
    if (!kept.ok) throw new Error(kept.why);
    const infes: number[] = [];
    for (let at = indexOf(kept.bytes, latin1('infe')); at !== -1; ) {
      infes.push(at + 7);
      at = indexOf(kept.bytes, latin1('infe'), at + 1);
    }
    expect(infes.map((at) => kept.bytes[at])).toEqual([0, 1, 1]);
    expect(verifyHeif(kept.bytes)).toBeNull();
    expect(verifyHeif(poke(kept.bytes, infes[0] as number, 1))).toBe('infe version');
    expect(verifyHeif(poke(kept.bytes, infes[1] as number, 0))).toBe('infe version');
    expect(verifyHeif(poke(kept.bytes, infes[2] as number, 0))).toBe('infe version');
    const one = cleanImage(makeHeif(singleSpec()));
    if (!one.ok) throw new Error(one.why);
    const at = indexOf(one.bytes, latin1('infe')) + 7;
    expect(verifyHeif(poke(one.bytes, at, 1))).toBe('infe version');
  });
});

describe('cleanHeif: a thumbnail ImageIO lists ahead of the primary', () => {
  // Nokia's MIAF004: a thumbnail whose id is below the primary's and no greater than its item's.
  const thumbs = (
    primary: number,
    shown: { id: number; hidden?: boolean }[],
    refs: { from: number; to: number[] }[],
  ) =>
    makeHeif({
      primary,
      properties: [hvcCBox(), ispe(64, 64)],
      items: [primary, ...shown.map((s) => s.id)]
        .sort((x, y) => x - y)
        .map((id) => ({
          id,
          type: 'hvc1',
          data: picture(id),
          props: ['!1', 2] as `!${number}`[],
          hidden: shown.find((s) => s.id === id)?.hidden ?? false,
        })),
      refs: refs.map((r) => ({ type: 'thmb', ...r })),
    });

  it('refuses one ImageIO shows in the primary’s place, of the primary, of itself or of a later item', () => {
    for (const b of [
      thumbs(5, [{ id: 2 }], [{ from: 2, to: [5] }]),
      thumbs(5, [{ id: 2 }], [{ from: 2, to: [2] }]),
      thumbs(5, [{ id: 2 }, { id: 7 }], [{ from: 2, to: [7] }]),
      thumbs(5, [{ id: 2 }, { id: 3 }], [{ from: 2, to: [9, 3] }]),
    ]) {
      expect(whyNot(() => cleanHeif(b))).toBe('a thumbnail listed ahead of the primary');
      expect(cleanImage(b)).toMatchObject({
        why: 'unsupported',
        detail: 'heif.thumbnailListedAheadOfThePrimary',
      });
    }
  });

  it('keeps one ImageIO doesn’t list there: after the primary, hidden, of an earlier item, of none', () => {
    for (const b of [
      thumbs(2, [{ id: 5 }], [{ from: 5, to: [2] }]),
      thumbs(2, [{ id: 5 }, { id: 7 }], [{ from: 5, to: [7] }]),
      thumbs(5, [{ id: 2, hidden: true }], [{ from: 2, to: [5] }]),
      thumbs(5, [{ id: 1 }, { id: 2 }], [{ from: 2, to: [1] }]),
      thumbs(5, [{ id: 2 }], [{ from: 2, to: [9] }]),
      // A reference from an item that isn't there: ImageIO lists nothing for it.
      thumbs(5, [], [{ from: 2, to: [5] }]),
    ]) {
      expect(cleanImage(b)).toMatchObject({ ok: true, width: 64, height: 64 });
    }
  });

  it('leaves a primary of another kind refused for its kind, a thumbnail of its own or not', () => {
    const b = thumbs(5, [{ id: 7 }], [{ from: 5, to: [7] }]);
    const avif = makeHeif({
      primary: 5,
      properties: [hvcCBox(), ispe(64, 64)],
      items: [5, 7].map((id) => ({
        id,
        type: id === 5 ? 'av01' : 'hvc1',
        data: picture(id),
        props: ['!1', 2] as `!${number}`[],
      })),
      refs: [{ type: 'thmb', from: 5, to: [7] }],
    });
    expect(whyNot(() => cleanHeif(b))).toBe('a reference from the primary');
    expect(whyNot(() => cleanHeif(avif))).toBe('not an HEVC picture');
  });
});

describe('cleanHeif: entity groups, and the picture a viewer picks from one', () => {
  const group = (type: string, ids: number[]) =>
    fullBox(type, 0, 0, be32(100), be32(ids.length), ...ids.map(be32));
  /** A picture (1), a second picture (2), a tone map (3) of `base` and a gain map (4), grouped. */
  const grouped = (
    groups: Uint8Array[],
    base = 1,
    more: { type: string; from: number; to: number[] }[] = [],
  ) =>
    makeHeif({
      primary: 1,
      properties: [hvcCBox(), ispe(64, 64)],
      items: [
        { id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] },
        { id: 2, type: 'hvc1', data: picture(2), props: ['!1', 2] },
        { id: 3, type: 'tmap', hidden: false, data: Uint8Array.of(0, 1, 2, 3), props: [2] },
        { id: 4, type: 'hvc1', hidden: true, data: picture(4), props: ['!1', 2] },
      ],
      refs: [{ type: 'dimg', from: 3, to: [base, 4] }, ...more],
      metaExtra: groups.length > 0 ? [box('grpl', ...groups)] : [],
    });
  const kept = (b: Uint8Array) => {
    const r = cleanImage(b);
    if (!r.ok) throw new Error(r.why);
    expect(verifyHeif(r.bytes)).toBeNull();
    expect(indexOf(r.bytes, latin1('grpl'))).toBe(-1);
    return r.bytes;
  };

  it('refuses an alternative group naming another picture before the primary: ImageIO shows it', () => {
    for (const ids of [
      [2, 1],
      [4, 1],
      [2, 3, 1],
      [99, 1],
      [3, 2, 1],
    ]) {
      expect({ ids, got: whyNot(() => cleanHeif(grouped([group('altr', ids)]))) }).toEqual({
        ids,
        got: 'a picture shown in place of the primary',
      });
    }
    expect(cleanImage(grouped([group('altr', [2, 1])]))).toMatchObject({
      why: 'unsupported',
      detail: 'heif.pictureShownInPlaceOfThePrimary',
    });
    // A later group the same.
    expect(whyNot(() => cleanHeif(grouped([group('ster', [1, 2]), group('altr', [2, 1])])))).toBe(
      'a picture shown in place of the primary',
    );
  });

  it('keeps the primary first, or after an HDR rendition of itself, and drops every group', () => {
    const plain = kept(grouped([]));
    for (const groups of [
      [group('altr', [1, 2])],
      [group('altr', [1])],
      [group('altr', [3, 1])],
      [group('altr', [3, 1, 2])],
      [group('altr', [2, 4])],
      [group('ster', [1, 2])],
      [group('ster', [2, 1])],
      [group('eqiv', [2, 1])],
      [group('zzzz', [2, 1])],
      [group('altr', [1, 2]), group('ster', [2, 1])],
    ]) {
      expect(kept(grouped(groups))).toEqual(plain);
    }
  });

  it('refuses a tone map first whose base is another picture, or that has a list that is not the primary’s', () => {
    expect(whyNot(() => cleanHeif(grouped([group('altr', [3, 1])], 2)))).toBe(
      'a picture shown in place of the primary',
    );
    const twoLists = grouped([group('altr', [3, 1])], 1, [{ type: 'dimg', from: 3, to: [2, 4] }]);
    expect(whyNot(() => cleanHeif(twoLists))).toBe('a picture shown in place of the primary');
    const empty = grouped([group('altr', [3, 1])], 1, []);
    expect(cleanImage(empty).ok).toBe(true);
    // A tone map whose list is empty has no base, whatever the bytes after its count: here the next
    // reference's size, 18, is the primary's id (32-bit ids, so a read past the list would find it).
    const listless = (to: number[]) =>
      makeHeif({
        wideIds: true,
        primary: 18,
        properties: [hvcCBox(), ispe(64, 64)],
        items: [
          { id: 18, type: 'hvc1', data: picture(18), props: ['!1', 2] },
          { id: 3, type: 'tmap', hidden: false, data: Uint8Array.of(0, 1, 2, 3), props: [2] },
          { id: 4, type: 'hvc1', hidden: true, data: picture(4), props: ['!1', 2] },
        ],
        refs: [
          { type: 'dimg', from: 3, to },
          { type: 'zzzz', from: 3, to: [4] },
        ],
        metaExtra: [box('grpl', group('altr', [3, 18]))],
      });
    expect(cleanImage(listless([18, 4])).ok).toBe(true);
    expect(whyNot(() => cleanHeif(listless([])))).toBe('a picture shown in place of the primary');
  });

  it('refuses two grpl boxes, and a group that runs past its box', () => {
    const two = makeHeif({
      primary: 1,
      properties: [hvcCBox(), ispe(64, 64)],
      items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }],
      metaExtra: [box('grpl', group('altr', [1])), box('grpl', group('altr', [1]))],
    });
    expect(whyNot(() => cleanHeif(two))).toBe('two grpl boxes');
    const short = (n: number, k: number) =>
      makeHeif({
        primary: 1,
        properties: [hvcCBox(), ispe(64, 64)],
        items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }],
        metaExtra: [
          box(
            'grpl',
            fullBox('altr', 0, 0, be32(100), be32(n), ...Array.from({ length: k }, () => be32(1))),
          ),
        ],
      });
    expect(cleanImage(short(2, 2)).ok).toBe(true);
    expect(whyNot(() => cleanHeif(short(3, 2)))).toBe('an entity group');
    expect(
      whyNot(() =>
        cleanHeif(
          makeHeif({
            primary: 1,
            properties: [hvcCBox(), ispe(64, 64)],
            items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2] }],
            metaExtra: [box('grpl', fullBox('altr', 0, 0, be32(100)))],
          }),
        ),
      ),
    ).toBe('an entity group');
  });

  it('the verifier refuses a cleaned file that carries a grpl', () => {
    const out = kept(grouped([group('altr', [1, 2])]));
    const meta = indexOf(out, latin1('meta')) - 4;
    const metaEnd = meta + u32be(out, meta);
    const grpl = box('grpl', group('altr', [1]));
    // The group at the end of `meta`, `meta` grown, and `mdat`'s extent moved by as much.
    const c = concat([out.subarray(0, metaEnd), grpl, out.subarray(metaEnd)]);
    c.set(be32(u32be(out, meta) + grpl.length), meta);
    const iloc = indexOf(c, latin1('iloc')) + 4;
    c.set(be32(u32be(c, iloc + 16) + grpl.length), iloc + 16);
    expect(verifyHeif(c)).toBe('meta boxes');
  });
});

describe('cleanHeif: an essential property of a kind it does not keep', () => {
  const kinds: Record<string, Uint8Array> = {
    'a kind no decoder knows': box('zzzz', Uint8Array.of(1, 2, 3, 4)),
    'a layer selection': box('lsel', be16(1)),
    'a relative location': fullBox('rloc', 0, 0, be32(1), be32(1)),
    'a user description': fullBox('udes', 0, 0, latin1('en\0t\0d\0k\0')),
    'an auxiliary type': fullBox('auxC', 0, 0, latin1('urn:mpeg:hevc:2015:auxid:1\0')),
  };
  /** A single picture, or a grid's tile or the grid, with `p` associated as `essential` says. */
  const withProp = (p: Uint8Array, essential: boolean, on: 'picture' | 'tile' | 'grid') => {
    const flag = (k: number) => (essential ? (`!${k}` as const) : k);
    if (on === 'picture') {
      return makeHeif({
        primary: 1,
        properties: [hvcCBox(), ispe(64, 64), p],
        items: [{ id: 1, type: 'hvc1', data: picture(1), props: ['!1', 2, flag(3)] }],
      });
    }
    return makeHeif({
      primary: 1,
      properties: [hvcCBox(), ispe(64, 64), ispe(128, 64), p],
      items: [
        {
          id: 1,
          type: 'grid',
          data: gridDescriptor(1, 2, 128, 64),
          inIdat: true,
          props: on === 'grid' ? [3, flag(4)] : [3],
        },
        ...[2, 3].map((id) => ({
          id,
          type: 'hvc1',
          data: picture(id),
          props: (on === 'tile' && id === 3 ? ['!1', 2, flag(4)] : ['!1', 2]) as (
            | number
            | `!${number}`
          )[],
        })),
      ],
      refs: [{ type: 'dimg', from: 1, to: [2, 3] }],
    });
  };

  it('refuses one on the picture, the grid or a tile: ImageIO and libheif refuse what they cannot apply', () => {
    for (const [name, p] of Object.entries(kinds)) {
      for (const on of ['picture', 'tile', 'grid'] as const) {
        expect({ name, on, got: whyNot(() => cleanHeif(withProp(p, true, on))) }).toEqual({
          name,
          on,
          got: 'an essential property we do not keep',
        });
        // Not essential, it is dropped: the same file as without it.
        const r = cleanImage(withProp(p, false, on));
        expect({ name, on, ok: r.ok }).toEqual({ name, on, ok: true });
        if (r.ok) expect(indexOf(r.bytes, p.subarray(4, 8))).toBe(-1);
      }
    }
    expect(
      cleanImage(withProp(kinds['a kind no decoder knows'] as Uint8Array, true, 'picture')),
    ).toMatchObject({
      why: 'unsupported',
      detail: 'heif.essentialPropertyWeDoNotKeep',
    });
  });

  it('refuses a scaling, essential or not: libheif applies one either way', () => {
    const iscl = fullBox('iscl', 0, 0, be16(1), be16(2), be16(1), be16(2));
    for (const on of ['picture', 'tile', 'grid'] as const) {
      expect(whyNot(() => cleanHeif(withProp(iscl, false, on)))).toBe('a scaling');
      expect(whyNot(() => cleanHeif(withProp(iscl, true, on)))).toBe(
        'an essential property we do not keep',
      );
    }
    expect(cleanImage(withProp(iscl, false, 'picture'))).toMatchObject({
      why: 'unsupported',
      detail: 'heif.scaling',
    });
  });

  it('the verifier refuses a cleaned file holding a property of a kind it never writes, essential or not', () => {
    const kept = cleanImage(single([pixi()]));
    if (!kept.ok) throw new Error(kept.why);
    const at = indexOf(kept.bytes, latin1('pixi'));
    expect(verifyHeif(replaceAt(kept.bytes, at, latin1('zzzz')))).toBe(
      'a property a cleaned file never holds',
    );
    expect(verifyHeif(replaceAt(kept.bytes, at, latin1('iscl')))).toBe(
      'a property a cleaned file never holds',
    );
  });
});

describe('cleanHeif: the zero bytes HeifWriter ends a slice in', () => {
  // Android's Jetpack HeifWriter ends most tile slices in 1 to 15 zero bytes.
  const IDR = 19 << 1;
  const body = randomBytes(40, 11).map((v) => v | 0x81);
  const sliceOf = (zeros: number, head = body) =>
    concat([Uint8Array.of(IDR, 1), head, new Uint8Array(zeros)]);
  const file = (data: Uint8Array) =>
    makeHeif({
      primary: 1,
      properties: [hvcCBox(), ispe(64, 64)],
      items: [{ id: 1, type: 'hvc1', data, props: ['!1', 2] }],
    });

  it('leaves out up to the cap, the cleaned file the one without them, holding none', () => {
    const plain = cleanImage(file(units([sliceOf(0)])));
    if (!plain.ok) throw new Error(plain.why);
    expect(MAX_TRAILING_ZEROS).toBe(32);
    for (const zeros of [1, 3, 15, MAX_TRAILING_ZEROS]) {
      expect(cleanImage(file(units([sliceOf(zeros)]))), `${zeros}`).toEqual(plain);
    }
    // Two slices of one picture, each with its own run (across extents: the next describe).
    const second = concat([Uint8Array.of(IDR, 1), body.map((v) => v & 0x7f), new Uint8Array(7)]);
    const two = cleanImage(file(units([sliceOf(0), second.subarray(0, second.length - 7)])));
    const zeros = units([sliceOf(9), second]);
    expect(cleanImage(file(zeros))).toEqual(two);
    expect(verifyHeif((two as { bytes: Uint8Array }).bytes)).toBeNull();
  });

  it('refuses a run past the cap, and a slice that would be left its header and one zero', () => {
    expect(whyNot(() => cleanHeif(file(units([sliceOf(MAX_TRAILING_ZEROS + 1)]))))).toBe(
      'a unit that ends in zero',
    );
    expect(cleanImage(file(units([sliceOf(MAX_TRAILING_ZEROS + 1)])))).toEqual({
      ok: false,
      why: 'malformed',
      detail: 'heif.unitThatEndsInZero',
    });
    // A later slice of nothing but zeros past its header: kept to three bytes, so refused.
    const empty = Uint8Array.of(IDR, 1, 0, 0, 0, 0);
    expect(cleanImage(file(units([sliceOf(0), empty])))).toEqual({
      ok: false,
      why: 'malformed',
      detail: 'heif.unitThatEndsInZero',
    });
  });

  it('the verifier still refuses a cleaned slice that ends in zero', () => {
    const kept = cleanImage(file(units([sliceOf(4)])));
    if (!kept.ok) throw new Error(kept.why);
    const at = indexOf(kept.bytes, concat([Uint8Array.of(IDR, 1), body]));
    const len = u32be(kept.bytes, at - 4);
    const b = Uint8Array.from(kept.bytes);
    b[at + len - 1] = 0;
    expect(verifyHeif(b)).toBe('a unit that ends in zero');
  });
});

describe('cleanHeif: a picture stored in several extents, read where it lies', () => {
  const AUD = nal(35, Uint8Array.of(0x50));
  /** Picture data: two slices around an access unit delimiter, the second's body as given. */
  const data = (body: number[]) =>
    units([
      slice(Uint8Array.of(0x81, 0x11, 0, 0, 3, 1, 0x22, 0, 0, 3)),
      AUD,
      // Not the maker's `slice`, which mends a final zero.
      nal(19, Uint8Array.of(0x01, ...body)),
    ]);
  const BODIES: Record<string, number[]> = {
    kept: [0x11, 0, 0, 3, 0, 0x22, 0, 0, 3, 3, 0x33, 0, 0, 3],
    'an escape before 4': [0x11, 0x22, 0, 0, 3, 4, 0x33],
    '00 00 02': [0x11, 0, 0, 2, 0x33, 0x44],
    '00 00 00': [0, 0, 0, 0x11],
    'a final zero': [0x11, 0x22, 0],
    'an escape before 4 and a final zero': [0, 0, 3, 4, 0],
  };
  const file = (d: Uint8Array, cuts?: number[]) =>
    makeHeif({
      primary: 1,
      properties: [hvcCBox(), ispe(64, 64)],
      items: [{ id: 1, type: 'hvc1', data: d, props: ['!1', 2], ...(cuts ? { cuts } : {}) }],
    });
  const outcome = (b: Uint8Array) => {
    const r = cleanImage(b);
    return r.ok ? { bytes: Array.from(r.bytes) } : { why: whyNot(() => cleanHeif(b)) };
  };
  /** The same answer as the item in one extent, the cleaned file's bytes but for `iloc`'s offset. */
  const same = (d: Uint8Array, cuts: number[]) => {
    const one = outcome(file(d));
    const split = outcome(file(d, cuts));
    // The input's `iloc` is longer by the cuts, so the cleaned file is the same bytes exactly.
    expect({ cuts, split }).toEqual({ cuts, split: one });
  };

  it('cleans to the same bytes, or refuses for the same reason, cut at every point', () => {
    for (const [name, body] of Object.entries(BODIES)) {
      const d = data(body);
      const one = outcome(file(d));
      expect({ name, kept: 'bytes' in one }).toEqual({
        name,
        kept: name === 'kept' || name === 'a final zero',
      });
      for (let c = 1; c < d.length; c++) same(d, [c]);
    }
  });

  it('cleans to the same bytes, or refuses for the same reason, cut anywhere into up to eight', () => {
    const names = Object.keys(BODIES);
    fc.assert(
      fc.property(
        fc.constantFrom(...names),
        fc.uniqueArray(fc.nat(), { minLength: 1, maxLength: 7 }),
        (name, raw) => {
          const d = data(BODIES[name] as number[]);
          const cuts = [...new Set(raw.map((x) => 1 + (x % (d.length - 1))))].sort((x, y) => x - y);
          same(d, cuts);
        },
      ),
      { numRuns: 400 },
    );
  });

  it('holds no copy of a picture in several extents: its peak is a one-extent file’s', () => {
    const d = units([slice(randomBytes(64 * 1024, 3).map((v) => v | 1))]);
    const peak = (cuts?: number[]) => {
      const input = file(d, cuts);
      const r = cleanHeif(input);
      return account.peak - input.length - r.bytes.length;
    };
    expect(peak([1000, 30_000, 60_000])).toBe(peak());
  });
});

describe('cleanHeif: square pixels only', () => {
  const pasp = (h: number, v: number) => box('pasp', be32(h), be32(v));

  it('keeps a pasp of 1:1, or of n:n, and refuses any other ratio, on the picture or a tile', () => {
    expect(cleanImage(single([pasp(1, 1)])).ok).toBe(true);
    expect(cleanImage(single([pasp(7, 7)])).ok).toBe(true);
    for (const [h, v] of [
      [1, 2],
      [2, 1],
      [4, 3],
      [1, 64],
      [64, 1],
      [1, 4000],
      [0, 0],
    ] as const) {
      expect({ h, v, got: whyNot(() => cleanHeif(single([pasp(h, v)]))) }).toEqual({
        h,
        v,
        got: 'pixels that are not square',
      });
    }
    expect(cleanImage(single([pasp(1, 2)]))).toMatchObject({
      why: 'unsupported',
      detail: 'heif.pixelsThatAreNotSquare',
    });
    const spec = phoneSpec();
    spec.properties.push(pasp(1, 2));
    for (const it of spec.items) if (it.id >= 2 && it.id <= 5) it.props = ['!1', 2, 13];
    expect(whyNot(() => cleanHeif(makeHeif(spec)))).toBe('pixels that are not square');
  });

  it('the verifier refuses a cleaned file whose pasp is not 1:1', () => {
    const kept = cleanImage(single([pasp(1, 1)]));
    if (!kept.ok) throw new Error(kept.why);
    const at = indexOf(kept.bytes, latin1('pasp')) + 4;
    expect(verifyHeif(kept.bytes)).toBeNull();
    expect(verifyHeif(replaceAt(kept.bytes, at, concat([be32(1), be32(2)])))).toBe(
      'pixels that are not square',
    );
  });
});

describe('cleanHeif: a near miss of a known type is refused, wherever it stands', () => {
  const near = 'a near-miss box or item type';
  const base = singleSpec();
  const items = base.items;
  const withItems = (extra: HeifItem[], refs = base.refs) =>
    makeHeif({ ...base, items: [...items, ...extra], refs });

  it('an item type: exif, EXIF, MIME, HVC1, Grid, TMAP', () => {
    for (const type of ['exif', 'EXIF', 'eXIF', 'MIME', 'Mime', 'HVC1', 'Grid', 'TMAP', 'Iden']) {
      expect(whyNot(() => cleanHeif(withItems([{ id: 3, type, data: new Uint8Array(4) }])))).toBe(
        near,
      );
    }
    expect(cleanImage(withItems([{ id: 3, type: 'exif', data: new Uint8Array(4) }]))).toMatchObject(
      {
        ok: false,
        why: 'malformed',
        detail: 'heif.nearMissBoxOrItemType',
      },
    );
    // Types of no known one's letters are dropped as before.
    for (const type of ['hvc2', 'abcd', 'uri ']) {
      expect(
        whyNot(() => cleanHeif(withItems([{ id: 3, type, data: new Uint8Array(4) }]))),
      ).toBeNull();
    }
  });

  it('a reference type, a property type, a colr type, a box in meta, at the top level', () => {
    for (const type of ['CDSC', 'Dimg', 'THMB', 'auxL', 'PREM']) {
      expect(
        whyNot(() => cleanHeif(makeHeif({ ...base, refs: [{ type, from: 2, to: [1] }] }))),
      ).toBe(near);
    }
    for (const prop of [
      box('Irot', Uint8Array.of(1)),
      box('COLR', concat([latin1('nclx'), new Uint8Array(7)])),
    ]) {
      const spec = { ...base, properties: [...base.properties, prop] };
      // Associated with nothing, or with the dropped Exif item: refused all the same.
      expect(whyNot(() => cleanHeif(makeHeif(spec)))).toBe(near);
    }
    for (const sub of ['NCLX', 'Prof', 'ricc', 'nclX']) {
      const prop = box('colr', concat([latin1(sub), new Uint8Array(7)]));
      expect(
        whyNot(() => cleanHeif(makeHeif({ ...base, properties: [...base.properties, prop] }))),
      ).toBe(near);
    }
    expect(
      whyNot(() => cleanHeif(makeHeif({ ...base, metaExtra: [box('IREF', new Uint8Array(4))] }))),
    ).toBe(near);
    expect(
      whyNot(() => cleanHeif(makeHeif({ ...base, after: [box('Meta', new Uint8Array(4))] }))),
    ).toBe(near);
    expect(
      whyNot(() => cleanHeif(makeHeif({ ...base, after: [box('MDAT', new Uint8Array(4))] }))),
    ).toBe(near);
    // Boxes of no known type's letters: as before.
    expect(
      whyNot(() => cleanHeif(makeHeif({ ...base, after: [box('mpvd', new Uint8Array(4))] }))),
    ).toBeNull();
  });

  it('an XMP item’s content type in another case, with white space or with parameters', () => {
    const xmp = (contentType: string): HeifItem => ({
      id: 3,
      type: 'mime',
      name: `XMP\0${contentType}`,
      data: latin1(plantedXmp(TOKEN)),
    });
    const refs = [...(base.refs ?? []), { type: 'cdsc', from: 3, to: [1] }];
    for (const t of [
      'Application/RDF+XML',
      'application/rdf+xml; charset=utf-8',
      ' application/rdf+xml',
      'application/rdf+xml ',
      'APPLICATION/RDF+XML;x=1',
    ]) {
      expect(whyNot(() => cleanHeif(withItems([xmp(t)], refs)))).toBe(near);
    }
    for (const t of ['application/rdf+xml', 'text/plain', 'application/rdf+xmlx', '']) {
      expect(whyNot(() => cleanHeif(withItems([xmp(t)], refs)))).toBeNull();
    }
    // A name with no NUL before the box ends, or a type that runs to it: read as far as it goes.
    expect(
      whyNot(() => cleanHeif(withItems([{ id: 3, type: 'mime', data: new Uint8Array(4) }], refs))),
    ).toBeNull();
    const t = 'application/rdf+xml';
    const file = withItems([xmp(t)], refs);
    const at = indexOf(file, latin1(`XMP\0${t}\0`));
    // The type's NUL taken away: it runs to the box's end, and reads as written.
    const runs = Uint8Array.from(file);
    runs[at + 4 + t.length] = 0x20;
    expect(whyNot(() => cleanHeif(runs))).toBe(near);
    // No NUL at all after the name: no type.
    const none = Uint8Array.from(runs);
    none[at + 3] = 0x20;
    expect(whyNot(() => cleanHeif(none))).toBeNull();
    // A type past 256 bytes is no type the cleaner compares.
    const long = `${t};${'x'.repeat(300)}`;
    expect(whyNot(() => cleanHeif(withItems([xmp(long)], refs)))).toBeNull();
  });
});

describe('cleanHeif: a reference of a kind the cleaner doesn’t read, to the picture or a tile', () => {
  it('is refused, from any item, with miaf or without', () => {
    const base = singleSpec();
    for (const type of ['prem', 'base', 'font', 'zzzz']) {
      for (const brands of [undefined, ['heic', 'mif1']]) {
        const b = makeHeif({
          ...base,
          brands,
          refs: [...(base.refs ?? []), { type, from: 2, to: [1] }],
        });
        expect(whyNot(() => cleanHeif(b))).toBe('a reference of another kind to the picture');
      }
    }
    expect(detailOf('a reference of another kind to the picture')).toBe(
      'heif.referenceOfAnotherKindToThePicture',
    );
    // To an item the cleaner drops: no matter.
    const dropped = makeHeif({
      ...base,
      items: [...base.items, { id: 3, type: 'mime', data: new Uint8Array(4) }],
      refs: [...(base.refs ?? []), { type: 'prem', from: 2, to: [3] }],
    });
    expect(whyNot(() => cleanHeif(dropped))).toBeNull();
  });
});
