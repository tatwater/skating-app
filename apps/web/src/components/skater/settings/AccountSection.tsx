import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronRight, faUser } from '@fortawesome/sharp-light-svg-icons';
import { nameChangeLine, STRAVA_GATE_WORDS } from '@skating/core';
import type { ReactNode } from 'react';

import { MailLinked } from '@/components/public/MailLinked';
import { SUPPORT_EMAIL } from '@/lib/links';

import { Button } from '../../kit/button';
import { Block, EmailText, PaneHead, Row, Rows } from './SettingsParts';

/**
 * What the account's connected accounts amount to, in one line (7.1). `soon` is the Strava gate's
 * (D481): not invited and not connected, so Strava reads coming soon like Garmin.
 */
export type StravaState = 'connected' | 'not-connected' | 'soon' | 'unavailable';

/**
 * Garmin's part of that line (B09 §9): `soon` to anyone not invited and not connected, which is the
 * line exactly as it always read; `ready` once invited; `connected` once connected.
 */
export type GarminSummaryState = 'soon' | 'ready' | 'connected';

export function connectedSummary(
  strava: StravaState,
  garmin: GarminSummaryState = 'soon',
): { value: string; sub: string } {
  if (garmin === 'soon') {
    if (strava === 'connected') return { value: 'Strava', sub: 'Connected · Garmin coming soon' };
    if (strava === 'not-connected') {
      return { value: 'None yet', sub: 'Strava · Garmin coming soon' };
    }
    if (strava === 'soon') return { value: 'None yet', sub: STRAVA_GATE_WORDS.soonSummary };
    return { value: 'None yet', sub: 'Garmin coming soon' };
  }
  const connected = [
    ...(strava === 'connected' ? ['Strava'] : []),
    ...(garmin === 'connected' ? ['Garmin'] : []),
  ];
  const open = [
    ...(strava === 'not-connected' ? ['Strava'] : []),
    ...(garmin === 'ready' ? ['Garmin'] : []),
  ];
  // Strava's gate still closed to them: said as Settings' own row says it.
  const soon = strava === 'soon' ? ['Strava coming soon'] : [];
  if (connected.length > 0) {
    return {
      value: connected.join(' and '),
      sub: [
        open.length > 0 ? `Connected · ${open.join(' and ')} not yet` : 'Connected',
        ...soon,
      ].join(' · '),
    };
  }
  return { value: 'None yet', sub: [...open, ...soon].join(' · ') };
}

/**
 * The line under the email: how this account signs in with it, naming each social sign-in linked
 * to it ("Google", "Google or Apple").
 */
export function emailSignInWords(providers: readonly string[]): string {
  return providers.length > 0
    ? `You sign in with ${providers.join(' or ')}, or with a code sent to this address`
    : 'You sign in with a code sent to this address';
}

/**
 * Account (7.1–7.3): who you're signed in as. Name and username are how others see you; the email
 * is how you sign in, and changes by code (`changeEmail`, under the rows while it runs). The other
 * ways of signing in follow as their own blocks (`signInMethods`: passkeys and a phone number), then
 * the other devices signed in, with *Sign out everywhere else*.
 */
export function AccountSection({
  name,
  username,
  email,
  strava,
  garmin = 'soon',
  changingEmail,
  onViewProfile,
  onChangeEmail,
  onManageConnections,
  changeEmail,
  socialSignIns = [],
  units,
  signInMethods,
  nameChangeable = true,
}: {
  name: string;
  username: string;
  email: string | null;
  strava: StravaState;
  /** Garmin's state for the summary (B09 §9); `soon` reads as it always has. */
  garmin?: GarminSummaryState;
  /** The change-email form is open (its button leaves the row). */
  changingEmail: boolean;
  onViewProfile: () => void;
  onChangeEmail: () => void;
  onManageConnections: () => void;
  /** The change-email form, when it's open. */
  changeEmail?: ReactNode;
  /** The social sign-ins linked to the account, by name ("Google", "Apple"). */
  socialSignIns?: readonly string[];
  /** The Units block (D558). */
  units?: ReactNode;
  /** The blocks for the other ways in (Passkeys, Phone number) and Other devices, after the email's. */
  signInMethods?: ReactNode;
  /** The name is one staff change on request (core's `hasLivingName`), so the row says where to ask. */
  nameChangeable?: boolean;
}) {
  const connected = connectedSummary(strava, garmin);
  return (
    <>
      <PaneHead title="Account">
        Who you are signed in as. Your name and username are how other skaters see you.
      </PaneHead>
      <Block className="ph-no-capture">
        <Rows label="Account">
          {/* A name is changed by staff on request, never here (D476): the line says where to ask,
              its address a link to write to, and only beside a name that can still be changed. */}
          <Row
            label="Name"
            sub={nameChangeable ? <MailLinked text={nameChangeLine(SUPPORT_EMAIL)} /> : undefined}
          >
            {name}
          </Row>
          <Row
            label="Username"
            mono
            action={
              <Button size="sm" onClick={onViewProfile} data-attr="settings-view-profile">
                <FontAwesomeIcon icon={faUser} aria-hidden="true" />
                View profile
              </Button>
            }
          >
            @{username}
          </Row>
          <Row
            label="Email"
            sub={emailSignInWords(socialSignIns)}
            muted={email === null}
            action={
              changingEmail ? undefined : (
                <Button size="sm" onClick={onChangeEmail} data-attr="settings-change-email">
                  Change email
                </Button>
              )
            }
          >
            {email === null ? 'No email on this account' : <EmailText address={email} />}
          </Row>
          <Row
            label="Connected accounts"
            sub={connected.sub}
            action={
              <Button
                size="sm"
                onClick={onManageConnections}
                aria-label="Manage connected accounts"
              >
                Manage
                <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" />
              </Button>
            }
          >
            {connected.value}
          </Row>
        </Rows>
      </Block>
      {changeEmail}
      {units}
      {signInMethods}
    </>
  );
}
