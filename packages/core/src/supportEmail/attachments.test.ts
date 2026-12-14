import { describe, expect, it } from 'vitest';
import {
  MAX_ATTACHMENT_FILENAME_LENGTH,
  MAX_ATTACHMENT_TYPE_LENGTH,
  MAX_DROPPED_ATTACHMENTS,
} from '../textCaps';
import { droppedAttachments, type ReceivedAttachment } from './attachments';

describe('droppedAttachments', () => {
  it('lists what arrived, leaving inline images out', () => {
    expect(
      droppedAttachments([
        {
          filename: 'notes.pdf',
          contentType: 'application/pdf',
          size: 2_100_000,
          contentDisposition: 'attachment',
        },
        {
          filename: 'logo.png',
          contentType: 'image/png',
          size: 4_000,
          contentDisposition: 'inline',
        },
        {
          filename: 'sig.gif',
          contentType: 'image/gif',
          size: 900,
          contentDisposition: ' Inline; filename="sig.gif"',
        },
        { filename: 'IMG_0001.HEIC', contentType: 'image/heic', size: 3_500_000 },
      ]),
    ).toEqual([
      { filename: 'notes.pdf', contentType: 'application/pdf', size: 2_100_000 },
      { filename: 'IMG_0001.HEIC', contentType: 'image/heic', size: 3_500_000 },
    ]);
  });

  it('cleans and caps a name and a type, and names a nameless one', () => {
    const [a, b] = droppedAttachments([
      { filename: 'evil\r\nname\u0000.pdf', contentType: 'text/plain\r\nX-Bad: 1', size: 1 },
      { filename: ' \u200b ', contentType: null, size: 1 },
    ]);
    expect(a).toEqual({ filename: 'evil name.pdf', contentType: 'text/plain X-Bad: 1', size: 1 });
    expect(b).toEqual({ filename: 'attachment', contentType: '', size: 1 });
    const [long] = droppedAttachments([
      { filename: 'n'.repeat(1_000), contentType: 't'.repeat(1_000) },
    ]);
    expect(long?.filename).toHaveLength(MAX_ATTACHMENT_FILENAME_LENGTH);
    expect(long?.contentType).toHaveLength(MAX_ATTACHMENT_TYPE_LENGTH);
  });

  it('reads a missing, negative or non-finite size as 0', () => {
    const sizes = [undefined, null, -5, -0, Number.NaN, Number.POSITIVE_INFINITY, '12', 0, 7.5];
    expect(
      droppedAttachments(sizes.map((size) => ({ size }) as ReceivedAttachment)).map((x) => x.size),
    ).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 7.5]);
    expect(Object.is(droppedAttachments([{ size: -0 }])[0]?.size, 0)).toBe(true);
  });

  it('lists at most ten', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ filename: `f${i}.txt` }));
    const listed = droppedAttachments(many);
    expect(listed).toHaveLength(MAX_DROPPED_ATTACHMENTS);
    expect(listed.at(-1)?.filename).toBe('f9.txt');
  });

  it('never throws on junk', () => {
    expect(droppedAttachments(null as unknown as ReceivedAttachment[])).toEqual([]);
    expect(droppedAttachments([null, 3, 'x', {}] as unknown as ReceivedAttachment[])).toEqual([
      { filename: 'attachment', contentType: '', size: 0 },
    ]);
    expect(
      droppedAttachments([
        { filename: 5, contentType: {}, contentDisposition: 9 },
      ] as unknown as ReceivedAttachment[]),
    ).toEqual([{ filename: 'attachment', contentType: '', size: 0 }]);
  });
});
