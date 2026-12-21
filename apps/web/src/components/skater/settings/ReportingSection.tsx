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
import type { ReactNode } from 'react';
import poweredByStravaBlack from '@/assets/brands/api_logo_pwrdBy_strava_horiz_black.svg';
import poweredByStravaWhite from '@/assets/brands/api_logo_pwrdBy_strava_horiz_white.svg';

import { Badge } from '../../kit/badge';
import { Button } from '../../kit/button';
import { Section } from '../../kit/section-slug';
import { FormLine } from '../auth/SystemStage';
import type { StravaState } from './AccountSection';
import { GarminMark, StravaMark, StravaWordmark } from './brandMarks';
import { PaneHead, ToggleGroupRows, ToggleRow } from './SettingsParts';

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
}

const SKATES_TO_STRAVA =
  'Skates you record in the Gli mobile app go to your own Strava account. Nothing comes back from Strava into Gli.';

/**
 * Reports and tracks (7.9): the put-in default, the community-maps opt-out (D58 — reachable while
 * leaving, because it governs tracks that outlive the account), and the connected accounts. Strava
 * pushes only; its lockup is Strava's own and its button ours around Strava's unaltered wordmark
 * (D489), neither louder than Gli.
 * Garmin waits ("Coming soon"); a GPX file stands in.
 */
export function ReportingSection(props: ReportingSectionProps) {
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
            mark={<StravaMark />}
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
          <Account
            mark={<GarminMark />}
            name="Garmin"
            state="Not available yet"
            soon
            action={
              <Badge variant="outline" tone="dim">
                Coming soon
              </Badge>
            }
          >
            Skates recorded on your Garmin watch will come into Gli as tracks you can start a report
            from. Until then, a GPX file from your watch works the same way.
          </Account>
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

function Account({
  mark,
  name,
  state,
  soon = false,
  action,
  after,
  children,
}: {
  after?: ReactNode;
  mark: ReactNode;
  name: string;
  state: string;
  soon?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="connected-account"
      className="flex items-start gap-(--space-3_5) border-0 border-line border-b border-solid py-(--space-4)"
    >
      <span
        className={
          soon
            ? 'flex h-[2.125rem] w-[4.5rem] flex-none items-center justify-center border border-line2 border-solid text-fg3'
            : 'flex h-[2.125rem] w-[4.5rem] flex-none items-center justify-center border border-line2 border-solid text-fg'
        }
      >
        {mark}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
        <span className={soon ? 'font-medium text-body text-fg2' : 'font-medium text-body text-fg'}>
          {name}
        </span>
        <span className="text-assist text-fg2">{state}</span>
        <small className="mt-[0.125rem] block max-w-[32.5rem] text-assist text-fg3 leading-[1.45]">
          {children}
        </small>
        {after}
      </div>
      {action != null && <div className="mt-[0.125rem] flex-none">{action}</div>}
    </div>
  );
}
