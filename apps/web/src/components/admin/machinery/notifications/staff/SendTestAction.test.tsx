import { act, fireEvent, render, screen } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import type { Receipt } from '../../../shell/undo';
import type { SendTestReceipt } from '../notificationsModel';
import * as W from './staffWords';

/**
 * ***Send a test to me***: the bar and its one write path, over a fake server — never the real
 * mutation (a real send). The kit's toast is stood in to read what was said.
 */

const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const { SendTestBar } = await import('./SendTestAction');
const { useSendTest } = await import('./useSendTest');

/** The server's refusals, as `machineryNotifications` words them. */
const TEST_SENT_RECENTLY = 'You just sent a test. Give it a minute.';
const NOWHERE_TO_SEND =
  "There's nowhere to send it yet. Open the app on your phone first, or add an email address.";

const RECEIPT = { actionId: 'k97audit', mailId: 'k57staffmail0001' } as unknown as SendTestReceipt;

const announce = vi.fn<(r: Receipt) => Promise<void>>(async () => {});
const onSent = vi.fn();

function Harness({ sendTest }: { sendTest: () => Promise<SendTestReceipt> }) {
  const send = useSendTest({ server: { sendTest }, announce, userId: 'k12me' });
  return <SendTestBar send={send} onSent={onSent} />;
}

const mount = (sendTest: () => Promise<SendTestReceipt>) =>
  render(<Harness sendTest={sendTest} />, { wrapper: KeysProvider });
const button = () => screen.getByRole('button', { name: new RegExp(W.SEND_TEST) });
const flush = () => act(async () => {});

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  toasts.mockReset();
  announce.mockClear();
  onSent.mockReset();
});

describe('the bar', () => {
  it('is the Delivery group’s one press, with no key of its own', () => {
    mount(async () => RECEIPT);
    expect(screen.getByRole('toolbar', { name: W.BAR })).toHaveTextContent(W.BAR);
    expect(button()).toHaveTextContent(W.SEND_TEST);
    expect(button().querySelector('kbd')).toBeNull();
  });

  it('nothing on it says the test goes through the skaters’ queue or shows in an inbox', () => {
    for (const words of [W.SEND_TEST, W.SEND_TEST_WHAT, W.SENT_TOAST, W.SENT_TOAST_LINE]) {
      expect(words).not.toMatch(/queue|inbox/i);
    }
  });
});

describe('a press', () => {
  it('landed: the receipt with no Undo, and the page opens To staff on the test', async () => {
    const sendTest = vi.fn(async () => RECEIPT);
    mount(sendTest);
    fireEvent.click(button());
    await flush();
    expect(sendTest).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(
      expect.objectContaining({
        title: W.SENT_TOAST,
        description: W.SENT_TOAST_LINE,
        actionId: 'k97audit',
        undoable: false,
        target: { targetType: 'user', targetId: 'k12me' },
      }),
    );
    expect(onSent).toHaveBeenCalledWith('k57staffmail0001');
    expect(toasts).not.toHaveBeenCalled();
  });

  it.each([TEST_SENT_RECENTLY, NOWHERE_TO_SEND])(
    'refused (%s): the server’s sentence in a toast, never inline; nothing opens',
    async (why) => {
      mount(async () => {
        throw new ConvexError(why);
      });
      fireEvent.click(button());
      await flush();
      expect(toasts).toHaveBeenCalledWith(
        expect.objectContaining({ title: W.NOT_SENT, description: why, tone: 'bad' }),
      );
      expect(document.body).not.toHaveTextContent(why);
      expect(onSent).not.toHaveBeenCalled();
      expect(announce).not.toHaveBeenCalled();
    },
  );

  it('a send that failed: the plain line, in a toast', async () => {
    mount(async () => {
      throw new Error('network');
    });
    fireEvent.click(button());
    await flush();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: W.NOT_SENT,
        description: expect.stringMatching(/connection/),
      }),
    );
    expect(document.body).not.toHaveTextContent('network');
  });

  it('busy while out: a second press sends nothing, and it can be pressed again once answered', async () => {
    let answer: (r: SendTestReceipt) => void = () => {};
    const sendTest = vi.fn(
      () =>
        new Promise<SendTestReceipt>((resolve) => {
          answer = resolve;
        }),
    );
    mount(sendTest);
    fireEvent.click(button());
    fireEvent.click(button());
    await flush();
    expect(sendTest).toHaveBeenCalledTimes(1);
    expect(button()).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(button());
    expect(sendTest).toHaveBeenCalledTimes(1);
    await act(async () => answer(RECEIPT));
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(button()).not.toHaveAttribute('aria-busy', 'true');
    fireEvent.click(button());
    await flush();
    expect(sendTest).toHaveBeenCalledTimes(2);
  });
});
