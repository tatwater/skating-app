import { ACCIDENT_QUESTIONS, openPostSheet, type PostSheet } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { ConvexProviderWithAuth, type ConvexReactClient } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { expect, waitFor, within } from 'storybook/test';
import { must } from '@/components/kit/storyKit';
import { setSheet } from '@/lib/sheetStore';
import { skaterRootSearchSchema } from '@/lib/skaterSearch';
import { withNewReport } from '../chrome';
import { ReportSheetHost } from './ReportSheetHost';

/**
 * *Someone went through the ice* on a lake's page (D503), through to the sheet it opens: the form's
 * own section, with the 911 line in view. The form is the only place that section is, so where the
 * sheet opens is what puts it in front of someone; only a real page can say whether it scrolled.
 */
const meta = {
  title: 'Skater/Accident/Door',
  globals: { surface: 'skater', mode: 'dark' },
  parameters: {
    layout: 'fullscreen',
    viewport: {
      options: {
        laptop: { name: 'Laptop', styles: { width: '1280px', height: '720px' } },
        phone: { name: 'Phone', styles: { width: '390px', height: '844px' } },
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};
const ANSWERS: Record<string, unknown> = {
  'profiles:current': { showPutInDefault: true },
};
const CONNECTION = {
  hasInflightRequests: false,
  isWebSocketConnected: true,
  timeOfOldestInflightRequest: null,
  hasEverConnected: true,
  connectionCount: 1,
  connectionRetries: 0,
  inflightMutations: 0,
  inflightActions: 0,
};
/** Signed in, with the lake's name to give and everything else still loading. */
const CLIENT = {
  setAuth: (_fetch: unknown, onChange: (signedIn: boolean) => void) => {
    setTimeout(() => onChange(true), 0);
  },
  clearAuth: noop,
  watchQuery: (query: Parameters<typeof getFunctionName>[0]) => ({
    onUpdate: () => noop,
    journal: () => undefined,
    localQueryResult: () => ANSWERS[getFunctionName(query)],
  }),
  query: async () => ({ available: true, body: { name: 'Mascoma Lake' } }),
  mutation: () => new Promise(noop),
  action: () => new Promise(noop),
  connectionState: () => CONNECTION,
  subscribeToConnectionState: () => noop,
} as unknown as ConvexReactClient;
const AUTH = { isLoading: false, isAuthenticated: true, fetchAccessToken: async () => 'token' };
const useAuth = () => AUTH;

/** The page the door's own link lands on, with the sheet's host over it. */
function Door() {
  const router = createRouter({
    routeTree: createRootRoute({
      validateSearch: skaterRootSearchSchema,
      component: ReportSheetHost,
    }),
    history: createMemoryHistory({
      initialEntries: [withNewReport('/', '', 'b1', { accident: true })],
    }),
  });
  return (
    <ConvexProviderWithAuth client={CLIENT} useAuth={useAuth}>
      <RouterProvider router={router as never} />
    </ConvexProviderWithAuth>
  );
}

const scrolls = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowY);

/** A report half written on this lake before the button was pressed: the section joins it. */
function halfWritten(): PostSheet {
  let n = 0;
  const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Mascoma Lake' }, 0, () => {
    n += 1;
    return `half-written-${n}`;
  });
  return { ...post, dirty: true, body: 'Out by the point all morning. '.repeat(24) };
}

const opensOnTheSection = (
  viewport: 'laptop' | 'phone',
  draft: () => PostSheet | null = () => null,
): Story => ({
  globals: { viewport: { value: viewport } },
  beforeEach: () => {
    setSheet(draft());
    return () => setSheet(null);
  },
  render: () => <Door />,
  play: async ({ canvasElement }) => {
    const page = canvasElement.ownerDocument;
    const phone = viewport === 'phone';
    await expect((page.defaultView?.innerWidth ?? 0) < 768).toBe(phone);
    const sheet = within(await within(page.body).findByRole('dialog', { name: 'New report' }));
    const title = await sheet.findByRole('heading', { name: ACCIDENT_QUESTIONS.row });
    await waitFor(() => expect(title).toHaveFocus());
    // Asked once in the whole sheet, and the 911 line is on screen with nothing over it.
    const line = sheet.getByText(ACCIDENT_QUESTIONS.emergency);
    await waitFor(() => {
      for (const el of [title, line]) {
        const { left, right, top, bottom, width } = el.getBoundingClientRect();
        expect(width).toBeGreaterThan(0);
        for (const y of [top + 2, bottom - 2]) {
          expect(el.contains(page.elementFromPoint((left + right) / 2, y))).toBe(true);
        }
      }
    });
    // It starts at the section: whatever comes before it is scrolled away above.
    let scroller = must(title.parentElement);
    while (scroller.scrollHeight <= scroller.clientHeight || !scrolls(scroller)) {
      scroller = must(scroller.parentElement);
    }
    await waitFor(() => {
      const above = title.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      expect(above).toBeGreaterThanOrEqual(0);
      expect(above).toBeLessThan(40);
    });
  },
});

export const Laptop: Story = opensOnTheSection('laptop');
/** One scrolling column: the page scrolls past the lake's strip and the words to the section. */
export const Phone: Story = opensOnTheSection('phone');

export const LaptopOverADraft: Story = opensOnTheSection('laptop', halfWritten);
export const PhoneOverADraft: Story = opensOnTheSection('phone', halfWritten);
