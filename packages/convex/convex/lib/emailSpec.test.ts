import type { HudBlock, StaffContent } from '@skating/email';
import type { Infer } from 'convex/values';
import { describe, expect, it } from 'vitest';
import { hudBlock, type staffContent } from './emailSpec';

/** Each type assignable to the other: the validator says exactly what the library takes. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const blocksMatch: Same<Infer<typeof hudBlock>, HudBlock> = true;
const staffMatches: Same<Infer<typeof staffContent>, StaffContent> = true;

describe('the email validators', () => {
  it('match the library’s types both ways (checked when this file compiles)', () => {
    expect(blocksMatch && staffMatches).toBe(true);
  });

  it('cover every block kind the library has', () => {
    const kinds = hudBlock.members.map((m) => m.fields.kind.value).sort();
    expect(kinds).toEqual(
      [
        'button',
        'caution',
        'chips',
        'code',
        'facts',
        'heading',
        'image',
        'lakes',
        'lede',
        'legend',
        'letter',
        'link',
        'list',
        'paragraph',
        'quote',
        'report',
        'section',
        'table',
        'terms',
        'thumbs',
      ].sort(),
    );
  });
});
