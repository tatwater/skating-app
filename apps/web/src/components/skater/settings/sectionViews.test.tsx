import {
  DRIVE_TIME_ZONES_COPY,
  NOTIFICATION_PREF_DEFAULTS,
  NOTIFICATION_PREF_KEYS,
  NOTIFICATION_PREF_LABELS,
} from '@skating/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import { ChangeEmailView, type ChangeEmailViewProps } from './ChangeEmail';
import { exportLine, formatBytes } from './DataSection';
import { bandsLabel, HomeSection, type HomeSectionProps, travelDays } from './HomeSection';
import {
  accidentReach,
  emailEligible,
  NOTIFICATION_GROUPS,
  NotificationsSection,
  radiusPatch,
} from './NotificationsSection';

describe('notifications', () => {
  it('groups every kind exactly once', () => {
    const keys = NOTIFICATION_GROUPS.flatMap((g) => g.keys);
    expect([...keys].sort()).toEqual([...NOTIFICATION_PREF_KEYS].sort());
  });

  it('lists the support-email notice under Support, with its sub-line, never as email', () => {
    const onPrefChange = vi.fn();
    render(
      <NotificationsSection
        prefs={{ ...NOTIFICATION_PREF_DEFAULTS, supportEmailReceived: false }}
        channels={{ push: true, email: true }}
        allRadius={undefined}
        greatRadius={undefined}
        hasHome
        zones="ready"
        onPrefChange={onPrefChange}
        onRadiusChange={() => {}}
        onChannelChange={() => {}}
      />,
    );
    expect(NOTIFICATION_GROUPS.find((g) => g.title === 'Support')?.keys).toEqual([
      'supportEmailReceived',
    ]);
    expect(emailEligible('supportEmailReceived')).toBe(false);
    expect(screen.getByText('When an email you send to support reaches us')).toBeInTheDocument();
    const toggle = screen.getByRole('switch', { name: 'Email to support arrived' });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(onPrefChange).toHaveBeenCalledWith('supportEmailReceived', true);
  });

  it('asks for thin ice in the person’s own words, off to start, within the digest’s drive', () => {
    const onPrefChange = vi.fn();
    const view = (thinIceReport: boolean) => (
      <NotificationsSection
        prefs={{ ...NOTIFICATION_PREF_DEFAULTS, thinIceReport }}
        channels={{ push: true, email: true }}
        allRadius={60}
        greatRadius={undefined}
        hasHome
        zones="ready"
        onPrefChange={onPrefChange}
        onRadiusChange={() => {}}
        onChannelChange={() => {}}
      />
    );
    const { rerender } = render(view(NOTIFICATION_PREF_DEFAULTS.thinIceReport));
    const toggle = screen.getByRole('switch', { name: /^I’m experienced on thin ice\./ });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole('combobox', { name: 'Within' })).toBeNull();
    fireEvent.click(toggle);
    expect(onPrefChange).toHaveBeenCalledWith('thinIceReport', true);
    rerender(view(true));
    expect(screen.getByRole('combobox', { name: 'Within' })).toHaveTextContent('60 min');
    expect(screen.getByText('Same as the digest')).toBeInTheDocument();
    expect(emailEligible('thinIceReport')).toBe(false);
  });

  it('says someone going through is on, first among Nearby, and which distance it uses', () => {
    const onPrefChange = vi.fn();
    const view = (over: { on?: boolean; hasHome?: boolean; all?: number; great?: number }) => (
      <NotificationsSection
        prefs={{
          ...NOTIFICATION_PREF_DEFAULTS,
          accidentReport: over.on ?? NOTIFICATION_PREF_DEFAULTS.accidentReport,
        }}
        channels={{ push: true, email: true }}
        allRadius={over.all}
        greatRadius={over.great}
        hasHome={over.hasHome ?? true}
        zones="ready"
        onPrefChange={onPrefChange}
        onRadiusChange={() => {}}
        onChannelChange={() => {}}
      />
    );
    const { rerender } = render(view({ all: 60, great: 90 }));
    const toggle = screen.getByRole('switch', { name: NOTIFICATION_PREF_LABELS.accidentReport });
    // Nobody chose it: unset is on.
    expect(toggle).toBeChecked();
    expect(screen.getByText(accidentReach(60, 90))).toHaveTextContent(/^Within 90 min/);
    fireEvent.click(toggle);
    expect(onPrefChange).toHaveBeenCalledWith('accidentReport', false);
    rerender(view({}));
    expect(screen.getByText(accidentReach(undefined, undefined))).toHaveTextContent(
      /^Within 60 min/,
    );
    rerender(view({ hasHome: false }));
    expect(document.querySelector('[data-slot="accident-reach"]')).toBeNull();
    rerender(view({ on: false }));
    expect(document.querySelector('[data-slot="accident-reach"]')).toBeNull();
  });

  it('knows which kinds come by email', () => {
    expect(emailEligible('nearbyReportDigest')).toBe(true);
    expect(emailEligible('reportRated')).toBe(false);
  });

  it('keeps the great radius at least the digest’s', () => {
    expect(radiusPatch('all', 60, 30, 30)).toEqual({
      allRadiusMinutes: 60,
      greatRadiusMinutes: 60,
    });
    expect(radiusPatch('all', 30, 30, 90)).toEqual({ allRadiusMinutes: 30 });
    expect(radiusPatch('all', undefined, 30, 90)).toEqual({ allRadiusMinutes: undefined });
    expect(radiusPatch('great', 30, 60, 90)).toEqual({ greatRadiusMinutes: 60 });
    expect(radiusPatch('great', 90, 30, 30)).toEqual({ greatRadiusMinutes: 90 });
    expect(radiusPatch('great', undefined, 30, 90)).toEqual({ greatRadiusMinutes: undefined });
  });

  it('picks a radius, and hides the picker while its kind is off', async () => {
    const onRadiusChange = vi.fn();
    render(
      <NotificationsSection
        prefs={{ ...NOTIFICATION_PREF_DEFAULTS, nearbyReportDigest: true }}
        channels={{ push: true, email: true }}
        allRadius={undefined}
        greatRadius={undefined}
        hasHome
        zones="ready"
        onPrefChange={() => {}}
        onRadiusChange={onRadiusChange}
        onChannelChange={() => {}}
      />,
    );
    const within = screen.getAllByRole('combobox', { name: 'Within' });
    expect(within).toHaveLength(1);
    expect(within[0]).toHaveTextContent('Off');
    fireEvent.click(within[0] as HTMLElement);
    const opt = await screen.findByRole('option', { name: '60 min' });
    fireEvent.pointerDown(opt, { pointerType: 'mouse' });
    fireEvent.click(opt);
    expect(onRadiusChange).toHaveBeenCalledWith('all', 60);
    fireEvent.click(within[0] as HTMLElement);
    const off = await screen.findByRole('option', { name: 'Off' });
    fireEvent.pointerDown(off, { pointerType: 'mouse' });
    fireEvent.click(off);
    expect(onRadiusChange).toHaveBeenLastCalledWith('all', undefined);
    fireEvent.click(screen.getByRole('switch', { name: 'Push notifications on my phone' }));
  });
});

describe('home', () => {
  it('labels the bands and lists the days a base can run to', () => {
    expect(bandsLabel([30, 60, 90])).toBe('30 · 60 · 90 min');
    // Saturday 16 Jan 2027, 11:52 in New Hampshire.
    const days = travelDays(Date.UTC(2027, 0, 16, 16, 52), 3, 'America/New_York');
    expect(days).toEqual([
      { value: '2027-01-17', label: 'Sunday, January 17' },
      { value: '2027-01-18', label: 'Monday, January 18' },
      { value: '2027-01-19', label: 'Tuesday, January 19' },
    ]);
  });

  it('starts the days from the viewer’s own date, far east and far west', () => {
    // 11:00 UTC on 16 Jan is 01:00 on the 17th at UTC+14 and 00:00 on the 16th at UTC−11.
    const now = Date.UTC(2027, 0, 16, 11, 0);
    expect(travelDays(now, 2, 'Pacific/Kiritimati')).toEqual([
      { value: '2027-01-18', label: 'Monday, January 18' },
      { value: '2027-01-19', label: 'Tuesday, January 19' },
    ]);
    expect(travelDays(now, 2, 'Etc/GMT+11')).toEqual([
      { value: '2027-01-17', label: 'Sunday, January 17' },
      { value: '2027-01-18', label: 'Monday, January 18' },
    ]);
    // At UTC+13 local noon is 23:00 UTC the day before: read through UTC, Sunday the 17th's value
    // was the 16th.
    expect(travelDays(Date.UTC(2027, 0, 16, 10, 30), 1, 'Pacific/Tongatapu')).toEqual([
      { value: '2027-01-17', label: 'Sunday, January 17' },
    ]);
  });

  it('runs whole calendar days on, value and label always the same day', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2090, 0, 1) }),
        fc.constantFrom(
          'UTC',
          'America/New_York',
          'Pacific/Kiritimati',
          'Etc/GMT+11',
          'Etc/GMT+12',
        ),
        (now, zone) => {
          const days = travelDays(now, 28, zone);
          const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now);
          days.forEach((d, i) => {
            const want = new Date(Date.parse(`${today}T00:00:00Z`) + (i + 1) * 86_400_000);
            expect(d.value).toBe(want.toISOString().slice(0, 10));
            expect(d.label).toBe(
              want.toLocaleDateString('en-US', {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                timeZone: 'UTC',
              }),
            );
          });
        },
      ),
      { numRuns: 50 },
    );
  });

  const base: HomeSectionProps = {
    view: 'summary',
    hasHome: true,
    bands: [30, 60, 90],
    zones: 'ready',
    address: '',
    onAddressChange: () => {},
    lookup: { state: 'idle', attribution: null },
    chosen: null,
    onPick: () => {},
    locate: 'idle',
    saving: false,
    onUseLocation: () => {},
    onSave: () => {},
    onClear: () => {},
    onEdit: () => {},
    onCancel: () => {},
  };
  const now = new Date(2027, 0, 16, 12).getTime();
  const travel = {
    days: travelDays(now, 3),
    until: travelDays(now, 3)[1]?.value ?? '',
    onUntilChange: vi.fn(),
    onOpen: vi.fn(),
    onStart: vi.fn(),
  };

  it('offers a temporary base when the server can hold one', () => {
    render(<HomeSection {...base} travel={travel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Set a temporary base' }));
    expect(travel.onOpen).toHaveBeenCalled();
  });

  it('starts traveling until a day', async () => {
    const onCancel = vi.fn();
    render(
      <HomeSection
        {...base}
        view="travel"
        travel={travel}
        onCancel={onCancel}
        chosen={{ label: 'Mountain Road, Stowe, VT', lat: 44.4, lng: -72.7 }}
      />,
    );
    expect(screen.getByText(/through Monday, January 18, then your home/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start traveling' }));
    expect(travel.onStart).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('combobox', { name: 'Until' }));
    const opt = await screen.findByRole('option', { name: 'Tuesday, January 19' });
    fireEvent.pointerDown(opt, { pointerType: 'mouse' });
    fireEvent.click(opt);
    expect(travel.onUntilChange).toHaveBeenCalledWith(travelDays(now, 3)[2]?.value);
  });

  it('a travel view with no server for it shows the summary', () => {
    render(<HomeSection {...base} view="travel" />);
    expect(screen.getByRole('button', { name: 'Change home' })).toBeInTheDocument();
    expect(screen.queryByText('Temporary base')).toBeNull();
  });

  it('zones that aren’t there say so, and which alerts that costs', () => {
    const { rerender } = render(<HomeSection {...base} />);
    expect(screen.getByText('30 · 60 · 90 min')).toBeInTheDocument();
    rerender(<HomeSection {...base} zones="working" />);
    expect(screen.getByText(DRIVE_TIME_ZONES_COPY.working)).toBeInTheDocument();
    expect(screen.queryByText(DRIVE_TIME_ZONES_COPY.missingWhy)).toBeNull();
    rerender(<HomeSection {...base} zones="missing" />);
    expect(screen.getByText(DRIVE_TIME_ZONES_COPY.missing)).toBeInTheDocument();
    expect(screen.getByText(DRIVE_TIME_ZONES_COPY.missingWhy)).toBeInTheDocument();
    expect(screen.getByText(DRIVE_TIME_ZONES_COPY.missingAlerts)).toBeInTheDocument();
    expect(screen.queryByText('30 · 60 · 90 min')).toBeNull();
  });

  it('a travel day that left the list reads blank rather than wrong', () => {
    render(<HomeSection {...base} view="travel" travel={{ ...travel, until: '1999-01-01' }} />);
    expect(screen.getByText(/through , then/)).toBeInTheDocument();
  });
});

describe('change email, done', () => {
  const props: ChangeEmailViewProps = {
    step: 'done',
    pendingEmail: 'k@fastmail.com',
    busy: false,
    error: null,
    old: { kind: 'kept_linked', provider: 'Google' },
    onSendCode: () => {},
    onResend: () => {},
    onVerify: vi.fn(),
    onRetryRemove: vi.fn(),
    onCancel: vi.fn(),
  };

  it('says the old address stays when a sign-in holds it', () => {
    render(<ChangeEmailView {...props} />);
    expect(screen.getByText(/linked to your Google sign-in/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(props.onCancel).toHaveBeenCalled();
  });

  it('offers to remove an old address that wouldn’t go', () => {
    render(
      <ChangeEmailView {...props} old={{ kind: 'remove_failed', addressId: 'e1', message: 'x' }} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/couldn’t remove your old address/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove old address' }));
    expect(props.onRetryRemove).toHaveBeenCalled();
  });

  it('opens on the address, then on the code’s first slot once it’s sent', () => {
    const { rerender } = render(
      <ChangeEmailView {...props} step="enter" pendingEmail={null} old={null} />,
    );
    const address = screen.getByLabelText('Your new address');
    expect(address).toHaveFocus();
    expect(address).toHaveAttribute('placeholder', 'you@example.com');
    rerender(<ChangeEmailView {...props} step="code" old={null} />);
    expect(document.activeElement?.closest('[data-slot]')).not.toBeNull();
    expect(document.activeElement).not.toBe(address);
    expect(document.activeElement?.tagName).toBe('INPUT');
  });

  it('says what’s wrong with the address on its field, and nothing inline on the code step', () => {
    const { rerender } = render(
      <ChangeEmailView {...props} step="enter" pendingEmail={null} old={null} error="Bad." />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Bad.');
    expect(screen.getByLabelText('Your new address')).toHaveAttribute('aria-invalid', 'true');
    rerender(<ChangeEmailView {...props} step="code" old={null} error="Bad." />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('verifies a full code on submit', () => {
    render(<ChangeEmailView {...props} step="code" old={null} />);
    fireEvent.submit(screen.getByRole('button', { name: 'Verify' }).closest('form') as HTMLElement);
    expect(props.onVerify).toHaveBeenCalledWith('');
  });
});

describe('data helpers', () => {
  it('sizes and describes an export', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(20 * 1024)).toBe('20 KB');
    expect(formatBytes(48 * 1024 * 1024)).toBe('48 MB');
    expect(
      exportLine({
        exportId: 'x',
        status: 'ready',
        requestedAt: 0,
        expiresAt: new Date(2027, 1, 3).getTime(),
        omittedPhotoCount: 1,
        url: 'u',
      }),
    ).toEqual({ status: 'Ready', detail: 'expires Feb 3 · 1 photo too large to include' });
    expect(
      exportLine({
        exportId: 'x',
        status: 'ready',
        requestedAt: 0,
        expiresAt: 0,
        omittedPhotoCount: 2,
        url: 'u',
      }).detail,
    ).toMatch(/2 photos too large/);
    expect(
      exportLine({ exportId: 'x', status: 'failed', requestedAt: 0, expiresAt: 0, url: null }),
    ).toEqual({ status: 'Couldn’t be prepared', detail: 'Try again' });
  });
});

describe('account, the email’s sign-in line', () => {
  it('names each linked social sign-in, or only the code', async () => {
    const { AccountSection, emailSignInWords } = await import('./AccountSection');
    // The name can't be changed here; the line under it says where to ask (D476), unless told not to.
    const { rerender } = render(
      <AccountSection
        name="Kate Donovan"
        username="kdono"
        email="kate@example.test"
        strava="not-connected"
        changingEmail={false}
        onViewProfile={() => {}}
        onChangeEmail={() => {}}
        onManageConnections={() => {}}
      />,
    );
    const line = screen.getByText(/^Need to change your name\? Write to/);
    expect(line).toHaveTextContent('Need to change your name? Write to support@skate.report.');
    expect(within(line).getByRole('link')).toHaveAttribute('href', 'mailto:support@skate.report');
    expect(screen.queryByRole('button', { name: /change name/i })).toBeNull();
    rerender(
      <AccountSection
        name="Kate Donovan"
        nameChangeable={false}
        username="kdono"
        email="kate@example.test"
        strava="not-connected"
        changingEmail={false}
        onViewProfile={() => {}}
        onChangeEmail={() => {}}
        onManageConnections={() => {}}
      />,
    );
    expect(screen.queryByText(/Need to change your name/)).toBeNull();
    expect(emailSignInWords([])).toBe('You sign in with a code sent to this address');
    expect(emailSignInWords(['Google'])).toBe(
      'You sign in with Google, or with a code sent to this address',
    );
    expect(emailSignInWords(['Google', 'Apple'])).toBe(
      'You sign in with Google or Apple, or with a code sent to this address',
    );
  });
});
