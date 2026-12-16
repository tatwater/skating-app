/**
 * **The XMP scan** (`xmp.ts`): a packet is let through only when it can't turn the picture, read a
 * byte at a time however it is cut.
 */

import { describe, expect, it } from 'vitest';
import { be32, concat, latin1 } from './bytes';
import { ExtendedXmp, MAX_EXTENDED_XMP_SEGMENTS, XmpScan } from './xmp';

const NS = 'xmlns:tiff="http://ns.adobe.com/tiff/1.0/"';
const desc = (inner: string) =>
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ${NS}${inner}</rdf:Description></rdf:RDF></x:xmpmeta>`;
const attr = (v: string) => desc(` tiff:Orientation="${v}">`);
const element = (v: string) => desc(`><tiff:Orientation>${v}</tiff:Orientation>`);

/** Whether these packets, each fed whole, could turn the picture. */
function unsure(...packets: (string | Uint8Array)[]): boolean {
  const scan = new XmpScan();
  for (const p of packets) scan.packet(typeof p === 'string' ? utf8(p) : p);
  return scan.unsure();
}

function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

/** UTF-16 or UTF-32 in either byte order, with a byte-order mark or not. */
function wide(s: string, width: 2 | 4, le: boolean, bom: boolean): Uint8Array {
  const chars = [...(bom ? '﻿' : ''), ...s].map((c) => c.codePointAt(0) as number);
  const out = new Uint8Array(chars.length * width);
  chars.forEach((c, i) => {
    for (let k = 0; k < width; k++) {
      const shift = 8 * (le ? k : width - 1 - k);
      out[i * width + k] = (c >>> shift) & 0xff;
    }
  });
  return out;
}

describe('the XMP scan', () => {
  it('lets through a packet that never names Orientation, and the two upright forms exactly', () => {
    expect(unsure()).toBe(false);
    expect(unsure(desc('>'), '', 'tiff:Orient', 'ation')).toBe(false);
    expect(unsure(attr('1'))).toBe(false);
    expect(unsure(element('1'))).toBe(false);
    expect(unsure(attr('1') + element('1') + attr('1'), element('1'))).toBe(false);
    // A comment or CDATA is no markup declaration.
    expect(unsure(`<!-- a note --><![CDATA[x]]>${attr('1')}`)).toBe(false);
  });

  it('flags every other spelling, whether ImageIO turns by it or not', () => {
    for (const v of ['6', '8', '0', '9', '+6', '06', ' 1', '1 ', '&#54;', '&#49;', 'one', '']) {
      expect(unsure(attr(v))).toBe(true);
      expect(unsure(element(v))).toBe(true);
    }
    for (const inner of [
      ` xmlns:t="http://ns.adobe.com/tiff/1.0/" t:Orientation="1">`,
      ` tiff:Orientation='1'>`,
      ` tiff:Orientation = "1">`,
      ` exif:Orientation="1">`,
      `><tiff:Orientation><![CDATA[1]]></tiff:Orientation>`,
      `><tiff:Orientation><rdf:Seq><rdf:li>1</rdf:li></rdf:Seq></tiff:Orientation>`,
      `><tiff:Orientation rdf:parseType="Resource"><rdf:value>1</rdf:value></tiff:Orientation>`,
      `><tiff:Orientation>1</tiff:Orientation>1</tiff:Orientation>`,
      `><!-- tiff:Orientation="1" --><t:Orientation>6</t:Orientation>`,
      ` tiff:Orientation="1" Orientation>`,
    ]) {
      expect(unsure(desc(inner))).toBe(true);
    }
    // One packet upright and another not.
    expect(unsure(attr('1'), attr('6'))).toBe(true);
  });

  it('flags the name in UTF-16 or UTF-32, either byte order, with a mark or not', () => {
    for (const width of [2, 4] as const) {
      for (const le of [true, false]) {
        for (const bom of [true, false]) {
          expect(unsure(wide(attr('1'), width, le, bom))).toBe(true);
          expect(unsure(wide(desc('>'), width, le, bom))).toBe(false);
        }
      }
    }
  });

  it('flags a markup declaration, through which an entity could spell the name', () => {
    for (const d of [
      '<!DOCTYPE x>',
      '<!ENTITY o "x">',
      '<!ATTLIST a b CDATA "6">',
      '<!doctype x>',
      '<!x',
    ]) {
      expect(unsure(d + desc('>'))).toBe(true);
    }
    expect(unsure('<!')).toBe(false);
    expect(unsure('<', '!D')).toBe(false);
  });

  it('flags a markup declaration in UTF-16 or UTF-32, either byte order, but no comment or CDATA', () => {
    // ImageIO reads a UTF-16 packet (a JPEG's little-endian one without a mark, a WebP's in every
    // form) and expands its internal entities: probed, the name spelled through one turned it.
    const declared = `<!DOCTYPE x [<!ENTITY o "Orientation">]>${desc('>')}`;
    for (const width of [2, 4] as const) {
      for (const le of [true, false]) {
        for (const bom of [true, false]) {
          const at = `${width} ${le ? 'le' : 'be'} ${bom}`;
          expect(unsure(wide(declared, width, le, bom)), at).toBe(true);
          expect(unsure(wide(`<!x${desc('>')}`, width, le, bom)), at).toBe(true);
          expect(unsure(wide(`<!-- a note --><![CDATA[x]]>${desc('>')}`, width, le, bom)), at).toBe(
            false,
          );
          expect(unsure(wide('<!', width, le, bom)), at).toBe(false);
          // Cut anywhere, the same answer.
          const b = wide(`<!D${desc('>')}`, width, le, bom);
          for (let cut = 0; cut <= 12; cut++) {
            const scan = new XmpScan();
            scan.begin();
            scan.feed(b.subarray(0, cut));
            scan.feed(b.subarray(cut));
            expect(scan.unsure(), `${at} ${cut}`).toBe(true);
          }
        }
      }
    }
    // The NULs must stand between: `<` and `!` apart by other bytes are no declaration.
    expect(unsure(Uint8Array.from([0x3c, 0x01, 0x21, 0x00, 0x44]))).toBe(false);
    expect(unsure(Uint8Array.from([0x3c, 0x00, 0x21, 0x01, 0x44]))).toBe(false);
    expect(unsure(Uint8Array.from([0x3c, 0, 0, 0, 0x21, 0, 0, 1, 0x44]))).toBe(false);
    expect(unsure(Uint8Array.from([0x3c, 0, 1, 0, 0x21, 0, 0, 0, 0x44]))).toBe(false);
    expect(unsure(Uint8Array.from([0x3c, 0, 0, 0, 0x21, 0, 0, 0, 0x44]))).toBe(true);
  });

  it('reads a packet the same however it is cut, and matches nothing across two packets', () => {
    const cases = [attr('1'), element('1'), attr('6'), element('6'), `<!DOCTYPE>${desc('>')}`];
    for (const text of cases) {
      const whole = unsure(text);
      const b = utf8(text);
      for (let cut = 0; cut <= b.length; cut++) {
        const scan = new XmpScan();
        scan.begin();
        scan.feed(b.subarray(0, cut));
        scan.feed(b.subarray(cut));
        expect(scan.unsure()).toBe(whole);
      }
    }
    // A form begun in one packet and ended in the next is no form.
    expect(unsure('tiff:Orientation="', '1"')).toBe(true);
    expect(unsure('<tiff:Orientation>1</tiff:', 'Orientation>')).toBe(true);
  });

  it('flags a packet that failed', () => {
    const scan = new XmpScan();
    scan.packet(utf8(attr('1')));
    expect(scan.unsure()).toBe(false);
    scan.fail();
    expect(scan.unsure()).toBe(true);
  });
});

describe('the XMP scan, for a resolution', () => {
  const shape = (...packets: string[]) => {
    const scan = new XmpScan();
    for (const t of packets) scan.packet(utf8(t));
    return scan.shape();
  };

  it('reads a value at the very start of a packet, and one the scan sees cut anywhere', () => {
    expect(shape('XResolution="72/1"')).toBe('unsure');
    expect(shape('72/1</tiff:XResolution>')).toBe('unsure');
    const text = 'tiff:XResolution="72/1" <tiff:YResolution>144/2</tiff:YResolution>';
    const b = utf8(text);
    for (let cut = 0; cut <= b.length; cut++) {
      const scan = new XmpScan();
      scan.begin();
      scan.feed(b.subarray(0, cut));
      scan.feed(b.subarray(cut));
      expect(scan.shape()).toBe('square');
    }
  });

  it('reads no value longer than ten digits a side, and no form split across packets', () => {
    expect(
      shape('tiff:XResolution="1234567890/1234567890" tiff:YResolution="1234567890/1234567890"'),
    ).toBe('square');
    expect(shape(`tiff:XResolution="${'1'.repeat(30)}"`)).toBe('unsure');
    expect(shape('tiff:XResolution="', '72/1"')).toBe('unsure');
    expect(shape('<tiff:XResolution>72/1</tiff:', 'XResolution>')).toBe('unsure');
  });

  it('reads an element only by its exact closing tag, and counts each packet’s axes apart', () => {
    const element = (axis: string, close: string) =>
      `<tiff:${axis}Resolution>72${close}tiff:${axis}Resolution>`;
    expect(shape(element('X', '</') + element('Y', '</'))).toBe('square');
    // A closing tag with no `<`, or neither `<` nor `/`, is no form the scan reads.
    expect(shape(element('X', '/') + element('Y', '/'))).toBe('unsure');
    expect(shape(element('X', '') + element('Y', ''))).toBe('unsure');
    // Two packets, each naming one axis: square across the file, one-sided in each.
    expect(shape('tiff:XResolution="72/1"', 'tiff:YResolution="72/1"')).toBe('unsure');
    expect(shape('tiff:XResolution="72/1" tiff:YResolution="72/1"', '')).toBe('square');
  });

  it('reads a name at a packet’s first byte as after no letter, whatever an earlier packet left in the ring', () => {
    // The byte before the packet is no byte of it: a letter an earlier packet left at the ring's
    // last place must not make `XResolution` read as part of a longer name.
    const scan = new XmpScan();
    scan.packet(latin1(`${'a'.repeat(127)}b`));
    scan.packet(latin1('XResolution="72/1" YResolution="72/1"'));
    expect(scan.shape()).toBe('square');
  });

  it('is unsure of a packet that names either axis wide, in UTF-16 or UTF-32 of either order', () => {
    for (const name of ['XResolution', 'YResolution']) {
      for (const width of [2, 4]) {
        for (const pad of ['before', 'after']) {
          const scan = new XmpScan();
          const bytes = [...name].flatMap((c) => {
            const zeros = Array<number>(width - 1).fill(0);
            return pad === 'before' ? [...zeros, c.charCodeAt(0)] : [c.charCodeAt(0), ...zeros];
          });
          scan.packet(Uint8Array.from(bytes));
          expect(scan.shape(), `${name} ${width} ${pad}`).toBe('unsure');
          // An unproven resolution, not an orientation.
          expect(scan.unsure()).toBe(false);
        }
      }
    }
  });

  it('is unsure of a packet that failed, and of one with a markup declaration', () => {
    const scan = new XmpScan();
    scan.packet(utf8('tiff:XResolution="72/1" tiff:YResolution="72/1"'));
    expect(scan.shape()).toBe('square');
    scan.fail();
    expect(scan.shape()).toBe('unsure');
    expect(shape('<!DOCTYPE x>')).toBe('unsure');
    expect(shape('nothing named')).toBe('none');
    const scan2 = new XmpScan();
    scan2.packet(wide('<!DOCTYPE x>', 2, true, false));
    expect(scan2.shape()).toBe('unsure');
  });
});

describe('ExtendedXMP', () => {
  const GUID = latin1('A'.repeat(32));
  const segment = (data: string, offset: number, total: number, guid = GUID) =>
    concat([guid, be32(total), be32(offset), latin1(data)]);
  /** The packet cut at `cuts`, each piece a segment, in file order unless `order` says otherwise. */
  function joined(text: string, cuts: number[], order?: number[], end = true): boolean {
    const bounds = [0, ...cuts, text.length];
    const parts = bounds
      .slice(1)
      .map((to, k) => segment(text.slice(bounds[k], to), bounds[k] as number, text.length));
    const scan = new XmpScan();
    const ext = new ExtendedXmp(scan);
    for (const k of order ?? parts.map((_, k) => k)) ext.push(parts[k] as Uint8Array);
    if (end) ext.end();
    return scan.unsure();
  }

  it('reads segments an honest writer writes as one packet, a name split between them included', () => {
    const six = attr('6');
    const one = attr('1');
    const at = six.indexOf('Orient') + 6;
    expect(joined(six, [at])).toBe(true);
    expect(joined(one, [at, at + 3])).toBe(false);
    expect(joined(desc('>'), [10, 20])).toBe(false);
    for (let cut = 1; cut < one.length; cut += 7) expect(joined(one, [cut])).toBe(false);
  });

  it('joins segments by their offsets, in whatever order they come', () => {
    const six = attr('6');
    const one = attr('1');
    const at = six.indexOf('Orient') + 6;
    expect(joined(six, [at], [1, 0])).toBe(true);
    expect(joined(one, [at], [1, 0])).toBe(false);
    expect(joined(one, [10, at, at + 3], [2, 0, 3, 1])).toBe(false);
    // An empty piece where the packet ends, before the one that ends it, is no fault.
    const text = desc('>');
    const scan = new XmpScan();
    const ext = new ExtendedXmp(scan);
    ext.push(segment('', 10, text.length));
    ext.push(segment(text.slice(10), 10, text.length));
    ext.push(segment(text.slice(0, 10), 0, text.length));
    ext.end();
    expect(scan.unsure()).toBe(false);
    // The same, the piece that holds data first: the empty one still sorts before it.
    const later = new XmpScan();
    const after = new ExtendedXmp(later);
    after.push(segment(text.slice(10), 10, text.length));
    after.push(segment('', 10, text.length));
    after.push(segment(text.slice(0, 10), 0, text.length));
    after.end();
    expect(later.unsure()).toBe(false);
  });

  it('fails any other layout: a gap, an overlap, another GUID or total, cut short, too many', () => {
    const text = desc('>');
    expect(joined(text, [10], [1])).toBe(true);
    expect(joined(text, [10], [0], true)).toBe(true);
    expect(joined(text, [10], [0, 0, 1])).toBe(true);
    const many = new XmpScan();
    const lots = new ExtendedXmp(many);
    for (let k = 0; k <= MAX_EXTENDED_XMP_SEGMENTS; k++) {
      lots.push(
        segment(k < text.length ? (text[k] as string) : '', Math.min(k, text.length), text.length),
      );
    }
    lots.end();
    expect(many.unsure()).toBe(true);
    const enough = new XmpScan();
    const fewer = new ExtendedXmp(enough);
    for (let k = 0; k < MAX_EXTENDED_XMP_SEGMENTS; k++) {
      fewer.push(
        segment(k < text.length ? (text[k] as string) : '', Math.min(k, text.length), text.length),
      );
    }
    fewer.end();
    expect(enough.unsure()).toBe(false);
    const scan = new XmpScan();
    const ext = new ExtendedXmp(scan);
    ext.push(segment(text.slice(0, 10), 0, text.length));
    ext.push(segment(text.slice(10), 10, text.length, latin1('B'.repeat(32))));
    expect(scan.unsure()).toBe(true);
    for (const second of [
      segment(text.slice(10), 10, text.length + 1),
      segment(text.slice(11), 11, text.length),
      segment(text.slice(9), 9, text.length),
      segment(`${text.slice(10)}x`, 10, text.length),
      latin1('A'.repeat(39)),
    ]) {
      const s = new XmpScan();
      const e = new ExtendedXmp(s);
      e.push(segment(text.slice(0, 10), 0, text.length));
      e.push(second);
      e.push(segment('', text.length, text.length));
      e.end();
      expect(s.unsure()).toBe(true);
    }
    // A gap and an overlap that add up to the total, the pieces' lengths summing right: no layout.
    const gapped = new XmpScan();
    const g = new ExtendedXmp(gapped);
    g.push(segment(text.slice(0, 10), 0, text.length));
    g.push(segment(text.slice(5, 15), 5, text.length));
    g.push(segment(text.slice(20), 20, text.length));
    g.end();
    expect(gapped.unsure()).toBe(true);
    // A segment with no data, at the end, is no fault; none at all is none.
    expect(joined(text, [text.length])).toBe(false);
    const none = new XmpScan();
    new ExtendedXmp(none).end();
    expect(none.unsure()).toBe(false);
  });
});
