import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  analyticsAllowed,
  DRIVE_TIME_BANDS,
  driveTimeZones,
  effectiveChannelPrefs,
  hasLivingName,
  isLeaving,
  isMinor,
  NOTIFICATION_PREF_DEFAULTS,
  OAUTH_REASON_PARAM,
  OAUTH_RESULT_COPY,
  OAUTH_RESULT_PARAM,
  ONBOARDING_COPY,
  resolveShowPutInDefault,
  STRAVA_GATE_WORDS,
  UNITS_SETTING,
  type Units,
  unitsOf,
} from '@skating/core';
import { useAction, useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { useAnalytics } from '@/lib/analytics';
import { SUPPORT_EMAIL } from '@/lib/links';
import { APP_VERSION, supportContext } from '@/lib/supportContext';
import { useWatchConnection } from '@/lib/watchConnection';
import { toastLimitRefusal } from '../../../lib/limitToast';
import { Skeleton } from '../../kit/skeleton';
import { toast } from '../../kit/toast';
import { useAnalyticsAnswer } from '../analytics/useAnalyticsAnswer';
import { readConsentRefusal, toastSaveRefusal } from '../onboarding/consentRefusal';
import { useOpenReportSheet } from '../sheet/newReportHere';
import { toastSupportRefusal } from '../supportRefusal';
import { useUnsentWords } from '../unsentWords';
import { AccountSection, type StravaState } from './AccountSection';
import { type BlockedPerson, BlockedSection } from './BlockedSection';
import { ChangeEmailView } from './ChangeEmail';
import { useLocateRead } from './currentPosition';
import { DataSection, type ExportRow } from './DataSection';
import { GroupReplies } from './GroupReplies';
import { type AddressSuggestion, type SuggestFn, useAddressSuggestions } from './geocoder';
import { HomeSection, type HomeView } from './HomeSection';
import { NotificationsSection, radiusPatch } from './NotificationsSection';
import { OtherSessionsSection } from './OtherSessionsSection';
import { PasskeysSection } from './PasskeysSection';
import { PhoneSection } from './PhoneSection';
import { ProfilePhoto } from './ProfilePhoto';
import { ProfileSection } from './ProfileSection';
import { ReportingSection } from './ReportingSection';
import { SettingsFrame } from './SettingsFrame';
import { SignInWithSection } from './SignInWithSection';
import { SignOutDialog } from './SignOutGuard';
import { SupportSection, type SupportTopic } from './SupportSection';
import type { SettingsSection } from './sections';
import { linkedSocialSignIns } from './signInLinks';
import { UnitsSection } from './UnitsSection';
import { useChangeEmail } from './useChangeEmail';
import { useGuardedSignOut } from './useGuardedSignOut';
import { useOtherSessions } from './useOtherSessions';
import { usePasskeys } from './usePasskeys';
import { usePhoneNumber } from './usePhoneNumber';
import { useProfilePhoto } from './useProfilePhoto';
import { useSignInLinks } from './useSignInLinks';
import { useWatchRow } from './useWatchRow';

type Profile = NonNullable<ReturnType<typeof useCurrentProfile>>;

function useCurrentProfile() {
  return useQuery(api.profiles.current, {});
}

/**
 * Settings, wired (row 7): the section from the path, the home view from the search, and every
 * section's reads and writes. Each section is its own component below, so one section's queries
 * never run on another's page. `section: null` is the list's own page, which only a phone stays on.
 */
export function SettingsPage({
  section,
  homeView = 'summary',
  onNavigate,
  onBack,
}: {
  section: SettingsSection | null;
  homeView?: HomeView;
  onNavigate: (href: string, options?: { replace?: boolean }) => void;
  /** A phone's way back to the list. */
  onBack?: () => void;
}) {
  const profile = useCurrentProfile();
  const guard = useGuardedSignOut();
  const openSheet = useOpenReportSheet();
  const leaving = isLeaving(profile);
  // Whatever section the Strava callback lands on, what it said is a toast.
  useStravaCallbackToast();
  // A cleared profile has no section to edit (D62): its link is gone, and so is its page.
  const shown: SettingsSection | null = leaving && section === 'profile' ? 'account' : section;

  return (
    <>
      <SettingsFrame
        section={shown}
        person={{
          name: profile?.displayName ?? '',
          username: profile?.username ?? '',
          ...(profile?.profileImageUrl ? { imageUrl: profile.profileImageUrl } : {}),
        }}
        leaving={leaving}
        signOutOpen={guard.open}
        onNavigate={onNavigate}
        {...(onBack !== undefined ? { onBack } : {})}
        onSignOut={guard.request}
      >
        {profile == null || shown === null ? (
          <PaneSkeleton />
        ) : (
          <Section section={shown} profile={profile} homeView={homeView} onNavigate={onNavigate} />
        )}
      </SettingsFrame>
      <SignOutDialog
        {...guard.dialog}
        onOpenDraft={(draft) => {
          guard.dialog.onOpenChange(false);
          openSheet(
            `/settings${shown === null ? '' : `/${shown}`}?${new URLSearchParams({ post: draft.post })}`,
          );
        }}
      />
    </>
  );
}

function PaneSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading settings"
      className="flex flex-col gap-(--space-4)"
    >
      <Skeleton className="h-[1.625rem] w-[16rem]" />
      <Skeleton className="h-[3.25rem] w-full" />
      <Skeleton className="h-[3.25rem] w-full" />
    </div>
  );
}

function Section({
  section,
  profile,
  homeView,
  onNavigate,
}: {
  section: SettingsSection;
  profile: Profile;
  homeView: HomeView;
  onNavigate: (href: string, options?: { replace?: boolean }) => void;
}): ReactNode {
  switch (section) {
    case 'account':
      return <Account profile={profile} onNavigate={onNavigate} />;
    case 'profile':
      return <YourProfile profile={profile} />;
    case 'home':
      return <Home profile={profile} view={homeView} onNavigate={onNavigate} />;
    case 'notifications':
      return <Notifications profile={profile} />;
    case 'reporting':
      return <Reporting profile={profile} />;
    case 'blocked':
      return <Blocked />;
    case 'support':
      return <Support />;
    case 'data':
      return <Data profile={profile} />;
  }
}

function useStravaState(): {
  state: StravaState;
  since: number | null;
  url: string | null;
  /** Still asking: no connect button yet, or someone not invited would see one flash (D481). */
  loading?: true;
} {
  const status = useQuery(api.strava.connectionStatus, {});
  if (status === undefined)
    return { state: 'not-connected', since: null, url: null, loading: true };
  if (!status.configured) return { state: 'unavailable', since: null, url: null };
  if (status.connected)
    return { state: 'connected', since: status.connectedAt, url: status.stravaUrl };
  // The Strava gate (D481): not invited reads coming soon, with no connect button.
  return { state: status.invited ? 'not-connected' : 'soon', since: null, url: null };
}

/**
 * What a Strava callback said, from the address it sent the browser back to (`?strava=failed`, with
 * `strava_reason`), as a toast once, then gone from the address. A refusal reaches a toast, like
 * every refusal (D268): the gate's in its own words, anything else as "couldn't connect".
 */
function useStravaCallbackToast() {
  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get(OAUTH_RESULT_PARAM);
    if (result === null) return;
    if (result === 'failed') {
      const invite = url.searchParams.get(OAUTH_REASON_PARAM) === 'invite';
      toast({
        title: invite ? STRAVA_GATE_WORDS.notInvited : OAUTH_RESULT_COPY.failed.title,
        tone: 'bad',
      });
    }
    url.searchParams.delete(OAUTH_RESULT_PARAM);
    url.searchParams.delete(OAUTH_REASON_PARAM);
    window.history.replaceState(window.history.state, '', url.toString());
  }, []);
}

/** A connect refused by the server (the gate's words, say) is a toast; a dropped call, the line. */
function isRefusal(error: unknown): error is ConvexError<string> {
  return error instanceof ConvexError && typeof error.data === 'string';
}

function Account({
  profile,
  onNavigate,
}: {
  profile: Profile;
  onNavigate: (href: string, options?: { replace?: boolean }) => void;
}) {
  const email = useChangeEmail();
  const strava = useStravaState();
  const garmin = useWatchConnection('garmin');
  const passkeys = usePasskeys();
  const phone = usePhoneNumber();
  const otherSessions = useOtherSessions();
  const signInWith = useSignInLinks({ onNavigate });
  return (
    <AccountSection
      name={profile.displayName}
      nameChangeable={hasLivingName(profile)}
      username={profile.username}
      email={email.currentEmail}
      strava={strava.state}
      garmin={garmin.view.kind}
      changingEmail={email.step !== 'idle'}
      onViewProfile={() => onNavigate(`/u/${profile.username}`)}
      onChangeEmail={email.start}
      onManageConnections={() => onNavigate('/settings/reporting')}
      changeEmail={
        email.step === 'idle' ? undefined : <ChangeEmailView step={email.step} {...email.view} />
      }
      // One source for the email's line and the Sign in with rows.
      socialSignIns={linkedSocialSignIns(signInWith.links)}
      units={<UnitsChoice profile={profile} />}
      signInMethods={
        <>
          <SignInWithSection {...signInWith} />
          <PasskeysSection {...passkeys} />
          <PhoneSection {...phone} />
          <OtherSessionsSection {...otherSessions} />
        </>
      }
    />
  );
}

/** The pick shows at once and follows the profile from there; one the server refused goes back. */
function UnitsChoice({ profile }: { profile: Profile }) {
  const setUnits = useMutation(api.profiles.setUnits);
  const [picked, setPicked] = useState<Units | null>(null);
  return (
    <UnitsSection
      units={picked ?? unitsOf(profile)}
      onChange={(units) => {
        setPicked(units);
        void setUnits({ units })
          .catch((error: unknown) => toastSaveRefusal(error, NOT_SAVED.units))
          .finally(() => setPicked((now) => (now === units ? null : now)));
      }}
    />
  );
}

/**
 * What a setting that didn't save says, once its switch has gone back or its field reads *Not
 * saved*. A refusal is a toast here as everywhere (D268): a switch that only flips back looks like a
 * missed tap, and someone could leave thinking they'd turned a thing off.
 */
export const NOT_SAVED = {
  town: 'Your town wasn’t saved. Try again in a moment.',
  bio: 'Your bio wasn’t saved. Try again in a moment.',
  stillPrivate: 'That didn’t save, so your profile is still private. Try again in a moment.',
  stillPublic: 'That didn’t save, so your profile is still public. Try again in a moment.',
  notifications: 'That notification setting wasn’t saved. Try again in a moment.',
  putIn: 'Your choice about showing where you got on the ice wasn’t saved. Try again in a moment.',
  units: UNITS_SETTING.notSaved,
  heatmaps: 'Your choice about community heatmaps wasn’t saved. Try again in a moment.',
  stillBlocked: 'That didn’t go through, so they’re still blocked. Try again in a moment.',
};

function YourProfile({ profile }: { profile: Profile }) {
  const update = useMutation(api.profiles.updateProfile);
  const photo = useProfilePhoto();
  return (
    <ProfileSection
      photo={<ProfilePhoto name={profile.displayName} {...photo} />}
      town={profile.homeTownLabel ?? ''}
      bio={profile.bio ?? ''}
      isPublic={profile.profileVisibility === 'public'}
      canGoPublic={!isMinor(profile.dateOfBirth, Date.now())}
      onSaveTown={(homeTownLabel) => update({ homeTownLabel })}
      onSaveBio={(bio) => update({ bio })}
      onSaveFailed={(field, error) =>
        toastSaveRefusal(error, NOT_SAVED[field], `settings:${field}`)
      }
      onPublicChange={(on) =>
        void update({ profileVisibility: on ? 'public' : 'private' }).catch((error: unknown) =>
          toastSaveRefusal(error, on ? NOT_SAVED.stillPrivate : NOT_SAVED.stillPublic),
        )
      }
    />
  );
}

interface HomeProps {
  profile: Profile;
  view: HomeView;
  onNavigate: (href: string, options?: { replace?: boolean }) => void;
}

/**
 * Each stretch of the home form is its own: arriving at the edit or leaving it (Cancel, a save, the
 * browser's Back), or a home set or cleared, starts the form over. A location read still out goes
 * with the old form (its controller is disposed as it unmounts, as on leaving Settings' home
 * altogether), so a prompt answered long after never overwrites the home; and nothing typed, picked
 * or failed — "We couldn't get your location" included — carries into the next edit.
 */
function Home(props: HomeProps) {
  const stretch =
    props.view === 'edit' ? 'edit' : props.profile.homeCoord !== undefined ? 'set' : 'unset';
  return <HomeForm key={stretch} {...props} />;
}

function HomeForm({ profile, view, onNavigate }: HomeProps) {
  const setHome = useMutation(api.profiles.setHome);
  const suggest = useAction(api.geocode.suggest) as unknown as SuggestFn;
  const [address, setAddress] = useState('');
  const [chosen, setChosen] = useState<AddressSuggestion | null>(null);
  const [saving, setSaving] = useState(false);
  const lookup = useAddressSuggestions(chosen === null ? address : '', suggest);
  // This form is still on screen: a save that answers after the skater left neither pulls them back
  // nor writes into a form that is gone.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A fix is saved only when it is the newest read and the skater hasn't typed, picked, saved,
  // cleared or left since (`useLocateRead`): a slowly answered prompt never overwrites a choice.
  const { locate, start: startLocate, supersede } = useLocateRead((coord) => void save(coord));

  // Out of the edit: a read still out is dropped now, and the form starts over as the view changes
  // (`Home`'s key).
  const back = () => {
    supersede();
    onNavigate('/settings/home', { replace: true });
  };
  const save = async (coord: { lat: number; lng: number } | undefined) => {
    setSaving(true);
    try {
      await setHome(coord === undefined ? {} : { homeCoord: coord });
      if (mounted.current) back();
    } catch (error) {
      // A toast, as every refusal is — the server's words for a can't-act refusal, else the
      // not-saved (or not-cleared) line — whether the form is still there or the skater has left it.
      toastSaveRefusal(
        error,
        coord === undefined ? ONBOARDING_COPY.home.notCleared : ONBOARDING_COPY.home.notSaved,
      );
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <HomeSection
      // Traveling waits on the server holding a temporary base (`travel` absent hides it).
      view={view === 'travel' ? 'summary' : view}
      hasHome={profile.homeCoord !== undefined}
      bands={DRIVE_TIME_BANDS}
      zones={driveTimeZones(profile, Date.now())}
      address={address}
      onAddressChange={(value) => {
        setChosen(null);
        setAddress(value);
        supersede();
      }}
      lookup={lookup}
      chosen={chosen}
      onPick={(s) => {
        setChosen(s);
        setAddress(s.label);
        supersede();
      }}
      locate={locate}
      saving={saving}
      onUseLocation={startLocate}
      onSave={() => {
        if (!chosen) return;
        supersede();
        void save({ lat: chosen.lat, lng: chosen.lng });
      }}
      onClear={() => {
        supersede();
        void save(undefined);
      }}
      onEdit={() => onNavigate('/settings/home?edit=true')}
      onCancel={back}
    />
  );
}

function Notifications({ profile }: { profile: Profile }) {
  const setPrefs = useMutation(api.profiles.setNotificationPrefs);
  const setChannels = useMutation(api.profiles.setChannelPrefs);
  const save = (p: Promise<unknown>) =>
    void p.catch((error: unknown) => toastSaveRefusal(error, NOT_SAVED.notifications));
  return (
    <NotificationsSection
      // A switch newer than the profile reads as its default (thin ice: off).
      prefs={{ ...NOTIFICATION_PREF_DEFAULTS, ...profile.notificationPrefs }}
      channels={effectiveChannelPrefs(profile.channelPrefs)}
      allRadius={profile.allRadiusMinutes}
      greatRadius={profile.greatRadiusMinutes}
      hasHome={profile.homeCoord !== undefined}
      zones={driveTimeZones(profile, Date.now())}
      onPrefChange={(key, on) => save(setPrefs({ prefs: { [key]: on } }))}
      onRadiusChange={(which, minutes) =>
        save(
          setPrefs(
            radiusPatch(which, minutes, profile.allRadiusMinutes, profile.greatRadiusMinutes),
          ),
        )
      }
      onChannelChange={(channel, on) => save(setChannels({ [channel]: on }))}
    />
  );
}

function Reporting({ profile }: { profile: Profile }) {
  const { capture } = useAnalytics();
  const strava = useStravaState();
  const setPutIn = useMutation(api.profiles.setShowPutInDefault);
  const setOptOut = useMutation(api.profiles.setAggregateTracksOptOut);
  const begin = useMutation(api.strava.beginConnect);
  const disconnect = useMutation(api.strava.disconnect);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const leaving = isLeaving(profile);
  // Garmin's row: *Coming soon* to anyone not invited and not connected (B09 §9).
  const garmin = useWatchRow('garmin', leaving);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(false);
    try {
      await work();
    } catch (error) {
      if (isRefusal(error)) toast({ title: error.data, tone: 'bad' });
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ReportingSection
      {...(leaving ? {} : { showPutIn: resolveShowPutInDefault(profile.showPutInDefault) })}
      excludeTracks={profile.excludeTracksFromAggregate === true}
      strava={strava.state}
      stravaSince={strava.since}
      stravaUrl={strava.url}
      canConnect={!leaving && strava.loading !== true}
      stravaBusy={busy}
      stravaFailed={failed}
      onShowPutInChange={(on) =>
        void setPutIn({ showPutIn: on }).catch((error: unknown) =>
          toastSaveRefusal(error, NOT_SAVED.putIn),
        )
      }
      onExcludeTracksChange={(on) =>
        void setOptOut({ excludeTracksFromAggregate: on }).catch((error: unknown) =>
          toastSaveRefusal(error, NOT_SAVED.heatmaps),
        )
      }
      onConnectStrava={() =>
        void run(async () => {
          capture('strava_connect_started');
          // Our own start URL (it binds this browser before Strava's consent), then back here.
          const { connectUrl } = await begin({
            redirectTo: `${window.location.origin}/settings/reporting`,
          });
          window.location.assign(connectUrl);
        })
      }
      onDisconnectStrava={() => void run(() => disconnect({}))}
      watch={garmin.row}
      // Sharing is a contribution path: closed while leaving.
      {...(leaving ? {} : { groupReplies: <GroupReplies /> })}
    />
  );
}

function Blocked() {
  const people = useQuery(api.blocks.myBlocks, {}) as BlockedPerson[] | undefined;
  const unblock = useMutation(api.blocks.unblock);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  return (
    <BlockedSection
      people={people}
      pending={pending}
      onUnblock={(p) => {
        setPending((s) => new Set(s).add(p.userId));
        unblock({ targetUserId: p.userId as Id<'profiles'> })
          .catch((error: unknown) => toastSaveRefusal(error, NOT_SAVED.stillBlocked))
          .finally(() =>
            setPending((s) => {
              const next = new Set(s);
              next.delete(p.userId);
              return next;
            }),
          );
      }}
    />
  );
}

function Support() {
  const create = useMutation(api.support.create);
  const email = useChangeEmail();
  const [words, write] = useUnsentWords();
  const { supportState: state, supportTopic: topic, supportBody: body } = words;
  // The thanks is read once: a later visit is a fresh form.
  const leave = useRef(() => {});
  leave.current = () => {
    if (state === 'sent') write({ supportState: 'idle' });
  };
  useEffect(() => () => leave.current(), []);
  return (
    <SupportSection
      replyTo={email.currentEmail}
      state={state}
      topic={topic}
      body={body}
      onTopicChange={(next) => write({ supportTopic: next })}
      onBodyChange={(next) => write({ supportBody: next })}
      onAnother={() => write({ supportState: 'idle' })}
      onSend={(category: SupportTopic, message: string) => {
        write({ supportState: 'sending' });
        create({
          category,
          body: message,
          context: supportContext({ appVersion: APP_VERSION }),
        }).then(
          () => write({ supportState: 'sent', supportTopic: null, supportBody: '' }),
          (error: unknown) => {
            // A refusal is a toast (D268); the words stay in the form to send again.
            write({ supportState: 'idle' });
            toastSupportRefusal(error);
          },
        );
      }}
    />
  );
}

/**
 * What a suspended or locked-out account is told when it asks for its export or its deletion: the
 * app's gate refuses it, but the right doesn't end there, so it gets the way that still works.
 */
export const DATA_CANT_ACT = `Your account can’t do this from the app right now. Write to ${SUPPORT_EMAIL} and we’ll take care of it.`;

/** An export or deletion refused: a toast (D268), the way round for a gated account, else `notSaved`. */
export function toastDataRefusal(error: unknown, notSaved: string): void {
  toast({ title: readConsentRefusal(error).cannotAct ? DATA_CANT_ACT : notSaved, tone: 'bad' });
}

function Data({ profile }: { profile: Profile }) {
  const { busy: answering, answer } = useAnalyticsAnswer();
  // The switch moves at once and follows the profile once the answer lands (or a refusal's toast).
  const [asked, setAsked] = useState<boolean | null>(null);
  const exports = useQuery(api.dataExport.myExports, {}) as ExportRow[] | undefined;
  const request = useMutation(api.dataExport.requestExport);
  const requestDeletion = useMutation(api.accountDeletion.requestDeletion);
  const cancelDeletion = useMutation(api.accountDeletion.cancelDeletion);
  const [exportBusy, setExportBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const lifecycle = async (work: () => Promise<unknown>, message: string) => {
    setDeleteBusy(true);
    try {
      await work();
    } catch (error) {
      toastDataRefusal(error, message);
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <DataSection
      analytics={
        profile.deletionRequestedAt === undefined
          ? {
              on: asked ?? analyticsAllowed(profile),
              busy: answering !== null,
              onChange: (on) => {
                setAsked(on);
                void answer(on ? 'yes' : 'no').finally(() => setAsked(null));
              },
            }
          : undefined
      }
      exports={exports ?? []}
      deletionRequestedAt={profile.deletionRequestedAt}
      exportBusy={exportBusy}
      deleteBusy={deleteBusy}
      onExport={() => {
        setExportBusy(true);
        // One a day (B07-2): a refusal says when the next can start.
        request({})
          .catch((error: unknown) => {
            // The limit's own words first; anything else is the data refusal (a gated account is
            // pointed to support).
            if (!toastLimitRefusal(error)) {
              toastDataRefusal(error, 'Your export didn’t start. Try again in a moment.');
            }
          })
          .finally(() => setExportBusy(false));
      }}
      onDelete={() =>
        void lifecycle(() => requestDeletion({}), 'The deletion didn’t go through. Try again.')
      }
      onCancelDeletion={() =>
        void lifecycle(() => cancelDeletion({}), 'That didn’t go through. Try again.')
      }
    />
  );
}
