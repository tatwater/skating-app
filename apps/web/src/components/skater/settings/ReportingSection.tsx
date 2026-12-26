import type { WatchMakerId } from '@skating/core';
import {
  AGGREGATE_OPT_OUT_EXPLAINER,
  AGGREGATE_OPT_OUT_HEADING,
  AGGREGATE_OPT_OUT_LABEL,
  SHOW_PUT_IN_HEADING,
  SHOW_PUT_IN_LABEL,
  SHOW_PUT_IN_SETTING_EXPLAINER,
  STRAVA_CONNECT_LABEL,
  STRAVA_GATE_WORDS,
  STRAVA_UNCONFIGURED_NOTE,
  STRAVA_VIEW_LABEL,
} from '@skating/core';
import { type ReactNode, useState } from 'react';
import poweredByStravaBlack from '@/assets/brands/api_logo_pwrdBy_strava_horiz_black.svg';
import poweredByStravaWhite from '@/assets/brands/api_logo_pwrdBy_strava_horiz_white.svg';
import type { WatchView } from '@/lib/watchConnection';
import { WATCH_ROW_WORDS, WATCH_SCREEN_COPY } from '@/lib/watchWords';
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
import { Badge } from '../../kit/badge';
import { Button } from '../../kit/button';
import { Section } from '../../kit/section-slug';
import { FormLine } from '../auth/SystemStage';
import type { StravaState } from './AccountSection';
import { StravaWordmark } from './brandMarks';
import { PaneHead, ToggleGroupRows, ToggleRow } from './SettingsParts';
import { WatchExplainer } from './WatchExplainer';
import { StravaTile, WatchMakerTile } from './WatchTile';

/** "December 3, 2026" */
export function longDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export interface ReportingSectionProps {
  /** The remembered put-in default; absent while a deletion is pending (there's no next report). */
  showPutIn?: boolean;
  excludeTracks: boolean;
  strava: StravaState;
  stravaSince: number | null;
  /** Their own Strava account, for the connected row's *View on Strava*. */
  stravaUrl?: string | null;
  /** Connecting is a contribution path, closed while leaving; disconnecting stays open. */
  canConnect: boolean;
  stravaBusy: boolean;
  stravaFailed: boolean;
  onShowPutInChange: (on: boolean) => void;
  onExcludeTracksChange: (on: boolean) => void;
  onConnectStrava: () => void;
  onDisconnectStrava: () => void;
  /** "Sharing to skating groups": where replies go, and the change (absent while leaving). */
  groupReplies?: ReactNode;
  /**
   * A watch maker's row (B09 §8). Absent, or `soon`, it is the *Coming soon* row, under the same tile
   * and name; anyone not invited and not connected sees only that.
   */
  watch?: WatchRowProps;
  /** A story's frame, for the dialogs; the page otherwise. */
  container?: HTMLElement | null;
}

export interface WatchRowProps {
  provider: WatchMakerId;
  view: WatchView;
  /** Connecting is a contribution path, closed while leaving; disconnecting stays open. */
  canConnect: boolean;
  /** The explainer's *Continue* is starting the connect. */
  connecting: boolean;
  disconnecting: boolean;
  /** Mint the sign-in and leave for the maker; a refusal is the caller's toast. */
  onContinue: () => void;
  /** The explainer closed: call off a connect that hasn't left yet. */
  onCancel: () => void;
  /** Disconnect; `true` once it went through (the question closes). */
  onDisconnect: () => Promise<boolean>;
}

const SKATES_TO_STRAVA =
  'Skates you record in the Gli mobile app go to your own Strava account. Nothing comes back from Strava into Gli.';

/**
 * Reports and tracks (7.9): the put-in default, the community-maps opt-out (D58 — reachable while
 * leaving, because it governs tracks that outlive the account), and the connected accounts. Strava
 * pushes only; its lockup is Strava's own and its button ours around Strava's unaltered wordmark
 * (D489), neither louder than Gli.
 * A watch maker (B09 §8) reads *Coming soon* to anyone not invited and not connected; an invited
 * person gets *Connect* (the explainer first), and once connected *Disconnect* (a question first).
 * Each service has one mark whatever its state: the maker's own app tile, and Strava's to match (the
 * founder's ruling).
 */
export function ReportingSection(props: ReportingSectionProps) {
  const watchShown = props.watch !== undefined && props.watch.view.kind !== 'soon';
  const maker = props.watch?.provider ?? 'garmin';
  return (
    <>
      <PaneHead title="Reports and tracks">
        Privacy for what you post, and the accounts your skates travel through. Switches save the
        moment you flip them.
      </PaneHead>
      {props.showPutIn !== undefined && (
        <Section title={SHOW_PUT_IN_HEADING}>
          <ToggleGroupRows>
            <ToggleRow
              label={SHOW_PUT_IN_LABEL}
              explainer={SHOW_PUT_IN_SETTING_EXPLAINER}
              checked={props.showPutIn}
              onCheckedChange={props.onShowPutInChange}
              dataAttr="settings-put-in-default"
            />
          </ToggleGroupRows>
        </Section>
      )}
      <Section title={AGGREGATE_OPT_OUT_HEADING}>
        <ToggleGroupRows>
          <ToggleRow
            label={AGGREGATE_OPT_OUT_LABEL}
            explainer={AGGREGATE_OPT_OUT_EXPLAINER}
            checked={props.excludeTracks}
            onCheckedChange={props.onExcludeTracksChange}
            dataAttr="settings-exclude-tracks"
          />
        </ToggleGroupRows>
      </Section>
      {props.groupReplies}
      <Section title="Connected accounts">
        <div className="flex flex-col border-0 border-line border-t border-solid [&>*:last-child]:border-b-0">
          <Account
            mark={<StravaTile />}
            name="Strava"
            state={
              props.strava === 'connected'
                ? props.stravaSince !== null
                  ? `Connected · Since ${longDate(props.stravaSince)}`
                  : 'Connected'
                : props.strava === 'unavailable'
                  ? STRAVA_UNCONFIGURED_NOTE
                  : props.strava === 'soon'
                    ? STRAVA_GATE_WORDS.soonState
                    : 'Not connected'
            }
            // The Strava gate (D481): not invited reads coming soon, Garmin's way.
            soon={props.strava === 'soon'}
            after={
              <>
                {props.stravaFailed && (
                  <FormLine>Strava didn’t answer. Try again in a moment.</FormLine>
                )}
                {props.strava === 'connected' && (
                  <>
                    {props.stravaUrl != null && <ViewOnStrava href={props.stravaUrl} />}
                    <PoweredByStrava />
                  </>
                )}
              </>
            }
            action={
              props.strava === 'soon' ? (
                <Badge variant="outline" tone="dim">
                  {STRAVA_GATE_WORDS.soonBadge}
                </Badge>
              ) : props.strava === 'connected' ? (
                <Button
                  size="sm"
                  loading={props.stravaBusy}
                  onClick={props.onDisconnectStrava}
                  data-attr="settings-strava-disconnect"
                >
                  Disconnect
                </Button>
              ) : props.strava === 'not-connected' && props.canConnect ? (
                <ConnectWithStrava busy={props.stravaBusy} onClick={props.onConnectStrava} />
              ) : undefined
            }
          >
            {props.strava === 'soon'
              ? STRAVA_GATE_WORDS.soonBody
              : props.strava !== 'unavailable' && SKATES_TO_STRAVA}
          </Account>
          {watchShown && props.watch !== undefined ? (
            <WatchRow {...props.watch} container={props.container} />
          ) : (
            <Account
              mark={<WatchMakerTile provider={maker} />}
              name={WATCH_SCREEN_COPY[maker].appName}
              state="Not available yet"
              soon
              action={
                <Badge variant="outline" tone="dim">
                  Coming soon
                </Badge>
              }
            >
              Skates recorded on your Garmin watch will come into Gli as tracks you can start a
              report from. Until then, a GPX file from your watch works the same way.
            </Account>
          )}
        </div>
      </Section>
    </>
  );
}

/**
 * The link to their own Strava account (Strava's API policy: a clear way there). Strava's
 * guidelines fix its words, *View on Strava*, and ask that it read as a link by weight, underline or
 * Strava's orange: bold and underlined here, in Gli's ink, so it is never louder than Gli.
 */
function ViewOnStrava({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-slot="view-on-strava"
      data-attr="settings-strava-view"
      className="mt-(--space-1) self-start font-bold text-assist text-fg underline underline-offset-2"
    >
      {STRAVA_VIEW_LABEL}
    </a>
  );
}

/**
 * *Connect with Strava*, our own button around Strava's wordmark (D489): Strava's orange and white
 * words, at our small button's height and with our controls' corners, so it sits in the row like
 * the Disconnect it turns into. Strava's guidelines give their button at 48 px and say never to
 * modify their logos; the wordmark is theirs, unaltered and scaled, and the rest is ours. It still
 * leads to Strava's OAuth, through our own `/strava/start`.
 */
function ConnectWithStrava({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={STRAVA_CONNECT_LABEL}
      aria-busy={busy || undefined}
      disabled={busy}
      onClick={onClick}
      data-attr="settings-strava-connect"
      data-slot="connect-with-strava"
      className="inline-flex h-btn-sm flex-none cursor-pointer select-none items-center gap-[0.45em] whitespace-nowrap rounded-control border-0 bg-[#FC5200] px-[1em] font-(family-name:--family-sans) font-semibold text-assist text-white leading-none outline-none focus-visible:shadow-focus disabled:cursor-progress disabled:opacity-60"
    >
      <span>Connect with</span>
      <StravaWordmark />
    </button>
  );
}

/** Strava's own lockup, the one that suits the ground. */
function PoweredByStrava() {
  return (
    <span className="mt-(--space-2) flex" data-slot="powered-by-strava">
      <img
        src={poweredByStravaWhite}
        alt="Powered by Strava"
        className="hidden h-[0.75rem] w-auto dark:block"
      />
      <img
        src={poweredByStravaBlack}
        alt="Powered by Strava"
        className="block h-[0.75rem] w-auto dark:hidden"
      />
    </span>
  );
}

/**
 * A watch maker's row, invited or connected (boards 1 and 2): its own tile, its app's name, the
 * state, what connecting does; *Connect* opens the explainer, *Disconnect* asks first.
 */
function WatchRow({
  provider,
  view,
  canConnect,
  connecting,
  disconnecting,
  onContinue,
  onCancel,
  onDisconnect,
  container,
}: WatchRowProps & { container?: HTMLElement | null | undefined }) {
  const copy = WATCH_SCREEN_COPY[provider];
  const [explaining, setExplaining] = useState(false);
  const [asking, setAsking] = useState(false);
  const connected = view.kind === 'connected';
  const state = connected
    ? view.since === null
      ? WATCH_ROW_WORDS.connected
      : view.accountName !== null
        ? WATCH_ROW_WORDS.connectedAsSince(view.accountName, longDate(view.since))
        : WATCH_ROW_WORDS.connectedSince(longDate(view.since))
    : WATCH_ROW_WORDS.notConnected;
  return (
    <Account
      mark={<WatchMakerTile provider={provider} />}
      name={copy.appName}
      state={state}
      dataAttr={`settings-watch-${provider}`}
      action={
        connected ? (
          <AlertDialog open={asking} onOpenChange={setAsking}>
            <Button
              size="sm"
              loading={disconnecting}
              onClick={() => setAsking(true)}
              data-attr={`settings-${provider}-disconnect`}
            >
              {WATCH_ROW_WORDS.disconnect}
            </Button>
            <AlertDialogContent container={container}>
              <AlertDialogHeader>
                <AlertDialogTitle>{copy.disconnect.title}</AlertDialogTitle>
                <AlertDialogDescription>{copy.disconnect.body}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel />
                <AlertDialogAction
                  destructive
                  loading={disconnecting}
                  data-attr={`settings-${provider}-disconnect-confirm`}
                  onClick={async () => {
                    if (await onDisconnect()) setAsking(false);
                  }}
                >
                  {copy.disconnect.confirm}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : canConnect ? (
          <>
            <DisconnectWidth>
              <Button
                size="sm"
                onClick={() => setExplaining(true)}
                data-attr={`settings-${provider}-connect`}
              >
                {WATCH_ROW_WORDS.connect}
              </Button>
            </DisconnectWidth>
            <WatchExplainer
              provider={provider}
              open={explaining}
              busy={connecting}
              onOpenChange={(open) => {
                setExplaining(open);
                if (!open) onCancel();
              }}
              onContinue={onContinue}
              container={container}
            />
          </>
        ) : undefined
      }
    >
      {copy.body}
    </Account>
  );
}

/**
 * *Connect* in the space *Disconnect* takes, at its right edge, so the row's paragraph wraps the same
 * either way and nothing moves when the button changes. The width is the real button's, drawn
 * unseen underneath: nobody can see, press or tab to it, and no screen reader reads it.
 */
function DisconnectWidth({ children }: { children: ReactNode }) {
  return (
    <div className="grid justify-items-end [&>*]:[grid-area:1/1]">
      <span aria-hidden inert className="invisible" data-slot="disconnect-width">
        <Button size="sm">{WATCH_ROW_WORDS.disconnect}</Button>
      </span>
      {children}
    </div>
  );
}

/**
 * One service's row: its tile, as tall as the name and state beside it, what it does, its button.
 * `soon` dims the name and nothing else: a tile is drawn as its owner draws it in every state.
 * On a phone the button or badge stands beside the name alone, and what it does runs under both.
 */
function Account({
  mark,
  name,
  state,
  soon = false,
  action,
  after,
  dataAttr,
  children,
}: {
  after?: ReactNode;
  mark: ReactNode;
  name: string;
  state: string;
  soon?: boolean;
  action?: ReactNode;
  dataAttr?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="connected-account"
      data-attr={dataAttr}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_1fr] items-start gap-x-(--space-3_5) [&>:first-child]:row-span-2 border-0 border-line border-b border-solid py-(--space-4)"
    >
      {mark}
      <div className="flex min-w-0 flex-col gap-(--space-1)">
        <span className={soon ? 'font-medium text-body text-fg2' : 'font-medium text-body text-fg'}>
          {name}
        </span>
        <span className="text-assist text-fg2">{state}</span>
      </div>
      {action != null && (
        <div className="col-start-3 row-start-1 mt-[0.125rem] md:row-span-2">{action}</div>
      )}
      <div className="col-start-2 row-start-2 mt-(--space-1) flex min-w-0 flex-col gap-(--space-1) max-md:col-end-4 max-md:mt-(--space-2)">
        <small className="mt-[0.125rem] block max-w-[32.5rem] text-assist text-fg3 leading-[1.45]">
          {children}
        </small>
        {after}
      </div>
    </div>
  );
}
