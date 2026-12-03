import { type ReactNode, useState } from 'react';

import { ActionBar } from '@/components/kit/action-bar';
import * as W from './staffWords';
import { type SendTestWrite, useLiveSendTest } from './useSendTest';

/**
 * ***Send a test to me*** (B01-8g-2, N5 (a), D389; W-B): the action bar's press, for a viewer with
 * `machinery.notifications` (admins). Calls `machineryNotifications.sendTest`; a refusal (your own
 * press under a minute ago, nowhere to send it) is the server's sentence as a toast, never inline
 * (D268); the accepted press says so in a toast and the *To staff* list shows the test row filling in
 * (`pending` until its sends finish, or until the action limit passes for one killed mid-send:
 * `abandonTest`). A real send to the presser's own phones and address, straight through the
 * transports (Expo, Resend): no queue row, no inbox row.
 *
 * Drawn only where the page hands it in (the capability is the page's check). The bar's *Delivery*
 * group with its one button, no key of its own (the page binds none for it); busy while the press is
 * out, and a second press then does nothing — one send per press.
 */
export type SendTestActionProps = {
  /** After an accepted press: open *To staff* on the test's record. */
  onSent: (mailId: string) => void;
};

export function SendTestAction({ onSent }: SendTestActionProps): ReactNode {
  const send = useLiveSendTest();
  return <SendTestBar send={send} onSent={onSent} />;
}

/** The bar, from its write: what the wired press draws, and what a story drives with a fake. */
export function SendTestBar({
  send,
  onSent,
}: {
  send: SendTestWrite;
  onSent: (mailId: string) => void;
}): ReactNode {
  // While out, the kit's bar draws the button busy and lets no press through (its `loading`).
  const [busy, setBusy] = useState(false);
  return (
    <ActionBar
      data-slot="send-test-bar"
      aria-label={W.BAR}
      groups={[
        {
          id: 'delivery',
          label: W.BAR,
          items: [
            {
              id: 'send-test',
              label: W.SEND_TEST,
              hotkey: null,
              what: W.SEND_TEST_WHAT,
              loading: busy,
              onPress: () => {
                setBusy(true);
                void send()
                  .then((mailId) => {
                    if (mailId !== null) onSent(mailId);
                  })
                  .finally(() => setBusy(false));
              },
            },
          ],
        },
      ]}
    />
  );
}
