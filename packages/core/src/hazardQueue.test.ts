import { describe, expect, it, vi } from 'vitest';
import type { LatLng } from './geometry';
import { pointRadiusShape } from './hazardGeometry';
import {
  createQueuedConfirmation,
  createQueuedHazard,
  flushableHazardItems,
  flushHazardItem,
  type HazardFlushEffects,
  type HazardQueueItem,
  isHazardItemFlushable,
  type QueuedHazard,
  removableHazardItems,
} from './hazardQueue';

const AT: LatLng = { lat: 44.4759, lng: -73.2121 };
const NOW = Date.UTC(2026, 0, 10, 12, 0);
const SHAPE = pointRadiusShape(AT, 40);

function effects(overrides: Partial<HazardFlushEffects> = {}) {
  const persisted: HazardQueueItem[] = [];
  const eff: HazardFlushEffects = {
    resolveBody: vi.fn(async () => 'body1'),
    uploadPhoto: vi.fn(async (uri: string) => `storage-${uri}`),
    createPhotoRow: vi.fn(async () => 'photo1'),
    createHazard: vi.fn(async () => 'hazard1'),
    confirmHazard: vi.fn(async () => {}),
    persist: vi.fn(async (item: HazardQueueItem) => {
      persisted.push(item);
    }),
    ...overrides,
  };
  return { eff, persisted };
}

function hazard(overrides: Partial<QueuedHazard> = {}): QueuedHazard {
  return {
    ...createQueuedHazard({
      id: 'q1',
      idempotencyKey: 'key-1',
      now: NOW,
      type: 'open_water',
      shape: SHAPE,
      waterBodyId: 'body1',
    }),
    ...overrides,
  };
}

describe('flushableHazardItems', () => {
  it('skips finished and permanently-failed items, oldest first', () => {
    const items: HazardQueueItem[] = [
      hazard({ id: 'b', createdAt: 2 }),
      hazard({ id: 'done', status: 'done' }),
      hazard({ id: 'err', status: 'error' }),
      hazard({ id: 'a', createdAt: 1 }),
    ];
    expect(flushableHazardItems(items).map((i) => i.id)).toEqual(['a', 'b']);
  });

  // An item found mid-flight at launch (app killed during a flush) must be picked up again, not
  // stranded — its checkpoints make the resume cheap.
  it('treats an interrupted in-flight item as flushable', () => {
    expect(isHazardItemFlushable(hazard({ status: 'uploading' }))).toBe(true);
    expect(isHazardItemFlushable(hazard({ status: 'creating' }))).toBe(true);
  });
});

describe('removableHazardItems — a flushed hazard outlives its flush while a draft bundles it (A10 §9.1)', () => {
  it('keeps a done hazard a Post draft still points at, frees the rest, and never keeps a confirmation', () => {
    const items: HazardQueueItem[] = [
      hazard({ id: 'kept', status: 'done', hazardId: 'srv-1' }),
      hazard({ id: 'free', status: 'done', hazardId: 'srv-2' }),
      hazard({ id: 'pending' }),
      {
        ...hazard({ id: 'vote', status: 'done' }),
        kind: 'confirmation_vote',
      } as unknown as HazardQueueItem,
    ];
    expect(removableHazardItems(items, new Set(['kept'])).map((i) => i.id)).toEqual([
      'free',
      'vote',
    ]);
  });
});

describe('flushHazardItem — hazards', () => {
  it('creates the hazard and marks the item done, with the server id checkpointed on the row', async () => {
    const { eff } = effects();
    const result = await flushHazardItem(hazard(), eff, NOW);
    expect(result.ok).toBe(true);
    expect(result.item.status).toBe('done');
    expect((result.item as QueuedHazard).hazardId).toBe('hazard1');
    expect(eff.createHazard).toHaveBeenCalledWith(
      expect.objectContaining({ waterBodyId: 'body1', type: 'open_water', photoIds: [] }),
    );
  });

  // Two overlapping footprints read as two hazards and the confirm loop then has to retire both, so
  // the capture-time key has to survive every retry unchanged.
  it('sends the capture-time idempotency key, so a lost ack replays to the same pin', async () => {
    const { eff } = effects();
    const item = hazard();
    await flushHazardItem(item, eff, NOW);
    await flushHazardItem(item, eff, NOW + 60_000);
    const keys = (eff.createHazard as ReturnType<typeof vi.fn>).mock.calls.map(
      ([arg]) => arg.idempotencyKey,
    );
    expect(keys).toEqual(['key-1', 'key-1']);
  });

  // The server stamps `firstReportedAt` from `capturedAt`, so a draft that flushes long after the skate
  // ends still lands inside the skate window for the D55 auto-bundle. Sending flush time here would drop
  // it — the same signal-recovery-clock bug the confirmation path avoids with `observedAt`.
  it('forwards the capture time, not the flush time', async () => {
    const { eff } = effects();
    const item = hazard({ capturedAt: NOW - 3_600_000 });
    await flushHazardItem(item, eff, NOW);
    expect(eff.createHazard).toHaveBeenCalledWith(
      expect.objectContaining({ capturedAt: NOW - 3_600_000 }),
    );
  });

  // The nudge fires hardest where there is no signal — two skaters, one ridge, both flagging it — so a
  // dismissal is most likely to be *made* offline and, if the queue drops it, most likely to be lost.
  // A pin that flushed without it would be auto-merged into the very hazard the skater looked at and
  // said was different: the machine overruling a person standing on the ice, which is the one thing
  // this field exists to stop.
  it('carries an offline duplicate dismissal to the server rather than dropping it', async () => {
    const { eff } = effects();
    await flushHazardItem(hazard({ dismissedDuplicateOf: 'other-pin' }), eff, NOW);
    expect(eff.createHazard).toHaveBeenCalledWith(
      expect.objectContaining({ dismissedDuplicateOf: 'other-pin' }),
    );
  });

  it('omits the field entirely when no nudge was shown', async () => {
    const { eff } = effects();
    await flushHazardItem(hazard(), eff, NOW);
    const [arg] = (eff.createHazard as ReturnType<typeof vi.fn>).mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect('dismissedDuplicateOf' in arg).toBe(false);
  });

  it('keeps the dismissal across a retry, exactly as the idempotency key is kept', async () => {
    const { eff } = effects();
    const item = hazard({ dismissedDuplicateOf: 'other-pin' });
    await flushHazardItem(item, eff, NOW);
    await flushHazardItem(item, eff, NOW + 60_000);
    const dismissals = (eff.createHazard as ReturnType<typeof vi.fn>).mock.calls.map(
      ([arg]) => arg.dismissedDuplicateOf,
    );
    expect(dismissals).toEqual(['other-pin', 'other-pin']);
  });

  it('resolves the lake from the capture coord when none was known on-device', async () => {
    const { eff } = effects();
    const item = hazard({ waterBodyId: undefined, coord: AT });
    const result = await flushHazardItem(item, eff, NOW);
    expect(eff.resolveBody).toHaveBeenCalledWith(AT);
    expect(result.ok).toBe(true);
  });

  it('parks permanently when the coord matches no known lake', async () => {
    const { eff } = effects({ resolveBody: vi.fn(async () => null) });
    const result = await flushHazardItem(hazard({ waterBodyId: undefined, coord: AT }), eff, NOW);
    expect(result).toMatchObject({ ok: false, kind: 'permanent' });
    expect(result.item.status).toBe('error');
    expect(eff.createHazard).not.toHaveBeenCalled();
  });

  it('parks permanently when there is neither a lake nor a location', async () => {
    const { eff } = effects();
    const result = await flushHazardItem(hazard({ waterBodyId: undefined }), eff, NOW);
    expect(result).toMatchObject({ ok: false, kind: 'permanent' });
  });

  // A shape the server would reject is broken, not offline — fail before spending uploads on it.
  it('rejects an incomplete shape before uploading anything', async () => {
    const { eff } = effects();
    const broken = hazard({
      shape: { geometryKind: 'line', geometry: { type: 'LineString', coordinates: [] } },
    });
    const result = await flushHazardItem(broken, eff, NOW);
    expect(result).toMatchObject({ ok: false, kind: 'permanent' });
    expect(eff.uploadPhoto).not.toHaveBeenCalled();
    expect(eff.createHazard).not.toHaveBeenCalled();
  });

  // A dropped connection must not park the item — that's what the next flush is for.
  it('returns to pending on a transient failure before the create', async () => {
    const { eff } = effects({
      uploadPhoto: vi.fn(async () => {
        throw new Error('network request failed');
      }),
    });
    const result = await flushHazardItem(hazard({ photos: photos(1) }), eff, NOW);
    expect(result).toMatchObject({ ok: false, kind: 'transient' });
    expect(result.item.status).toBe('pending');
    expect(result.item.errorMessage).toBeUndefined();
  });

  // A create sent and never answered may have landed: the mark is what the retry reads (B07-2).
  it('stays `creating` on a transient failure of the create itself, and is still flushable', async () => {
    const { eff } = effects({
      createHazard: vi.fn(async () => {
        throw new Error('network request failed');
      }),
    });
    const result = await flushHazardItem(hazard(), eff, NOW);
    expect(result).toMatchObject({ ok: false, kind: 'transient' });
    expect(result.item.status).toBe('creating');
    expect(isHazardItemFlushable(result.item)).toBe(true);
  });

  it('parks on a server rejection', async () => {
    const convexError = Object.assign(new Error('Users under 18 cannot post hazards'), {
      name: 'ConvexError',
    });
    const { eff } = effects({
      createHazard: vi.fn(async () => {
        throw convexError;
      }),
    });
    const result = await flushHazardItem(hazard(), eff, NOW);
    expect(result).toMatchObject({ ok: false, kind: 'permanent' });
    expect(result.item.errorMessage).toContain('under 18');
  });

  it('persists after every advance, so an interruption anywhere leaves a resumable item', async () => {
    const { eff, persisted } = effects();
    await flushHazardItem(hazard(), eff, NOW);
    expect(persisted.map((p) => p.status)).toEqual(['uploading', 'creating', 'done']);
  });
});

describe('flushHazardItem — photos', () => {
  const photo = {
    id: 'p1',
    fullUri: 'file://full.jpg',
    thumbUri: 'file://thumb.jpg',
    placeOnMap: false,
  };

  it('uploads and attaches a photo', async () => {
    const { eff } = effects();
    const result = await flushHazardItem(hazard({ photos: [photo] }), eff, NOW);
    expect(result.ok).toBe(true);
    expect(eff.createHazard).toHaveBeenCalledWith(
      expect.objectContaining({ photoIds: ['photo1'] }),
    );
  });

  // The whole point of checkpointing: a retry reuses what already uploaded instead of orphaning a
  // duplicate blob in storage.
  it('reuses an already-uploaded photo on retry rather than re-uploading', async () => {
    const { eff } = effects();
    const done = hazard({ photos: [{ ...photo, photoId: 'already' }] });
    await flushHazardItem(done, eff, NOW);
    expect(eff.uploadPhoto).not.toHaveBeenCalled();
    expect(eff.createHazard).toHaveBeenCalledWith(
      expect.objectContaining({ photoIds: ['already'] }),
    );
  });

  it('keeps the full upload when the thumb upload fails', async () => {
    const uploadPhoto = vi
      .fn()
      .mockResolvedValueOnce('storage-full')
      .mockRejectedValueOnce(new Error('offline'));
    const { eff } = effects({ uploadPhoto });
    const result = await flushHazardItem(hazard({ photos: [photo] }), eff, NOW);
    expect(result.ok).toBe(false);
    const photos = (result.item as QueuedHazard).photos;
    expect(photos[0]?.fullStorageId).toBe('storage-full');
    expect(photos[0]?.thumbStorageId).toBeUndefined();
  });
});

describe('flushHazardItem — confirmations', () => {
  it('sends the verdict and marks it done', async () => {
    const { eff } = effects();
    const item = createQueuedConfirmation({
      id: 'c1',
      now: NOW,
      hazardId: 'h1',
      verdict: 'still_there',
      via: 'proximity_alert',
    });
    const result = await flushHazardItem(item, eff, NOW);
    expect(result.ok).toBe(true);
    // `via` is carried through from the queue item — a drawer confirmation that queued offline must
    // not flush as a stronger `proximity_alert`, and vice versa.
    expect(eff.confirmHazard).toHaveBeenCalledWith(
      expect.objectContaining({ hazardId: 'h1', verdict: 'still_there', via: 'proximity_alert' }),
    );
  });

  it('flushes the real trigger, not a hardcoded one', async () => {
    const { eff } = effects();
    const item = createQueuedConfirmation({
      id: 'c2',
      now: NOW,
      hazardId: 'h1',
      verdict: 'still_there',
      via: 'app_open_nearby',
    });
    await flushHazardItem(item, eff, NOW);
    expect(eff.confirmHazard).toHaveBeenCalledWith(
      expect.objectContaining({ via: 'app_open_nearby' }),
    );
  });

  // The reason `observedAt` exists at all: a confirmation that sends hours later must stamp when the
  // skater stood there, not when the phone found signal — otherwise a stale hazard looks freshly
  // verified by someone who was nowhere near it.
  it('stamps when the skater observed it, not when it finally sent', async () => {
    const { eff } = effects();
    const observedAt = NOW - 4 * 3_600_000;
    const item = createQueuedConfirmation({
      id: 'c1',
      now: NOW,
      hazardId: 'h1',
      verdict: 'still_there',
      via: 'proximity_alert',
      observedAt,
    });
    await flushHazardItem(item, eff, NOW + 9_000_000);
    expect(eff.confirmHazard).toHaveBeenCalledWith(expect.objectContaining({ observedAt }));
  });

  it('carries the coord the skater stood at, when there was one', async () => {
    const { eff } = effects();
    const item = createQueuedConfirmation({
      id: 'c1',
      now: NOW,
      hazardId: 'h1',
      verdict: 'fully_healed',
      via: 'proximity_alert',
      atCoord: AT,
    });
    await flushHazardItem(item, eff, NOW);
    expect(eff.confirmHazard).toHaveBeenCalledWith(expect.objectContaining({ atCoord: AT }));
  });

  it('retries a dropped connection rather than parking the verdict', async () => {
    const { eff } = effects({
      confirmHazard: vi.fn(async () => {
        throw new Error('timeout');
      }),
    });
    const item = createQueuedConfirmation({
      id: 'c1',
      now: NOW,
      hazardId: 'h1',
      verdict: 'healing_unsafe',
      via: 'proximity_alert',
    });
    const result = await flushHazardItem(item, eff, NOW);
    expect(result).toMatchObject({ ok: false, kind: 'transient' });
    expect(result.item.status).toBe('pending');
  });

  it('never touches the hazard-creation path', async () => {
    const { eff } = effects();
    const item = createQueuedConfirmation({
      id: 'c1',
      now: NOW,
      hazardId: 'h1',
      verdict: 'still_there',
      via: 'proximity_alert',
    });
    await flushHazardItem(item, eff, NOW);
    expect(eff.createHazard).not.toHaveBeenCalled();
    expect(eff.resolveBody).not.toHaveBeenCalled();
  });
});

// ── B07-2: a photo limit never holds a hazard (D3) ──────────────────────────────────────────────

import fc from 'fast-check';
import { limitRefusal, photosLeftOutWords } from './rateLimits';

function photoLimit(): Error {
  return Object.assign(new Error('rate_limited'), {
    name: 'ConvexError',
    data: limitRefusal('hazardPhotoUpload', NOW + 60_000, NOW),
  });
}

function photos(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    fullUri: `p${i}-full`,
    thumbUri: `p${i}-thumb`,
    placeOnMap: false,
  }));
}

describe('flushHazardItem — a photo limit (B07-2, D3)', () => {
  it('sends the hazard now without the photos a limit held back, says so, and frees what landed', async () => {
    let uploads = 0;
    const freed: string[] = [];
    const { eff } = effects({
      uploadPhoto: vi.fn(async (uri: string) => {
        if (++uploads >= 2) throw photoLimit();
        return `storage-${uri}`;
      }),
      removeBlob: vi.fn(async (id: string) => {
        freed.push(id);
      }),
    });
    const result = await flushHazardItem(hazard({ photos: photos(2) }), eff, NOW);
    expect(result).toMatchObject({ ok: true, hazardId: 'hazard1' });
    expect(eff.createHazard).toHaveBeenCalledWith(expect.objectContaining({ photoIds: [] }));
    if (result.ok) {
      expect(result.notice).toBe(
        "Your hazard is up. 2 photos didn't go with it, since you've added a lot of hazard photos this hour.",
      );
    }
    expect(freed).toEqual(['storage-p0-full']);
    expect(uploads).toBe(2); // the second photo was never tried
  });

  it('one photo left off says so in the singular', async () => {
    const { eff } = effects({
      uploadPhoto: vi.fn(async () => {
        throw photoLimit();
      }),
    });
    const result = await flushHazardItem(hazard({ photos: photos(1) }), eff, NOW);
    expect(result.ok && result.notice).toBe(
      "Your hazard is up. One photo didn't go with it, since you've added a lot of hazard photos this hour.",
    );
  });

  it('for any limiter state, a hazard is sent (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 5 }),
        fc.array(fc.boolean(), { maxLength: 12 }),
        async (count, refusals) => {
          let call = 0;
          const { eff } = effects({
            uploadPhoto: vi.fn(async (uri: string) => {
              if (refusals[call++] === true) throw photoLimit();
              return `s-${uri}`;
            }),
            createPhotoRow: vi.fn(async (input: { storageId: string }) => `row-${input.storageId}`),
          });
          const result = await flushHazardItem(hazard({ photos: photos(count) }), eff, NOW);
          expect(result.ok).toBe(true);
          expect(eff.createHazard).toHaveBeenCalledTimes(1);
          const sent = (eff.createHazard as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]
            .photoIds as string[];
          if (result.ok) expect(result.notice !== undefined).toBe(sent.length < count);
        },
      ),
    );
  });

  it('a create the capture screen sent and lost queues as `creating`: the flush uploads none of what it went without, and says so', async () => {
    const queued = createQueuedHazard({
      id: 'q1',
      idempotencyKey: 'key-1',
      now: NOW,
      type: 'open_water',
      shape: SHAPE,
      waterBodyId: 'body1',
      photos: photos(2),
      createSent: true,
    });
    expect(queued.status).toBe('creating');
    expect(hazard().status).toBe('pending');
    const { eff } = effects();
    const result = await flushHazardItem(queued, eff, NOW);
    expect(result).toMatchObject({ ok: true, hazardId: 'hazard1' });
    expect(eff.uploadPhoto).not.toHaveBeenCalled();
    expect(result.ok && result.notice).toBe(photosLeftOutWords('hazard', 2));
  });

  it('a create answered but its answer lost: the retry uploads nothing, frees the halves, and says so', async () => {
    let landed = false;
    let uploads = 0;
    const freed: string[] = [];
    const { eff, persisted } = effects({
      uploadPhoto: vi.fn(async (uri: string) => {
        if (++uploads >= 2) throw photoLimit();
        return `storage-${uri}`;
      }),
      createHazard: vi.fn(async () => {
        if (!landed) {
          landed = true;
          throw new Error('network request failed');
        }
        return 'hazard1';
      }),
      removeBlob: vi.fn(async (id: string) => {
        freed.push(id);
      }),
    });
    const first = await flushHazardItem(hazard({ photos: photos(2) }), eff, NOW);
    expect(first).toMatchObject({ ok: false, kind: 'transient' });
    expect(first.item.status).toBe('creating');
    const second = await flushHazardItem(first.item, eff, NOW);
    expect(second).toMatchObject({ ok: true, hazardId: 'hazard1' });
    expect(uploads).toBe(2);
    expect(second.ok && second.notice).toBe(photosLeftOutWords('hazard', 2));
    expect(freed).toEqual(['storage-p0-full']);
    const last = persisted.at(-1) as QueuedHazard;
    expect(last.photos.flatMap((p) => [p.fullStorageId, p.thumbStorageId])).not.toContain(
      'storage-p0-full',
    );
  });

  it('wherever a failure falls: the hazard is sent, never an error, no freed file named, and the person told (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 0, max: 16 }),
        fc.boolean(),
        fc.boolean(),
        async (count, refuseFrom, failAt, lostAnswer, clears) => {
          const removed = new Set<string>();
          const sent: { photoIds: string[] | null } = { photoIds: null };
          let calls = 0;
          let uploads = 0;
          let seq = 0;
          let failed = false;
          let flush = 0;
          const maybeFail = () => {
            if (!failed && calls++ === failAt) {
              failed = true;
              throw new Error('network request failed');
            }
          };
          const { eff } = effects({
            uploadPhoto: vi.fn(async () => {
              maybeFail();
              if (uploads++ >= refuseFrom && !(clears && flush > 0)) throw photoLimit();
              return `s-${seq++}`;
            }),
            createPhotoRow: vi.fn(async (input: { storageId: string; thumbStorageId: string }) => {
              maybeFail();
              expect(removed.has(input.storageId) || removed.has(input.thumbStorageId)).toBe(false);
              return `row-${seq++}`;
            }),
            createHazard: vi.fn(async (input: { photoIds: string[] }) => {
              if (!failed && calls === failAt && lostAnswer) {
                calls++;
                failed = true;
                sent.photoIds ??= input.photoIds;
                throw new Error('network request failed');
              }
              maybeFail();
              sent.photoIds ??= input.photoIds;
              return 'hazard1';
            }),
            removeBlob: vi.fn(async (id: string) => {
              removed.add(id);
            }),
            persist: vi.fn(async (item: HazardQueueItem) => {
              for (const p of (item as QueuedHazard).photos) {
                expect(removed.has(p.fullStorageId ?? '')).toBe(false);
                expect(removed.has(p.thumbStorageId ?? '')).toBe(false);
              }
            }),
          });
          let item: HazardQueueItem = hazard({ photos: photos(count) });
          let result: Awaited<ReturnType<typeof flushHazardItem>> | null = null;
          for (flush = 0; flush < 3; flush++) {
            result = await flushHazardItem(item, eff, NOW);
            item = result.item;
            if (result.ok) break;
            expect(result.kind).toBe('transient');
          }
          expect(result?.ok).toBe(true);
          if (!result?.ok) return;
          const didntGo = count - (sent.photoIds?.length ?? 0);
          expect(result.notice).toBe(
            didntGo > 0 ? photosLeftOutWords('hazard', didntGo) : undefined,
          );
        },
      ),
      { numRuns: 300 },
    );
  });

  it('anything else still waits, as before', async () => {
    const { eff } = effects({
      uploadPhoto: vi.fn(async () => {
        throw new Error('offline');
      }),
    });
    const result = await flushHazardItem(hazard({ photos: photos(1) }), eff, NOW);
    expect(result).toMatchObject({ ok: false, kind: 'transient' });
    expect(eff.createHazard).not.toHaveBeenCalled();
  });
});
