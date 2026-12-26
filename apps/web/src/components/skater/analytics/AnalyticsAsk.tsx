import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/sharp-light-svg-icons';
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
 * **The ask, for an account that was never asked** (or asked older words): a strip at the foot of
 * the page area, never a wall and never over anything — the shell docks it below the page, so the
 * page gives it its own room and the map, its controls and every list stay whole above it. Wide, it
 * reads as one line with the answers at the end; narrow (a phone), the answers go under the words,
 * and one over the other where the smallest phones would cut their labels: still the same button,
 * the same width.
 * It goes the moment either answer saves. **Not now** (the quiet close) answers nothing: it puts the
 * question away for the rest of the visit, and the next one asks again.
 */
export function AnalyticsCard({
  busy,
  onAnswer,
  onLater,
  className,
}: {
  busy: AnswerBusy;
  onAnswer: (answer: AnalyticsAnswer) => void;
  onLater: () => void;
  className?: string;
}) {
  return (
    <section
      aria-labelledby="analytics-card-title"
      data-slot="analytics-card"
      className={cn(
        '@container/ask relative w-full border-line2 border-t border-solid bg-panel',
        'px-(--space-4) pt-(--space-3) pb-(--space-3_5)',
        className,
      )}
    >
      <div className="mx-auto flex max-w-[64rem] flex-col gap-(--space-3) @[46rem]/ask:flex-row @[46rem]/ask:items-center @[46rem]/ask:gap-(--space-6) @[46rem]/ask:pe-(--space-8)">
        <div className="flex min-w-0 flex-1 flex-col gap-(--space-1) @max-[46rem]/ask:pe-(--space-8)">
          <h2
            id="analytics-card-title"
            className="m-0 font-medium text-body text-fg leading-(--lead-snug)"
          >
            {COPY.heading}
          </h2>
          <p className="m-0 text-assist text-fg2 leading-body">
            {COPY.cardBody} <PrivacyLink />
          </p>
        </div>
        <AnalyticsAnswers
          busy={busy}
          onAnswer={onAnswer}
          size="sm"
          className="@max-[20rem]/ask:grid-cols-1 @[46rem]/ask:w-[19rem] @[46rem]/ask:shrink-0"
        />
      </div>
      <Button
        variant="bare"
        size="icon-xs"
        aria-label={COPY.later}
        data-attr="analytics-later"
        className="absolute top-(--space-2) right-(--space-2) text-fg3 pointer-coarse:top-0 pointer-coarse:right-0 pointer-coarse:size-11"
        disabled={busy !== null}
        onClick={onLater}
      >
        <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
      </Button>
    </section>
  );
}
