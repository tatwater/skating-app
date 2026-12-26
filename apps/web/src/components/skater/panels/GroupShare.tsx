import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPaperPlane } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { GROUP_SHARE_WINDOW_MS, listWords } from '@skating/core';
import { Link } from '@tanstack/react-router';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/kit/button';
import { toast } from '@/components/kit/toast';
import { useShareDay } from '@/lib/shareDay';
import { cn } from '@/lib/utils';
import { THIN_ICE_EMAIL_NOTE } from '../thinIce/thinIceWords';
import { clockLabel, dayLabel } from './panelTime';

/** What `groupShares.forPost` answers: the post's newest share, the offer for another, its lakes. */
export interface GroupShareState {
  share: {
    status: 'waiting' | 'sent' | 'canceled' | 'failed';
    sendAfter: number;
    sentAt?: number;
    cancelable: boolean;
    groupNames?: string[];
    replyTo?: string;
    unsure?: boolean;
  } | null;
  offer: {
    groups: Array<{ id: string; name: string }>;
    states: string[];
    left: number;
    replyTo: string | null;
    allowed: boolean;
  } | null;
  lakes: number;
  /** The post carries the thin-ice warning, so its email will too (D502). */
  thinIce?: boolean;
}

/** "Sends your whole post, 2 lakes," — the count only, never the lakes' names. */
function wholePost(lakes: number): string {
  return lakes > 1 ? `your whole post, ${lakes} lakes,` : 'your whole post';
}

/** "the NH skating group’s email list", "the NH and VT skating groups’ email lists". */
function listsWords(states: readonly string[], groups: number): string {
  const where = states.length > 0 ? `${listWords(states)} ` : '';
  return groups > 1
    ? `the ${where}skating groups’ email lists`
    : `the ${where}skating group’s email list`;
}

function sharesLeft(left: number): string {
  if (left <= 0) return 'No shares left today.';
  return left === 1 ? '1 share left today.' : `${left} shares left today.`;
}

/** "9:41" — the minutes and seconds until it goes. */
function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const SIGN_IN_NOTE = 'Members who tap through to Gli are asked to sign in.';

/**
 * **Sharing to a skating group** on the author's own report (9.1–9.4): the offer, the ten minutes
 * it waits, where it went, or that it couldn't go. Convex-free; {@link GroupShare} feeds it.
 */
export function GroupShareView({
  state,
  now,
  busy = false,
  onShare,
  onCancel,
}: {
  state: GroupShareState;
  now: number;
  busy?: boolean;
  onShare: () => void;
  onCancel: () => void;
}) {
  const { share, offer, lakes } = state;
  // Only while it has yet to go: a sent email said what the post did then.
  const thinNote = state.thinIce ? ` ${THIN_ICE_EMAIL_NOTE}` : '';
  if (share?.status === 'waiting') {
    const names = offer?.groups.map((g) => g.name) ?? [];
    return (
      <ShareBox
        head="Sharing to a skating group"
        corner={`Goes at ${clockLabel(share.sendAfter)}`}
        lede={`Sends ${wholePost(lakes)} in ${countdown(share.sendAfter - now)}. Until then you can cancel, and any edit goes out with it.${thinNote}`}
        facts={<ShareFacts groups={names} replyTo={offer?.replyTo ?? null} />}
        action={
          share.cancelable ? (
            <Button data-attr="group-share-cancel" loading={busy} onClick={onCancel}>
              Cancel the share
            </Button>
          ) : null
        }
        note={
          share.cancelable
            ? `${sharesLeft(offer?.left ?? 0)} ${SIGN_IN_NOTE}`
            : 'It’s on its way now, so it can’t be canceled.'
        }
      />
    );
  }
  if (share?.status === 'sent') {
    const at = share.sentAt ?? share.sendAfter;
    const names = share.groupNames ?? [];
    return (
      <ShareBox
        head="Shared to a skating group"
        corner={`${dayLabel(at, now)} ${clockLabel(at)}`}
        lede={`Sent ${wholePost(lakes)} to ${listsWords(offer?.states ?? [], names.length)}. Replies go to your inbox, not here.`}
        facts={<ShareFacts groups={names} replyTo={share.replyTo ?? null} />}
        note="Edits you make now stay on Gli. The email that went out doesn’t change."
      />
    );
  }
  if (share?.status === 'failed') {
    return (
      <ShareBox
        tone="muted"
        head="Couldn’t be shared"
        lede={
          share.unsure
            ? 'We couldn’t confirm this post reached the group, so it may not have gone out. It doesn’t count toward today’s three.'
            : 'This post didn’t go to the group. Nothing was sent, and it doesn’t count toward today’s three.'
        }
        note="If you think that’s a mistake, Contact support in Settings and we’ll look into it."
      />
    );
  }
  // Never shared, or canceled: the offer again — for someone allowed to share.
  if (offer === null || !offer.allowed || offer.groups.length === 0) return null;
  const names = offer.groups.map((g) => g.name);
  const full = offer.left <= 0;
  return (
    <ShareBox
      head="Share to a skating group"
      corner={`${offer.left} left today`}
      lede={`Sends ${wholePost(lakes)} to ${listsWords(offer.states, names.length)}. Replies come to you, not to Gli.${thinNote}`}
      facts={<ShareFacts groups={names} replyTo={offer.replyTo} change />}
      action={
        <Button
          variant="primary"
          data-attr="group-share"
          loading={busy}
          disabled={full}
          onClick={onShare}
          // The whole name is just above, in the facts: a long one is cut here, never run off a phone.
          className="max-w-full shrink [&>[data-slot=label]]:min-w-0"
        >
          <FontAwesomeIcon icon={faPaperPlane} aria-hidden="true" />
          <span className="truncate">
            {names.length === 1 ? `Share to ${names[0]}` : `Share to ${names.length} groups`}
          </span>
        </Button>
      }
      note={
        full
          ? 'You’ve shared three posts today. You can share again tomorrow.'
          : `It waits ${GROUP_SHARE_WINDOW_MS / 60_000} minutes before it goes, so you can still cancel. ${SIGN_IN_NOTE}`
      }
    />
  );
}

function ShareBox({
  head,
  corner,
  lede,
  facts,
  action,
  note,
  tone = 'lit',
}: {
  head: string;
  corner?: string;
  lede: string;
  facts?: ReactNode;
  action?: ReactNode;
  note: string;
  tone?: 'lit' | 'muted';
}) {
  return (
    <section
      data-slot="group-share"
      aria-label={head}
      className={cn(
        'flex flex-col gap-(--space-3_5) border border-l-2 border-solid border-line px-(--space-3_5) pt-(--space-3_5) pb-(--space-4)',
        tone === 'lit' ? 'border-l-acc' : 'border-l-fg3',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-(--space-3) gap-y-(--space-1_5)">
        <h3 className="m-0 text-[0.625rem] leading-none font-medium tracking-head text-fg3 uppercase">
          {head}
        </h3>
        {corner !== undefined && (
          <span
            data-slot="group-share-corner"
            className="font-(family-name:--family-mono) text-[0.6875rem] leading-none whitespace-nowrap text-fg3"
          >
            {corner}
          </span>
        )}
      </div>
      <p data-slot="group-share-lede" className="m-0 text-body leading-body text-fg1">
        {lede}
      </p>
      {facts}
      <div className="flex flex-col gap-(--space-2_5)">
        {action}
        <p className="m-0 text-assist leading-body text-fg2">{note}</p>
      </div>
    </section>
  );
}

function ShareFacts({
  groups,
  replyTo,
  change = false,
}: {
  groups: readonly string[];
  replyTo: string | null;
  change?: boolean;
}) {
  return (
    <dl className="m-0 flex flex-col border-0 border-t border-solid border-line">
      <ShareFact label={groups.length > 1 ? 'Groups' : 'Group'}>
        <span className="text-body text-fg">{groups.join(', ')}</span>
      </ShareFact>
      <ShareFact label="Replies go to">
        <span className="ph-no-capture min-w-0 grow wrap-anywhere font-(family-name:--family-mono) text-assist text-fg">
          {replyTo ?? 'The address you sign in with'}
        </span>
        {change && (
          <Link
            to="/settings/$section"
            params={{ section: 'reporting' }}
            data-attr="group-share-change-reply"
            className="text-assist text-acc underline"
          >
            Change
          </Link>
        )}
      </ShareFact>
    </dl>
  );
}

function ShareFact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-(--space-3) border-0 border-b border-solid border-line py-(--space-2_5)">
      <dt className="w-24 shrink-0 text-assist text-fg3">{label}</dt>
      <dd className="m-0 flex min-w-0 grow items-baseline gap-(--space-3)">{children}</dd>
    </div>
  );
}

/** A refusal's words for the toast: the server's own when it sent some. */
function refusalOf(error: unknown, fallback: string): string {
  return error instanceof ConvexError ? String(error.data) : fallback;
}

/** The clock, ticking each second while a share waits (the lede counts down). */
function useTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

/** **The author's share block** on their own report: reads the post's share, shares and cancels. */
export function GroupShare({ postId }: { postId: string }) {
  const id = postId as Id<'posts'>;
  const day = useShareDay();
  const state = useQuery(api.groupShares.forPost, { postId: id, day });
  const share = useMutation(api.groupShares.share);
  const cancel = useMutation(api.groupShares.cancel);
  const [busy, setBusy] = useState(false);
  const now = useTick(state?.share?.status === 'waiting');
  if (state == null) return null;

  const run = async (write: () => Promise<unknown>, fallback: string) => {
    setBusy(true);
    try {
      await write();
    } catch (error) {
      toast({ title: refusalOf(error, fallback), tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <GroupShareView
      state={state}
      now={now}
      busy={busy}
      onShare={() => void run(() => share({ postId: id }), 'Couldn’t share that post. Try again.')}
      onCancel={() =>
        void run(() => cancel({ postId: id }), 'Couldn’t cancel the share. Try again.')
      }
    />
  );
}
