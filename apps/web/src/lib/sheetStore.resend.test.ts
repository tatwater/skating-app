import { type PostDraft, type PostSheet, postSheetForEdit } from '@skating/core';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endGpxRun, type GpxRun, resetGpxRunsForTests, startGpxRun } from './gpxRuns';
import { sheetPhotoPreview, whenSheetPhotosSettled } from './sheetPhotos';
import {
  bindSheetOwner,
  disarmDraft,
  forgetSheet,
  getSheet,
  getSheetAttempt,
  getSheetResend,
  readStoredSheet,
  resendSheet,
  resetSheetStoreForTests,
  restoreStoredSheet,
  type SheetSendOutcome,
  sendSheet,
  setSheet,
  setSheetAttempt,
  updateDraft,
  updateSheet,
  useSheetResend,
} from './sheetStore';
import {
  installFakeStore,
  mint,
  openSheet,
  pickPhoto,
  reloadPage,
  stubObjectUrls,
} from './sheetStore.fixtures';

vi.mock('../components/photoPipeline', () => import('./sheetPhotoPipeline.fake'));

const KEY = 'skating.reportSheet.v2';

function attemptAt(post: PostSheet, patch: Partial<PostDraft> = {}): PostDraft {
  return {
    kind: 'post',
    id: post.draftId,
    idempotencyKey: post.idempotencyKey,
    status: 'pending',
    reports: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

const POSTED: SheetSendOutcome = { kind: 'posted', postId: 'post-1', reportId: 'report-1' };
const landed = vi.fn(async () => POSTED);

/** A sheet whose *Post* failed offline: the state a reconnect finds. */
function failedOffline(title = 'As pressed') {
  const post = { ...openSheet(), title };
  setSheet(post);
  setSheetAttempt(attemptAt(post));
  return post;
}

let fake: ReturnType<typeof installFakeStore>;

beforeEach(async () => {
  await whenSheetPhotosSettled();
  stubObjectUrls();
  fake = installFakeStore();
  bindSheetOwner('user_a');
  landed.mockClear();
});

afterEach(() => {
  resetSheetStoreForTests();
  window.localStorage.clear();
});

describe('what the attempt says about resending', () => {
  it('nothing open, or no attempt, is not waiting for anything', () => {
    expect(getSheetResend()).toBe('none');
    setSheet(openSheet());
    expect(getSheetResend()).toBe('none');
  });

  it('a transient failure waits, whether before the create or after it was sent', () => {
    for (const patch of [
      { status: 'pending' as const },
      { status: 'creating' as const },
      { status: 'pending' as const, postId: 'post-1' },
    ]) {
      const post = openSheet();
      setSheet(post);
      setSheetAttempt(attemptAt(post, patch));
      expect(getSheetResend()).toBe('waiting');
    }
  });

  it('a parked refusal does not — it needs the author, not a connection', () => {
    const post = openSheet();
    setSheet(post);
    setSheetAttempt(attemptAt(post, { status: 'error', errorMessage: 'Too old to post.' }));
    expect(getSheetResend()).toBe('none');
  });

  it('clearing the attempt, or closing the sheet, stops waiting', () => {
    failedOffline();
    setSheetAttempt(null);
    expect(getSheetResend()).toBe('none');
    failedOffline();
    setSheet(null);
    expect(getSheetResend()).toBe('none');
  });

  it('an edit is never resent, whatever its attempt says', () => {
    const edit = postSheetForEdit(
      { reportId: 'r', waterBodyId: 'wb1', skateEndTime: Date.now(), photoIds: [] },
      null,
      Date.now(),
      mint,
    );
    setSheet(edit);
    setSheetAttempt(attemptAt(edit));
    expect(getSheetResend()).toBe('none');
  });
});

/** The rule that makes this safe to do unattended: what goes out is what the author pressed. */
describe('a change disarms it', () => {
  it('an edit after the failure stops the resend, and *Post* is the author’s again', async () => {
    failedOffline();
    updateSheet((p) => ({ ...p, title: 'Still writing', dirty: true }));
    expect(getSheetResend()).toBe('none');
    await expect(resendSheet(landed)).resolves.toEqual({ kind: 'skipped' });
    expect(landed).not.toHaveBeenCalled();
    expect(readStoredSheet(Date.now())?.resendArmed).toBe(false);
  });

  it('pressing *Post* again re-arms it, for the sheet as it now stands', async () => {
    const post = failedOffline();
    updateSheet((p) => ({ ...p, title: 'Second try' }));
    setSheetAttempt(attemptAt(post));
    expect(getSheetResend()).toBe('waiting');
    await resendSheet(landed);
    expect((landed.mock.calls[0] as unknown[])[0]).toMatchObject({ title: 'Second try' });
  });

  it('an update that changes nothing does not disarm it', () => {
    failedOffline();
    updateSheet((p) => p);
    expect(getSheetResend()).toBe('waiting');
  });

  it('a quiet change — the sheet’s own doing — keeps it armed, and rides along', async () => {
    failedOffline();
    updateSheet((p) => ({ ...p, body: 'peer suggestion' }), { quiet: true });
    expect(getSheetResend()).toBe('waiting');
    expect(readStoredSheet(Date.now())?.resendArmed).toBe(true);
    await resendSheet(landed);
    expect((landed.mock.calls[0] as unknown[])[0]).toMatchObject({
      title: 'As pressed',
      body: 'peer suggestion',
    });
  });

  it('an author edit after a quiet one still disarms it', () => {
    failedOffline();
    updateSheet((p) => ({ ...p, body: 'peer suggestion' }), { quiet: true });
    updateSheet((p) => ({ ...p, title: 'Half-wri', dirty: true }));
    expect(getSheetResend()).toBe('none');
    updateSheet((p) => ({ ...p, body: 'another offer' }), { quiet: true });
    expect(getSheetResend()).toBe('none');
  });

  it('a quiet: false update is an author edit, the default', () => {
    failedOffline();
    updateSheet((p) => ({ ...p, title: 'Typed' }), { quiet: false });
    expect(getSheetResend()).toBe('none');
  });

  it('a sent Post takes no change, so nothing can disarm it', () => {
    const post = openSheet();
    setSheet(post);
    setSheetAttempt(attemptAt(post, { status: 'creating' }));
    updateSheet((p) => ({ ...p, title: 'Refused' }));
    expect(getSheetResend()).toBe('waiting');
  });
});

describe('resending', () => {
  it('sends the sheet and the attempt to resume from', async () => {
    const post = failedOffline();
    const previous = getSheetAttempt();
    await resendSheet(landed);
    expect(landed).toHaveBeenCalledWith(post, previous);
  });

  it('a landed Post closes the sheet and forgets it everywhere', async () => {
    failedOffline();
    const photo = await pickPhotoThenFail();
    const result = await resendSheet(landed);
    expect(result).toEqual({ ...POSTED, stillOpen: true });
    expect(getSheetResend()).toBe('none');
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(sheetPhotoPreview(photo)).toBeNull();
    await whenSheetPhotosSettled();
    expect(fake.rows.size).toBe(0);
  });

  it('a transient failure records the attempt and keeps waiting', async () => {
    const post = failedOffline();
    const draft = attemptAt(post, { status: 'creating' });
    const result = await resendSheet(async () => ({
      kind: 'refused',
      message: 'No connection.',
      draft,
    }));
    expect(result).toEqual({ kind: 'refused', message: 'No connection.' });
    expect(getSheetAttempt()).toEqual(draft);
    expect(getSheetResend()).toBe('waiting');
  });

  it('a permanent refusal parks it, with the words on the attempt', async () => {
    const post = failedOffline();
    const draft = attemptAt(post, { status: 'error', errorMessage: 'Too old to post.' });
    await resendSheet(async () => ({ kind: 'refused', message: 'Too old to post.', draft }));
    expect(getSheetResend()).toBe('none');
    expect(getSheetAttempt()?.errorMessage).toBe('Too old to post.');
  });

  it('a send that throws is a refusal, and the attempt stands', async () => {
    failedOffline();
    const before = getSheetAttempt();
    const result = await resendSheet(async () => {
      throw new Error('Boom');
    });
    expect(result).toEqual({ kind: 'refused', message: 'Boom' });
    expect(getSheetAttempt()).toBe(before);
    expect(getSheetResend()).toBe('waiting');
    const notAnError = await resendSheet(() => Promise.reject('plain'));
    expect(notAnError).toEqual({ kind: 'refused', message: 'plain' });
  });

  it('skips with nothing waiting, and sendSheet skips with nothing open', async () => {
    await expect(resendSheet(landed)).resolves.toEqual({ kind: 'skipped' });
    await expect(sendSheet(landed)).resolves.toEqual({ kind: 'skipped' });
    expect(landed).not.toHaveBeenCalled();
  });

  it('sendSheet is *Post* itself: it needs no earlier failure, and refuses an edit', async () => {
    setSheet(openSheet());
    await expect(sendSheet(landed)).resolves.toEqual({ ...POSTED, stillOpen: true });
    setSheet(
      postSheetForEdit(
        { reportId: 'r', waterBodyId: 'wb1', skateEndTime: Date.now(), photoIds: [] },
        null,
        Date.now(),
        mint,
      ),
    );
    await expect(sendSheet(landed)).resolves.toEqual({ kind: 'skipped' });
  });
});

async function pickPhotoThenFail(): Promise<string> {
  const photo = await pickPhoto({ pool: true });
  const post = readStoredSheet(Date.now())?.sheet as PostSheet;
  setSheetAttempt(attemptAt(post));
  await whenSheetPhotosSettled();
  return photo.id;
}

/** A send held open, so a test can do things while it is out. */
function heldSend() {
  let answer: (outcome: SheetSendOutcome) => void = () => {};
  const send = vi.fn(
    () =>
      new Promise<SheetSendOutcome>((resolve) => {
        answer = resolve;
      }),
  );
  return { send, answer: (outcome: SheetSendOutcome) => answer(outcome) };
}

describe('one send at a time', () => {
  it('a reconnect that fires twice sends once, and a manual press does not double it', async () => {
    failedOffline();
    const { send, answer } = heldSend();
    const first = resendSheet(send);
    expect(getSheetResend()).toBe('sending');
    await expect(resendSheet(send)).resolves.toEqual({ kind: 'skipped' });
    await expect(sendSheet(send)).resolves.toEqual({ kind: 'skipped' });
    expect(send).toHaveBeenCalledTimes(1);
    answer(POSTED);
    await expect(first).resolves.toEqual({ ...POSTED, stillOpen: true });
  });

  it('takes no change while it is out — it would close with the sheet', async () => {
    const post = failedOffline('As sent');
    const { send, answer } = heldSend();
    const flight = resendSheet(send);
    updateSheet((p) => ({ ...p, title: 'Typed meanwhile' }));
    expect(readStoredSheet(Date.now())?.sheet.title).toBe('As sent');
    answer({ kind: 'refused', message: 'No connection.', draft: attemptAt(post) });
    await flight;
    updateSheet((p) => ({ ...p, title: 'Typed after' }));
    expect(readStoredSheet(Date.now())?.sheet.title).toBe('Typed after');
  });

  it('an answer about a sheet since replaced leaves the new sheet alone', async () => {
    const post = failedOffline();
    const { send, answer } = heldSend();
    const flight = resendSheet(send);
    const next = { ...openSheet(), title: 'The new one' };
    setSheet(next);
    expect(getSheetResend()).toBe('none');
    updateSheet((p) => ({ ...p, dirty: true }));
    expect(readStoredSheet(Date.now())?.sheet.dirty).toBe(true);
    answer({ kind: 'refused', message: 'No connection.', draft: attemptAt(post) });
    await flight;
    expect(getSheetAttempt()).toBeNull();
    expect(readStoredSheet(Date.now())?.sheet.draftId).toBe(next.draftId);
  });

  it('a landed answer about a replaced sheet does not close the new one', async () => {
    failedOffline();
    const { send, answer } = heldSend();
    const flight = resendSheet(send);
    const next = openSheet();
    setSheet(next);
    answer(POSTED);
    await expect(flight).resolves.toEqual({ ...POSTED, stillOpen: false });
    expect(readStoredSheet(Date.now())?.sheet.draftId).toBe(next.draftId);
  });

  it('an account change mid-send leaves the next account with nothing of it', async () => {
    const post = failedOffline();
    const { send, answer } = heldSend();
    const flight = resendSheet(send);
    bindSheetOwner('user_b');
    answer({ kind: 'refused', message: 'No connection.', draft: attemptAt(post) });
    await flight;
    expect(getSheetAttempt()).toBeNull();
    expect(getSheetResend()).toBe('none');
  });

  it('a Post that lands after its author’s account changed does not come back as a draft', async () => {
    failedOffline();
    await pickPhotoThenFail();
    const { send, answer } = heldSend();
    const flight = resendSheet(send);
    bindSheetOwner('user_b');
    answer(POSTED);
    await expect(flight).resolves.toEqual({ ...POSTED, stillOpen: false });
    await whenSheetPhotosSettled();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(fake.rows.size).toBe(0);
    bindSheetOwner('user_a');
    await expect(restoreStoredSheet(Date.now())).resolves.toBeNull();
  });

  it('a sign-out mid-send stays signed out', async () => {
    failedOffline();
    const { send, answer } = heldSend();
    const flight = resendSheet(send);
    forgetSheet();
    answer(POSTED);
    await flight;
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('tells a subscriber each state as it goes', async () => {
    const { result } = renderHook(() => useSheetResend());
    expect(result.current).toBe('none');
    act(() => {
      failedOffline();
    });
    expect(result.current).toBe('waiting');
    const { send, answer } = heldSend();
    let flight: Promise<unknown> = Promise.resolve();
    act(() => {
      flight = resendSheet(send);
    });
    expect(result.current).toBe('sending');
    await act(async () => {
      answer(POSTED);
      await flight;
    });
    expect(result.current).toBe('none');
  });
});

/** The founder's comment read literally: it resends itself — across a reload too. */
describe('across a reload', () => {
  it('a Post waiting to send is still waiting, if the caller passes it on', async () => {
    failedOffline('As pressed');
    reloadPage('user_a');
    const restored = await restoreStoredSheet(Date.now());
    expect(restored?.resendArmed).toBe(true);
    setSheet(restored?.sheet ?? null, restored?.attempt ?? null, restored?.resendArmed);
    expect(getSheetResend()).toBe('waiting');
    await resendSheet(landed);
    expect((landed.mock.calls[0] as unknown[])[0]).toMatchObject({ title: 'As pressed' });
  });

  it('a route that does not pass it on keeps today’s behavior: nothing goes out alone', async () => {
    failedOffline();
    reloadPage('user_a');
    const stored = readStoredSheet(Date.now());
    expect(stored?.resendArmed).toBe(true);
    setSheet(stored?.sheet ?? null, stored?.attempt ?? null);
    expect(getSheetResend()).toBe('none');
  });

  it('an edit made before the reload stays disarmed after it', async () => {
    failedOffline();
    updateSheet((p) => ({ ...p, title: 'Still writing' }));
    reloadPage('user_a');
    const restored = await restoreStoredSheet(Date.now());
    expect(restored?.resendArmed).toBe(false);
    setSheet(restored?.sheet ?? null, restored?.attempt ?? null, restored?.resendArmed);
    expect(getSheetResend()).toBe('none');
  });

  it('a restore that brought every photo back stays armed', async () => {
    failedOffline();
    await pickPhotoThenFail();
    reloadPage('user_a');
    const restored = await restoreStoredSheet(Date.now());
    expect(restored?.photosLost).toBe(0);
    expect(restored?.resendArmed).toBe(true);
  });

  /** A Post that quietly went out without the photo the author attached is worse than one that waited. */
  it('a restore that lost a photo disarms an unsent Post', async () => {
    failedOffline();
    await pickPhotoThenFail();
    reloadPage('user_a');
    await whenSheetPhotosSettled();
    fake.rows.clear();
    const restored = await restoreStoredSheet(Date.now());
    expect(restored?.photosLost).toBe(1);
    expect(restored?.resendArmed).toBe(false);
    setSheet(restored?.sheet ?? null, restored?.attempt ?? null, restored?.resendArmed);
    expect(getSheetResend()).toBe('none');
  });

  it('the synchronous read, which never brings photos, disarms it the same way', async () => {
    failedOffline();
    await pickPhotoThenFail();
    expect(readStoredSheet(Date.now())?.resendArmed).toBe(false);
  });

  it('a sent Post stays armed even so: it cannot change, and only a retry finds out', async () => {
    const post = openSheet();
    setSheet(post);
    await pickPhoto({ pool: true });
    setSheetAttempt(attemptAt(post, { status: 'creating' }));
    await whenSheetPhotosSettled();
    reloadPage('user_a');
    await whenSheetPhotosSettled();
    fake.rows.clear();
    const restored = await restoreStoredSheet(Date.now());
    expect(restored?.photosLost).toBe(1);
    expect(restored?.resendArmed).toBe(true);
  });

  it('a stored flag over a parked attempt is not a resend', async () => {
    const post = openSheet();
    setSheet(post);
    setSheetAttempt(attemptAt(post, { status: 'error' }));
    const raw = JSON.parse(window.localStorage.getItem(KEY) as string);
    window.localStorage.setItem(KEY, JSON.stringify({ ...raw, resendArmed: true }));
    reloadPage('user_a');
    const restored = await restoreStoredSheet(Date.now());
    setSheet(restored?.sheet ?? null, restored?.attempt ?? null, restored?.resendArmed);
    expect(getSheetResend()).toBe('none');
  });

  it('never reaches another account', async () => {
    failedOffline();
    reloadPage('user_b');
    await expect(restoreStoredSheet(Date.now())).resolves.toBeNull();
    expect(getSheetResend()).toBe('none');
    await expect(resendSheet(landed)).resolves.toEqual({ kind: 'skipped' });
    expect(landed).not.toHaveBeenCalled();
  });
});

describe('a change for a draft that may not be the open sheet (`updateDraft`)', () => {
  const titled = (title: string) => (p: PostSheet) => ({ ...p, title });
  const editOf = () =>
    postSheetForEdit(
      { reportId: 'rep', waterBodyId: 'wb1', skateEndTime: 1, photoIds: [] },
      null,
      Date.now(),
      mint,
    );

  it('changes the open one as an author’s change does, disarming a resend', async () => {
    const post = failedOffline();
    await expect(updateDraft(post.draftId, titled('Changed'))).resolves.toBe('changed');
    expect(getSheet()?.title).toBe('Changed');
    expect(getSheetResend()).toBe('none');
  });

  it('changes one an edit has the screen from where it’s stored, its photos kept, and leaves the edit alone', async () => {
    const post = failedOffline();
    const reportId = post.reports[0]?.id as string;
    const placed = await pickPhoto({ reportId });
    const loose = await pickPhoto({ pool: true });
    setSheetAttempt(attemptAt(post));
    const edit = editOf();
    setSheet(edit);
    await expect(updateDraft(post.draftId, (p) => p)).resolves.toBe('changed');
    expect(readStoredSheet(Date.now())?.sheet.title).toBe('As pressed');
    await expect(updateDraft(post.draftId, titled('Changed'))).resolves.toBe('changed');
    expect(getSheet()).toBe(edit);
    await whenSheetPhotosSettled();
    setSheet(null);
    const back = await restoreStoredSheet(Date.now());
    expect(back).toMatchObject({ photosLost: 0, resendArmed: false, sheet: { title: 'Changed' } });
    expect(back?.attempt?.id).toBe(post.draftId);
    expect(back?.sheet.reports[0]?.photos.map((p) => p.id)).toEqual([placed.id]);
    expect(back?.sheet.photos?.map((p) => p.id)).toEqual([loose.id]);
  });

  it('waits out a restore of it, so neither undoes the other', async () => {
    const post = failedOffline();
    await pickPhoto({ pool: true });
    await whenSheetPhotosSettled();
    reloadPage('user_a');
    const restored = restoreStoredSheet(Date.now()).then((r) => {
      if (r !== null) setSheet(r.sheet, r.attempt, r.resendArmed);
    });
    const changed = updateDraft(post.draftId, titled('Changed'));
    await restored;
    expect(getSheet()?.title).toBe('As pressed');
    await expect(changed).resolves.toBe('changed');
    expect(getSheet()?.title).toBe('Changed');
    expect(getSheet()?.photos).toHaveLength(1);
  });

  it('waits out a send of it: refused, it takes the change; posted, it’s gone', async () => {
    const post = failedOffline();
    let answer: (o: SheetSendOutcome) => void = () => {};
    const sent = () => sendSheet(() => new Promise((resolve) => (answer = resolve)));
    const first = sent();
    const changed = updateDraft(post.draftId, titled('Changed'));
    answer({ kind: 'refused', message: 'No.', draft: attemptAt(post) });
    await first;
    await expect(changed).resolves.toBe('changed');
    expect(getSheet()?.title).toBe('Changed');
    const second = sent();
    const update = vi.fn(titled('Never'));
    const late = updateDraft(post.draftId, update);
    answer(POSTED);
    await second;
    await expect(late).resolves.toBe('gone');
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses one that went out and may be live, open or stored', async () => {
    const post = failedOffline();
    setSheetAttempt(attemptAt(post, { status: 'creating' }));
    await expect(updateDraft(post.draftId, titled('No'))).resolves.toBe('gone');
    setSheet(editOf());
    await expect(updateDraft(post.draftId, titled('No'))).resolves.toBe('gone');
    expect(readStoredSheet(Date.now())?.sheet.title).toBe('As pressed');
  });

  it('refuses one thrown away, another account’s, unreadable, or that the browser won’t store', async () => {
    const post = failedOffline();
    setSheet(editOf());
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    await expect(updateDraft(post.draftId, titled('No room'))).resolves.toBe('unsaved');
    write.mockRestore();
    const record = JSON.parse(window.localStorage.getItem(KEY) as string);
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ ...record, sheet: { ...record.sheet, reports: [null] } }),
    );
    await expect(updateDraft(post.draftId, titled('No'))).resolves.toBe('gone');
    window.localStorage.removeItem(KEY);
    await expect(updateDraft(post.draftId, titled('No'))).resolves.toBe('gone');

    const other = failedOffline();
    let answer: (o: SheetSendOutcome) => void = () => {};
    const sending = sendSheet(() => new Promise((resolve) => (answer = resolve)));
    const late = updateDraft(other.draftId, titled('No'));
    bindSheetOwner('user_b');
    answer({ kind: 'refused', message: 'No.', draft: attemptAt(other) });
    await sending;
    await expect(late).resolves.toBe('gone');
  });
});

describe('files given to a Post owed a resend', () => {
  it('come first: one that’s refused leaves the resend to go, one that lands leaves Post to the author', async () => {
    resetGpxRunsForTests();
    const post = failedOffline();
    const give = (name: string) =>
      startGpxRun(post.draftId, post.reports[0]?.id as string, new File([''], name)) as GpxRun;
    const landing = give('a.gpx');
    const held = resendSheet(landed);
    expect(getSheetResend()).toBe('waiting');
    await updateDraft(post.draftId, (p) => ({ ...p, title: 'With its track' }));
    endGpxRun(landing);
    await expect(held).resolves.toEqual({ kind: 'skipped' });

    const again = failedOffline();
    const run = startGpxRun(again.draftId, 'r', new File([''], 'd.gpx')) as GpxRun;
    const other = startGpxRun(again.draftId, 'r', new File([''], 'e.gpx')) as GpxRun;
    const going = resendSheet(landed);
    endGpxRun(run);
    await Promise.resolve();
    expect(landed).not.toHaveBeenCalled();
    endGpxRun(other);
    await expect(going).resolves.toMatchObject({ kind: 'posted' });
    expect(landed).toHaveBeenCalledTimes(1);
  });

  it('one to be given again takes the resend back, wherever the draft is, but never a sent Post’s', async () => {
    const post = failedOffline();
    await disarmDraft(post.draftId);
    expect(getSheetResend()).toBe('none');
    expect(getSheet()).toEqual(post);

    // In the stored record, under an edit.
    const under = failedOffline();
    setSheet(
      postSheetForEdit(
        { reportId: 'rep', waterBodyId: 'morey', skateEndTime: 1, photoIds: [] },
        null,
        Date.now(),
        mint,
      ),
    );
    expect(readStoredSheet(Date.now())?.resendArmed).toBe(true);
    await disarmDraft(under.draftId);
    expect(readStoredSheet(Date.now())?.resendArmed).toBe(false);

    // While it's being sent: the answer would have it wait again.
    setSheet(null);
    const going = failedOffline();
    let answer: (outcome: SheetSendOutcome) => void = () => {};
    const flight = resendSheet(() => new Promise((resolve) => (answer = resolve)));
    const disarmed = disarmDraft(going.draftId);
    answer({ kind: 'refused', message: 'No connection.', draft: attemptAt(going) });
    await Promise.all([flight, disarmed]);
    expect(getSheetResend()).toBe('none');

    // It may be live: only a retry finds out.
    const sent = failedOffline();
    setSheetAttempt(attemptAt(sent, { status: 'creating' }));
    await disarmDraft(sent.draftId);
    expect(getSheetResend()).toBe('waiting');

    // Owed none, so nothing is written over what another tab has stored since.
    const plain = openSheet();
    setSheet(plain);
    window.localStorage.setItem(KEY, 'the other tab’s');
    await disarmDraft(plain.draftId);
    expect(window.localStorage.getItem(KEY)).toBe('the other tab’s');
  });
});
