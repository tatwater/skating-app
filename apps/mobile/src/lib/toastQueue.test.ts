import { describe, expect, it } from 'vitest';
import {
  announceToast,
  dismissToast,
  EMPTY_TOASTS,
  limitToastKey,
  onAnnouncedToast,
  pushToast,
  TOAST_WAITING_MAX,
} from './toastQueue';

const t = (id: number, message = `m${id}`) => ({ id, message });

describe('pushToast', () => {
  it('shows the first at once and queues the rest in order', () => {
    let q = pushToast(EMPTY_TOASTS, t(1));
    expect(q.current).toEqual(t(1));
    q = pushToast(q, t(2));
    q = pushToast(q, t(3));
    expect(q.current).toEqual(t(1));
    expect(q.waiting).toEqual([t(2), t(3)]);
  });

  it('says the same words once in a row', () => {
    const q = pushToast(EMPTY_TOASTS, t(1, 'same'));
    expect(pushToast(q, t(2, 'same'))).toBe(q);
    const q2 = pushToast(q, t(3, 'other'));
    expect(pushToast(q2, t(4, 'other'))).toBe(q2);
    expect(pushToast(q2, t(5, 'same')).waiting).toHaveLength(2);
  });

  it('caps the waiting line', () => {
    let q = pushToast(EMPTY_TOASTS, t(0));
    for (let i = 1; i <= TOAST_WAITING_MAX + 2; i++) q = pushToast(q, t(i));
    expect(q.waiting).toHaveLength(TOAST_WAITING_MAX);
  });
});

describe('a keyed toast (one per limit, B07-2)', () => {
  const k = (id: number, message: string) => ({ id, message, key: limitToastKey('report') });

  it('replaces the one up under its key, with a new id so its time starts again', () => {
    const q = pushToast(EMPTY_TOASTS, k(1, 'first'));
    expect(pushToast(q, k(2, 'later'))).toEqual({ current: k(2, 'later'), waiting: [] });
  });

  it('replaces one waiting under its key in its place, and leaves others alone', () => {
    let q = pushToast(EMPTY_TOASTS, t(1));
    q = pushToast(q, k(2, 'first'));
    q = pushToast(q, t(3));
    q = pushToast(q, k(4, 'later'));
    expect(q.waiting).toEqual([k(4, 'later'), t(3)]);
    // A different key is its own toast.
    q = pushToast(q, { id: 5, message: 'photos', key: limitToastKey('photoUpload') });
    expect(q.waiting).toHaveLength(3);
  });
});

describe('announceToast', () => {
  it('reaches every listener until it unsubscribes', () => {
    const heard: [string, string | undefined][] = [];
    const off = onAnnouncedToast((m, key) => heard.push([m, key]));
    announceToast('hello', 'k');
    off();
    announceToast('gone');
    expect(heard).toEqual([['hello', 'k']]);
  });
});

describe('dismissToast', () => {
  it('moves to the next, and ignores a stale id', () => {
    let q = pushToast(pushToast(EMPTY_TOASTS, t(1)), t(2));
    expect(dismissToast(q, 2)).toBe(q);
    q = dismissToast(q, 1);
    expect(q).toEqual({ current: t(2), waiting: [] });
    q = dismissToast(q, 2);
    expect(q).toEqual(EMPTY_TOASTS);
    expect(dismissToast(q, 2)).toBe(q);
  });
});
