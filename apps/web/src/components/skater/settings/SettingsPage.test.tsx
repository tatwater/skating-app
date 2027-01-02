import {
  ANALYTICS_CONSENT_COPY,
  ANALYTICS_CONSENT_VERSION,
  CONSENT_RECORD_RETENTION,
  DRIVE_TIME_ZONES_COPY,
  LOCATE_GIVE_UP_MS,
  MAX_SUPPORT_BODY_LENGTH,
  OAUTH_RESULT_COPY,
  ONBOARDING_COPY,
  STRAVA_GATE_WORDS,
  SUPPORT_REFUSAL_MESSAGES,
  UNITS_LABELS,
} from '@skating/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes, router } from '../testMocks';

const m = vi.hoisted(() => ({
  signOut: vi.fn(async () => undefined),
  signOutOthers: vi.fn(async () => undefined),
  suggest: vi.fn(),
  toast: vi.fn(),
  user: null as unknown,
  draft: false,
  order: [] as string[],
}));

vi.mock('@/lib/analyticsClient', async (load) => ({
  ...(await load<typeof import('@/lib/analyticsClient')>()),
  withdrawAnalytics: () => m.order.push('withdraw'),
  allowAnalytics: () => m.order.push('allow'),
}));

vi.mock('@tanstack/react-router', () => router);
vi.mock('convex/react', () => ({ ...convexReact, useAction: () => m.suggest }));
vi.mock('../../kit/toast', async (original) => ({
  ...(await original<typeof import('../../kit/toast')>()),
  toast: m.toast,
}));
vi.mock('@clerk/tanstack-react-start', () => ({
  useAuth: () => fakes.auth,
  useUser: () => ({ user: m.user }),
  // Clerk's live user, which the settings flows read after each call: the same fake.
  useClerk: () => ({
    get user() {
      return m.user;
    },
  }),
  // Clerk's reverification wraps the call and, when it's due, opens its own dialog: a pass-through.
  useReverification: <T,>(fetcher: T) => fetcher,
}));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));
vi.mock('@/lib/sheetOwner', () => ({ useSignOut: () => m.signOut }));
// The Other devices block's Clerk binding has its own suite (`useOtherSessions.test.tsx`); here it is
// one other place signed in.
vi.mock('./useOtherSessions', () => ({
  useOtherSessions: () => ({ others: 1, busy: false, onSignOutOthers: m.signOutOthers }),
}));
vi.mock('@/lib/sheetStore', () => ({
  useSheet: () => null,
  useSheetAttempt: () => null,
  readStoredSheet: () => ({
    sheet: {
      draftId: 'd',
      idempotencyKey: 'k',
      title: '',
      body: '',
      reports: [{ bodyName: 'Mascoma Lake' }],
      mode: { kind: 'create' },
      door: 'body',
      openedAtMs: Date.now(),
      dirty: m.draft,
    },
    attempt: null,
  }),
}));

import { forgetAccountScoped } from '@/lib/accountScoped';
import { NO_OTHER_TABS, setUnsavedChannelForTests } from '@/lib/unsavedElsewhere';
import { resetGeocoderSession } from './geocoder';
import { DATA_CANT_ACT, NOT_SAVED, SettingsPage } from './SettingsPage';

const PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: false,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: true,
  greatReportNearby: true,
  moderatorDecision: false,
  supportEmailReceived: false,
};

function me(over: Record<string, unknown> = {}) {
  return {
    _id: 'p1',
    displayName: 'Kate Donovan',
    username: 'kdonovan',
    role: 'member',
    homeTownLabel: 'Hanover, NH',
    bio: 'Lunchtime skater.',
    profileVisibility: 'public',
    dateOfBirth: new Date(1990, 0, 1).getTime(),
    notificationPrefs: PREFS,
    channelPrefs: { push: true, email: false },
    allRadiusMinutes: 30,
    greatRadiusMinutes: 90,
    homeCoord: { lat: 43.7, lng: -72.29 },
    ...over,
  };
}

const navigate = vi.fn();
function page(section: Parameters<typeof SettingsPage>[0]['section'], homeView?: 'edit') {
  return render(
    <SettingsPage section={section} {...(homeView ? { homeView } : {})} onNavigate={navigate} />,
  );
}
const mutation = (name: string) => {
  let fn = fakes.mutations.get(name);
  if (!fn) {
    fn = vi.fn().mockResolvedValue(null);
    fakes.mutations.set(name, fn);
  }
  return fn;
};

// jsdom has no Web Animations; the kit Skeleton's shimmer asks for one.
beforeAll(() => {
  Element.prototype.animate ??= (() => ({
    cancel: () => {},
    finished: Promise.resolve(),
  })) as never;
});

beforeEach(() => {
  resetFakes();
  forgetAccountScoped();
  resetGeocoderSession();
  navigate.mockClear();
  m.signOut.mockClear();
  m.signOutOthers.mockClear();
  m.toast.mockClear();
  m.suggest.mockReset();
  m.suggest.mockResolvedValue({ status: 'ok', attribution: 'A', suggestions: [] });
  m.draft = false;
  // Sign out asks the other tabs: none here, and an answer inside the test.
  setUnsavedChannelForTests(NO_OTHER_TABS, 0);
  m.user = {
    primaryEmailAddress: { emailAddress: 'kate@donovan.net' },
    createEmailAddress: vi.fn(),
  };
  fakes.queries.set('profiles:current', me());
  fakes.queries.set('strava:connectionStatus', {
    configured: true,
    connected: true,
    connectedAt: new Date(2026, 11, 3).getTime(),
  });
});
afterEach(() => {
  setUnsavedChannelForTests(undefined);
  vi.useRealTimers();
});

describe('the frame', () => {
  it('lists the sections as links, marks the open one, and moves with the arrows', () => {
    page('account');
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    const account = within(nav).getByRole('link', { name: 'Account' });
    expect(account).toHaveAttribute('aria-current', 'page');
    expect(account).toHaveAttribute('href', '/settings/account');
    account.focus();
    fireEvent.keyDown(account, { key: 'ArrowDown' });
    expect(within(nav).getByRole('link', { name: 'Your profile' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowUp' });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowUp' });
    expect(within(nav).getByRole('button', { name: 'Sign out' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Home' });
    expect(account).toHaveFocus();
    fireEvent.keyDown(account, { key: 'End' });
    expect(within(nav).getByRole('button', { name: 'Sign out' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'a' });
    fireEvent.click(within(nav).getByRole('link', { name: 'Notifications' }));
    expect(navigate).toHaveBeenCalledWith('/settings/notifications');
  });

  it('shows a skeleton until the profile lands', () => {
    fakes.queries.set('profiles:current', undefined);
    page('account');
    expect(screen.getByRole('status', { name: 'Loading settings' })).toBeInTheDocument();
  });

  it('signs straight out with no draft', async () => {
    page('account');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Sign out' })));
    await waitFor(() => expect(m.signOut).toHaveBeenCalled());
  });

  it('asks before signing out over a draft, and can open the draft instead', async () => {
    m.draft = true;
    fakes.location = { pathname: '/settings/account', searchStr: '' };
    page('account');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(m.signOut).not.toHaveBeenCalled();
    expect(screen.getByText('Sign out and discard your draft?')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign out', pressed: true, hidden: true }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open the draft' }));
    // Over this page, so closing it is the step back here.
    expect(fakes.push).toHaveBeenCalledWith('/settings/account?post=new', {
      reportSheetOverPage: true,
    });
  });

  it('is the list alone with no section: none lit, and the draft opens over the list', () => {
    m.draft = true;
    fakes.location = { pathname: '/settings', searchStr: '' };
    page(null);
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    for (const link of within(nav).getAllByRole('link')) {
      expect(link).not.toHaveAttribute('aria-current');
    }
    // There's nothing to go back to from here.
    expect(screen.queryByRole('link', { name: 'Back to Settings' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open the draft' }));
    expect(fakes.push).toHaveBeenCalledWith('/settings?post=new', { reportSheetOverPage: true });
  });

  it('goes back to the list its own way when given one, else to its address', () => {
    page('account');
    const link = () => screen.getByRole('link', { name: 'Back to Settings' });
    expect(link()).toHaveAttribute('href', '/settings');
    fireEvent.click(link());
    expect(navigate).toHaveBeenCalledWith('/settings');
    cleanup();
    navigate.mockClear();
    const back = vi.fn();
    render(<SettingsPage section="account" onNavigate={navigate} onBack={back} />);
    fireEvent.click(link());
    expect(back).toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('while leaving: no profile section, the data section marked, the profile page falls back', () => {
    fakes.queries.set('profiles:current', me({ deletionRequestedAt: Date.now() }));
    page('profile');
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    expect(within(nav).queryByRole('link', { name: 'Your profile' })).toBeNull();
    expect(within(nav).getByText('Pending')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Account' })).toBeInTheDocument();
  });
});

const NOW_FOR_PASSKEY = Date.UTC(2026, 9, 14, 15, 0);

describe('account', () => {
  it('shows who you are and where each row goes', () => {
    page('account');
    expect(screen.getByText('@kdonovan', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('kate@donovan.net')).toBeInTheDocument();
    expect(screen.getByText('Connected · Garmin coming soon')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View profile' }));
    expect(navigate).toHaveBeenCalledWith('/u/kdonovan');
    fireEvent.click(screen.getByRole('button', { name: 'Manage connected accounts' }));
    expect(navigate).toHaveBeenCalledWith('/settings/reporting');
  });

  it('says how many other places are signed in, after the ways in, with a button for them', async () => {
    page('account');
    const heading = screen.getByRole('heading', { name: 'Other devices' });
    // It follows the phone number's block.
    expect(
      screen.getByRole('heading', { name: 'Phone number' }).compareDocumentPosition(heading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText('You’re also signed in on 1 other device.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out everywhere else' }));
    const dialog = await screen.findByRole('alertdialog');
    await act(async () =>
      fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere else' })),
    );
    expect(m.signOutOthers).toHaveBeenCalledTimes(1);
  });

  it('says where to ask for a new name, a link to write, only beside a name that can change', () => {
    const { unmount } = page('account');
    expect(screen.getByText(/^Need to change your name\? Write to/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'support@skate.report' })).toHaveAttribute(
      'href',
      'mailto:support@skate.report',
    );
    expect(screen.queryByRole('button', { name: /change name/i })).toBeNull();
    unmount();
    for (const over of [
      { deletionRequestedAt: Date.now() },
      { displayName: 'Deleted skater' },
      { status: 'deleting' },
    ]) {
      fakes.queries.set('profiles:current', me(over));
      const view = page('account');
      expect(screen.getByRole('heading', { name: 'Account' })).toBeInTheDocument();
      expect(screen.queryByText(/Need to change your name/)).toBeNull();
      view.unmount();
    }
  });

  it('changes the email by code', async () => {
    // Each send gives the code a fresh expiry, as Clerk's answer does.
    let sends = 0;
    const address = {
      id: 'e2',
      emailAddress: 'kdonovan@fastmail.com',
      verification: { status: 'unverified', expireAt: null as Date | null },
      prepareVerification: vi.fn(async () => {
        sends += 1;
        address.verification.expireAt = new Date(Date.UTC(2026, 11, 19) + sends * 1000);
        return null;
      }),
      attemptVerification: vi.fn().mockResolvedValue(null),
      destroy: vi.fn().mockResolvedValue(null),
    };
    const old = {
      id: 'e1',
      emailAddress: 'kate@donovan.net',
      verification: { status: 'verified' },
      linkedTo: [],
      prepareVerification: vi.fn(),
      destroy: vi.fn().mockResolvedValue(null),
    };
    m.user = {
      primaryEmailAddress: old,
      emailAddresses: [old],
      createEmailAddress: vi.fn().mockResolvedValue(address),
      update: vi.fn().mockResolvedValue(null),
      reload: vi.fn().mockResolvedValue(null),
    };
    page('account');
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    expect(screen.queryByRole('button', { name: 'Change email' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Your new address'), {
      target: { value: 'kdonovan@fastmail.com' },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Email me a code' })));
    expect(
      screen.getByText(/A code is on its way to kdonovan@fastmail.com, unless/),
    ).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send a new code' })));
    expect(address.prepareVerification).toHaveBeenCalledWith({ strategy: 'email_code' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Change email' })).toBeInTheDocument();
  });

  it('says a taken address on its field and any other refusal in a toast, in our words', async () => {
    const taken = Object.assign(new Error('x@y.z is taken.'), {
      errors: [{ code: 'form_identifier_exists' }],
    });
    const createEmailAddress = vi
      .fn()
      .mockRejectedValueOnce(taken)
      .mockRejectedValueOnce(new Error('x@y.z could not be reached.'));
    m.user = {
      primaryEmailAddress: { emailAddress: 'kate@donovan.net' },
      emailAddresses: [],
      createEmailAddress,
    };
    page('account');
    fireEvent.click(screen.getByRole('button', { name: 'Change email' }));
    fireEvent.change(screen.getByLabelText('Your new address'), { target: { value: 'x@y.z' } });
    const send = () => screen.getByRole('button', { name: 'Email me a code' });
    await act(async () => fireEvent.click(send()));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'That address is already on another Gli account.',
    );
    expect(m.toast).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(send()));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'We couldn’t send a code to that address.',
      tone: 'bad',
    });
    expect(screen.queryByText(/x@y\.z (is|could)/)).toBeNull();
  });

  it('lists Google and Apple under Sign in with, from the same links as the email’s line', () => {
    m.user = {
      primaryEmailAddress: { emailAddress: 'kate@example.com' },
      externalAccounts: [
        {
          id: 'ea_1',
          provider: 'apple',
          emailAddress: 'q7x2@privaterelay.appleid.com',
          verification: { status: 'verified' },
        },
      ],
      phoneNumbers: [],
      passkeys: [],
    };
    page('account');
    const block = screen.getByRole('region', { name: 'Sign in with' });
    expect(within(block).getByText('Not connected')).toBeInTheDocument();
    expect(within(block).getByText('a hidden Apple address')).toBeInTheDocument();
    expect(within(block).getByRole('button', { name: 'Connect Google' })).toBeEnabled();
    expect(within(block).getByRole('button', { name: 'Disconnect Apple' })).toBeEnabled();
    expect(
      screen.getByText('You sign in with Apple, or with a code sent to this address'),
    ).toBeInTheDocument();
    // Sentry copies a label into its breadcrumbs: none here may carry an address.
    for (const el of block.querySelectorAll('[aria-label]')) {
      expect(el.getAttribute('aria-label')).not.toContain('@');
    }
    expect(block).toHaveClass('ph-no-capture');
  });

  it('says Google beside the code when a Google sign-in is linked, and lists the passkeys and the number', () => {
    m.user = {
      primaryEmailAddress: { emailAddress: 'kate@example.com' },
      externalAccounts: [{ provider: 'google', verification: { status: 'verified' } }],
      phoneNumbers: [{ phoneNumber: '+16125550123', verification: { status: 'verified' } }],
      passkeys: [
        { id: 'pk_1', name: 'Pixel 9', createdAt: new Date(NOW_FOR_PASSKEY), lastUsedAt: null },
      ],
    };
    page('account');
    expect(
      screen.getByText('You sign in with Google, or with a code sent to this address'),
    ).toBeInTheDocument();
    expect(screen.getByText('Pixel 9')).toBeInTheDocument();
    expect(screen.getByText('Not used yet')).toBeInTheDocument();
    expect(screen.getByText('(•••) •••-0123')).toBeInTheDocument();
  });

  it('says only the code for an account with no Google sign-in', () => {
    page('account');
    expect(screen.getByText('You sign in with a code sent to this address')).toBeInTheDocument();
  });

  it('summarizes an unconnected or unconfigured Strava', () => {
    fakes.queries.set('strava:connectionStatus', {
      configured: true,
      connected: false,
      invited: true,
    });
    const { unmount } = page('account');
    expect(screen.getByText('Strava · Garmin coming soon')).toBeInTheDocument();
    unmount();
    // Not invited (the Strava gate): both read coming soon.
    fakes.queries.set('strava:connectionStatus', {
      configured: true,
      connected: false,
      invited: false,
    });
    const second = page('account');
    expect(screen.getByText('Strava and Garmin coming soon')).toBeInTheDocument();
    second.unmount();
    fakes.queries.set('strava:connectionStatus', { configured: false, connected: false });
    page('account');
    expect(screen.getByText('Garmin coming soon')).toBeInTheDocument();
  });
});

describe('your profile', () => {
  it('saves the town on a pause and the switch on a flip', async () => {
    vi.useFakeTimers();
    const update = mutation('profiles:updateProfile');
    page('profile');
    fireEvent.change(screen.getByDisplayValue('Hanover, NH'), {
      target: { value: 'Norwich, VT' },
    });
    expect(screen.getAllByText('Typing').length).toBeGreaterThan(0);
    await act(async () => {
      vi.advanceTimersByTime(800);
    });
    expect(update).toHaveBeenCalledWith({ homeTownLabel: 'Norwich, VT' });
    fireEvent.change(screen.getByDisplayValue('Lunchtime skater.'), {
      target: { value: 'Mornings.' },
    });
    fireEvent.blur(screen.getByDisplayValue('Mornings.'));
    expect(update).toHaveBeenCalledWith({ bio: 'Mornings.' });
    fireEvent.click(screen.getByRole('switch', { name: 'Public profile' }));
    expect(update).toHaveBeenCalledWith({ profileVisibility: 'private' });
  });

  it('draws the photo from Clerk’s user, first, inside the masked region', () => {
    m.user = {
      primaryEmailAddress: { emailAddress: 'kate@donovan.net' },
      hasImage: true,
      imageUrl: 'https://img.clerk.com/kate.jpg',
      setProfileImage: vi.fn(),
    };
    page('profile');
    const circle = screen.getByRole('img', { name: 'Your photo' });
    expect(circle.closest('.ph-no-capture')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBeInTheDocument();
  });

  it('keeps an under-18 profile private, with the switch held', () => {
    fakes.queries.set(
      'profiles:current',
      me({ dateOfBirth: Date.now() - 15 * 365 * 86_400_000, profileVisibility: 'private' }),
    );
    page('profile');
    const sw = screen.getByRole('switch', { name: 'Public profile' });
    expect(sw).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(/Under-18 profiles stay private/)).toBeInTheDocument();
  });
});

describe('a setting that didn’t save is a toast (D268)', () => {
  const flip = (name: string) =>
    act(async () => fireEvent.click(screen.getByRole('switch', { name })));

  it.each([
    [
      'notifications',
      'profiles:setNotificationPrefs',
      'Someone found my report helpful, or backed it up',
      NOT_SAVED.notifications,
    ],
    [
      'notifications',
      'profiles:setChannelPrefs',
      'Email me the ones worth an email',
      NOT_SAVED.notifications,
    ],
    ['profile', 'profiles:updateProfile', 'Public profile', NOT_SAVED.stillPublic],
    [
      'reporting',
      'profiles:setShowPutInDefault',
      'Display where I got on the ice',
      NOT_SAVED.putIn,
    ],
    [
      'reporting',
      'profiles:setAggregateTracksOptOut',
      "Don't use my paths in community heatmaps",
      NOT_SAVED.heatmaps,
    ],
  ] as const)('%s, %s', async (section, name, label, words) => {
    mutation(name)
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new ConvexError('Account is suspended'));
    page(section);
    await flip(label);
    expect(m.toast).toHaveBeenCalledWith({ title: words, tone: 'bad' });
    await flip(label);
    expect(m.toast).toHaveBeenLastCalledWith({ title: 'Account is suspended', tone: 'bad' });
  });

  it('the units, which go back to what they were', async () => {
    mutation('profiles:setUnits').mockRejectedValue(new Error('offline'));
    page('account');
    const metric = screen.getByRole('radio', { name: UNITS_LABELS.metric });
    await act(async () => fireEvent.click(metric));
    expect(mutation('profiles:setUnits')).toHaveBeenCalledWith({ units: 'metric' });
    expect(m.toast).toHaveBeenCalledWith({ title: NOT_SAVED.units, tone: 'bad' });
    expect(screen.getByRole('radio', { name: UNITS_LABELS.us })).toBeChecked();
  });

  it('a private profile that couldn’t go public says it’s still private', async () => {
    fakes.queries.set('profiles:current', me({ profileVisibility: 'private' }));
    mutation('profiles:updateProfile').mockRejectedValue(new Error('offline'));
    page('profile');
    await flip('Public profile');
    expect(m.toast).toHaveBeenCalledWith({ title: NOT_SAVED.stillPrivate, tone: 'bad' });
  });

  it('the town and bio, one toast each however often they’re tried, and after the page is left', async () => {
    mutation('profiles:updateProfile').mockRejectedValue(new Error('offline'));
    const view = page('profile');
    const town = screen.getByDisplayValue('Hanover, NH');
    fireEvent.change(town, { target: { value: 'Norwich, VT' } });
    await act(async () => fireEvent.blur(town));
    expect(m.toast).toHaveBeenLastCalledWith({
      title: NOT_SAVED.town,
      tone: 'bad',
      id: 'settings:town',
    });
    fireEvent.change(screen.getByDisplayValue('Lunchtime skater.'), {
      target: { value: 'Mornings.' },
    });
    await act(async () => view.unmount());
    expect(m.toast).toHaveBeenLastCalledWith({
      title: NOT_SAVED.bio,
      tone: 'bad',
      id: 'settings:bio',
    });
  });

  it('an unblock that didn’t go through', async () => {
    fakes.queries.set('blocks:myBlocks', [
      { userId: 'u9', username: 'dfortin', displayName: 'Dale Fortin' },
    ]);
    mutation('blocks:unblock').mockRejectedValue(new Error('offline'));
    page('blocked');
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Unblock Dale Fortin' })),
    );
    expect(m.toast).toHaveBeenCalledWith({ title: NOT_SAVED.stillBlocked, tone: 'bad' });
    expect(screen.getByRole('button', { name: 'Unblock Dale Fortin' })).toBeEnabled();
  });
});

describe('home and drive time', () => {
  it('with no provider on, offers only the current location — and saves it', async () => {
    m.suggest.mockResolvedValue({ status: 'unavailable', reason: 'off', suggestions: [] });
    const setHome = mutation('profiles:setHome');
    const geo = {
      getCurrentPosition: vi.fn((ok: (p: unknown) => void) =>
        ok({ coords: { latitude: 43.7, longitude: -72.29 } }),
      ),
    };
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
    page('home', 'edit');
    await waitFor(() => expect(m.suggest).toHaveBeenCalledWith({ text: '' }));
    expect(screen.queryByRole('combobox')).toBeNull();
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Use my current location' })),
    );
    expect(setHome).toHaveBeenCalledWith({ homeCoord: { lat: 43.7, lng: -72.29 } });
    expect(navigate).toHaveBeenCalledWith('/settings/home', { replace: true });
  });

  it('a home whose zones couldn’t be worked out says so, here and by the nearby alerts', () => {
    const home = { lat: 43.7, lng: -72.29 };
    fakes.queries.set(
      'profiles:current',
      me({ cachedIsochronesOrigin: home, outerRadiusMeters: 9 }),
    );
    const { unmount } = page('home');
    expect(screen.getByText(DRIVE_TIME_ZONES_COPY.missingAlerts)).toBeInTheDocument();
    unmount();
    page('notifications');
    expect(screen.getByText(/30 and 60 minute drive-time zones yet/)).toBeInTheDocument();
  });

  it('types an address, picks a suggestion, and saves it', async () => {
    m.suggest.mockImplementation(async ({ text }: { text: string }) => ({
      status: 'ok',
      attribution: 'Powered by Geoapify | © OpenStreetMap contributors',
      suggestions: text
        ? [{ label: '14 School Street, Hanover, NH 03755, USA', lat: 43.701, lng: -72.289 }]
        : [],
    }));
    const setHome = mutation('profiles:setHome');
    page('home', 'edit');
    const input = await screen.findByRole('combobox');
    expect(screen.getByRole('button', { name: 'Save home' })).toHaveAttribute('data-disabled');
    fireEvent.change(input, { target: { value: '14 School' } });
    await screen.findByRole('option', {}, { timeout: 2000 });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('14 School Street, Hanover, NH 03755, USA');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save home' })));
    expect(setHome).toHaveBeenCalledWith({ homeCoord: { lat: 43.701, lng: -72.289 } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  });

  it('says so when the location is refused or the save fails', async () => {
    m.suggest.mockResolvedValue({ status: 'unavailable', reason: 'quota', suggestions: [] });
    mutation('profiles:setHome').mockRejectedValueOnce(new Error('no'));
    const geo = {
      getCurrentPosition: vi.fn((_ok: unknown, no: (e: unknown) => void) => no(new Error('x'))),
    };
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
    fakes.queries.set('profiles:current', me({ homeCoord: undefined }));
    page('home');
    expect(screen.getByText('Not set')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/suggestions are paused/)).toBeInTheDocument());
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Use my current location' })),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/couldn’t get your location/);
    geo.getCurrentPosition.mockImplementation(((ok: (p: unknown) => void) =>
      ok({ coords: { latitude: 1, longitude: 2 } })) as never);
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Use my current location' })),
    );
    // A refused save is a toast, as every refusal is: no line on the form.
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: ONBOARDING_COPY.home.notSaved,
      tone: 'bad',
    });
    expect(screen.queryByText(/wasn’t saved/)).toBeNull();
  });

  it('says a refused Save in the server’s words for a can’t-act refusal, as a toast', async () => {
    m.suggest.mockResolvedValue({ status: 'unavailable', reason: 'quota', suggestions: [] });
    mutation('profiles:setHome').mockRejectedValueOnce(new ConvexError('Account is suspended'));
    const geo = {
      getCurrentPosition: vi.fn((ok: (p: unknown) => void) =>
        ok({ coords: { latitude: 1, longitude: 2 } }),
      ),
    };
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
    page('home', 'edit');
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Use my current location' })),
    );
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({ title: 'Account is suspended', tone: 'bad' });
    expect(screen.queryByText(/wasn’t saved/)).toBeNull();
  });

  it('summarizes a set home, clears it, and opens the change view', async () => {
    const setHome = mutation('profiles:setHome');
    const zone = { type: 'Polygon', coordinates: [] };
    fakes.queries.set(
      'profiles:current',
      me({ cachedIsochrones: { band30: zone, band60: zone }, outerRadiusMeters: 9 }),
    );
    page('home');
    expect(screen.getByText('30 · 60 · 90 min')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change home' }));
    expect(navigate).toHaveBeenCalledWith('/settings/home?edit=true');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Clear' })));
    expect(setHome).toHaveBeenCalledWith({});
    // No server for a temporary base yet: no Traveling block.
    expect(screen.queryByText('Traveling')).toBeNull();
  });

  it('says a failed Clear as a toast: the server’s words for a refusal, else the not-cleared line', async () => {
    const setHome = mutation('profiles:setHome');
    setHome
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new ConvexError('Account is suspended'));
    page('home');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Clear' })));
    expect(m.toast).toHaveBeenCalledWith({ title: ONBOARDING_COPY.home.notCleared, tone: 'bad' });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Clear' })));
    expect(m.toast).toHaveBeenLastCalledWith({ title: 'Account is suspended', tone: 'bad' });
    expect(m.toast).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['saved', (d: { resolve: (v: null) => void }) => d.resolve(null)],
    ['refused', (d: { reject: (e: Error) => void }) => d.reject(new Error('offline'))],
  ] as const)(
    'a save %s after the skater left neither pulls them back nor writes the gone form',
    async (outcome, settle) => {
      const held: { resolve: (v: null) => void; reject: (e: Error) => void } = {
        resolve: () => {},
        reject: () => {},
      };
      mutation('profiles:setHome').mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            held.resolve = resolve;
            held.reject = reject;
          }),
      );
      const geo = {
        getCurrentPosition: vi.fn((ok: (p: unknown) => void) =>
          ok({ coords: { latitude: 43.7, longitude: -72.29 } }),
        ),
      };
      Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
      const { rerender } = page('home', 'edit');
      await act(async () =>
        fireEvent.click(screen.getByRole('button', { name: 'Use my current location' })),
      );
      // Off to another section while the save is out.
      rerender(<SettingsPage section="profile" onNavigate={navigate} />);
      await act(async () => settle(held as never));
      expect(navigate).not.toHaveBeenCalledWith('/settings/home', { replace: true });
      if (outcome === 'refused') {
        expect(m.toast).toHaveBeenCalledExactlyOnceWith({
          title: ONBOARDING_COPY.home.notSaved,
          tone: 'bad',
        });
      } else expect(m.toast).not.toHaveBeenCalled();
    },
  );

  /** A browser whose location answers only when the test says. */
  function slowGeolocation() {
    const pending: Array<(p: unknown) => void> = [];
    const geo = {
      getCurrentPosition: vi.fn((ok: (p: unknown) => void) => {
        pending.push(ok);
      }),
    };
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
    return {
      fix: (lat: number, lng: number) => {
        for (const ok of pending.splice(0)) ok({ coords: { latitude: lat, longitude: lng } });
      },
    };
  }

  it('stops looking busy after a while, and still saves a slowly answered location', async () => {
    // A permission prompt answered late: the button came back, and nothing was chosen since.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      m.suggest.mockResolvedValue({ status: 'unavailable', reason: 'off', suggestions: [] });
      const setHome = mutation('profiles:setHome');
      const geo = slowGeolocation();
      page('home', 'edit');
      const locate = () => screen.getByRole('button', { name: 'Use my current location' });
      await act(async () => fireEvent.click(locate()));
      expect(locate()).toHaveAttribute('aria-busy', 'true');
      await act(() => vi.advanceTimersByTimeAsync(LOCATE_GIVE_UP_MS));
      expect(locate()).not.toHaveAttribute('aria-busy');
      await act(async () => geo.fix(43.7, -72.29));
      expect(setHome).toHaveBeenCalledWith({ homeCoord: { lat: 43.7, lng: -72.29 } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a late location once the skater types, picks or leaves', async () => {
    m.suggest.mockImplementation(async ({ text }: { text: string }) => ({
      status: 'ok',
      attribution: 'Powered by Geoapify | © OpenStreetMap contributors',
      suggestions: text
        ? [{ label: '14 School Street, Hanover, NH 03755, USA', lat: 43.701, lng: -72.289 }]
        : [],
    }));
    const setHome = mutation('profiles:setHome');
    const geo = slowGeolocation();
    page('home', 'edit');
    const input = await screen.findByRole('combobox');
    const locate = () => screen.getByRole('button', { name: 'Use my current location' });
    // Typed after the press: the late fix never overwrites the address being typed.
    await act(async () => fireEvent.click(locate()));
    fireEvent.change(input, { target: { value: '14 School' } });
    await act(async () => geo.fix(44.1, -71.5));
    expect(setHome).not.toHaveBeenCalled();
    // Left the edit after the press: dropped too.
    await act(async () => fireEvent.click(locate()));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => geo.fix(44.1, -71.5));
    expect(setHome).not.toHaveBeenCalled();
  });

  it('drops a late location once the edit is left by the browser’s Back, or Settings is left', async () => {
    m.suggest.mockResolvedValue({ status: 'unavailable', reason: 'off', suggestions: [] });
    const setHome = mutation('profiles:setHome');
    const geo = slowGeolocation();
    const at = (homeView?: 'edit') => (
      <SettingsPage section="home" {...(homeView ? { homeView } : {})} onNavigate={navigate} />
    );
    const { rerender, unmount } = render(at('edit'));
    const locate = () => screen.getByRole('button', { name: 'Use my current location' });
    await act(async () => fireEvent.click(locate()));
    // Back: the search loses `edit` with no Cancel pressed; then forward to the edit again.
    rerender(at());
    rerender(at('edit'));
    await act(async () => geo.fix(44.1, -71.5));
    expect(setHome).not.toHaveBeenCalled();
    // Settings' home left altogether while a read is out.
    await act(async () => fireEvent.click(locate()));
    unmount();
    await act(async () => geo.fix(44.1, -71.5));
    expect(setHome).not.toHaveBeenCalled();
  });

  it('forgets a failed location when the edit is left, so the next edit starts clean', async () => {
    m.suggest.mockResolvedValue({ status: 'unavailable', reason: 'off', suggestions: [] });
    const geo = {
      getCurrentPosition: vi.fn((_ok: unknown, no: (e: unknown) => void) => no(new Error('x'))),
    };
    Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true });
    const at = (homeView?: 'edit') => (
      <SettingsPage section="home" {...(homeView ? { homeView } : {})} onNavigate={navigate} />
    );
    const { rerender } = render(at('edit'));
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Use my current location' })),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/couldn’t get your location/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(navigate).toHaveBeenCalledWith('/settings/home', { replace: true });
    rerender(at());
    rerender(at('edit'));
    expect(screen.getByRole('button', { name: 'Use my current location' })).toBeInTheDocument();
    expect(screen.queryByText(/couldn’t get your location/)).toBeNull();
  });

  it('draws the address field on the edit’s first frame, with one provider ask a session', async () => {
    const at = (homeView?: 'edit') => (
      <SettingsPage section="home" {...(homeView ? { homeView } : {})} onNavigate={navigate} />
    );
    const { rerender } = render(at());
    await waitFor(() => expect(m.suggest).toHaveBeenCalledWith({ text: '' }));
    await act(async () => {});
    // To the edit (a new form): the field is there at once, not after a round trip.
    rerender(at('edit'));
    expect(screen.getByRole('combobox')).toBeInTheDocument();
    rerender(at());
    rerender(at('edit'));
    expect(screen.getByRole('combobox')).toBeInTheDocument();
    await act(async () => {});
    expect(m.suggest).toHaveBeenCalledOnce();
  });

  it('a browser with no geolocation says so', async () => {
    m.suggest.mockResolvedValue({ status: 'unavailable', reason: 'off', suggestions: [] });
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
    page('home', 'edit');
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Use my current location' })),
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

describe('notifications', () => {
  it('flips a kind, a channel, and clamps the radii', () => {
    const prefs = mutation('profiles:setNotificationPrefs');
    const channels = mutation('profiles:setChannelPrefs');
    page('notifications');
    fireEvent.click(
      screen.getByRole('switch', { name: 'Someone found my report helpful, or backed it up' }),
    );
    expect(prefs).toHaveBeenCalledWith({ prefs: { reportRated: true } });
    fireEvent.click(screen.getByRole('switch', { name: 'Email me the ones worth an email' }));
    expect(channels).toHaveBeenCalledWith({ email: true });
    expect(screen.getAllByRole('img', { name: 'Also by email' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('combobox', { name: 'Within' })).toHaveLength(2);
  });

  it('asks for a home when the nearby ones have none', () => {
    fakes.queries.set('profiles:current', me({ homeCoord: undefined }));
    page('notifications');
    expect(screen.getByText(/Set a home under Home and drive time/)).toBeInTheDocument();
  });
});

describe('reports and tracks', () => {
  it('flips the put-in default and the maps opt-out, and disconnects Strava', async () => {
    const putIn = mutation('profiles:setShowPutInDefault');
    const optOut = mutation('profiles:setAggregateTracksOptOut');
    const disconnect = mutation('strava:disconnect');
    page('reporting');
    fireEvent.click(screen.getByRole('switch', { name: 'Display where I got on the ice' }));
    expect(putIn).toHaveBeenCalledWith({ showPutIn: false });
    fireEvent.click(
      screen.getByRole('switch', { name: "Don't use my paths in community heatmaps" }),
    );
    expect(optOut).toHaveBeenCalledWith({ excludeTracksFromAggregate: true });
    expect(screen.getByText('Connected · Since December 3, 2026')).toBeInTheDocument();
    expect(screen.getAllByAltText('Powered by Strava').length).toBe(2);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Disconnect' })));
    expect(disconnect).toHaveBeenCalled();
    expect(screen.getByText('Coming soon')).toBeInTheDocument();
    expect(screen.getByText(/a GPX file from your watch/)).toBeInTheDocument();
  });

  it('connects through our own start URL and records the start', async () => {
    fakes.queries.set('strava:connectionStatus', {
      configured: true,
      connected: false,
      invited: true,
    });
    mutation('strava:beginConnect').mockResolvedValue({ connectUrl: 'https://x/strava/start?s=1' });
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      value: { ...original, assign, origin: 'https://gli.test' },
      configurable: true,
    });
    page('reporting');
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Connect with Strava' })),
    );
    expect(fakes.capture).toHaveBeenCalledWith('strava_connect_started');
    expect(fakes.mutations.get('strava:beginConnect')).toHaveBeenCalledWith({
      redirectTo: 'https://gli.test/settings/reporting',
    });
    expect(assign).toHaveBeenCalledWith('https://x/strava/start?s=1');
    Object.defineProperty(window, 'location', { value: original, configurable: true });
  });

  it('says so when Strava fails, and hides the put-in default while leaving', async () => {
    fakes.queries.set('strava:connectionStatus', { configured: true, connected: false });
    fakes.queries.set('profiles:current', me({ deletionRequestedAt: Date.now() }));
    page('reporting');
    expect(screen.queryByRole('switch', { name: 'Display where I got on the ice' })).toBeNull();
    // Connecting is closed while leaving.
    expect(screen.queryByRole('button', { name: 'Connect with Strava' })).toBeNull();
  });

  it('shows the failure line', async () => {
    fakes.queries.set('strava:connectionStatus', {
      configured: true,
      connected: false,
      invited: true,
    });
    mutation('strava:beginConnect').mockRejectedValue(new Error('down'));
    page('reporting');
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Connect with Strava' })),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Strava didn’t answer/);
  });

  it('links the connected row to their own Strava account, in Strava’s words', () => {
    fakes.queries.set('strava:connectionStatus', {
      configured: true,
      connected: true,
      connectedAt: new Date(2026, 11, 3).getTime(),
      stravaUrl: 'https://www.strava.com/athletes/12345',
      invited: false,
    });
    page('reporting');
    const link = screen.getByRole('link', { name: 'View on Strava' });
    expect(link).toHaveAttribute('href', 'https://www.strava.com/athletes/12345');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // Connected and not invited keeps its row and its Disconnect.
    expect(screen.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
  });

  it('reads coming soon, with no button, for someone not invited to Strava yet', () => {
    fakes.queries.set('strava:connectionStatus', {
      configured: true,
      connected: false,
      invited: false,
    });
    page('reporting');
    // Strava reads just as Garmin does.
    expect(screen.getAllByText('Not available yet').length).toBe(2);
    expect(screen.getByText(STRAVA_GATE_WORDS.soonBody)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect with Strava' })).toBeNull();
    expect(screen.getAllByText('Coming soon').length).toBe(2); // Strava and Garmin
  });

  it('toasts a connect the server refused, in its own words', async () => {
    fakes.queries.set('strava:connectionStatus', {
      configured: true,
      connected: false,
      invited: true,
    });
    mutation('strava:beginConnect').mockRejectedValue(
      new ConvexError(STRAVA_GATE_WORDS.notInvited),
    );
    page('reporting');
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Connect with Strava' })),
    );
    expect(m.toast).toHaveBeenCalledWith({ title: STRAVA_GATE_WORDS.notInvited, tone: 'bad' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['?strava=failed&strava_reason=invite', STRAVA_GATE_WORDS.notInvited],
    ['?strava=failed&strava_reason=session', OAUTH_RESULT_COPY.failed.title],
    ['?strava=declined', null],
    ['?strava=connected&keep=1', null],
  ])(
    'says what the Strava callback said (%s), once, and clears it from the address',
    (search, title) => {
      window.history.replaceState(null, '', `/settings/reporting${search}`);
      page('reporting');
      if (title === null) expect(m.toast).not.toHaveBeenCalled();
      else expect(m.toast).toHaveBeenCalledWith({ title, tone: 'bad' });
      expect(window.location.search).toBe(search.includes('keep') ? '?keep=1' : '');
      window.history.replaceState(null, '', '/');
    },
  );

  it('an unconfigured deployment says so and offers no button', () => {
    fakes.queries.set('strava:connectionStatus', { configured: false, connected: false });
    page('reporting');
    expect(screen.getByText('Strava uploads aren’t available yet.')).toBeInTheDocument();
  });
});

describe('blocked people', () => {
  it('lists the blocked and unblocks one', async () => {
    fakes.queries.set('blocks:myBlocks', [
      { userId: 'u9', username: 'dfortin', displayName: 'Dale Fortin' },
    ]);
    const unblock = mutation('blocks:unblock');
    page('blocked');
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Unblock Dale Fortin' })),
    );
    expect(unblock).toHaveBeenCalledWith({ targetUserId: 'u9' });
  });

  it('says when nobody is blocked', () => {
    fakes.queries.set('blocks:myBlocks', []);
    page('blocked');
    expect(screen.getByText('You haven’t blocked anyone.')).toBeInTheDocument();
  });
});

describe('contact support', () => {
  const as = (userId: string) => {
    fakes.auth = { isLoaded: true, isSignedIn: true, userId };
  };

  it('sends with a topic, says thanks, and can send another', async () => {
    const create = mutation('support:create');
    page('support');
    expect(screen.getByText('Replies go to kate@donovan.net')).toBeInTheDocument();
    const safety = screen.getByRole('button', { name: 'Safety concern' });
    fireEvent.click(safety);
    expect(safety).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(safety);
    expect(safety).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Bug report' }));
    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: '  The map is off.  ' },
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(create).toHaveBeenCalledWith({
      category: 'bug',
      body: 'The map is off.',
      context: { platform: 'web', appVersion: expect.any(String) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send another' }));
    // A fresh form: the message that went, and its topic, are gone.
    expect(screen.getByLabelText('Message')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Bug report' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('keeps what was typed for a way back to it, and shows it to nobody else', () => {
    const message = () => screen.getByLabelText('Message');
    const left = page('support');
    fireEvent.click(screen.getByRole('button', { name: 'Bug report' }));
    fireEvent.change(message(), { target: { value: 'The map is off.' } });
    left.unmount();
    const back = page('support');
    expect(message()).toHaveValue('The map is off.');
    expect(screen.getByRole('button', { name: 'Bug report' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Someone else in this tab, on the very render that says so.
    as('user_2');
    back.rerender(<SettingsPage section="support" onNavigate={navigate} />);
    expect(message()).toHaveValue('');
    as('user_1');
    back.rerender(<SettingsPage section="support" onNavigate={navigate} />);
    expect(message()).toHaveValue('The map is off.');
    // Signing out forgets it.
    act(() => forgetAccountScoped());
    expect(message()).toHaveValue('');
  });

  it('is one send however often the page is left, and clears only its writer’s words', async () => {
    let landed = () => {};
    mutation('support:create').mockReturnValue(
      new Promise<void>((done) => {
        landed = done;
      }),
    );
    const left = page('support');
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    left.unmount();
    const back = page('support');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(mutation('support:create')).toHaveBeenCalledOnce();
    as('user_2');
    back.rerender(<SettingsPage section="support" onNavigate={navigate} />);
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Mine' } });
    await act(async () => landed());
    expect(screen.getByLabelText('Message')).toHaveValue('Mine');
    as('user_1');
    back.rerender(<SettingsPage section="support" onNavigate={navigate} />);
    expect(screen.getByText(/^Thanks — we got it/)).toBeInTheDocument();
    // Read once: the next visit is a fresh form.
    back.unmount();
    page('support');
    expect(screen.getByLabelText('Message')).toHaveValue('');
  });

  it('holds the message to the server’s cap, and says the server’s words when it is past it', async () => {
    mutation('support:create').mockRejectedValue(
      new ConvexError({
        code: 'support_too_long',
        message: SUPPORT_REFUSAL_MESSAGES.support_too_long,
      }),
    );
    page('support');
    expect(screen.getByLabelText('Message')).toHaveAttribute(
      'maxLength',
      String(MAX_SUPPORT_BODY_LENGTH),
    );
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Long' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'That’s a bit long — could you trim it to 5,000 characters?',
      tone: 'bad',
    });
  });

  it('takes no change while it’s on its way, and does again once it’s refused', async () => {
    let refuse: (error: Error) => void = () => {};
    mutation('support:create').mockReturnValue(
      new Promise((_, reject) => {
        refuse = reject;
      }),
    );
    page('support');
    const message = screen.getByLabelText('Message');
    fireEvent.change(message, { target: { value: 'Hello' } });
    expect(message).not.toHaveAttribute('readonly');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    // A word added now would be cleared with the rest, never sent.
    expect(message).toHaveAttribute('readonly');
    const topics = screen.getByRole('group', { name: /What’s it about/ });
    expect(topics).toBeDisabled();
    await act(async () => refuse(new Error('x')));
    expect(message).not.toHaveAttribute('readonly');
    expect(message).toHaveValue('Hello');
    expect(topics).toBeEnabled();
  });

  it('sends without a topic as "other"; a failure is a toast, and the words stay to send again', async () => {
    const create = mutation('support:create').mockRejectedValue(new Error('x'));
    page('support');
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(create.mock.calls[0]?.[0]).toMatchObject({ category: 'other' });
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'That didn’t send. Try again in a minute.',
      tone: 'bad',
    });
    // Never a line on the form (D268).
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('Message')).toHaveValue('Hello');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('says a coded refusal (the hourly cap) in the server’s words, as a toast', async () => {
    mutation('support:create').mockRejectedValue(
      new ConvexError({ code: 'support_rate_limited', message: 'Give us a bit, from the server.' }),
    );
    page('support');
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Again' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'Give us a bit, from the server.',
      tone: 'bad',
    });
    expect(screen.getByLabelText('Message')).toHaveValue('Again');
  });

  it('says a plain-string refusal as the generic line: its words are for logs', async () => {
    mutation('support:create').mockRejectedValue(new ConvexError('Account is not active'));
    page('support');
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Long' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'That didn’t send. Try again in a minute.',
      tone: 'bad',
    });
  });
});

describe('data and account', () => {
  it('exports, lists the exports, and deletes after a second, red step', async () => {
    fakes.queries.set('dataExport:myExports', [
      {
        exportId: 'x1',
        status: 'ready',
        requestedAt: new Date(2027, 0, 4).getTime(),
        expiresAt: new Date(2027, 1, 3).getTime(),
        sizeBytes: 48 * 1024 * 1024,
        url: 'https://files/x1',
      },
      {
        exportId: 'x0',
        status: 'ready',
        requestedAt: new Date(2026, 10, 20).getTime(),
        expiresAt: new Date(2026, 11, 20).getTime(),
        expired: true,
        url: null,
      },
    ]);
    const request = mutation('dataExport:requestExport');
    const del = mutation('accountDeletion:requestDeletion');
    page('data');
    expect(screen.getByText('Jan 4, 2027')).toBeInTheDocument();
    expect(screen.getByText('48 MB · expires Feb 3')).toBeInTheDocument();
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      'https://files/x1',
    );
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export my data' })));
    expect(request).toHaveBeenCalled();
    // Leaving says what outlives the account before it happens (B03 §9.11, D297): one sentence.
    expect(screen.getByText(CONSENT_RECORD_RETENTION)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    const yes = screen.getByRole('button', { name: 'Yes, delete my account' });
    expect(yes).toHaveAttribute('data-armed');
    fireEvent.click(screen.getByRole('button', { name: 'Never mind' }));
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Yes, delete my account' })),
    );
    expect(del).toHaveBeenCalled();
  });

  it('while pending: the date, and the way back', async () => {
    fakes.queries.set(
      'profiles:current',
      me({ deletionRequestedAt: new Date(2027, 0, 13).getTime() }),
    );
    const cancel = mutation('accountDeletion:cancelDeletion').mockRejectedValueOnce(new Error('x'));
    page('data');
    expect(screen.getByText('February 12, 2027')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel deletion' })));
    // A refusal is a toast (D268), never a line in the pane.
    expect(m.toast).toHaveBeenCalledExactlyOnceWith({
      title: 'That didn’t go through. Try again.',
      tone: 'bad',
    });
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel deletion' })));
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('a refused export or deletion is a toast, and a suspended account is told to write to us', async () => {
    mutation('dataExport:requestExport')
      .mockRejectedValueOnce(new Error('network'))
      .mockRejectedValueOnce(new ConvexError('Account is suspended'));
    mutation('accountDeletion:requestDeletion').mockRejectedValueOnce(
      new ConvexError('Account is suspended'),
    );
    page('data');
    const exportButton = () => screen.getByRole('button', { name: 'Export my data' });
    await act(async () => fireEvent.click(exportButton()));
    expect(m.toast).toHaveBeenLastCalledWith({
      title: 'Your export didn’t start. Try again in a moment.',
      tone: 'bad',
    });
    await act(async () => fireEvent.click(exportButton()));
    expect(m.toast).toHaveBeenLastCalledWith({ title: DATA_CANT_ACT, tone: 'bad' });
    expect(DATA_CANT_ACT).toContain('support@skate.report');
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Yes, delete my account' })),
    );
    expect(m.toast).toHaveBeenLastCalledWith({ title: DATA_CANT_ACT, tone: 'bad' });
    expect(m.toast).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('usage analytics: off until a yes, and a switch that saves the answer either way', async () => {
    const set = mutation('analyticsConsent:set');
    page('data');
    const toggle = screen.getByRole('switch', { name: ANALYTICS_CONSENT_COPY.settingsLabel });
    expect(toggle).not.toBeChecked();
    await act(async () => fireEvent.click(toggle));
    expect(set).toHaveBeenLastCalledWith({ answer: 'yes', version: ANALYTICS_CONSENT_VERSION });

    fakes.queries.set(
      'profiles:current',
      me({ analyticsConsent: { answer: 'yes', at: 1, version: ANALYTICS_CONSENT_VERSION } }),
    );
    page('data');
    const on = screen.getAllByRole('switch', { name: ANALYTICS_CONSENT_COPY.settingsLabel }).at(-1);
    expect(on).toBeChecked();
    // biome-ignore lint/style/noNonNullAssertion: found just above.
    await act(async () => fireEvent.click(on!));
    expect(set).toHaveBeenLastCalledWith({ answer: 'no', version: ANALYTICS_CONSENT_VERSION });
  });

  it('usage analytics: a refused change is a toast, and the switch goes back', async () => {
    mutation('analyticsConsent:set').mockRejectedValueOnce(new Error('network'));
    page('data');
    const toggle = screen.getByRole('switch', { name: ANALYTICS_CONSENT_COPY.settingsLabel });
    await act(async () => fireEvent.click(toggle));
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({ title: ANALYTICS_CONSENT_COPY.notSaved, tone: 'bad' }),
    );
    expect(toggle).not.toBeChecked();
  });

  it('usage analytics: a no stops this browser before it is sent, and a failed save leaves it stopped while the switch reads what is stored', async () => {
    m.order = [];
    const set = mutation('analyticsConsent:set');
    set.mockImplementationOnce(async () => {
      m.order.push('save');
      throw new Error('network');
    });
    fakes.queries.set(
      'profiles:current',
      me({ analyticsConsent: { answer: 'yes', at: 1, version: ANALYTICS_CONSENT_VERSION } }),
    );
    page('data');
    const toggle = screen.getByRole('switch', { name: ANALYTICS_CONSENT_COPY.settingsLabel });
    await act(async () => fireEvent.click(toggle));
    expect(m.order).toEqual(['withdraw', 'save']);
    await waitFor(() =>
      expect(m.toast).toHaveBeenCalledWith({ title: ANALYTICS_CONSENT_COPY.notSaved, tone: 'bad' }),
    );
    // What is stored is still a yes, so the switch says so; nothing lifted the stop.
    expect(toggle).toBeChecked();
    expect(m.order).not.toContain('allow');
  });

  it('usage analytics: the switch is never recorded as a tap', () => {
    page('data');
    const toggle = screen.getByRole('switch', { name: ANALYTICS_CONSENT_COPY.settingsLabel });
    expect(toggle.closest('.ph-no-capture')).not.toBeNull();
  });

  it('usage analytics: no switch while the account waits out its deletion', () => {
    fakes.queries.set('profiles:current', me({ deletionRequestedAt: Date.now() }));
    page('data');
    expect(screen.queryByRole('switch', { name: ANALYTICS_CONSENT_COPY.settingsLabel })).toBeNull();
  });

  it('a building export holds the button', () => {
    fakes.queries.set('dataExport:myExports', [
      { exportId: 'x2', status: 'building', requestedAt: Date.now(), expiresAt: 0, url: null },
      { exportId: 'x3', status: 'failed', requestedAt: Date.now(), expiresAt: 0, url: null },
    ]);
    page('data');
    expect(screen.getByRole('button', { name: 'Preparing your export' })).toHaveAttribute(
      'data-disabled',
    );
    expect(screen.getByText('Couldn’t be prepared')).toBeInTheDocument();
  });
});
