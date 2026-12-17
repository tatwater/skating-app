import { ANALYTICS_CONSENT_COPY, type AnalyticsAnswer } from '@skating/core';

import { DOC_URLS } from '@/lib/links';
import { cn } from '@/lib/utils';

import { Button } from '../../kit/button';
import { EntryHead, EntryScreen } from '../onboarding/EntryScreen';

const COPY = ANALYTICS_CONSENT_COPY;

/** Which answer is being saved, if one is. */
export type AnswerBusy = AnalyticsAnswer | null;

/**
 * **Yes and No, with equal weight** (B07-4): the same outlined button, the same width, side by
 * side, neither one first in color or size, and neither chosen until the skater picks. While one
 * saves, it shows it is busy and the other waits.
 */
export function AnalyticsAnswers({
  busy,
  onAnswer,
  size = 'default',
  className,
}: {
  busy: AnswerBusy;
  onAnswer: (answer: AnalyticsAnswer) => void;
  size?: 'default' | 'sm';
  className?: string;
}) {
  return (
    <div data-slot="analytics-answers" className={cn('grid grid-cols-2 gap-2', className)}>
      {(['yes', 'no'] as const).map((answer) => (
        <Button
          key={answer}
          size={size}
          className={cn(
            'w-full',
            size === 'default' && 'h-[2.625rem] @max-[48rem]/entry:h-[2.875rem]',
          )}
          loading={busy === answer}
          disabled={busy !== null && busy !== answer}
          onClick={() => onAnswer(answer)}
          data-attr={`analytics-${answer}`}
        >
          {COPY[answer]}
        </Button>
      ))}
    </div>
  );
}

/** The notice, in a new tab: the ask never takes the skater out of the app. */
function PrivacyLink() {
  return (
    <a
      href={DOC_URLS.privacy}
      target="_blank"
      rel="noreferrer"
      className="text-fg underline underline-offset-[3px]"
      data-attr="analytics-privacy-notice"
    >
      {COPY.privacyLink}
    </a>
  );
}

/**
 * **The ask, as a step of the welcome** (`/welcome`, before Home): a new account is asked once,
 * after it signs in and accepts the terms. Unnumbered: it is a question, not one of the
 * introduction's steps, and the phone (which sends no analytics) has no such step.
 */
export function AnalyticsStep({
  busy,
  onAnswer,
  email,
  onSignOut,
  className,
}: {
  busy: AnswerBusy;
  onAnswer: (answer: AnalyticsAnswer) => void;
  email: string | null;
  onSignOut: () => void;
  className?: string;
}) {
  return (
    <EntryScreen
      width="home"
      className={className}
      email={email}
      onSignOut={onSignOut}
      head={
        <EntryHead kicker={COPY.kicker} title={COPY.heading}>
          {COPY.lede}
        </EntryHead>
      }
      actions={<AnalyticsAnswers busy={busy} onAnswer={onAnswer} />}
    >
      <p className="m-0 text-fg2 text-pretty text-row leading-body">
        {COPY.either} <PrivacyLink />
      </p>
    </EntryScreen>
  );
}

/**
 * **The ask, for an account that was never asked** (or asked older words): a card over the page's
 * corner, never a wall — the map, the sheet and everything else work around it, and it goes the
 * moment either answer saves.
 */
export function AnalyticsCard({
  busy,
  onAnswer,
  className,
}: {
  busy: AnswerBusy;
  onAnswer: (answer: AnalyticsAnswer) => void;
  className?: string;
}) {
  return (
    <section
      aria-labelledby="analytics-card-title"
      data-slot="analytics-card"
      className={cn(
        'flex w-[22rem] max-w-[calc(100%-2*var(--space-4))] flex-col gap-(--space-3) rounded-container',
        'border border-line2 border-solid bg-panel px-(--space-4) pt-(--space-3_5) pb-(--space-4) shadow-plate',
        className,
      )}
    >
      <h2
        id="analytics-card-title"
        className="m-0 font-medium text-body text-fg leading-(--lead-snug)"
      >
        {COPY.heading}
      </h2>
      <p className="m-0 text-assist text-fg2 leading-body">
        {COPY.cardBody} <PrivacyLink />
      </p>
      <AnalyticsAnswers busy={busy} onAnswer={onAnswer} size="sm" />
    </section>
  );
}
