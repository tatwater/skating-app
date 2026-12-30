import type { CorpusCountLine, MarkdownBlock } from '@skating/core';
import { Fragment, type ReactNode } from 'react';

import { DOC_URLS, SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/links';

import { TermsText } from '../skater/onboarding/TermsText';
import { MailLinked } from './MailLinked';
import { MarkdownDocument } from './MarkdownDocument';
import { type Navigate, PublicLink } from './PublicFrame';
import { ABOUT, CREDITS, DELETE_ACCOUNT, SUPPORT } from './publicWords';
import s from './stage/stage.module.css';

/**
 * The public reading pages' words (B07 §7.1, D518), props only: anyone can open them, signed in or
 * out, and on any step of the way in (`lib/authZone`'s open paths), because they are how someone
 * finds out what we keep, how to reach a person, and how to leave.
 *
 * The words alone: the stage (`stage/SignedOutStage`) draws the frame around them and each page's
 * title, which stands apart from its column (`stage/stageState`'s `READING_TITLES`).
 */

interface BodyProps {
  onNavigate?: Navigate;
}

/** The column the stage sets its reading type in. */
function Prose({ children }: { children: ReactNode }) {
  return <div className={s.prose}>{children}</div>;
}

/** `/privacy`: `PRIVACY.md` itself, as core reads it (`privacyNotice.ts`), under the stage's title. */
export function PrivacyBody({ blocks }: { blocks: readonly MarkdownBlock[] }) {
  const [first, ...rest] = blocks;
  const titled = first?.kind === 'heading' && first.level === 1;
  return (
    <Prose>
      <MarkdownDocument blocks={titled ? rest : blocks} />
    </Prose>
  );
}

/** `/terms` to read: the same terms the Terms step asks a new account to accept, from core's data. */
export function TermsBody() {
  return (
    <Prose>
      <TermsText />
    </Prose>
  );
}

/** `/support`: how to reach a person, for someone who can sign in and for someone who can't. */
export function SupportBody({ onNavigate }: BodyProps) {
  return (
    <Prose>
      <p className={s.lead}>
        {SUPPORT.intro.map((sentence, i) => (
          <Fragment key={sentence}>
            {i > 0 && ' '}
            <span>
              <MailLinked text={sentence} />
            </span>
          </Fragment>
        ))}
      </p>
      <h2>{SUPPORT.signedInHeading}</h2>
      <p>{SUPPORT.signedIn}</p>
      <p>
        <MailLinked text={SUPPORT.stuck} />
      </p>
      <h2>{SUPPORT.signedOutHeading}</h2>
      <p>
        <MailLinked text={SUPPORT.signedOut} />
      </p>
      <h2>{SUPPORT.dataHeading}</h2>
      <p>
        {SUPPORT.data.before}
        <PublicLink href="/delete-account" onNavigate={onNavigate}>
          {SUPPORT.data.link}
        </PublicLink>
        {SUPPORT.data.after}
      </p>
    </Prose>
  );
}

/** `/delete-account`: how, signed in or not, and what happens, as `requestDeletion` does it. */
export function DeleteAccountBody({ onNavigate }: BodyProps) {
  return (
    <Prose>
      <h2>{DELETE_ACCOUNT.howHeading}</h2>
      <p>{DELETE_ACCOUNT.how}</p>
      <p>
        <MailLinked text={DELETE_ACCOUNT.stuck} />
      </p>
      <p>
        <MailLinked text={DELETE_ACCOUNT.noSignIn} />
      </p>
      <p>{DELETE_ACCOUNT.exportFirst}</p>
      <h2>{DELETE_ACCOUNT.whatHeading}</h2>
      <ul>
        {DELETE_ACCOUNT.what.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p>
        <PublicLink href="/privacy#retention-deletion-and-export" onNavigate={onNavigate}>
          {DELETE_ACCOUNT.more}
        </PublicLink>
      </p>
    </Prose>
  );
}

/** A link off the site, which opens in a new tab and says so. */
function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
      <span className="sr-only"> {CREDITS.newTab}</span>
    </a>
  );
}

/**
 * `/about` for a visitor: the words someone signed in reads under the top bar
 * (`skater/settings/AboutView`), less the way to Settings they don't have. The counts stay away
 * until they load.
 */
export function AboutBody({
  counts,
  onNavigate,
}: BodyProps & {
  /** `undefined` while loading; an empty list hides the table. */
  counts: readonly CorpusCountLine[] | undefined;
}) {
  return (
    <Prose>
      <p className={s.lead}>{ABOUT.what}</p>
      <p>{ABOUT.reports}</p>
      {counts !== undefined && counts.length > 0 && (
        <>
          <h2>{ABOUT.mapHeading}</h2>
          <p>
            Every lake we know about is on the map when you zoom in. The <em>active</em> ones — the
            lakes people actually skate and can actually reach — are the ones we show first and
            notify about.
          </p>
          <table>
            <thead>
              <tr>
                <th scope="col">State</th>
                <th scope="col">Known</th>
                <th scope="col">Active</th>
              </tr>
            </thead>
            <tbody>
              {counts.map((line) => (
                <tr key={line.state}>
                  <td>{line.stateName}</td>
                  <td>{line.known.toLocaleString('en-US')}</td>
                  <td>{line.active?.toLocaleString('en-US') ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={s.fine}>{ABOUT.mapData}</p>
        </>
      )}
      <h2>{ABOUT.licenseHeading}</h2>
      <p>{ABOUT.license}</p>
      <ul>
        <li>
          <OutLink href={DOC_URLS.license}>{ABOUT.licenseLink}</OutLink>
        </li>
        <li>
          <OutLink href={DOC_URLS.licenseExceptions}>{ABOUT.exceptionsLink}</OutLink>
        </li>
        <li>
          <PublicLink href={DOC_URLS.privacy} onNavigate={onNavigate}>
            {ABOUT.privacyLink}
          </PublicLink>
        </li>
        <li>
          <PublicLink href={DOC_URLS.terms} onNavigate={onNavigate}>
            {ABOUT.termsLink}
          </PublicLink>
        </li>
      </ul>
      <p data-slot="about-email">
        {ABOUT.email} <a href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>
      </p>
    </Prose>
  );
}
