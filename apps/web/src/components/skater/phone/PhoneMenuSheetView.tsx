import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowRightFromBracket,
  faArrowUpRightFromSquare,
  faCircleInfo,
  faGear,
  faMessageLines,
  faShieldHalved,
  faUser,
} from '@fortawesome/sharp-light-svg-icons';
import type { ThemePreference } from '@skating/design';
import type { ReactNode, Ref } from 'react';

import { ACCOUNT_WORDS, profileHref } from '@/lib/account';
import { cn } from '@/lib/utils';

import { Avatar } from '../../kit/avatar';
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from '../../kit/drawer';
import { ThemePicker } from '../../kit/theme-picker';
import { type AvatarMenuPerson, MODERATION_HREF } from '../AvatarMenuView';
import { navLinkProps } from '../chrome';

/**
 * The account sheet (board 9.5): the avatar menu as a bottom sheet on a phone. The same rows as the
 * desktop menu — who you are, your profile, Settings, About, Send feedback, Moderation for moderators
 * (the console, in a **new tab**), the theme as the three-way picker, and Sign out — at a thumb's height
 * (48 px rows). A modal kit Drawer over a scrim: a swipe down, a press on the scrim, or Esc closes
 * it, and focus returns to the avatar. Props only.
 */
export interface PhoneMenuSheetViewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  person: AvatarMenuPerson;
  isModerator: boolean;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  onNavigate: (href: string) => void;
  onSignOut: () => void;
  /** Send feedback: the wired sheet closes, then opens the dialog once the sheet is gone. */
  onFeedback: () => void;
  /** Runs when the sheet's open or close has finished moving. */
  onOpenChangeComplete?: (open: boolean) => void;
  /** The avatar trigger, for whoever returns focus to it (the Feedback dialog's host). */
  triggerRef?: Ref<HTMLButtonElement>;
  /** Scope the sheet to a container (stories). */
  container?: HTMLElement | null;
}

const ROW = cn(
  'flex h-12 w-full cursor-pointer items-center gap-(--space-3) border-0 bg-transparent px-(--space-4)',
  'rounded-control text-left text-body text-fg1 no-underline outline-none',
  'transition-colors duration-(--duration-instant) ease-standard hover:bg-raise focus-visible:bg-raise focus-visible:shadow-focus',
);
const ICON = 'h-3.5 w-3.5 shrink-0 text-fg2';
const RULE = 'my-(--space-1_5) border-0 border-t border-solid border-line';

export function PhoneMenuSheetView({
  open,
  onOpenChange,
  person,
  isModerator,
  theme,
  onThemeChange,
  onNavigate,
  onSignOut,
  onFeedback,
  onOpenChangeComplete,
  triggerRef,
  container,
}: PhoneMenuSheetViewProps) {
  const go = (href: string) => navLinkProps(href, onNavigate);
  const profile = profileHref(person.username);
  const row = (href: string, icon: typeof faUser, label: ReactNode, attr: string) => (
    <a {...go(href)} data-attr={attr} className={ROW}>
      <FontAwesomeIcon icon={icon} aria-hidden="true" className={ICON} />
      {label}
    </a>
  );
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => onOpenChange(next)}
      {...(onOpenChangeComplete !== undefined ? { onOpenChangeComplete } : {})}
    >
      <DrawerTrigger
        {...(triggerRef !== undefined ? { ref: triggerRef } : {})}
        data-attr="avatar"
        aria-label={ACCOUNT_WORDS.account}
        // Initials are a person's: never autocaptured (D240).
        // The disc is 28 px; the press around it is a thumb's, and stays one when the text is doubled.
        // Over the bell's own reach, which would take its near edge.
        className={cn(
          'ph-no-capture relative z-1 inline-flex size-[min(2.75rem,14vw)] shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 outline-none',
          'focus-visible:shadow-focus',
        )}
      >
        <Avatar
          name={person.name}
          {...(person.imageUrl ? { src: person.imageUrl } : {})}
          tone="viewer"
          aria-hidden="true"
          className={cn(open && 'border-fg')}
        />
      </DrawerTrigger>
      <DrawerContent
        container={container}
        data-slot="phone-menu-sheet"
        className="ph-no-capture bg-panel pb-(--space-6)"
      >
        <DrawerTitle className="sr-only">{ACCOUNT_WORDS.account}</DrawerTitle>
        <div
          data-slot="phone-menu-who"
          className="mb-(--space-1_5) flex items-center gap-(--space-3) border-0 border-b border-solid border-line px-(--space-4) pt-(--space-1) pb-(--space-3_5)"
        >
          <Avatar
            name={person.name}
            {...(person.imageUrl ? { src: person.imageUrl } : {})}
            aria-hidden="true"
          />
          <span className="flex min-w-0 flex-col gap-(--space-0_5)">
            <span className="truncate text-row leading-(--lead-snug) font-medium text-fg">
              {person.name}
            </span>
            <span className="truncate font-(family-name:--family-mono) text-mono-sm leading-(--lead-snug) text-fg2">
              @{person.username}
            </span>
          </span>
        </div>
        <nav aria-label={ACCOUNT_WORDS.account} className="flex flex-col">
          {row(profile, faUser, ACCOUNT_WORDS.profile, 'phone-menu-profile')}
          {row('/settings', faGear, 'Settings', 'phone-menu-settings')}
          {row('/about', faCircleInfo, 'About Gli', 'phone-menu-about')}
          <button
            type="button"
            data-attr="phone-menu-feedback"
            onClick={onFeedback}
            className={ROW}
          >
            <FontAwesomeIcon icon={faMessageLines} aria-hidden="true" className={ICON} />
            {ACCOUNT_WORDS.feedback}
          </button>
          {isModerator && (
            <>
              <hr className={RULE} />
              <a
                href={MODERATION_HREF}
                target="_blank"
                rel="noopener"
                data-attr="phone-menu-moderation"
                className={ROW}
              >
                <FontAwesomeIcon icon={faShieldHalved} aria-hidden="true" className={ICON} />
                Moderation
                <FontAwesomeIcon
                  icon={faArrowUpRightFromSquare}
                  aria-hidden="true"
                  className="ml-auto h-3 text-fg3"
                />
                <span className="sr-only">{ACCOUNT_WORDS.newTab}</span>
              </a>
            </>
          )}
        </nav>
        <hr className={RULE} />
        <div data-slot="phone-menu-theme" className="flex flex-col">
          <span
            aria-hidden="true"
            className="px-(--space-4) pt-(--space-2_5) pb-(--space-2) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
          >
            {ACCOUNT_WORDS.theme}
          </span>
          <div className="px-(--space-4) pt-(--space-1) pb-(--space-3)">
            <ThemePicker
              value={theme}
              onValueChange={onThemeChange}
              className="[&_[data-slot=toggle-group-item]]:h-8.5"
            />
          </div>
        </div>
        <hr className={RULE} />
        <button type="button" data-attr="phone-menu-sign-out" onClick={onSignOut} className={ROW}>
          <FontAwesomeIcon icon={faArrowRightFromBracket} aria-hidden="true" className={ICON} />
          {ACCOUNT_WORDS.signOut}
        </button>
      </DrawerContent>
    </Drawer>
  );
}
