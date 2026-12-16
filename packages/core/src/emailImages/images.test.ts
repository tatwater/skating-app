import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { KEPT_IMAGE_TYPES, MAX_IMAGE_BYTES } from '../imageClean';
import type { ReceivedAttachment } from '../supportEmail/attachments';
import {
  IMAGE_NEAR_SHARE,
  MAX_KEPT_IMAGES,
  SUPPORT_IMAGE_CAPS,
  SUPPORT_NOT_KEPT_WORDS,
} from '../supportEmail/images';
import { MAX_ATTACHMENT_FILENAME_LENGTH, MAX_DROPPED_ATTACHMENTS } from '../textCaps';
import {
  attachmentDisposition,
  IMAGE_NOT_KEPT_REASONS,
  INLINE_IMAGE_MIN_BYTES,
  isAttachmentId,
  keptImageName,
  nearMarkOf,
  nearMarksOf,
  notKeptWordsOf,
  sortAttachments,
} from './images';

/** Sorted by the support lane's caps, as filing sorts a support email. */
const sort = (list: readonly ReceivedAttachment[]) => sortAttachments(list, SUPPORT_IMAGE_CAPS);

const ID = '4ef9a417-02e9-4d39-ad75-9611e0fcc33c';
const image = (n: number, over: Partial<ReceivedAttachment> = {}): ReceivedAttachment => ({
  id: `${ID.slice(0, -2)}${String(n).padStart(2, '0')}`,
  filename: `IMG_${n}.jpg`,
  contentType: 'image/jpeg',
  size: 1_000_000,
  contentDisposition: 'attachment',
  ...over,
});

describe('sortAttachments', () => {
  it('makes candidates of the four, by type or by name, and lists the rest as before', () => {
    const out = sort([
      image(1),
      image(2, { contentType: 'application/octet-stream', filename: 'scan.HEIC' }),
      image(3, { contentType: 'IMAGE/PNG; name="a.png"', filename: 'noext' }),
      image(4, { contentType: 'image/webp', filename: null }),
      { id: ID, filename: 'notes.pdf', contentType: 'application/pdf', size: 2_100_000 },
      { id: ID, filename: 'anim.gif', contentType: 'image/gif', size: 900 },
      image(5, { contentDisposition: 'inline', size: 4_000 }),
    ]);
    expect(out.candidates.map((c) => c.filename)).toEqual([
      'IMG_1.jpg',
      'scan.HEIC',
      'noext',
      'attachment',
    ]);
    expect(out.candidates[0]).toEqual({
      attachmentId: `${ID.slice(0, -2)}01`,
      filename: 'IMG_1.jpg',
      contentType: 'image/jpeg',
      size: 1_000_000,
    });
    expect(out.dropped).toEqual([
      { filename: 'notes.pdf', contentType: 'application/pdf', size: 2_100_000 },
      { filename: 'anim.gif', contentType: 'image/gif', size: 900 },
    ]);
  });

  it('keeps five, and lists the sixth, an oversized one and one with no usable id with why', () => {
    const out = sort([
      image(1, { size: MAX_IMAGE_BYTES + 1 }),
      image(2, { id: null }),
      image(3, { id: '../emails' }),
      ...[4, 5, 6, 7, 8].map((n) => image(n)),
      image(9, { size: MAX_IMAGE_BYTES }),
    ]);
    expect(out.candidates.map((c) => c.filename)).toEqual([
      'IMG_4.jpg',
      'IMG_5.jpg',
      'IMG_6.jpg',
      'IMG_7.jpg',
      'IMG_8.jpg',
    ]);
    expect(out.dropped.map((d) => [d.filename, d.why])).toEqual([
      ['IMG_1.jpg', 'tooLarge'],
      ['IMG_2.jpg', 'notFetched'],
      ['IMG_3.jpg', 'notFetched'],
      ['IMG_9.jpg', 'tooMany'],
    ]);
  });

  describe('an inline part (the founder, 2026-12-14: report emails put photos in the body)', () => {
    const inline = (n: number, over: Partial<ReceivedAttachment> = {}) =>
      image(n, { contentDisposition: 'inline', ...over });

    it('is 50 KB', () => {
      expect(INLINE_IMAGE_MIN_BYTES).toBe(50 * 1024);
    });

    it('below 50 KB is neither kept nor listed; from 50 KB it is a candidate', () => {
      const out = sort([
        inline(1, { size: 49 * 1024 }),
        inline(2, { size: INLINE_IMAGE_MIN_BYTES - 1 }),
        inline(3, { size: INLINE_IMAGE_MIN_BYTES }),
        inline(4, { size: 1_000_000, contentDisposition: 'INLINE; filename="IMG_4.jpg"' }),
      ]);
      expect(out.candidates.map((c) => c.filename)).toEqual(['IMG_3.jpg', 'IMG_4.jpg']);
      expect(out.candidates[0]?.size).toBe(INLINE_IMAGE_MIN_BYTES);
      expect(out.dropped).toEqual([]);
    });

    it('with no size, or a size of 0, is kept in: an unknown leans toward keeping', () => {
      const out = sort([
        inline(1, { size: null }),
        inline(2, { size: undefined }),
        inline(3, { size: 0 }),
        inline(4, { size: Number.NaN }),
        inline(5, { size: -5 }),
      ]);
      expect(out.candidates.map((c) => [c.filename, c.size])).toEqual([
        ['IMG_1.jpg', 0],
        ['IMG_2.jpg', 0],
        ['IMG_3.jpg', 0],
        ['IMG_4.jpg', 0],
        ['IMG_5.jpg', 0],
      ]);
    });

    it('from 50 KB that isn’t an image is listed, as an attachment would be', () => {
      const pdf = { id: ID, filename: 'a.pdf', contentType: 'application/pdf', size: 60_000 };
      const out = sort([
        { ...pdf, contentDisposition: 'inline' },
        { ...pdf, filename: 'tiny.pdf', size: 100, contentDisposition: 'inline' },
      ]);
      expect(out.candidates).toEqual([]);
      expect(out.dropped).toEqual([
        { filename: 'a.pdf', contentType: 'application/pdf', size: 60_000 },
      ]);
    });

    it('past the five is listed tooMany, like any image', () => {
      const out = sort([1, 2, 3, 4, 5, 6].map((n) => inline(n)));
      expect(out.candidates.map((c) => c.filename)).toEqual(
        [1, 2, 3, 4, 5].map((n) => `IMG_${n}.jpg`),
      );
      expect(out.dropped).toEqual([
        { filename: 'IMG_6.jpg', contentType: 'image/jpeg', size: 1_000_000, why: 'tooMany' },
      ]);
    });

    it('keeps the email’s own order, a small logo dropped from among the photos', () => {
      const out = sort([
        inline(1, { filename: 'logo.png', contentType: 'image/png', size: 3_000 }),
        image(2),
        inline(3),
        image(4, { size: MAX_IMAGE_BYTES + 1 }),
        inline(5, { size: null }),
        { id: ID, filename: 'notes.pdf', contentType: 'application/pdf', size: 900 },
      ]);
      expect(out.candidates.map((c) => c.filename)).toEqual([
        'IMG_2.jpg',
        'IMG_3.jpg',
        'IMG_5.jpg',
      ]);
      expect(out.dropped.map((d) => [d.filename, d.why])).toEqual([
        ['IMG_4.jpg', 'tooLarge'],
        ['notes.pdf', undefined],
      ]);
    });
  });

  it('reads a missing or odd size as unknown, and cleans names and types', () => {
    const out = sort([
      image(1, { size: null }),
      image(2, { size: Number.NaN }),
      image(3, { filename: 'a‮gpj.exe\r\n.jpg', contentType: 'image/jpeg\u0000' }),
    ]);
    expect(out.candidates.map((c) => c.size)).toEqual([0, 0, 1_000_000]);
    expect(out.candidates[2]?.filename).toBe('agpj.exe .jpg');
    expect(out.candidates[2]?.contentType).toBe('image/jpeg');
  });

  it('describes ten in all: each candidate holds a slot the listing leaves it', () => {
    const pdfs = Array.from({ length: 12 }, (_, n) => ({
      id: ID,
      filename: `f${n}.pdf`,
      contentType: 'application/pdf',
      size: 1,
    }));
    const out = sort([...pdfs.slice(0, 3), image(1), image(2), ...pdfs.slice(3)]);
    expect(out.candidates).toHaveLength(2);
    expect(out.dropped.map((d) => d.filename)).toEqual(
      ['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'].map((f) => `${f}.pdf`),
    );
  });

  it('lists at most ten, and never throws on a stranger’s listing', () => {
    const many = Array.from({ length: 30 }, (_, n) => ({
      filename: `f${n}.txt`,
      contentType: 'text/plain',
      size: 1,
    }));
    expect(sort(many).dropped).toHaveLength(MAX_DROPPED_ATTACHMENTS);
    expect(sort(null as unknown as ReceivedAttachment[])).toEqual({
      candidates: [],
      dropped: [],
    });
    expect(sort([null, 3, 'x'] as unknown as ReceivedAttachment[]).dropped).toHaveLength(0);
  });

  it('holds its bounds for any listing', () => {
    const field = fc.oneof(fc.string(), fc.constant(null), fc.constant(undefined));
    const item = fc.record(
      {
        id: fc.oneof(field, fc.constantFrom(ID, 'abc_DEF-1')),
        filename: fc.oneof(field, fc.constantFrom('a.jpg', 'b.PNG', 'c.heif', 'd.webp')),
        contentType: fc.oneof(field, fc.constantFrom('image/jpeg', 'image/heic', 'text/html')),
        size: fc.oneof(fc.double(), fc.integer(), fc.constant(null)),
        contentDisposition: fc.oneof(field, fc.constantFrom('inline', 'attachment')),
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(fc.array(item, { maxLength: 40 }), (list) => {
        const out = sort(list as ReceivedAttachment[]);
        expect(out.candidates.length).toBeLessThanOrEqual(MAX_KEPT_IMAGES);
        expect(out.dropped.length + out.candidates.length).toBeLessThanOrEqual(
          MAX_DROPPED_ATTACHMENTS,
        );
        for (const c of out.candidates) {
          expect(isAttachmentId(c.attachmentId)).toBe(true);
          expect(c.size).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
          expect(c.size).toBeGreaterThanOrEqual(0);
        }
        for (const d of out.dropped) {
          if (d.why !== undefined) expect(IMAGE_NOT_KEPT_REASONS).toContain(d.why);
        }
      }),
    );
  });
});

describe('sortAttachments, by a lane’s own caps', () => {
  it('keeps as many as the lane says, and lists the rest past them, whatever support keeps', () => {
    const two = sortAttachments(
      [1, 2, 3].map((n) => image(n)),
      { perMessage: 2, listed: 10 },
    );
    expect(two.candidates.map((c) => c.filename)).toEqual(['IMG_1.jpg', 'IMG_2.jpg']);
    expect(two.dropped.map((d) => [d.filename, d.why])).toEqual([['IMG_3.jpg', 'tooMany']]);
    // None at all: every image is listed past the lane's cap, still in the email's order.
    const none = sortAttachments([image(1), image(2)], { perMessage: 0, listed: 10 });
    expect(none.candidates).toEqual([]);
    expect(none.dropped.map((d) => d.why)).toEqual(['tooMany', 'tooMany']);
  });

  it('describes as many as the lane lists, candidates holding their slots, never support’s ten', () => {
    const pdf = (n: number) => ({ id: ID, filename: `${n}.pdf`, contentType: 'application/pdf' });
    const list = [image(1), image(2), ...[1, 2, 3, 4, 5].map(pdf)];
    const four = sortAttachments(list, { perMessage: 2, listed: 4 });
    expect(four.candidates).toHaveLength(2);
    expect(four.dropped.map((d) => d.filename)).toEqual(['1.pdf', '2.pdf']);
    // More candidates than slots: nothing listed, never a negative count.
    const tight = sortAttachments(list, { perMessage: 2, listed: 1 });
    expect(tight.candidates).toHaveLength(2);
    expect(tight.dropped).toEqual([]);
    // A lane that lists more than support's ten lists them all.
    const twelve = sortAttachments(
      Array.from({ length: 12 }, (_, n) => pdf(n)),
      { perMessage: 2, listed: 12 },
    );
    expect(twelve.dropped).toHaveLength(12);
    expect(SUPPORT_IMAGE_CAPS.listed).toBe(MAX_DROPPED_ATTACHMENTS);
  });
});

describe('isAttachmentId', () => {
  it('takes a UUID and refuses anything that could change a path', () => {
    expect(isAttachmentId(ID)).toBe(true);
    for (const bad of ['', '-a', 'a/b', 'a?b', 'a b', '..', 'x'.repeat(129), 7, null]) {
      expect(isAttachmentId(bad)).toBe(false);
    }
  });
});

describe('keptImageName', () => {
  it('ends in the extension its bytes are, whatever the name said', () => {
    expect(keptImageName('IMG_0001.HEIC', 'jpeg')).toBe('IMG_0001.jpg');
    expect(keptImageName('page.html', 'png')).toBe('page.png');
    expect(keptImageName('photo', 'webp')).toBe('photo.webp');
    expect(keptImageName('scan.heic', 'heic')).toBe('scan.heic');
    expect(keptImageName('attachment', 'jpeg')).toBe('image.jpg');
    expect(keptImageName('', 'png')).toBe('image.png');
    expect(keptImageName(null, 'png')).toBe('image.png');
    expect(keptImageName('../../etc/passwd.jpg', 'jpeg')).toBe('.._.._etc_passwd.jpg');
  });

  it('removes every control and format character, so nothing can read reversed', () => {
    expect(keptImageName('cat‮gpj.exe', 'jpeg')).toBe('catgpj.jpg');
    expect(keptImageName('a\u0000b​c.png', 'png')).toBe('abc.png');
  });

  it('stays within the cap without splitting a pair, for any name', () => {
    expect(keptImageName(`${'😀'.repeat(150)}.jpg`, 'jpeg').length).toBeLessThanOrEqual(
      MAX_ATTACHMENT_FILENAME_LENGTH,
    );
    fc.assert(
      fc.property(
        fc.string({ unit: 'binary', maxLength: 400 }),
        fc.constantFrom(...KEPT_IMAGE_TYPES),
        (name, type) => {
          const out = keptImageName(name, type);
          expect(out.length).toBeLessThanOrEqual(MAX_ATTACHMENT_FILENAME_LENGTH);
          expect(out).not.toMatch(/[\p{Cc}\p{Cf}\p{Cs}/\\]/u);
          expect(
            out.endsWith({ jpeg: '.jpg', png: '.png', webp: '.webp', heic: '.heic' }[type]),
          ).toBe(true);
        },
      ),
    );
  });
});

describe('attachmentDisposition', () => {
  it('is always an attachment, its fallback plain ASCII and its full name encoded', () => {
    expect(attachmentDisposition('IMG 1.jpg')).toBe(
      `attachment; filename="IMG 1.jpg"; filename*=UTF-8''IMG%201.jpg`,
    );
    expect(attachmentDisposition("“façade” (1)'s.png")).toBe(
      `attachment; filename="_fa_ade_ _1__s.png"; filename*=UTF-8''%E2%80%9Cfa%C3%A7ade%E2%80%9D%20%281%29%27s.png`,
    );
  });

  it('never carries a quote, a backslash or a line break, for any name', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (name) => {
        const value = attachmentDisposition(keptImageName(name, 'jpeg'));
        expect(value).toMatch(
          /^attachment; filename="[A-Za-z0-9._ -]*"; filename\*=UTF-8''[A-Za-z0-9%._~!-]*$/,
        );
      }),
    );
  });
});

describe('notKeptWordsOf', () => {
  it('has words for every reason, none naming a size it doesn’t mean', () => {
    expect(Object.keys(SUPPORT_NOT_KEPT_WORDS).sort()).toEqual([...IMAGE_NOT_KEPT_REASONS].sort());
    expect(MAX_IMAGE_BYTES).toBe(10 * 1024 * 1024);
  });

  it('says why when the room is gone, and when an automatic reply brought it', () => {
    expect(SUPPORT_NOT_KEPT_WORDS.storageFull).toBe('No room left to keep it');
    expect(SUPPORT_NOT_KEPT_WORDS.automated).toBe('Not kept from an automatic reply');
  });

  it('says too large without a number, and who deleted a kept one', () => {
    expect(SUPPORT_NOT_KEPT_WORDS.tooLarge).toBe('Too large to keep');
    expect(SUPPORT_NOT_KEPT_WORDS.removed).toBe('Deleted by staff');
    expect(IMAGE_NOT_KEPT_REASONS).toContain('removed');
  });

  it('support’s words are what they were, byte for byte', () => {
    expect(SUPPORT_NOT_KEPT_WORDS).toEqual({
      tooLarge: 'Too large to keep',
      notImage: 'Not an image we keep',
      notCleaned: 'Couldn’t be cleaned of its hidden details',
      notFetched: 'Couldn’t be fetched',
      tooMany: 'Only the first five images are kept',
      dayFull: 'Too many images today',
      storageFull: 'No room left to keep it',
      automated: 'Not kept from an automatic reply',
      removed: 'Deleted by staff',
    });
  });

  it('says a lane’s own number in tooMany, spelled to twelve, and nothing else changes', () => {
    expect(notKeptWordsOf({ perMessage: 1 }).tooMany).toBe('Only the first image is kept');
    expect(notKeptWordsOf({ perMessage: 2 }).tooMany).toBe('Only the first two images are kept');
    expect(notKeptWordsOf({ perMessage: 12 }).tooMany).toBe(
      'Only the first twelve images are kept',
    );
    expect(notKeptWordsOf({ perMessage: 20 }).tooMany).toBe('Only the first 20 images are kept');
    const { tooMany: _two, ...rest } = notKeptWordsOf({ perMessage: 2 });
    const { tooMany: _five, ...support } = SUPPORT_NOT_KEPT_WORDS;
    expect(rest).toEqual(support);
  });
});

describe('nearMarkOf', () => {
  it('is three-quarters of each of support’s shared caps, rounded up: 38 of fifty', () => {
    expect(IMAGE_NEAR_SHARE).toBe(0.75);
    expect(nearMarksOf(SUPPORT_IMAGE_CAPS)).toEqual({
      perDay: 38,
      bytesPerDay: 75 * 1024 * 1024,
      bytesMax: 3_840 * 1024 * 1024,
    });
    // Rounded up, never down: 37.5 is 38, and a cap of one is near only at one.
    expect(nearMarkOf(50, 0.75)).toBe(38);
    expect(nearMarkOf(1, 0.75)).toBe(1);
    expect(nearMarkOf(4, 0.75)).toBe(3);
    expect(nearMarkOf(0, 0.75)).toBe(0);
  });

  const cap = fc.integer({ min: 1, max: 2 ** 40 });
  const share = fc.double({ min: Number.MIN_VALUE, max: 1, noNaN: true });

  it('is a whole number, never past its cap, and never below one, for any cap and share', () => {
    fc.assert(
      fc.property(cap, share, (c, s) => {
        const mark = nearMarkOf(c, s);
        expect(Number.isInteger(mark)).toBe(true);
        expect(mark).toBeLessThanOrEqual(c);
        expect(mark).toBeGreaterThan(0);
        // At or past the share of the cap: near is never told before the share is reached.
        expect(mark).toBeGreaterThanOrEqual(Math.min(c, c * s));
      }),
    );
  });

  it('is monotone in the share and in the cap', () => {
    fc.assert(
      fc.property(cap, cap, share, share, (c1, c2, s1, s2) => {
        const [lo, hi] = s1 <= s2 ? [s1, s2] : [s2, s1];
        expect(nearMarkOf(c1, lo)).toBeLessThanOrEqual(nearMarkOf(c1, hi));
        const [small, big] = c1 <= c2 ? [c1, c2] : [c2, c1];
        expect(nearMarkOf(small, s1)).toBeLessThanOrEqual(nearMarkOf(big, s1));
      }),
    );
  });
});
