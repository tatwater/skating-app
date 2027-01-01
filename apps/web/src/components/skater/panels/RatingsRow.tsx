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
import { useState } from 'react';

import { cn } from '@/lib/utils';

import { toastServerRefusal } from '../../../lib/limitToast';
import { Button } from '../../kit/button';
import { toast } from '../../kit/toast';

/**
 * The thumbs (D50; boards 2.1, 2.4, 2.6/2.7): **Helpful** with its public count, and **Not helpful**,
 * which never shows a number — a thumbs-down only ever feeds the moderation queue, so a public count
 * would be a pillory. These are a person's opinion of a report, never a reading of the ice.
 *
 * Props only. `canRate` is false for the author, the signed-out and a leaving account; the counts
 * still show. `compact` drops the words (a bounty's candidate rows).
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
  return (
    <div data-slot="ratings-row" className="flex items-center gap-(--space-2)">
      <Button
        size="sm"
        data-attr="rate-helpful"
        aria-pressed={mine === 'helpful'}
        aria-label={`Helpful, ${helpful}`}
        disabled={inert}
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
          disabled={inert}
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
  );
}

/** Why a write didn't land, in the server's words when it gave some. */
export function writeError(err: unknown, fallback: string): string {
  // A failure inside the server isn't the connection (B07): never "check your connection" for it.
  if (serverFailureIn(err)) return SERVER_TROUBLE_WORDS;
  return err instanceof ConvexError ? flushErrorMessage(err) : fallback;
}

/**
 * The live thumbs: `ratings.summaryForTarget` for the counts, `ratings.rate` to cast. With a
 * `bountyId`, a helpful thumb from the bounty's requester also fulfills it (D47 decisions 10–11).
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
  const [pending, setPending] = useState(false);
  // The server doesn't take a thumbs-down on somebody you blocked, so it isn't offered (D647). One
  // from before the block still shows as yours.
  const offersUnhelpful =
    withUnhelpful !== false && (summary?.blockedByYou !== true || summary.mine === 'unhelpful');

  const onRate = async (verdict: 'helpful' | 'unhelpful') => {
    setPending(true);
    try {
      await rate({
        targetType,
        targetId,
        verdict,
        ...(bountyId !== undefined ? { bountyId: bountyId as Id<'bounties'> } : {}),
      });
    } catch (err) {
      // A toast, never words in the foot: there they'd push the buttons off a narrow card.
      if (!toastServerRefusal(err)) {
        toast({ title: 'Not saved. Check your connection and try again.', tone: 'bad' });
      }
    } finally {
      setPending(false);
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
