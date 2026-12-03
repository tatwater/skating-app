/**
 * Story support: *To staff* and *Send a test to me* at the size the page gives them — the area under
 * the page's head beside Machinery's lanes on board 6.6 | Staff (1140 × 672 of the 1440 × 900 board),
 * or a phone's 360 — drawn from the fixtures through the tab's own view, a failed read through the
 * pane's own words and toast key, and the press through its own write path over a fake server (never
 * the real mutation: a real send). The page's frame, head and tabs are the page's (W-A's). Story-only;
 * nothing in the app imports it.
 */
import { ConvexError } from 'convex/values';
import { useEffect, useMemo, useState } from 'react';

import { Toaster, toast } from '@/components/kit/toast';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import type { StaffMailRead } from '../notificationsModel';
import { SendTestBar } from './SendTestAction';
import { STAFF_MAIL_FAILED_KEY } from './StaffMailPane';
import { StaffMailView } from './StaffMailView';
import { NOW, STAFF_MAIL, ZONE } from './staffFixtures';
import * as W from './staffWords';
import { useSendTest } from './useSendTest';

export type StaffBoardProps = {
  read?: StaffMailRead | undefined;
  status?: 'loading' | 'failed' | 'view';
  /** The record selected at the start (the URL's `mail`). */
  initial?: string;
  /** A stand-in for the browser's Back: clears the selection as a URL without `mail` would. */
  browserBack?: boolean;
  className?: string;
};

function FailedToast({ on }: { on: boolean }) {
  // Said once the dock is listening (its queue drops a toast added before it subscribes).
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(docked && on ? FAILED_READ : null, W.READ_FAILED, STAFF_MAIL_FAILED_KEY);
  return null;
}

/** The tab, its selection held in state so a story drives it like the page. */
export function StaffBoard({
  read = STAFF_MAIL,
  status = 'view',
  initial,
  browserBack = false,
  className = 'h-[42rem] w-[71.25rem]',
}: StaffBoardProps) {
  const [selected, setSelected] = useState(initial);
  const [linked, setLinked] = useState<string | null>(null);
  return (
    <>
      <div
        data-slot="staff-board"
        data-linked={linked ?? undefined}
        className={`border border-solid border-line bg-bg ${className}`}
      >
        <StaffMailView
          status={status}
          read={status === 'view' ? read : undefined}
          selected={selected}
          onSelect={setSelected}
          onLink={(link) => setLinked(link.to)}
          now={NOW}
          timeZone={ZONE}
        />
      </div>
      {browserBack && (
        <button type="button" data-slot="browser-back" onClick={() => setSelected(undefined)}>
          Back
        </button>
      )}
      <Toaster />
      <FailedToast on={status === 'failed'} />
    </>
  );
}

/** How the fake server answers a press. */
export type FakeAnswer = 'accepted' | 'tooSoon' | 'nowhere' | 'hang';

const TOO_SOON = 'You just sent a test. Give it a minute.';
const NOWHERE =
  "There's nowhere to send it yet. Open the app on your phone first, or add an email address.";

/** The press's write over a fake server (never the mutation: a real send); `onSaid` its receipt. */
function useFakeSendTest(answer: FakeAnswer, onSaid?: (title: string) => void) {
  const server = useMemo(
    () => ({
      sendTest: async () => {
        if (answer === 'hang') return await new Promise<never>(() => {});
        if (answer === 'tooSoon') throw new ConvexError(TOO_SOON);
        if (answer === 'nowhere') throw new ConvexError(NOWHERE);
        return { actionId: 'k97audit', mailId: 'k57staffmail0002' } as never;
      },
    }),
    [answer],
  );
  return useSendTest({
    server,
    // The receipt as the console's undo layer shows one with no Undo: a plain toast.
    announce: async (r) => {
      onSaid?.(String(r.title));
      toast({ title: r.title, description: r.description });
    },
    userId: 'k12presser',
  });
}

/** The press in a detail pane's foot, over a fake server; what it opened is on the frame. */
export function SendTestBoard({
  answer = 'accepted',
  className = 'h-[20rem] w-[47.5rem]',
}: {
  answer?: FakeAnswer;
  className?: string;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const send = useFakeSendTest(answer, setSaid);
  return (
    <>
      <div
        data-slot="send-test-board"
        data-opened={opened ?? undefined}
        data-receipt={said ?? undefined}
        className={`relative flex flex-col border border-solid border-line bg-bg ${className}`}
      >
        <SendTestBar send={send} onSent={setOpened} />
      </div>
      <Toaster />
    </>
  );
}

/**
 * The page board's two slots (the integrated page's stories): *To staff* from the fixtures, its
 * selection the board's, and the press over a fake server, its landing handed to the board as the
 * route hands it (`onSent`: *To staff*, the test's record selected).
 */
export function BoardStaffPane({
  selected,
  onSelect,
  read = STAFF_MAIL,
}: {
  selected: string | undefined;
  onSelect: (id: string) => void;
  /** The list as the live read holds it (after a press: the test's row, still sending). */
  read?: StaffMailRead;
}) {
  return (
    <StaffMailView
      status="view"
      read={read}
      selected={selected}
      onSelect={onSelect}
      onLink={() => {}}
      now={NOW}
      timeZone={ZONE}
    />
  );
}

export function BoardSendTest({
  answer = 'accepted',
  onSent,
}: {
  answer?: FakeAnswer;
  onSent: (mailId: string) => void;
}) {
  const send = useFakeSendTest(answer);
  return <SendTestBar send={send} onSent={onSent} />;
}
