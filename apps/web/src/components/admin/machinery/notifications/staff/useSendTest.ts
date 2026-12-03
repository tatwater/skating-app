import { api } from '@skating/convex/api';
import { useMutation } from 'convex/react';
import { useCallback, useMemo } from 'react';

import type { ToastManager } from '@/components/kit/toast';
import { useRole } from '@/lib/useRole';
import { said } from '../../../said';
import { type Receipt, useUndo } from '../../../shell/undo';
import type { SendTestReceipt } from '../notificationsModel';
import * as W from './staffWords';

/**
 * ***Send a test to me*'s one write path** (B01-8g-2, N5 (a), D389): `machineryNotifications.sendTest`
 * (`machinery.notifications`, admins). A refusal — the server's sentence (a test went out under a
 * minute ago, anyone's; nowhere to send it), a throw, a failed send — is one toast titled *Test not
 * sent*, in the server's own words, wherever the operator is (D268); never inline. A landing raises
 * the receipt (*Test on its way*) with no Undo — a send can't be taken back, and the audit row says
 * who pressed it — and answers the test's record id, for the page to open *To staff* on it.
 *
 * A real send: the stories and tests drive a fake server, never the mutation.
 */

/** The write, as this path calls it (a story or a test fakes it). */
export type SendTestServer = { sendTest: () => Promise<SendTestReceipt> };

/** The real server: the mutation. */
export function useSendTestServer(): SendTestServer {
  const mutate = useMutation(api.machineryNotifications.sendTest);
  return useMemo(() => ({ sendTest: () => mutate({}) }), [mutate]);
}

/** What the press calls: the test's record id when it landed, else `null` (its toast said why). */
export type SendTestWrite = () => Promise<string | null>;

export function useSendTest({
  server,
  announce,
  userId,
  manager,
}: {
  server: SendTestServer;
  announce: (receipt: Receipt) => Promise<void>;
  /** The presser, whose own record the audit row is on (the receipt's target; nothing is looked up). */
  userId: string | undefined;
  manager?: ToastManager;
}): SendTestWrite {
  return useCallback(async () => {
    const sent = await said(
      () => server.sendTest(),
      (why) => ({ title: W.NOT_SENT, description: why }),
      manager !== undefined ? { manager } : {},
    );
    if (!sent.landed) return null;
    void announce({
      title: W.SENT_TOAST,
      description: W.SENT_TOAST_LINE,
      target: { targetType: 'user', targetId: userId ?? '' },
      actionId: sent.value.actionId,
      undoable: false,
    }).catch(() => {});
    return sent.value.mailId;
  }, [server, announce, userId, manager]);
}

/** The press, wired: the real mutation and the console's receipts. */
export function useLiveSendTest(): SendTestWrite {
  const server = useSendTestServer();
  const { announce } = useUndo();
  const { userId } = useRole();
  return useSendTest({ server, announce, userId });
}
