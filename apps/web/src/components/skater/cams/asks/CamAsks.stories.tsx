import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, type ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { BOARD_NOON } from '@/test/boardNow';

import { Button } from '../../../kit/button';
import { expectNoSidewaysScroll, must, phoneScreen } from '../../../kit/storyKit';
import { LakeSidebar } from '../../lake/LakeSidebar';
import { StoryRouter } from '../../panels/storyRouter';
import { SkaterFrame } from '../../SkaterFrame';
import { cam, LINK_OFF, LINK_ONLY, RESORT } from './camAskFixtures';
import type { LakeCamView } from './camAskWords';
import { FlagCard } from './FlagCard';
import { OwnerCard } from './OwnerCard';

/**
 * The two questions about a lake cam, over the lake they're asked beside: what's wrong with it, and the
 * owner's own ask to have it taken down. They're opened from wherever the camera is drawn, and find the
 * lake's sidebar themselves, or on a phone the map they lie over.
 */
const meta = {
  title: 'Skater/Lake cams/Asks',
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const sent = fn(async () => null);
/** Answers the forms' two reads and takes what they send; no network behind it. */
const clientWith = (mine: unknown[]) =>
  ({
    setAuth: (_: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
    clearAuth: () => {},
    mutation: sent,
    watchQuery: (query: Parameters<typeof getFunctionName>[0]) => ({
      onUpdate: () => () => {},
      journal: () => undefined,
      localQueryResult: () =>
        getFunctionName(query) === 'contentFlags:mine'
          ? mine
          : { available: true, body: { name: 'Lake Morey' } },
    }),
  }) as unknown as ConvexReactClient;
const NOTHING_SENT = clientWith([]);
const ONE_SENT = clientWith([
  {
    flagId: 'f1',
    reason: 'points_another_way',
    note: 'It looks north now, at the boathouse.',
    sentAt: BOARD_NOON - 2 * 3_600_000,
  },
]);
const signedIn = () => ({
  isLoading: false,
  isAuthenticated: true,
  fetchAccessToken: async () => 'token',
});

/** The app's frame, a lake and its map, and the card over whichever of them it finds. */
function BesideTheLake({
  client = NOTHING_SENT,
  children,
}: {
  client?: ConvexReactClient;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <ConvexProviderWithAuth client={client} useAuth={signedIn}>
      <StoryRouter>
        <SkaterFrame
          page="/water/morey"
          topBar={<div className="h-(--size-top)" />}
          phoneChrome={<div className="h-13" />}
        >
          <div className="relative grid h-full min-h-0 grid-cols-1 md:grid-cols-[var(--size-sidebar)_minmax(0,1fr)]">
            <div
              data-slot="map-frame-view"
              className="h-full min-h-0 min-w-0 max-md:pointer-events-none max-md:relative max-md:z-(--z-raised) max-md:*:pointer-events-auto"
            >
              <div className="h-full max-md:hidden">
                <LakeSidebar
                  label="Lake Morey"
                  header={<h1 className="m-0 px-gutter py-(--space-5)">Lake Morey</h1>}
                  body={<p className="m-0 px-gutter">No reports yet this season.</p>}
                />
              </div>
            </div>
            <div className="relative h-full min-h-0 bg-raise max-md:absolute max-md:inset-0">
              <Button
                className="absolute bottom-(--space-4) left-(--space-4)"
                data-panel-trigger={`cam:${RESORT._id}`}
                onClick={() => setOpen(true)}
              >
                Something wrong with this camera
              </Button>
              {open && children(() => setOpen(false))}
            </div>
          </div>
        </SkaterFrame>
      </StoryRouter>
    </ConvexProviderWithAuth>
  );
}

const owner = (camera: LakeCamView, accountAddress = 'frontdesk@example.com') => (
  <BesideTheLake>
    {(close) => (
      <OwnerCard cam={camera} accountAddress={accountAddress} onDone={close} onClose={close} />
    )}
  </BesideTheLake>
);
const flag = (client?: ConvexReactClient, camera = RESORT) => (
  <BesideTheLake {...(client ? { client } : {})}>
    {(close) => <FlagCard cam={camera} onDone={close} onClose={close} onMine={fn()} />}
  </BesideTheLake>
);

/** The card, in once it has stopped moving. */
async function card(name: string): Promise<HTMLElement> {
  const found = await within(document.body).findByRole('dialog', { name });
  await waitFor(() => expect(getComputedStyle(found).opacity).toBe('1'));
  return found;
}

/** In the lake's own column, every word of it, and its last button in view. */
async function overTheLake(found: HTMLElement) {
  const column = must(document.querySelector<HTMLElement>('[data-slot="lake-sidebar"]'));
  await expect(column).toContainElement(found);
  const [outer, inner] = [column.getBoundingClientRect(), found.getBoundingClientRect()];
  await waitFor(() => expect(found.getBoundingClientRect().left - outer.left).toBeCloseTo(12, 0));
  await expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
  expectNoSidewaysScroll(found);
}

/** What's wrong? */
export const WhatsWrong: Story = {
  render: () => flag(),
  play: async () => {
    const found = await card('What’s wrong?');
    await overTheLake(found);
    // In line with the reasons it's one of.
    const mine = within(found).getByText('It’s my camera').getBoundingClientRect();
    const reason = within(found).getByText('It shows somebody’s home').getBoundingClientRect();
    await expect(mine.left).toBeCloseTo(reason.left, 0);
    await expect(mine.top).toBeGreaterThan(reason.bottom);
  },
};

/** One that's off and that we can't check: a skater can say it's back, before anything else. */
export const ItsBack: Story = {
  render: () => flag(undefined, LINK_OFF),
  play: async () => {
    const found = await card('What’s wrong?');
    await overTheLake(found);
    const back = within(found).getByRole('radio', { name: 'It’s back' });
    await expect(within(found).getAllByRole('radio')[0]).toBe(back);
    await userEvent.click(back);
    await expect(within(found).getByRole('button', { name: 'Send' })).toBeEnabled();
  },
};

/** One thing told already: theirs, and theirs to take back. */
export const ToldAlready: Story = {
  render: () => flag(ONE_SENT),
  play: async () => {
    const found = await card('What’s wrong?');
    await expect(within(found).getByText('It looks north now, at the boathouse.')).toBeVisible();
  },
};

/** The owner's ask. One press sends it, and the focus goes back to what opened it. */
export const ItsMyCamera: Story = {
  render: () => owner(RESORT),
  play: async () => {
    const found = await card('Is this your camera?');
    await overTheLake(found);
    await expect(
      within(found).getByRole('button', { name: 'Ask us to take it down' }),
    ).toBeVisible();
  },
};

/** Where a link is all we show, the ask is for that. */
export const OnlyALink: Story = { render: () => owner(LINK_ONLY) };

/** A camera with no page of its own, and an account with no address. */
export const NoPage: Story = {
  render: () => owner(cam({ pageUrl: null, ownerName: null }), ''),
};

/** Esc is the card's, and the focus goes back to the camera it was asked about. */
export const EscGoesBack: Story = {
  render: () => owner(RESORT),
  play: async () => {
    await card('Is this your camera?');
    await userEvent.keyboard('{Escape}');
    const opener = within(document.body).getByRole('button', {
      name: 'Something wrong with this camera',
    });
    await waitFor(() => expect(opener).toHaveFocus());
  },
};

const onAPhone =
  (name: string): Story['play'] =>
  async () => {
    await phoneScreen(390, 844);
    const found = await card(name);
    await waitFor(() => expect(found.getBoundingClientRect().width).toBe(390));
    expectNoSidewaysScroll(document.documentElement);
    expectNoSidewaysScroll(found);
    // What's sent, and the way to send it, are on the screen before anything is scrolled.
    const asked =
      within(found).queryByLabelText('How do we reach you?') ??
      within(found).getByRole('radio', { name: 'It shows somebody’s home' });
    await waitFor(() => {
      const foot = must(found.querySelector('[data-slot="inset-card-foot"]'));
      expect(asked.getBoundingClientRect().bottom).toBeLessThan(foot.getBoundingClientRect().top);
    });
    const send = within(found).getByRole('button', { name: /^(Send|Ask us to take it down)$/ });
    await waitFor(() => expect(send.getBoundingClientRect().bottom).toBeLessThanOrEqual(844));
  };

/** On a phone, a sheet over the map. */
export const WhatsWrongOnAPhone: Story = {
  render: () => flag(),
  tags: ['!dev'],
  play: onAPhone('What’s wrong?'),
};
export const ItsBackOnAPhone: Story = {
  render: () => flag(undefined, LINK_OFF),
  tags: ['!dev'],
  play: onAPhone('What’s wrong?'),
};
export const ItsMyCameraOnAPhone: Story = {
  render: () => owner(RESORT),
  tags: ['!dev'],
  play: onAPhone('Is this your camera?'),
};
