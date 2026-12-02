import type { ReactNode } from 'react';

/**
 * ***Send a test to me*** (B01-8g-2, N5 (a), D389; W-B): the action bar's press, for a viewer with
 * `machinery.notifications` (admins). Calls `machineryNotifications.sendTest`; a refusal (anyone's
 * press under a minute ago, nowhere to send it) is the server's sentence as a toast, never inline
 * (D268); the accepted press says so in a toast and the *To staff* list shows the test row filling in
 * (`pending` until its sends finish, or until the action limit passes for one killed mid-send:
 * `abandonTest`). A real send to the presser's own phones and address, straight through the
 * transports (Expo, Resend): no queue row, no inbox row.
 *
 * The seams: the props are the contract; the body draws nothing until W-B.
 */
export type SendTestActionProps = {
  /** After an accepted press: open *To staff* on the test's record. */
  onSent: (mailId: string) => void;
};

export function SendTestAction(_props: SendTestActionProps): ReactNode {
  return null;
}
