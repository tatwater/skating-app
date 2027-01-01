import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBan, faPen, faRotateLeft } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { canActNow, DELETION_GRACE_MS, isLeaving, normalizeUsername } from '@skating/core';
import type { HistoryState } from '@tanstack/react-router';
import { useMutation, useQueries, useQuery } from 'convex/react';
import { useMemo, useState } from 'react';
import { useUnits } from '@/lib/units';

import { useRole } from '@/lib/useRole';
import { toastServerRefusal } from '../../../lib/limitToast';
import { useSignedInArgs, useSignedInQueries } from '../../../lib/signedInArgs';
import { Button } from '../../kit/button';
import { toast } from '../../kit/toast';
import { PostPhotoHost } from '../cards/PostPhotos';
import { FlagDialog, flagPhoto } from '../panels/FlagDialog';
import { answerOf, useSpareRead } from '../panels/useSpareRead';
import { ProfileModeratorTools } from './ModeratorTools';
import { BlockDialog, type DialogState } from './ProfileDialogs';
import { type ProfileModel, ProfileView } from './ProfileView';
import { type BountyDetail, bountyCards, profileSubLine, trustMark } from './profileModel';
import { YourBounties } from './YourBounties';

/** How many of your bounties the profile resolves — the open ones and the recent past. */
const BOUNTIES_SHOWN = 8;

function longDay(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

/**
 * A skater's page, wired (row 6): `profiles.getPublicProfile` decides what's visible (a block in
 * either direction, a ghost, a private profile), your own adds your bounties, and a moderator's
 * view adds the levers. Block is a dialog in component state; flag is the one everything else has.
 */
export function ProfilePage({
  username,
  onNavigate,
}: {
  username: string;
  onNavigate: (href: string, state?: HistoryState) => void;
}) {
  const profile = useQuery(api.profiles.getPublicProfile, useSignedInArgs({ username }));
  const me = useQuery(api.profiles.current, {});
  const { isModerator } = useRole();
  const isSelf = profile?.isSelf === true;
  const leaving = isSelf && isLeaving(me);

  const mine = useQuery(api.bounties.myBounties, isSelf && !leaving ? {} : 'skip');
  const shown = (mine ?? []).slice(0, BOUNTIES_SHOWN);
  // **The queries object must be stable.** `useQueries` memoizes its subscription on the identity
  // of what it is handed, so a fresh object every render re-subscribes, sets state, and renders
  // again — React stops it at "Too many re-renders" and the page becomes the crash screen. It only
  // bit on a profile that *has* bounties: with none, the object is empty and the observer finds
  // nothing to change. That is your own page, which is why `/u/<someone else>` looked fine.
  const shownKey = shown.map((b) => b._id).join(',');
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the ids' content, not identity.
  const detailQueries = useMemo(
    () =>
      Object.fromEntries(
        shown.map((b) => [b._id, { query: api.bounties.getDetail, args: { bountyId: b._id } }]),
      ),
    [shownKey],
  );
  const details = useQueries(useSignedInQueries(detailQueries));
  const cancelBounty = useMutation(api.bounties.cancel);
  const block = useMutation(api.blocks.block);
  const unblock = useMutation(api.blocks.unblock);
  // The reader's own blocks and nobody else's: somebody who was blocked by this person finds them not
  // available, as they'd find a page that isn't there.
  // Somebody suspended isn't asked about: the server has no list of theirs to give.
  const asksBlocks = profile === null && me != null && canActNow(me, Date.now());
  const blocksRead = useSpareRead(api.blocks.myBlocks, useSignedInArgs(asksBlocks ? {} : 'skip'));
  const myBlocks = answerOf(blocksRead);

  const [blocking, setBlocking] = useState(false);
  const [blockState, setBlockState] = useState<DialogState>('idle');
  const [unblocking, setUnblocking] = useState(false);
  const [canceling, setCanceling] = useState<string | null>(null);
  const now = Date.now();

  let model: ProfileModel;
  if (profile === undefined) model = { kind: 'loading' };
  else if (profile === null) {
    const handle = normalizeUsername(username);
    // Somebody on their way out isn't here for anyone, the people who blocked them included.
    const theirs = myBlocks?.find((b) => b.username === handle && !b.leaving);
    // A list that can't be read leaves the page as it is for anybody else: not available.
    if (me === undefined || (asksBlocks && blocksRead === undefined)) model = { kind: 'loading' };
    else if (theirs === undefined) model = { kind: 'unavailable' };
    else {
      model = {
        kind: 'blocked',
        name: theirs.displayName,
        unblocking,
        onUnblock: () => {
          setUnblocking(true);
          unblock({ targetUserId: theirs.userId as Id<'profiles'> })
            .catch((error: unknown) => {
              if (toastServerRefusal(error)) return;
              toast({
                title: 'They’re still blocked. Check your connection and try again.',
                tone: 'bad',
              });
            })
            .finally(() => setUnblocking(false));
        },
      };
    }
  } else if (leaving) {
    model = {
      kind: 'leaving',
      deletesOn: me?.deletionRequestedAt
        ? longDay(me.deletionRequestedAt + DELETION_GRACE_MS)
        : 'the date in Settings',
    };
  } else {
    const head = {
      name: profile.displayName,
      username: profile.username,
      ...(profile.profileImageUrl ? { imageUrl: profile.profileImageUrl } : {}),
      trust: trustMark(
        profile.trustClass,
        !profile.private && isModerator ? profile.reputationPoints : undefined,
      ),
      sub: profileSubLine({
        username: profile.username,
        town: profile.private ? undefined : profile.homeTownLabel,
        isSelf,
        isPublic: isSelf ? me?.profileVisibility === 'public' : undefined,
      }),
      ...(!profile.private && profile.bio ? { bio: profile.bio } : {}),
    };
    model = profile.private
      ? { kind: 'private', head }
      : {
          kind: 'full',
          head,
          reportCount: profile.reportCount,
          commentCount: profile.commentCount,
          lakeCount: profile.lakeCount,
          ...(profile.lakeCountCapped ? { lakeCountCapped: true } : {}),
          badges: profile.badges,
          posts: profile.posts,
        };
  }

  const resolved = shown
    .map((b): BountyDetail | null => {
      const d = details[b._id] as
        | Omit<BountyDetail, 'fulfilledAt' | 'fulfilledBy'>
        | null
        | undefined;
      return d
        ? {
            ...d,
            ...(b.fulfilledAt ? { fulfilledAt: b.fulfilledAt } : {}),
            ...(b.fulfilledBy ? { fulfilledBy: b.fulfilledBy } : {}),
          }
        : null;
    })
    .filter((d): d is BountyDetail => d !== null);
  const cards = bountyCards(resolved, now, undefined, useUnits());

  const actions =
    profile == null ? undefined : leaving ? (
      <Button onClick={() => onNavigate('/settings/data')} data-attr="profile-cancel-deletion">
        <FontAwesomeIcon icon={faRotateLeft} aria-hidden="true" />
        Cancel deletion
      </Button>
    ) : isSelf ? (
      <Button onClick={() => onNavigate('/settings/profile')} data-attr="profile-edit">
        <FontAwesomeIcon icon={faPen} aria-hidden="true" />
        Edit profile
      </Button>
    ) : (
      <>
        <Button size="sm" onClick={() => setBlocking(true)} data-attr="profile-block">
          <FontAwesomeIcon icon={faBan} aria-hidden="true" />
          Block
        </Button>
        {/* One a person: an answer that comes back on somebody else's page says nothing of theirs. */}
        <FlagDialog key={profile.userId} target="user" targetId={profile.userId} />
      </>
    );

  return (
    <PostPhotoHost flag={flagPhoto}>
      <ProfileView
        model={model}
        now={now}
        onNavigate={onNavigate}
        actions={actions}
        modTools={
          profile && !profile.private ? (
            <ProfileModeratorTools userId={profile.userId} isSelf={isSelf} />
          ) : undefined
        }
        bounties={
          isSelf && !leaving ? (
            <YourBounties
              open={cards.open}
              past={cards.past}
              canceling={canceling}
              onReview={(id) => onNavigate(`/bounty/${id}`)}
              onCancel={(id) => {
                setCanceling(id);
                cancelBounty({ bountyId: id as Id<'bounties'> })
                  .catch((error: unknown) => {
                    if (toastServerRefusal(error)) return;
                    toast({
                      title: 'Your bounty wasn’t canceled. Check your connection and try again.',
                      tone: 'bad',
                    });
                  })
                  .finally(() => setCanceling(null));
              }}
            />
          ) : undefined
        }
      />
      {profile && !isSelf && (
        <BlockDialog
          name={profile.displayName}
          open={blocking}
          state={blockState}
          onOpenChange={(open) => {
            setBlocking(open);
            if (!open) setBlockState('idle');
          }}
          onConfirm={() => {
            setBlockState('busy');
            block({ targetUserId: profile.userId as Id<'profiles'> }).then(
              () => {
                setBlockState('idle');
                setBlocking(false);
              },
              (error: unknown) => setBlockState(toastServerRefusal(error) ? 'idle' : 'failed'),
            );
          }}
        />
      )}
    </PostPhotoHost>
  );
}
