import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { must } from '../kit/storyKit';
import {
  BACKDROP_FILL,
  BACKDROP_UNDER_TOP_BAR,
  CrashView,
  LeavingView,
  type LeavingViewProps,
  NotFoundView,
  OfflineView,
  SignInFailedView,
  SplashView,
  StillOpeningView,
  UNSENT_WORDS,
} from './SystemScreens';
import { SkaterPair, StoryRegion } from './storySupport';

/** Row 8's system screens (8.10–8.14, 8.17), on the region. `RegionBackdrop` is stood in for here. */
const meta = {
  title: 'Skater/System screens',
  component: CrashView,
  globals: { surface: 'skater', mode: 'light' },
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof CrashView>;

export default meta;
type Story = StoryObj<typeof meta>;

const fill = <StoryRegion className={BACKDROP_FILL} />;
const AT = new Date('2027-01-16T14:42:00Z').getTime();

async function cardChecks(root: HTMLElement) {
  for (const q of root.querySelectorAll<HTMLElement>('[data-theme-scope]')) {
    const card = must(q.querySelector<HTMLElement>('[data-slot="system-message"]'));
    await expect(getComputedStyle(card).borderRadius).toBe('0px');
    await expect(card.getBoundingClientRect().width).toBe(440);
    // Centered on the stage.
    const s = must(
      q.querySelector<HTMLElement>('[data-slot="system-stage"]'),
    ).getBoundingClientRect();
    const c = card.getBoundingClientRect();
    await expect(Math.abs(c.left + c.width / 2 - (s.left + s.width / 2))).toBeLessThanOrEqual(1);
    await expect(Math.abs(c.top + c.height / 2 - (s.top + s.height / 2))).toBeLessThanOrEqual(1);
  }
}

/** 8.11: something broke. */
export const SomethingBroke: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => <CrashView backdrop={fill} onRetry={() => {}} onReload={() => {}} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    await cardChecks(canvasElement);
    const q = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    await expect(within(q).getByRole('heading', { name: 'Something broke' })).toBeInTheDocument();
    await expect(within(q).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  },
};

/** The same on the narrowest phone: both buttons inside the card, whole. */
export const SomethingBrokeNarrow: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem" columns="lg">
      {() => (
        <div data-slot="phone" className="relative h-full w-[20rem]">
          <CrashView backdrop={fill} onRetry={() => {}} onReload={() => {}} />
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    const phones = [...canvasElement.querySelectorAll<HTMLElement>('[data-slot="phone"]')];
    await expect(phones).toHaveLength(2);
    for (const phone of phones) {
      const card = must(phone.querySelector<HTMLElement>('[data-slot="system-message"]'));
      const edge = card.getBoundingClientRect();
      const buttons = within(card).getAllByRole('button');
      await expect(buttons).toHaveLength(2);
      for (const button of buttons) {
        const box = button.getBoundingClientRect();
        await expect(box.left).toBeGreaterThan(edge.left);
        await expect(box.right).toBeLessThan(edge.right);
        await expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth + 1);
      }
    }
  },
};

/** Signed in with Clerk, refused by the backend: a retry and a sign-out, at the page asked for. */
const onRetry = fn();
const onSignOut = fn();
export const SignInFailed: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => <SignInFailedView backdrop={fill} onRetry={onRetry} onSignOut={onSignOut} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    onRetry.mockClear();
    onSignOut.mockClear();
    await cardChecks(canvasElement);
    const q = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    await expect(
      within(q).getByRole('heading', { name: 'We couldn’t sign you in' }),
    ).toBeInTheDocument();
    await expect(within(q).getByText(/Nothing’s been lost/)).toBeInTheDocument();
    // Never "create an account": the account is there, the backend just wouldn't open it.
    await expect(within(q).queryByText(/create/i)).toBeNull();
    const retry = within(q).getByRole('button', { name: 'Try again' });
    const out = within(q).getByRole('button', { name: 'Sign out' });
    // Try again leads: the primary button, first.
    await expect(
      retry.compareDocumentPosition(out) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await userEvent.click(retry);
    await expect(onRetry).toHaveBeenCalledTimes(1);
    await userEvent.click(out);
    await expect(onSignOut).toHaveBeenCalledTimes(1);
  },
};

/** Whoever was signed in has left, and the page hasn't loaded again by itself. */
const onReload = fn();
const leaving = (why: LeavingViewProps['why'], title: string): Story => ({
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => <LeavingView backdrop={fill} why={why} onReload={onReload} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    onReload.mockClear();
    await cardChecks(canvasElement);
    const q = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    await expect(within(q).getByRole('heading', { name: title })).toBeInTheDocument();
    await userEvent.click(within(q).getByRole('button', { name: 'Reload the page' }));
    await expect(onReload).toHaveBeenCalledTimes(1);
  },
});
export const StillSigningOut: Story = leaving('signingOut', 'Still signing you out');
export const SignOutUnsure: Story = leaving('unsure', 'Checking whether you’re signed out');
export const SignedOutUnloaded: Story = leaving('signedOut', 'Reload the page to finish');
export const SignedOutOffline: Story = leaving('signedOutOffline', 'You may still be signed in');
export const NotSignedOut: Story = leaving('notSignedOut', 'You’re still signed in');
export const SomebodyLeft: Story = leaving('left', 'Reload the page to go on');
export const SomebodyLeftOffline: Story = leaving('offline', 'You’re offline');

/** 8.12: a first load that never reached the server. */
export const OfflineFirstLoad: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => <OfflineView backdrop={fill} lastTriedAt={AT} unsent onRetry={() => true} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    await cardChecks(canvasElement);
    await expect(within(canvasElement).getAllByText(/says nothing about the ice/)).toHaveLength(2);
    await expect(within(canvasElement).getAllByText(UNSENT_WORDS.offline)).toHaveLength(2);
  },
};

/** The page has held for too long, with a connection: the sign-in can't be reached, say. */
export const StillOpening: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => <StillOpeningView backdrop={fill} unsent onRetry={() => true} />}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    await cardChecks(canvasElement);
    const q = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    const card = within(q);
    await expect(card.getByRole('heading', { name: 'Still opening' })).toBeInTheDocument();
    await expect(card.getByText(UNSENT_WORDS.online)).toBeInTheDocument();
    // The page may stay as it is, so the button says that it's trying.
    await userEvent.click(card.getByRole('button', { name: 'Try again' }));
    await expect(card.getByRole('button', { name: /Try again/ })).toHaveAttribute('aria-busy');
  },
};

/** 8.14: not found, under the top bar (drawn here as a stand-in bar), the region running past every edge. */
export const NotFound: Story = {
  args: {} as never,
  render: () => (
    <SkaterPair height="40rem">
      {() => (
        <div className="grid h-full grid-rows-[auto_minmax(0,1fr)]">
          <div className="relative z-1 h-top border-0 border-b border-solid border-line bg-bg" />
          <div className="relative min-h-0">
            <NotFoundView
              backdrop={<StoryRegion className={BACKDROP_UNDER_TOP_BAR} />}
              address="/water/mascoma-lake-north"
              onBack={() => {}}
            />
          </div>
        </div>
      )}
    </SkaterPair>
  ),
  play: async ({ canvasElement }) => {
    await cardChecks(canvasElement);
    const q = must(canvasElement.querySelector<HTMLElement>('[data-theme-scope]'));
    await expect(
      q.querySelector('[data-slot="system-stage"] > img + img, [data-slot="system-stage"] > img'),
    ).not.toBeNull();
    await expect(within(q).queryByAltText('Gli')).toBeNull();
  },
};

/** 8.10: loading — the kit's seven cells, filling middle-out (1, 3, 5, 7, starting with the 4th). */
export const Loading: Story = {
  args: {} as never,
  render: () => <SkaterPair height="30rem">{() => <SplashView backdrop={fill} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    const loader = within(canvasElement).getAllByRole('progressbar', {
      name: 'Loading',
    })[0] as HTMLElement;
    const lit = () =>
      [...loader.querySelectorAll('[data-slot="cell"]')].map((c) => c.hasAttribute('data-lit'));
    const seen = new Set<string>();
    await waitFor(
      () => {
        seen.add(lit().map(Number).join(''));
        expect(seen.has('0011100')).toBe(true);
      },
      { timeout: 4000 },
    );
    // Every frame is a run centered on the 4th cell.
    for (const frame of seen)
      await expect(['0000000', '0001000', '0011100', '0111110', '1111111']).toContain(frame);
    const cell = must(
      loader.querySelector<HTMLElement>('[data-slot="cell"]'),
    ).getBoundingClientRect();
    await expect(cell.width).toBe(22);
    await expect(cell.height).toBe(6);
  },
};
