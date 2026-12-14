import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_ATTACHMENT_FILENAME_LENGTH,
  MAX_ATTACHMENT_TYPE_LENGTH,
  MAX_DROPPED_ATTACHMENTS,
} from '../textCaps';
import { droppedAttachments, type ReceivedAttachment } from './attachments';

const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u;

const field = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 400, size: 'max' }),
  fc.constant(null),
  fc.constant(undefined),
);
const attachment = fc.record(
  {
    filename: field,
    contentType: field,
    size: fc.oneof(fc.double(), fc.integer(), fc.constant(null), fc.constant(undefined)),
    contentDisposition: fc.oneof(field, fc.constantFrom('inline', 'attachment', ' INLINE ; x')),
  },
  { requiredKeys: [] },
);

describe('droppedAttachments, for any list', () => {
  it('lists at most ten, each clean and capped, sizes finite and never negative', () => {
    fc.assert(
      fc.property(fc.array(attachment, { maxLength: 30 }), (list) => {
        const out = droppedAttachments(list as ReceivedAttachment[]);
        expect(out.length).toBeLessThanOrEqual(MAX_DROPPED_ATTACHMENTS);
        expect(out.length).toBeLessThanOrEqual(list.length);
        for (const a of out) {
          expect(a.filename.length).toBeGreaterThan(0);
          expect(a.filename.length).toBeLessThanOrEqual(MAX_ATTACHMENT_FILENAME_LENGTH);
          expect(a.contentType.length).toBeLessThanOrEqual(MAX_ATTACHMENT_TYPE_LENGTH);
          expect(a.filename).not.toMatch(UNSAFE);
          expect(a.contentType).not.toMatch(UNSAFE);
          expect(Number.isFinite(a.size) && a.size >= 0).toBe(true);
        }
        const notInline = list.filter(
          (a) =>
            typeof a.contentDisposition !== 'string' ||
            a.contentDisposition.split(';')[0]?.trim().toLowerCase() !== 'inline',
        );
        expect(out).toHaveLength(Math.min(notInline.length, MAX_DROPPED_ATTACHMENTS));
      }),
      { numRuns: 3_000 },
    );
  });

  it('never throws on junk', () => {
    fc.assert(
      fc.property(fc.anything(), (junk) => {
        expect(Array.isArray(droppedAttachments(junk as ReceivedAttachment[]))).toBe(true);
      }),
      { numRuns: 3_000 },
    );
  });
});
