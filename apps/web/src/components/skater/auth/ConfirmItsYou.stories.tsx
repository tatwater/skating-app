import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../kit/alert-dialog';
import { Button } from '../../kit/button';
import { Toaster } from '../../kit/toast';
import { ConfirmItsYouDialog, type ConfirmRequest } from './ConfirmItsYou';
import type { ConfirmResult, ConfirmWay, Verifier } from './confirmWays';

/**
 * **Confirm it's you** (D490): the dialog Clerk's reverification opens over Settings, ours in place
 * of Clerk's stock one. Each story drives it against a stand-in for Clerk's session: any code but
 * `419207` is wrong, and every call takes a beat so the busy states draw. With a passkey on the
 * account it leads, as Clerk's own does; in *Passkey closed* its sheet is closed the first time.
 */
const meta = {
  title: 'Skater/Sign-in/Confirm it’s you',
  globals: { surface: 'skater', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const RIGHT = '419207';
const EMAIL: ConfirmWay = { kind: 'email', id: 'idn_primary', to: 'kate@example.com' };
const PHONE: ConfirmWay = { kind: 'phone', id: 'idn_phone', tail: '0123' };
const PASSKEY: ConfirmWay = { kind: 'passkey' };

const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

function storyVerifier(
  ways: ConfirmWay[] = [EMAIL, PHONE],
  { closeFirstSheet = false }: { closeFirstSheet?: boolean } = {},
): Verifier {
  let sheets = 0;
  return {
    start: async () => {
      await pause();
      return { ok: true, next: { stage: 'first', ways } };
    },
    send: async () => {
      await pause();
      return { ok: true };
    },
    attempt: async (_stage, _way, code): Promise<ConfirmResult> => {
      await pause();
      return code === RIGHT ? { ok: true, next: 'done' } : { ok: false, failure: 'wrong_code' };
    },
    passkey: async () => {
      await pause();
      sheets += 1;
      return closeFirstSheet && sheets === 1 ? null : { ok: true, next: 'done' };
    },
    finish: async () => {
      await pause();
    },
  };
}

/** A page behind the dialog that says how the last request ended, and can ask again. */
function Stage({ ways, closeFirstSheet }: { ways?: ConfirmWay[]; closeFirstSheet?: boolean }) {
  const [verifier] = useState(() => storyVerifier(ways, { closeFirstSheet }));
  const [request, setRequest] = useState<ConfirmRequest | null>({ id: 1, level: 'second_factor' });
  const [said, setSaid] = useState('Waiting');
  return (
    <div className="flex min-h-screen flex-col items-start gap-(--space-3) bg-bg p-(--space-8) text-fg">
      <Button onClick={() => setRequest({ id: (request?.id ?? 1) + 1, level: 'second_factor' })}>
        Add a passkey
      </Button>
      <output aria-label="Outcome">{said}</output>
      <ConfirmItsYouDialog
        request={request}
        verifier={verifier}
        passkeys
        onConfirmed={() => {
          setRequest(null);
          setSaid('Confirmed: the passkey goes on');
        }}
        onCancel={() => {
          setRequest(null);
          setSaid('Canceled: nothing changed');
        }}
      />
      <Toaster />
    </div>
  );
}

const dialog = () => within(document.body).findByRole('dialog', { name: 'Confirm it’s you' });
const inCode = () =>
  expect(document.activeElement?.closest('[data-slot="code-input"]')).not.toBeNull();
/**
 * *Send a new code* at the height and width of the other ways under it: measured at once, so no
 * node is held across an await.
 */
async function expectResendMatches(other: RegExp) {
  const d = within(await dialog());
  const r = (el: Element) => el.getBoundingClientRect();
  const resend = r(d.getByRole('button', { name: /^Send a new code/ }));
  const sibling = r(d.getByRole('button', { name: other }));
  await expect(Math.round(resend.width)).toBe(Math.round(sibling.width));
  await expect(Math.round(resend.height)).toBe(Math.round(sibling.height));
}

const firstSlot = async () =>
  within(await dialog()).getByRole('textbox', { name: 'Code' }) as HTMLInputElement;

/** Waiting for the code: emailed at once, the address named, focus in the slots, the clock running. */
export const WaitingForCode: Story = {
  render: () => <Stage />,
  play: async () => {
    const d = within(await dialog());
    await d.findByText(/We’ve emailed a code to/);
    await expect(d.getByText('kate@example.com')).toBeVisible();
    await waitFor(inCode);
    await expect(d.getByRole('button', { name: /Send a new code · 0:\d\d/ })).toBeDisabled();
    await expect(d.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    await expect(d.queryByText(/Verification required|Secured by Clerk/)).toBeNull();
    await expectResendMatches(/^Text me a code$/);
  },
};

/** A wrong code: amber under the slots in sign-in's words, Confirm off until the code changes. */
export const WrongCode: Story = {
  render: () => <Stage />,
  play: async () => {
    const d = within(await dialog());
    await waitFor(inCode);
    await userEvent.keyboard('000000{Enter}');
    await expect(await d.findByRole('alert')).toHaveTextContent('That code doesn’t match');
    await expect(d.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    await expect(d.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
    await expectResendMatches(/^Text me a code$/);
  },
};

/** A new code after a wrong one: the clock starts again and the refusal goes. */
export const Resend: Story = {
  render: () => <Stage />,
  play: async (context) => {
    await WrongCode.play?.(context);
    const d = within(await dialog());
    await userEvent.click(d.getByRole('button', { name: 'Send a new code' }));
    await expect(await d.findByRole('button', { name: /Send a new code · 0:\d\d/ })).toBeDisabled();
    await expect(d.queryByRole('alert')).toBeNull();
  },
};

/** Another way: a texted code to the number on the account, and the email offered back. */
export const AnotherWay: Story = {
  render: () => <Stage />,
  play: async () => {
    const d = within(await dialog());
    await d.findByText(/We’ve emailed a code to/);
    await userEvent.click(d.getByRole('button', { name: 'Text me a code' }));
    await d.findByText(/We’ve texted a code to the number ending in/);
    await expect(d.getByRole('button', { name: 'Email me a code' })).toBeVisible();
    await waitFor(inCode);
    await expectResendMatches(/^Email me a code$/);
  },
};

/** The right code: the dialog closes and the change goes ahead, with no second press. */
export const Success: Story = {
  render: () => <Stage />,
  play: async ({ canvasElement }) => {
    await dialog();
    await waitFor(inCode);
    (await firstSlot()).focus();
    await userEvent.paste(RIGHT);
    await userEvent.keyboard('{Enter}');
    await waitFor(() =>
      expect(within(canvasElement).getByRole('status', { name: 'Outcome' })).toHaveTextContent(
        'Confirmed',
      ),
    );
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull());
  },
};

/** Esc cancels: nothing changes, and nothing is said. */
export const Canceled: Story = {
  render: () => <Stage />,
  play: async ({ canvasElement }) => {
    await dialog();
    await waitFor(inCode);
    await userEvent.keyboard('{Escape}');
    await waitFor(() =>
      expect(within(canvasElement).getByRole('status', { name: 'Outcome' })).toHaveTextContent(
        'Canceled',
      ),
    );
  },
};

const PASSKEY_LINE =
  'Confirm with your passkey. Your device may ask for your fingerprint, face or screen lock.';
const WITH_PASSKEY = [EMAIL, PHONE, PASSKEY];

/** A passkey on the account leads: one button for the browser's sheet, the codes under it. */
export const PasskeyFirst: Story = {
  render: () => <Stage ways={WITH_PASSKEY} />,
  play: async ({ canvasElement }) => {
    const d = within(await dialog());
    await d.findByText(PASSKEY_LINE);
    const lead = d.getByRole('button', { name: 'Use your passkey' });
    await waitFor(() => expect(lead).toHaveFocus());
    await expect(d.queryByRole('textbox', { name: 'Code' })).toBeNull();
    await expect(d.getByRole('button', { name: 'Email me a code' })).toBeVisible();
    await expect(d.getByRole('button', { name: 'Text me a code' })).toBeVisible();
    await expect(d.queryByText(/Use another method|Secured by Clerk/)).toBeNull();
    await userEvent.click(lead);
    await waitFor(() =>
      expect(within(canvasElement).getByRole('status', { name: 'Outcome' })).toHaveTextContent(
        'Confirmed',
      ),
    );
  },
};

/** The browser's passkey sheet closed: said under the line, and the emailed code a press away. */
export const PasskeyClosed: Story = {
  render: () => <Stage ways={WITH_PASSKEY} closeFirstSheet />,
  play: async () => {
    const d = within(await dialog());
    await userEvent.click(await d.findByRole('button', { name: 'Use your passkey' }));
    await d.findByText(
      'The passkey check didn’t finish. Try your passkey again, or get a code instead.',
    );
    await userEvent.click(d.getByRole('button', { name: 'Email me a code' }));
    await d.findByText(/We’ve emailed a code to/);
    await expect(d.getByRole('button', { name: 'Use a passkey' })).toBeVisible();
    await waitFor(inCode);
  },
};

/** An account whose only way here is a passkey: its own button, no code. */
export const PasskeyOnly: Story = {
  render: () => <Stage ways={[PASSKEY]} />,
  play: async () => {
    const d = within(await dialog());
    await d.findByText(PASSKEY_LINE);
    await expect(d.queryByRole('textbox', { name: 'Code' })).toBeNull();
    await expect(d.queryByText('or')).toBeNull();
  },
};

/**
 * Removing a passkey, confirmed with that same passkey: ours opens over the confirm, which stays
 * open while its change runs, leads with the passkey, and the removal finishes and the confirm closes.
 */
export const RemovingThisPasskey: Story = {
  render: function Render() {
    const [verifier] = useState(() => storyVerifier(WITH_PASSKEY));
    const [alert, setAlert] = useState(true);
    const [busy, setBusy] = useState(false);
    const [request, setRequest] = useState<ConfirmRequest | null>(null);
    const [said, setSaid] = useState('Waiting');
    return (
      <div className="min-h-screen bg-bg p-(--space-8) text-fg">
        <output aria-label="Outcome">{said}</output>
        <AlertDialog open={alert} onOpenChange={setAlert}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove this passkey?</AlertDialogTitle>
              <AlertDialogDescription>
                You won’t be able to sign in with Pixel 9 anymore.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel />
              <AlertDialogAction
                loading={busy}
                onClick={() => {
                  setBusy(true);
                  setRequest({ id: 1, level: 'second_factor' });
                }}
              >
                Remove passkey
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <ConfirmItsYouDialog
          request={request}
          verifier={verifier}
          passkeys
          onConfirmed={() => {
            setRequest(null);
            setBusy(false);
            setAlert(false);
            setSaid('Removed');
          }}
          onCancel={() => {
            setRequest(null);
            setBusy(false);
          }}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const body = within(document.body);
    await userEvent.click(await body.findByRole('button', { name: 'Remove passkey' }));
    const d = within(await dialog());
    await d.findByText(PASSKEY_LINE);
    await userEvent.click(d.getByRole('button', { name: 'Use your passkey' }));
    await waitFor(() =>
      expect(within(canvasElement).getByRole('status', { name: 'Outcome' })).toHaveTextContent(
        'Removed',
      ),
    );
    await waitFor(() => expect(body.queryByRole('alertdialog')).toBeNull());
  },
};
