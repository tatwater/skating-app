import { describe, expect, test, vi } from 'vitest';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import {
  deleteShare,
  deleteShareMapFiles,
  GROUP_SHARE_ROWS_PER_DAY,
  sharesLeftOf,
} from './groupShares';

/** A context whose storage refuses to delete the files named in `stuck`. */
function fakeCtx(stuck: ReadonlySet<string>) {
  const patches: Array<[string, unknown]> = [];
  const deleted: string[] = [];
  const ctx = {
    storage: {
      getUrl: async (id: string) => `https://files.example/${id}`,
      delete: async (id: string) => {
        if (stuck.has(id)) throw new Error('storage said no');
        deleted.push(id);
      },
    },
    db: {
      patch: async (id: string, fields: unknown) => {
        patches.push([id, fields]);
      },
      delete: async (id: string) => {
        deleted.push(id);
      },
    },
  } as unknown as MutationCtx;
  return { ctx, patches, deleted };
}

const map = (reportId: string, storageId: string) => ({
  reportId: reportId as Id<'reports'>,
  storageId,
});

describe('a map file storage won’t delete', () => {
  test('is answered back, so its pointer stays', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { ctx, deleted } = fakeCtx(new Set(['s2']));
    const kept = await deleteShareMapFiles(ctx, [map('r1', 's1'), map('r2', 's2')]);
    expect(kept).toEqual([map('r2', 's2')]);
    expect(deleted).toEqual(['s1']);
  });

  test('keeps its share, holding only that map, for the erase’s next pass', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const share = {
      _id: 'share1',
      maps: [map('r1', 's1'), map('r2', 's2')],
    } as unknown as Doc<'groupShares'>;
    const stuck = fakeCtx(new Set(['s2']));
    expect(await deleteShare(stuck.ctx, share)).toBe(false);
    expect(stuck.patches).toEqual([['share1', { maps: [map('r2', 's2')] }]]);
    expect(stuck.deleted).not.toContain('share1');
    const fine = fakeCtx(new Set());
    expect(await deleteShare(fine.ctx, share)).toBe(true);
    expect(fine.deleted).toEqual(['s1', 's2', 'share1']);
  });
});

describe('the day’s rows', () => {
  test('the offer and the start agree: with the day’s rows all written, none left', () => {
    expect(sharesLeftOf({ held: 0, rows: GROUP_SHARE_ROWS_PER_DAY - 1 })).toBe(3);
    expect(sharesLeftOf({ held: 1, rows: GROUP_SHARE_ROWS_PER_DAY - 1 })).toBe(2);
    expect(sharesLeftOf({ held: 1, rows: GROUP_SHARE_ROWS_PER_DAY })).toBe(0);
    expect(sharesLeftOf({ held: 0, rows: GROUP_SHARE_ROWS_PER_DAY + 1 })).toBe(0);
  });
});
