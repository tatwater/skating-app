import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useState } from 'react';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, must } from '@/components/kit/storyKit';
import type { StaffCam } from '../../cams/camTypes';
import { TakeDownView } from '../../cams/TakeDownView';
import { useInspectorContext } from '../../inspector/inspectorContext';
import { LinkChip } from '../blocks/LinkChip';
import { storyFlagRegistry } from '../handlers/Flag/flagBoard';
import { BOARD_NOW } from '../handlers/Flag/flagFixtures';
import type { FlagItem } from '../handlers/Flag/flagTypes';
import { type StoryCamera, storyTicketRegistry, ticketRowOf } from '../handlers/Ticket/ticketBoard';
import { forgetTicketDrafts } from '../handlers/Ticket/ticketDrafts';
import type { TicketItem } from '../handlers/Ticket/ticketModel';
import { InboxBoard, storyLink } from '../inboxBoard';
import { queryOf } from '../inboxSearch';
import { resetInboxScroll } from '../list/InboxList';
import { SAFETY_ROW } from '../list/inboxFixtures';
import type { InboxItemView, InboxRowView } from '../list/inboxTypes';
import {
  BACK_FLAG,
  HOME_FLAG,
  MOREY_CAM,
  MOREY_DOWN,
  MOREY_HIDDEN,
  MOREY_OFF,
  OWNER_EMAILED,
  OWNER_EMAILED_PICKED,
  OWNER_IN_APP,
  OWNER_WANTS_NOTHING,
  PLACE_FLAGS,
} from './camItems';
import { FlagCameraView } from './FlagCamera';
import { PickCameraView, TicketCameraView } from './TicketCamera';
import { replyOnceDown, senderDomain } from './ticketCams';

/**
 * Lake cams in the Inbox (board 6.3): a ticket from a camera's owner, one that came by email, and
 * skaters' flags on a camera, in the Inbox's own page at 1440 × 900 and at a phone's 390 px.
 */
const onPick = fn();

/** The two buttons, which here take the camera down for real as far as the story goes. */
function TakeDown({ cam, onDone }: { cam: StaffCam; onDone: (next: StaffCam) => void }) {
  const { pane } = useInspectorContext();
  return (
    <TakeDownView
      cameraName={cam.name}
      pane={pane}
      state={{
        standing: 'play',
        hasLink: true,
        isDown: cam.camera.ownerNo !== undefined,
        isHidden: cam.camera.hidden !== undefined,
      }}
      onTakeDown={async () => {
        onDone(MOREY_DOWN);
        return true;
      }}
      onHide={async () => {
        onDone(MOREY_HIDDEN);
        return true;
      }}
    />
  );
}

function Panel({
  item,
  start,
  onReply,
}: {
  item: TicketItem;
  start: StaffCam;
  onReply: (t: string) => void;
}) {
  const [cam, setCam] = useState(start);
  const wants = item.ticket.camera?.wants ?? null;
  return (
    <TicketCameraView
      cam={cam}
      wants={wants}
      sender={senderDomain(item.ticket)}
      now={BOARD_NOW}
      lakeLink={item.person === null ? undefined : <Lake />}
      pick={wants === null ? <Pick picked /> : undefined}
      takeDown={
        <TakeDown
          cam={cam}
          onDone={(next) => {
            setCam(next);
            onReply(replyOnceDown(next, item.answersByEmail));
          }}
        />
      }
      onStartReply={() => onReply(replyOnceDown(cam, item.answersByEmail))}
    />
  );
}

const Lake = () => (
  <LinkChip link={storyLink('/admin/body/x')} label="Lake Morey in Body" slot="lake" />
);

function Pick({ picked = false }: { picked?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <PickCameraView
      picked={picked}
      cams={[MOREY_CAM]}
      open={open}
      onOpenChange={setOpen}
      onPick={onPick}
      busy={false}
    />
  );
}

const cameraAs =
  (start: StaffCam): StoryCamera =>
  (item, reply) =>
    item.ticket.camera == null
      ? { pick: <Pick /> }
      : { headLink: <Lake />, panel: <Panel item={item} start={start} onReply={reply} /> };

function FlagCam({ item, cam: start }: { item: FlagItem; cam: StaffCam }): ReactNode {
  const [cam, setCam] = useState(start);
  return (
    <FlagCameraView
      cam={cam}
      reasons={item.flags.map((f) => f.reason)}
      now={BOARD_NOW}
      check={{ checking: false, startsAt: null, checkNow: () => {} }}
      here="/admin/inbox"
      linkFor={storyLink}
      takeDown={<TakeDown cam={cam} onDone={setCam} />}
      mayFix
    />
  );
}

const ticketPage = (item: TicketItem, cam: StaffCam = MOREY_CAM) => ({
  initialQuery: queryOf({ lane: 'support' as const, item: item.itemId }, true),
  list: {
    status: 'done' as const,
    rows: [ticketRowOf(item, `“${item.ticket.body}”`)],
    pending: false,
  },
  items: { [item.itemId]: item as unknown as InboxItemView },
  registry: new Map(storyTicketRegistry(async () => true, cameraAs(cam))),
});

const flagPage = (item: FlagItem, cam: StaffCam = MOREY_CAM) => ({
  initialQuery: queryOf({ lane: item.lane, item: item.itemId }, true),
  list: {
    status: 'done' as const,
    rows: [
      {
        ...SAFETY_ROW,
        itemId: item.itemId,
        lane: item.lane,
        reasons: [...new Set(item.flags.map((f) => f.reason))],
        target: item.target,
      } as unknown as InboxRowView,
    ],
    pending: false,
  },
  items: { [item.itemId]: item as unknown as InboxItemView },
  registry: storyFlagRegistry({
    onWrite: async () => true,
    cameraOf: (i) => <FlagCam item={i} cam={cam} />,
  }),
});

const meta = {
  title: 'Admin/Inbox/Lake cams',
  component: InboxBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: { ...ticketPage(OWNER_IN_APP), canReadSupport: true, tail: { rows: [] } },
  beforeEach: () => {
    resetInboxScroll();
    forgetTicketDrafts();
    onPick.mockClear();
  },
} satisfies Meta<typeof InboxBoard>;
export default meta;
type Story = StoryObj<typeof meta>;

const PHONE = { className: 'h-[50rem] w-[24.375rem]' };
const detail = (root: HTMLElement) =>
  must(root.querySelector<HTMLElement>('[data-slot="inbox-page"] > [data-pane="detail"]'));
const slot = (root: HTMLElement, name: string) =>
  waitFor(() => must(detail(root).querySelector<HTMLElement>(`[data-slot="${name}"]`)));

/** Board 6.3: the camera tops the side, and the head says who this is. */
export const OwnerFromTheApp: Story = {
  play: async ({ canvasElement }) => {
    await expect(await slot(canvasElement, 'ticket-camera')).toHaveTextContent(
      'They’re fine with a link to their site',
    );
  },
};

/** Taken down from the ticket: the answer that checks it's theirs waits in the dock, unsent. */
export const TakenDown: Story = {
  play: async ({ canvasElement }) => {
    const camera = await slot(canvasElement, 'ticket-camera');
    await userEvent.click(within(camera).getByRole('button', { name: /Take it down/ }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /Take it down/ }));
    await waitFor(() =>
      expect(
        within(detail(canvasElement)).getByRole('textbox', { name: 'Your reply' }),
      ).toHaveValue(replyOnceDown(MOREY_DOWN, true)),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  },
};

export const OwnerWantsNothing: Story = { args: ticketPage(OWNER_WANTS_NOTHING) };
/** Down, but they wanted the link gone too: still amber. */
export const OwnerWantsNothingLinkLeft: Story = {
  args: ticketPage(OWNER_WANTS_NOTHING, MOREY_DOWN),
};

/** An email says nothing of which camera: staff find it by its name or its lake. */
export const Emailed: Story = {
  args: ticketPage(OWNER_EMAILED),
  play: async ({ canvasElement }) => {
    const pick = await slot(canvasElement, 'pick-camera');
    await userEvent.click(within(pick).getByRole('button', { name: 'Pick the lake cam' }));
    await userEvent.type(await screen.findByRole('combobox'), 'morey');
    await userEvent.click(await screen.findByRole('option', { name: /Lake Morey Resort/ }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(MOREY_CAM._id));
  },
};
export const EmailedPicked: Story = { args: ticketPage(OWNER_EMAILED_PICKED) };
export const OwnerLight: Story = { globals: { surface: 'admin', mode: 'light' } };

/** One column: the camera sits above the answer. */
export const OwnerAtPhone: Story = {
  args: PHONE,
  play: async ({ canvasElement }) => {
    await slot(canvasElement, 'ticket-camera');
    await expectNoSidewaysScroll(
      must(canvasElement.querySelector<HTMLElement>('[data-slot="inbox-page"]')),
    );
  },
};

/** *It shows somebody's home*, before everything else about the camera. */
export const ShowsAHome: Story = {
  args: flagPage(HOME_FLAG),
  play: async ({ canvasElement }) => {
    const home = await slot(canvasElement, 'flag-camera-home');
    await expect(home).toHaveTextContent('Somebody says this shows a home');
    await userEvent.click(within(home).getByRole('button', { name: /Hide it completely/ }));
    await waitFor(() => expect(screen.getByRole('alertdialog')).toBeVisible());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  },
};
export const ShowsAHomeLight: Story = {
  args: flagPage(HOME_FLAG),
  globals: { surface: 'admin', mode: 'light' },
};
export const ShowsAHomeAtPhone: Story = {
  args: { ...flagPage(HOME_FLAG), ...PHONE },
  play: async ({ canvasElement }) => {
    await slot(canvasElement, 'flag-camera-home');
    await expectNoSidewaysScroll(
      must(canvasElement.querySelector<HTMLElement>('[data-slot="inbox-page"]')),
    );
  },
};
export const HomeHidden: Story = { args: flagPage(HOME_FLAG, MOREY_HIDDEN) };

/** The other three, each beside its fix. */
export const WrongPlace: Story = { args: flagPage(PLACE_FLAGS) };
export const WrongPlaceAtPhone: Story = { args: { ...flagPage(PLACE_FLAGS), ...PHONE } };

/** A skater says one we can't check is back. Staff look, and turn it on from its lake. */
export const SaysItsBack: Story = {
  args: flagPage(BACK_FLAG, MOREY_OFF),
  play: async ({ canvasElement }) => {
    const view = await slot(canvasElement, 'flag-camera');
    await expect(view).toHaveTextContent('A skater says it’s back');
    await expect(within(view).getByText('Open it to turn it on')).toBeVisible();
  },
};
export const SaysItsBackAtPhone: Story = {
  args: { ...flagPage(BACK_FLAG, MOREY_OFF), ...PHONE },
  play: async ({ canvasElement }) => {
    await slot(canvasElement, 'flag-camera');
    await expectNoSidewaysScroll(
      must(canvasElement.querySelector<HTMLElement>('[data-slot="inbox-page"]')),
    );
  },
};
