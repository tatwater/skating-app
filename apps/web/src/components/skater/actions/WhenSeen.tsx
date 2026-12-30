import {
  hasEarlierToday,
  SEEN_DAYS,
  type SeenAnswer,
  STALE_SIGHTING_MESSAGE,
  seenDaysAgo,
  seenMinute,
  seenOnDay,
  seenRefusal,
} from '@skating/core';
import { useId, useState } from 'react';

import { Input } from '@/components/kit/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/kit/select';
import { timeInputToMinuteOfDay, toTimeInput } from '@/lib/reportForm';

import { cn } from '@/lib/utils';
import { clockLabel, dayInSentence, dayLabel } from '../panels/panelTime';
import { AnswerChip, OPTIONAL, Question } from './HazardFlowView';

/** Said of a time that hasn't come yet, in the report's words for one of its own. */
export const NOT_SEEN_YET_WORDS = 'It isn’t that late yet. Put in the time you saw it.';

/** What the hazard will say, in words: the answer read back, or what leaving it means. */
export function whenSeenLine(
  answer: SeenAnswer | undefined,
  /** What goes if they say nothing (`seenAtToSend`): `undefined` is now. */
  unanswered: number | undefined,
  now: number,
): string {
  if (answer !== undefined) {
    const refused = seenRefusal(answer.at, now);
    if (refused !== null)
      return refused === 'in_future' ? NOT_SEEN_YET_WORDS : STALE_SIGHTING_MESSAGE;
    const day = dayInSentence(answer.at, now);
    if (answer.at > now)
      return `That’s a few minutes from now. It goes up as seen ${day}, ${clockLabel(answer.at)}, so change it if you saw it sooner.`;
    return answer.exact
      ? `Goes up as seen ${day}, ${clockLabel(answer.at)}.`
      : `Goes up as seen ${day}. We’ll count from ${clockLabel(answer.at)}, so add the time if you know it.`;
  }
  if (unanswered === undefined) return 'Leave this and it goes up as seen just now.';
  return `You started this ${dayInSentence(unanswered, now)}, ${clockLabel(unanswered)}. Leave this and it goes up as seen then.`;
}

/**
 * *When did you see it?*, for a hazard posted on its own: nothing to do for one in front of you, one tap
 * for earlier today or yesterday, and a day and a time for anything else. What it comes to is read back
 * under it, since the hazard fades from then.
 */
export function WhenSeen({
  answer,
  unanswered,
  now,
  timeZone,
  dim = false,
  container,
  onAnswer,
}: {
  answer: SeenAnswer | undefined;
  unanswered: number | undefined;
  now: number;
  timeZone: string;
  dim?: boolean;
  /** Where the day list opens: the sheet's frame, or it sits behind it. */
  container?: HTMLElement | null;
  onAnswer: (answer: SeenAnswer | undefined) => void;
}) {
  const lineId = useId();
  const daysAgo = answer === undefined ? null : seenDaysAgo(answer.at, now, timeZone);
  // A day the two chips can't say is the picker's, a draft's that came back included.
  const [opened, setOpened] = useState(false);
  const earlierToday = hasEarlierToday(now, timeZone);
  const picking = opened || (daysAgo !== null && (daysAgo > 1 || (daysAgo === 0 && !earlierToday)));
  const refused = seenRefusal(answer?.at, now) !== null;
  const minute = seenMinute(answer, timeZone);
  const day = daysAgo ?? 0;
  const days = Array.from({ length: SEEN_DAYS }, (_, ago) => ({
    value: ago,
    label: dayLabel(seenOnDay(ago, 12 * 60, now, timeZone).at, now),
  }));
  const chip = (ago: number, label: string, attr: string) => {
    const on = !picking && daysAgo === ago;
    return (
      <AnswerChip
        on={on}
        data-attr={attr}
        aria-describedby={lineId}
        onClick={() => {
          setOpened(false);
          onAnswer(on ? undefined : seenOnDay(ago, null, now, timeZone));
        }}
      >
        {label}
      </AnswerChip>
    );
  };
  return (
    <Question title="When did you see it?" done={answer !== undefined} dim={dim} aside={OPTIONAL}>
      <div className="flex gap-(--space-1_5)">
        {earlierToday && chip(0, 'Earlier today', 'hazard-seen-today')}
        {chip(1, 'Yesterday', 'hazard-seen-yesterday')}
        <AnswerChip
          on={picking}
          data-attr="hazard-seen-other"
          aria-describedby={lineId}
          onClick={() => {
            setOpened(!picking);
            if (picking) onAnswer(undefined);
          }}
        >
          Another time
        </AnswerChip>
      </div>
      {/* Whichever way the day was given, there's somewhere to put the time the line asks for. */}
      {(picking || answer !== undefined) && (
        <div className="flex items-center gap-(--space-2)">
          {picking && (
            <Select
              items={days}
              value={day}
              onValueChange={(next) => {
                if (next !== null) onAnswer(seenOnDay(next, minute, now, timeZone));
              }}
            >
              <SelectTrigger
                aria-label="The day you saw it"
                data-attr="hazard-seen-day"
                className="min-w-0 flex-1 text-row"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent {...(container ? { container } : {})}>
                {days.map((each) => (
                  <SelectItem key={each.value} value={each.value}>
                    {each.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Input
            type="time"
            className="max-w-36"
            aria-label="The time you saw it"
            data-attr="hazard-seen-time"
            value={answer?.exact ? toTimeInput(answer.at, timeZone) : ''}
            {...(refused ? { 'aria-invalid': true, 'aria-describedby': lineId } : {})}
            onChange={(event) => {
              const typed = timeInputToMinuteOfDay(event.target.value);
              onAnswer(seenOnDay(day, Number.isFinite(typed) ? typed : null, now, timeZone));
            }}
          />
        </div>
      )}
      <p
        id={lineId}
        data-slot="hazard-seen-line"
        aria-live="polite"
        className={cn('m-0 text-assist [text-wrap:pretty]', refused ? 'text-warn' : 'text-fg2')}
      >
        {whenSeenLine(answer, unanswered, now)}
      </p>
    </Question>
  );
}
