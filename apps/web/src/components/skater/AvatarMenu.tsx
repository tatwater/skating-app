import { api } from '@skating/convex/api';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useQuery } from 'convex/react';

import { useRole } from '@/lib/useRole';

import { useThemeChoice } from '../useThemeChoice';
import { AvatarMenuView } from './AvatarMenuView';
import { useChromeOverlay, useDraftHref } from './chrome';
import { useFeedbackHost } from './feedback/FeedbackHost';
import { SignOutDialog } from './settings/SignOutGuard';
import { useGuardedSignOut } from './settings/useGuardedSignOut';
import { useOpenReportSheet } from './sheet/newReportHere';

/**
 * Everything the account menu does, whichever skin draws it — the desktop avatar menu (board 3.24)
 * or the phone's sheet (board 9.5): the person, the role, the theme, the avatar overlay, and Sign
 * out through the draft guard (board 7.15), whose "Open the draft" reopens the sheet over this page, or
 * over Explore from a page with no sheet; and Send feedback, which asks the shell's `FeedbackHost` to open its one dialog (held above both
 * skins, so a draft outlives a layout switch). Spread `menu` on the view (its `triggerRef` tells the
 * host where focus returns) and `signOutDialog` on `SignOutDialog`.
 */
export function useAccountMenu() {
  const router = useRouter();
  const location = useRouterState({ select: (s) => s.location });
  const profile = useQuery(api.profiles.current, {});
  const { isModerator } = useRole();
  const { theme, onThemeChange } = useThemeChoice();
  const guard = useGuardedSignOut();
  const feedback = useFeedbackHost();
  const { open, onOpenChange } = useChromeOverlay('avatar');
  const openSheet = useOpenReportSheet();
  const draftHref = useDraftHref();
  return {
    menu: {
      open,
      onOpenChange,
      person: {
        name: profile?.displayName ?? '',
        username: profile?.username ?? '',
        ...(profile?.profileImageUrl ? { imageUrl: profile.profileImageUrl } : {}),
      },
      isModerator,
      theme,
      onThemeChange,
      triggerRef: feedback.opener,
    },
    navigate: (href: string) => router.history.push(href),
    requestSignOut: guard.request,
    requestFeedback: feedback.request,
    signOutDialog: {
      ...guard.dialog,
      onOpenDraft: (draft: { post: string }) => {
        guard.dialog.onOpenChange(false);
        openSheet(draftHref(location.pathname, location.searchStr, draft.post));
      },
    },
  };
}

/** The avatar's menu, wired (board 3.24): the desktop skin of `useAccountMenu`. */
export function AvatarMenu({ container }: { container?: HTMLElement | null } = {}) {
  const account = useAccountMenu();
  const scoped = container !== undefined ? { container } : {};
  return (
    <>
      <AvatarMenuView
        {...account.menu}
        onNavigate={account.navigate}
        onSignOut={account.requestSignOut}
        onFeedback={account.requestFeedback}
        {...scoped}
      />
      <SignOutDialog {...account.signOutDialog} {...scoped} />
    </>
  );
}
