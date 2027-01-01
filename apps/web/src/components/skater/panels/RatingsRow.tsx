import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faThumbsDown, faThumbsUp } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  flushErrorMessage,
  type RatingTargetType,
  SERVER_TROUBLE_WORDS,
  serverFailureIn,
} from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useRef } from 'react';

import { sending, useSending } from '@/lib/sends';
import { cn } from '@/lib/utils';

import { toastServerRefusal } from '../../../lib/limitToast';
import { Button } from '../../kit/button';
import { DOUBLE_PRESS_MS } from '../../kit/double-press';
import { toast } from '../../kit/toast';
import { StillWaiting } from '../StillWaiting';

/**
 * The thumbs (D50; boards 2.1, 2.4, 2.6/2.7): **Helpful** with its public count, and **Not helpful**,
 * which never shows a number — a thumbs-down only ever feeds the moderation queue, so a public count
 * would be a pillory. These are a person's opinion of a report, never a reading of the ice.
 *
 * Props only. `canRate` is false for the author, the signed-out and a leaving account; the counts
 * still show. `compact` drops the words (a bounty's candidate rows). Each is a toggle: pressed while it's
 * yours, and a press then takes it back (D665).
 */
export interface RatingsRowViewProps {
  helpful: number;
  mine: 'helpful' | 'unhelpful' | null;
  canRate: boolean;
  pending?: boolean;
  /** The counts are still loading: the buttons hold their place, inert. */
  loading?: boolean;
  compact?: boolean;
  /** Show Not helpful (a candidate row shows it only to the bounty's requester). */
  withUnhelpful?: boolean;
  onRate: (verdict: 'helpful' | 'unhelpful') => void;
}

export function RatingsRowView({
  helpful,
  mine,
  canRate,
  pending = false,
  loading = false,
  compact = false,
  withUnhelpful = true,
  onRate,
}: RatingsRowViewProps) {
  const inert = !canRate || pending || loading;
  // Held while a press is on its way, the button keeps focus, so what it became is read out.
  const held = { disabled: inert, focusableWhenDisabled: pending };
  return (
    <>
      <div data-slot="ratings-row" className="flex items-center gap-(--space-2)">
        <Button
          size="sm"
          data-attr="rate-helpful"
          aria-pressed={mine === 'helpful'}
          aria-label={`Helpful, ${helpful}`}
          {...held}
          className={cn(mine === 'helpful' && 'text-fg inset-ring-fg')}
          onClick={() => onRate('helpful')}
        >
          <FontAwesomeIcon icon={faThumbsUp} aria-hidden="true" className="h-[0.8125rem]" />
          {compact ? null : 'Helpful'}
          <span className="ml-(--space-0_5) font-(family-name:--family-mono) font-medium tracking-normal">
            {helpful}
          </span>
        </Button>
        {withUnhelpful && (
          <Button
            size="sm"
            data-attr="rate-unhelpful"
            aria-pressed={mine === 'unhelpful'}
            aria-label="Not helpful"
            {...held}
            className={cn(mine === 'unhelpful' && 'text-fg inset-ring-fg')}
            onClick={() => onRate('unhelpful')}
          >
            <FontAwesomeIcon icon={faThumbsDown} aria-hidden="true" className="h-[0.8125rem]" />
            {compact ? null : (
              // The narrowest card's foot (`CARD_FOOT`) keeps the thumb and drops its words.
              <span className="@max-[20rem]/card-foot:sr-only">Not helpful</span>
            )}
          </Button>
        )}
      </div>
      {/* A line of its own in the card's foot, over the thumbs so they stay where they were pressed;
          under them in a row of a list. */}
      <StillWaiting waiting={pending} className={cn('basis-full', !compact && '-order-1')} />
    </>
  );
}

/** Why a write didn't land, in the server's words when it gave some. */
export function writeError(err: unknown, fallback: string): string {
  // A failure inside the server isn't the connection (B07): never "check your connection" for it.
  if (serverFailureIn(err)) return SERVER_TROUBLE_WORDS;
  return err instanceof ConvexError ? flushErrorMessage(err) : fallback;
}

/**
 * A second press on the same one this soon is the other half of a double tap, and not somebody changing
 * their mind. Counted from when the first one landed: on a slow connection nothing has happened until then,
 * and somebody pressing again wants it more, not less.
 */
export const DOUBLE_TAP_MS = DOUBLE_PRESS_MS;

/**
 * The live thumbs: `ratings.summaryForTarget` for the counts, `ratings.rate` to cast, `ratings.takeBack`
 * for a press on the one that's already yours. With a `bountyId`, a helpful thumb from the bounty's
 * requester also fulfills it (D47 decisions 10–11), one they gave before seeing the bounty included: there
 * a press on *Helpful* always casts.
 */
export function RatingsRow({
  targetType,
  targetId,
  canRate,
  bountyId,
  compact,
  withUnhelpful,
}: {
  targetType: RatingTargetType;
  targetId: string;
  canRate: boolean;
  bountyId?: string;
  compact?: boolean;
  withUnhelpful?: boolean;
}) {
  const summary = useQuery(api.ratings.summaryForTarget, { targetType, targetId });
  const rate = useMutation(api.ratings.rate);
  const takeBack = useMutation(api.ratings.takeBack);
  const pressed = useRef<{ verdict: string; at: number } | null>(null);
  // Not this row's own: closed with the report and opened again, the press is still on its way.
  const what = `rating:${targetType}:${targetId}`;
  const pending = useSending(what);
  // A thumbs-down on somebody you blocked isn't counted, so it isn't offered (D647, D730). One you gave
  // before the block, or on the phone, still shows as yours.
  const offersUnhelpful =
    withUnhelpful !== false && (summary?.blockedByYou !== true || summary.mine === 'unhelpful');

  const onRate = async (verdict: 'helpful' | 'unhelpful') => {
    const at = performance.now();
    const last = pressed.current;
    pressed.current = { verdict, at };
    if (last?.verdict === verdict && at - last.at < DOUBLE_TAP_MS) return;
    try {
      if (summary?.mine === verdict && !(verdict === 'helpful' && bountyId !== undefined)) {
        await sending(what, takeBack({ targetType, targetId, verdict }));
      } else {
        await sending(
          what,
          rate({
            targetType,
            targetId,
            verdict,
            ...(bountyId !== undefined ? { bountyId: bountyId as Id<'bounties'> } : {}),
          }),
        );
      }
      pressed.current = { verdict, at: performance.now() };
    } catch (err) {
      // Nothing landed, so the next press is another try, however soon.
      pressed.current = null;
      // A toast, never words in the foot: there they'd push the buttons off a narrow card.
      if (!toastServerRefusal(err)) {
        toast({ title: 'Not saved. Check your connection and try again.', tone: 'bad' });
      }
    }
  };

  return (
    <RatingsRowView
      helpful={summary?.helpful ?? 0}
      mine={summary?.mine ?? null}
      canRate={canRate}
      pending={pending}
      loading={summary === undefined}
      {...(compact !== undefined ? { compact } : {})}
      withUnhelpful={offersUnhelpful}
      onRate={(verdict) => void onRate(verdict)}
    />
  );
}
