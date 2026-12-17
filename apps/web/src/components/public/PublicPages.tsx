import type { MarkdownBlock } from '@skating/core';
import { Fragment } from 'react';

import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/links';

import { TermsText } from '../skater/onboarding/TermsText';
import { MarkdownDocument } from './MarkdownDocument';
import {
  type Navigate,
  PROSE,
  PROSE_HEADING,
  PublicFrame,
  PublicHeading,
  PublicLink,
  TEXT_LINK,
} from './PublicFrame';
import { DELETE_ACCOUNT, PRIVACY_PAGE, SUPPORT, TERMS_PAGE } from './publicWords';

/**
 * The public reading pages (B07 §7.1), props only: anyone can open them, signed in or out, and on
 * any step of the way in (`lib/authZone`'s open paths), because they are how someone finds out what
 * we keep, how to reach a person, and how to leave.
 */

interface PageProps {
  /** `undefined` while the session loads (`PublicFrame`). */
  signedIn: boolean | undefined;
  onNavigate?: Navigate;
}

/** `/privacy`: `PRIVACY.md` itself, as core reads it (`privacyNotice.ts`). */
export function PrivacyView({
  blocks,
  ...frame
}: PageProps & { blocks: readonly MarkdownBlock[] }) {
  return (
    <PublicFrame {...frame}>
      <span className="mb-(--space-5) font-medium text-fg3 text-kick uppercase leading-none tracking-kick">
        {PRIVACY_PAGE.kicker}
      </span>
      <MarkdownDocument blocks={blocks} />
    </PublicFrame>
  );
}

/** `/terms` to read: the same terms the Terms step asks a new account to accept, from core's data. */
export function TermsView(frame: PageProps) {
  return (
    <PublicFrame {...frame}>
      <PublicHeading kicker={TERMS_PAGE.kicker} title={TERMS_PAGE.title} />
      <div className="@container/entry">
        <TermsText />
      </div>
    </PublicFrame>
  );
}

/** A line that names the support address, each mention drawn as a link to write to it. */
function WithAddress({ text }: { text: string }) {
  const parts = text.split(SUPPORT_EMAIL);
  return parts.map((part, i) =>
    i === 0 ? (
      part
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: a mention is its place in the sentence
      <Fragment key={i}>
        <a href={SUPPORT_MAILTO} className={TEXT_LINK}>
          {SUPPORT_EMAIL}
        </a>
        {part}
      </Fragment>
    ),
  );
}

/** `/support`: how to reach a person, for someone who can sign in and for someone who can't. */
export function SupportView({ signedIn, onNavigate }: PageProps) {
  return (
    <PublicFrame signedIn={signedIn} onNavigate={onNavigate}>
      <PublicHeading kicker={SUPPORT.kicker} title={SUPPORT.title} />
      <div className="flex flex-col gap-(--space-3)">
        <p className={PROSE}>
          <WithAddress text={SUPPORT.intro} />
        </p>
        <h2 className={PROSE_HEADING}>{SUPPORT.signedInHeading}</h2>
        <p className={PROSE}>{SUPPORT.signedIn}</p>
        <p className={PROSE}>
          <WithAddress text={SUPPORT.stuck} />
        </p>
        <h2 className={PROSE_HEADING}>{SUPPORT.signedOutHeading}</h2>
        <p className={PROSE}>
          <WithAddress text={SUPPORT.signedOut} />
        </p>
        <h2 className={PROSE_HEADING}>{SUPPORT.dataHeading}</h2>
        <p className={PROSE}>
          {SUPPORT.data.before}
          <PublicLink href="/delete-account" onNavigate={onNavigate} className={TEXT_LINK}>
            {SUPPORT.data.link}
          </PublicLink>
          {SUPPORT.data.after}
        </p>
      </div>
    </PublicFrame>
  );
}

/** `/delete-account`: how, signed in or not, and what happens, as `requestDeletion` does it. */
export function DeleteAccountView({ signedIn, onNavigate }: PageProps) {
  return (
    <PublicFrame signedIn={signedIn} onNavigate={onNavigate}>
      <PublicHeading kicker={DELETE_ACCOUNT.kicker} title={DELETE_ACCOUNT.title} />
      <div className="flex flex-col gap-(--space-3)">
        <h2 className={PROSE_HEADING}>{DELETE_ACCOUNT.howHeading}</h2>
        <p className={PROSE}>{DELETE_ACCOUNT.how}</p>
        <p className={PROSE}>
          <WithAddress text={DELETE_ACCOUNT.stuck} />
        </p>
        <p className={PROSE}>
          <WithAddress text={DELETE_ACCOUNT.noSignIn} />
        </p>
        <p className={PROSE}>{DELETE_ACCOUNT.exportFirst}</p>
        <h2 className={PROSE_HEADING}>{DELETE_ACCOUNT.whatHeading}</h2>
        <ul
          className={`${PROSE} flex list-disc flex-col gap-(--space-2) pl-(--space-5) marker:text-fg3`}
        >
          {DELETE_ACCOUNT.what.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className={PROSE}>
          <PublicLink
            href="/privacy#retention-deletion-and-export"
            onNavigate={onNavigate}
            className={TEXT_LINK}
          >
            {DELETE_ACCOUNT.more}
          </PublicLink>
        </p>
      </div>
    </PublicFrame>
  );
}
