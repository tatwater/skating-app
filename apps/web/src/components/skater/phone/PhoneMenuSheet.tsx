import { useRef } from 'react';

import { useChromeStore } from '@/stores/chromeStore';

import { useAccountMenu } from '../AvatarMenu';
import { FeedbackDialog } from '../feedback/FeedbackDialog';
import { SignOutDialog } from '../settings/SignOutGuard';
import { PhoneMenuSheetView } from './PhoneMenuSheetView';

/**
 * The account sheet, wired (board 9.5): the phone skin of `useAccountMenu` — the same person,
 * role, theme, draft-guarded Sign out and Send feedback as the desktop menu. The one difference is
 * the sheet's: it closes before the page changes, so it never slides out over the next one — and
 * Send feedback's dialog waits for it to be gone, so the screen holds one overlay at a time and the
 * sheet's focus return never lands after the dialog has taken focus.
 */
export function PhoneMenuSheet({ container }: { container?: HTMLElement | null } = {}) {
  const account = useAccountMenu();
  const scoped = container !== undefined ? { container } : {};
  const closeSheet = () => useChromeStore.getState().setOverlay(null);
  /** Send feedback was pressed: open the dialog once the sheet has finished closing. */
  const feedbackNext = useRef(false);
  return (
    <>
      <PhoneMenuSheetView
        {...account.menu}
        onNavigate={(href) => {
          closeSheet();
          account.navigate(href);
        }}
        onSignOut={() => {
          closeSheet();
          account.requestSignOut();
        }}
        onFeedback={() => {
          feedbackNext.current = true;
          closeSheet();
        }}
        onOpenChangeComplete={(open) => {
          if (open || !feedbackNext.current) return;
          feedbackNext.current = false;
          account.requestFeedback();
        }}
        {...scoped}
      />
      <SignOutDialog {...account.signOutDialog} {...scoped} />
      <FeedbackDialog {...account.feedbackDialog} {...scoped} />
    </>
  );
}
