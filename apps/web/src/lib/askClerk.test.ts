/**
 * The question to Clerk, against a stand-in that does what clerk-js was seen to do (6.44 and the 6.50
 * its CDN serves): a 401 ends the session here by itself, a 404 changes nothing, a dead network
 * leaves both calls failing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askClerk } from './askClerk';

type Session = { id: string; getToken: ReturnType<typeof vi.fn> };

function fakeClerk() {
  const session: Session = { id: 'sess_here', getToken: vi.fn(async () => 'a-token') };
  const clerk = {
    session: session as Session | null,
    client: {
      signedInSessions: [{ id: 'sess_here' }] as { id: string }[],
      reload: vi.fn(async () => {}),
    } as { signedInSessions: { id: string }[]; reload: ReturnType<typeof vi.fn> } | undefined,
    setActive: vi.fn(async ({ session: next }: { session: null }) => {
      clerk.session = next;
    }),
  };
  return { clerk, session };
}
const ask = (clerk: ReturnType<typeof fakeClerk>['clerk'], within?: number) =>
  askClerk(clerk as never, within);

describe('askClerk', () => {
  it('asks past the token it holds, and changes nothing when Clerk answers with one', async () => {
    const { clerk, session } = fakeClerk();
    await expect(ask(clerk)).resolves.toBe('live');
    expect(session.getToken).toHaveBeenCalledWith({ skipCache: true });
    expect(clerk.client?.reload).not.toHaveBeenCalled();
    expect(clerk.setActive).not.toHaveBeenCalled();
  });

  it('is over with no session to ask about', async () => {
    const { clerk } = fakeClerk();
    clerk.session = null;
    await expect(ask(clerk)).resolves.toBe('over');
  });

  it.each(['resolves', 'rejects'])(
    'is over when clerk-js ended it itself and the call %s',
    async (how) => {
      const { clerk, session } = fakeClerk();
      session.getToken.mockImplementation(async () => {
        clerk.session = null;
        if (how === 'rejects') throw new Error('401');
        return null;
      });
      await expect(ask(clerk)).resolves.toBe('over');
      expect(clerk.setActive).not.toHaveBeenCalled();
    },
  );

  it('ends one that Clerk refuses and no longer lists', async () => {
    const { clerk, session } = fakeClerk();
    session.getToken.mockRejectedValue(new Error('404'));
    clerk.client?.reload.mockImplementation(async () => {
      if (clerk.client) clerk.client.signedInSessions = [{ id: 'sess_other' }];
    });
    await expect(ask(clerk)).resolves.toBe('over');
    expect(clerk.setActive).toHaveBeenCalledWith({ session: null });
    expect(clerk.session).toBeNull();
  });

  it('is over when the reload is what ended it', async () => {
    const { clerk, session } = fakeClerk();
    session.getToken.mockResolvedValue(null);
    clerk.client?.reload.mockImplementation(async () => {
      clerk.session = null;
    });
    await expect(ask(clerk)).resolves.toBe('over');
    expect(clerk.setActive).not.toHaveBeenCalled();
  });

  it('leaves one Clerk still lists alone, though it gave no token', async () => {
    const { clerk, session } = fakeClerk();
    session.getToken.mockRejectedValue(new Error('403'));
    await expect(ask(clerk)).resolves.toBe('unknown');
    expect(clerk.session).toBe(session);
    expect(clerk.setActive).not.toHaveBeenCalled();
  });

  it('signs nobody out for want of an answer', async () => {
    const { clerk, session } = fakeClerk();
    session.getToken.mockRejectedValue(new Error('offline'));
    clerk.client?.reload.mockRejectedValue(new Error('offline'));
    await expect(ask(clerk)).resolves.toBe('unknown');
    clerk.client = undefined;
    await expect(ask(clerk)).resolves.toBe('unknown');
    expect(clerk.session).toBe(session);
  });

  it('is over when the session went while a check was failing', async () => {
    const { clerk, session } = fakeClerk();
    session.getToken.mockRejectedValue(new Error('404'));
    clerk.client?.reload.mockImplementation(async () => {
      clerk.session = null;
      throw new Error('gone');
    });
    await expect(ask(clerk)).resolves.toBe('over');
  });

  describe('with a wait', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('stops waiting on a network that never answers, and clears up after one that does', async () => {
      const { clerk, session } = fakeClerk();
      await expect(ask(clerk, 4_000)).resolves.toBe('live');
      expect(vi.getTimerCount()).toBe(0);
      session.getToken.mockReturnValue(new Promise(() => {}));
      const answer = ask(clerk, 4_000);
      await vi.advanceTimersByTimeAsync(4_000);
      await expect(answer).resolves.toBe('unknown');
    });
  });
});
