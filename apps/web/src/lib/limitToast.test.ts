import { limitRefusal, SERVER_TROUBLE_WORDS } from '@skating/core';
import { ConvexError } from 'convex/values';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toastSaveRefusal } from '../components/skater/onboarding/consentRefusal';
import { limitToasted, toastLimitRefusal, toastServerRefusal } from './limitToast';

const toast = vi.hoisted(() => vi.fn());
vi.mock('../components/kit/toast', () => ({ toast }));

const NOW = Date.UTC(2027, 0, 12, 15);
const refused = () => new ConvexError(limitRefusal('comment', NOW + 20 * 60_000, NOW));

beforeEach(() => toast.mockClear());

describe('a limit’s refusal reaches a toast (B07-2)', () => {
  it('in its own words, one toast per limit', () => {
    expect(toastLimitRefusal(refused())).toBe(true);
    expect(toast).toHaveBeenCalledWith({
      title: expect.stringMatching(/in about 20 minutes/),
      tone: 'bad',
      id: 'limit:comment',
    });
  });

  it('leaves any other error to its caller', () => {
    expect(toastLimitRefusal(new ConvexError('Target not found'))).toBe(false);
    expect(toastLimitRefusal(new Error('offline'))).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it('any no from the server is said, and silence is left to the caller', () => {
    expect(toastServerRefusal(refused())).toBe(true);
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'limit:comment' }));
    expect(toastServerRefusal(new ConvexError('That report isn’t yours.'))).toBe(true);
    expect(toast).toHaveBeenLastCalledWith({ title: 'That report isn’t yours.', tone: 'bad' });
    expect(toastServerRefusal(new Error('[Request ID: abc] Server Error'))).toBe(true);
    expect(toast).toHaveBeenLastCalledWith({ title: SERVER_TROUBLE_WORDS, tone: 'bad' });
    toast.mockClear();
    expect(toastServerRefusal(new TypeError('Failed to fetch'))).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it('a wrapped call toasts and still throws, so the caller keeps its own handling', async () => {
    const error = refused();
    const send = limitToasted(async (_body: string) => {
      throw error;
    });
    await expect(send('Glass by the beach.')).rejects.toBe(error);
    expect(toast).toHaveBeenCalledOnce();
    await expect(limitToasted(async () => 'ok')()).resolves.toBe('ok');
  });

  it('a welcome step’s save says the limit’s words, not its own “not saved”', () => {
    const error = new ConvexError(limitRefusal('baseChange', NOW + 3_600_000, NOW));
    toastSaveRefusal(error, 'Your home wasn’t saved.');
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: error.data.message, tone: 'bad' }),
    );
  });
});
