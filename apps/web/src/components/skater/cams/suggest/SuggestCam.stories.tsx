import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexProviderWithAuth, type ConvexReactClient } from 'convex/react';
import { type ReactNode, useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';

import { forgetAccountScoped } from '@/lib/accountScoped';
import { expectNoSidewaysScroll, must, phoneScreen } from '../../../kit/storyKit';
import { LakeSidebar } from '../../lake/LakeSidebar';
import { StoryRouter } from '../../panels/storyRouter';
import { SkaterFrame } from '../../SkaterFrame';
import { SuggestCam } from './SuggestCam';
import { NoCamsYet } from './SuggestCamButton';
import { MASCOMA, SuggestMapStill } from './suggestMapStill';
import { type LinkCheck, linkWords, SUGGEST } from './suggestWords';

/** *Know a camera here?*, over the lake's sidebar with its pin on the map beside it (boards 4.1 to 4.3). */
const meta = {
  title: 'Skater/Lake cams/Suggest',
  globals: { surface: 'skater', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  beforeEach: () => forgetAccountScoped(),
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const PLAYS: LinkCheck = { did: 'new', looks: 'plays' };
const OURS: LinkCheck = {
  did: 'have_it',
  cameraId: 'cam1' as never,
  waterBodyId: 'mascoma' as never,
  otherLake: null,
  off: 'comes_back',
};
const LINK = 'youtube.com/watch?v=jB4Iwn2GJS4';
const sent = fn(async () => ({ did: 'sent' }));
const clientWith = (told: LinkCheck) =>
  ({
    setAuth: (_: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
    clearAuth: () => {},
    mutation: sent,
    action: async () => told,
    watchQuery: () => ({
      onUpdate: () => () => {},
      journal: () => undefined,
      localQueryResult: () => ({ available: true, body: MASCOMA }),
    }),
  }) as unknown as ConvexReactClient;
const signedIn = () => ({
  isLoading: false,
  isAuthenticated: true,
  fetchAccessToken: async () => 'token',
});

function BesideTheLake({
  told = PLAYS,
  another = false,
  opened = true,
  map = true,
  coveredBelow = 0,
}: {
  told?: LinkCheck;
  another?: boolean;
  opened?: boolean;
  map?: boolean;
  coveredBelow?: number;
}): ReactNode {
  const [open, setOpen] = useState(opened);
  const [client] = useState(() => clientWith(told));
  return (
    <ConvexProviderWithAuth client={client} useAuth={signedIn}>
      <StoryRouter>
        <SkaterFrame
          page="/water/mascoma"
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
                  label="Mascoma Lake"
                  header={
                    <h1 className="m-0 px-gutter py-(--space-5) text-[1.25rem]">Mascoma Lake</h1>
                  }
                  body={
                    <div className="px-gutter">
                      <NoCamsYet onOpen={() => setOpen(true)} />
                    </div>
                  }
                />
              </div>
            </div>
            <div className="relative h-full min-h-0 max-md:absolute max-md:inset-0">
              {map && <SuggestMapStill coveredBelow={coveredBelow} />}
              {open && (
                <SuggestCam
                  waterBodyId={'mascoma' as never}
                  another={another}
                  onShow={fn()}
                  onClose={() => setOpen(false)}
                />
              )}
            </div>
          </div>
        </SkaterFrame>
      </StoryRouter>
    </ConvexProviderWithAuth>
  );
}

async function card(name: string): Promise<HTMLElement> {
  const found = await within(document.body).findByRole('dialog', { name });
  await waitFor(() => expect(getComputedStyle(found).opacity).toBe('1'));
  return found;
}
async function paste(found: HTMLElement, told: LinkCheck) {
  await userEvent.type(within(found).getByLabelText(SUGGEST.link), LINK);
  await within(found).findByText(linkWords(told), {}, { timeout: 5_000 });
}

/** Board 4.1: *About*, on a lake with no camera. */
export const NothingHereYet: Story = { render: () => <BesideTheLake opened={false} /> };

/** Board 4.2. The pin's moved by its handle, and by the arrow keys. */
export const TheForm: Story = {
  render: () => <BesideTheLake />,
  play: async () => {
    const found = await card(SUGGEST.first);
    await paste(found, PLAYS);
    const pin = within(document.body).getByRole('button', { name: SUGGEST.pin });
    const was = pin.style.transform;
    pin.focus();
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}');
    await waitFor(() => expect(pin.style.transform).not.toBe(was));
    expectNoSidewaysScroll(found);
  },
};
export const TheFormLight: Story = {
  ...TheForm,
  globals: { surface: 'skater', mode: 'light' },
};

/** Board 4.3: nothing to send, and the way to the one we have. */
export const WeHaveThatOne: Story = {
  render: () => <BesideTheLake told={OURS} another />,
  play: async () => {
    const found = await card(SUGGEST.another);
    await paste(found, OURS);
    await expect(within(found).getByRole('button', { name: SUGGEST.show })).toBeVisible();
    await expect(within(found).queryByRole('button', { name: SUGGEST.send })).toBeNull();
    await expect(within(document.body).queryByRole('button', { name: SUGGEST.pin })).toBeNull();
  },
};

/** With no map to put a pin on, the link is still enough. */
export const WithNoMap: Story = { render: () => <BesideTheLake map={false} /> };

const onAPhone = (name: string, told: LinkCheck, button: string): Story['play'] => {
  return async () => {
    await phoneScreen(390, 844);
    const found = await card(name);
    await waitFor(() => expect(found.getBoundingClientRect().width).toBe(390));
    await paste(found, told);
    expectNoSidewaysScroll(document.documentElement);
    expectNoSidewaysScroll(found);
    const send = must(within(found).getByRole('button', { name: button }));
    await waitFor(() => expect(send.getBoundingClientRect().bottom).toBeLessThanOrEqual(844));
  };
};
export const TheFormOnAPhone: Story = {
  render: () => <BesideTheLake coveredBelow={480} />,
  tags: ['!dev'],
  play: onAPhone(SUGGEST.first, PLAYS, SUGGEST.send),
};
export const WeHaveThatOneOnAPhone: Story = {
  render: () => <BesideTheLake told={OURS} another coveredBelow={300} />,
  tags: ['!dev'],
  play: onAPhone(SUGGEST.another, OURS, SUGGEST.show),
};
