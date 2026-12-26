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
import type { Ref } from 'react';

import { ACCOUNT_WORDS, profileHref } from '@/lib/account';
import { cn } from '@/lib/utils';

import { Avatar } from '../kit/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../kit/dropdown-menu';
import { ThemePicker } from '../kit/theme-picker';
import { navLinkProps } from './chrome';

/**
 * The avatar's menu (board 3.24), props only: who you are, then everything that isn't a
 * destination of its own — your profile, Settings, About, Send feedback (a dialog, not a page) —
 * Moderation for moderators (the console, in a **new tab**: the standing rule), the theme, and Sign
 * out.
 *
 * The theme row is a kit ToggleGroup inside the menu: ↓ reaches the menu's rows, Tab reaches the
 * segments, ←→ move between them.
 */
export interface AvatarMenuPerson {
  name: string;
  username: string;
  imageUrl?: string;
}

export interface AvatarMenuViewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  person: AvatarMenuPerson;
  /** Holds a moderator or admin role: the Moderation row. */
  isModerator: boolean;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  onNavigate: (href: string) => void;
  onSignOut: () => void;
  /** Opens the Feedback dialog (the menu closes itself). */
  onFeedback: () => void;
  /** The avatar trigger, for whoever returns focus to it (the Feedback dialog's host). */
  triggerRef?: Ref<HTMLButtonElement>;
  container?: HTMLElement | null;
}

export const MODERATION_HREF = '/admin';

const ICON = 'h-[1em]';

export function AvatarMenuView({
  open,
  onOpenChange,
  person,
  isModerator,
  theme,
  onThemeChange,
  onNavigate,
  onSignOut,
  onFeedback,
  triggerRef,
  container,
}: AvatarMenuViewProps) {
  // Enter on a row and a plain press both arrive as a click; a modified press opens a tab.
  const go = (href: string) => navLinkProps(href, onNavigate);
  const profile = profileHref(person.username);
  return (
    <DropdownMenu open={open} onOpenChange={(next) => onOpenChange(next)} modal={false}>
      <DropdownMenuTrigger
        {...(triggerRef !== undefined ? { ref: triggerRef } : {})}
        data-attr="avatar"
        aria-label={ACCOUNT_WORDS.account}
        // Initials are a person's: never autocaptured (D240).
        className={cn(
          'ph-no-capture ml-(--space-1_5) inline-flex shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0 outline-none',
          'focus-visible:shadow-focus',
        )}
      >
        <Avatar
          name={person.name}
          {...(person.imageUrl ? { src: person.imageUrl } : {})}
          size="lg"
          tone="viewer"
          aria-hidden="true"
          className={cn(open && 'border-fg')}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        container={container}
        align="end"
        sideOffset={8}
        // A window too short for the menu (a phone on its side) takes it wider and tighter; past that
        // it scrolls, and what's reached by key clears the pinned foot.
        className="ph-no-capture w-[15.5rem] text-row [@media(max-height:30rem)]:w-[19rem] [@media(max-height:30rem)]:scroll-pb-[3rem]"
      >
        <div
          data-slot="avatar-menu-who"
          className="col-span-full mb-(--space-1_5) flex items-center gap-(--space-3) border-0 border-b border-solid border-line px-(--space-4) pt-(--space-3) pb-(--space-3_5) [@media(max-height:30rem)]:mb-0 [@media(max-height:30rem)]:py-(--space-1)"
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
            <span className="truncate font-(family-name:--family-mono) text-mono-sm leading-(--lead-snug) font-regular text-fg2">
              @{person.username}
            </span>
          </span>
        </div>
        <DropdownMenuItem
          icon={<FontAwesomeIcon icon={faUser} className={ICON} />}
          render={<a {...go(profile)} />}
        >
          {ACCOUNT_WORDS.profile}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<FontAwesomeIcon icon={faGear} className={ICON} />}
          render={<a {...go('/settings')} />}
        >
          Settings
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<FontAwesomeIcon icon={faCircleInfo} className={ICON} />}
          render={<a {...go('/about')} />}
        >
          About Gli
        </DropdownMenuItem>
        <DropdownMenuItem
          data-attr="avatar-menu-feedback"
          icon={<FontAwesomeIcon icon={faMessageLines} className={ICON} />}
          onClick={onFeedback}
        >
          {ACCOUNT_WORDS.feedback}
        </DropdownMenuItem>
        {isModerator && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              label="Moderation"
              icon={<FontAwesomeIcon icon={faShieldHalved} className={ICON} />}
              render={<a href={MODERATION_HREF} target="_blank" rel="noopener" />}
            >
              <span className="flex items-center justify-between gap-(--space-3)">
                Moderation
                <FontAwesomeIcon
                  icon={faArrowUpRightFromSquare}
                  aria-hidden="true"
                  className="h-[0.8em] text-fg3"
                />
                <span className="sr-only">{ACCOUNT_WORDS.newTab}</span>
              </span>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        {/* On the short window the choices sit beside their label: under it, the foot hid them and the
            row read as empty. */}
        <DropdownMenuGroup className="[@media(max-height:30rem)]:flex [@media(max-height:30rem)]:items-center [@media(max-height:30rem)]:pr-(--space-4)">
          <DropdownMenuLabel className="[@media(max-height:30rem)]:py-0">
            {ACCOUNT_WORDS.theme}
          </DropdownMenuLabel>
          <div className="col-span-full px-(--space-4) pt-(--space-1_5) pb-(--space-2_5) [@media(max-height:30rem)]:min-w-0 [@media(max-height:30rem)]:flex-1 [@media(max-height:30rem)]:p-0">
            <ThemePicker value={theme} onValueChange={onThemeChange} />
          </div>
        </DropdownMenuGroup>
        {/* Where the short window still has to scroll, Sign out stays in sight at the foot. */}
        <div
          data-slot="avatar-menu-foot"
          className="col-span-full grid grid-cols-subgrid [@media(max-height:30rem)]:sticky [@media(max-height:30rem)]:z-1 [@media(max-height:30rem)]:-bottom-(--space-1) [@media(max-height:30rem)]:bg-panel"
        >
          <DropdownMenuSeparator />
          <DropdownMenuItem
            icon={<FontAwesomeIcon icon={faArrowRightFromBracket} className={ICON} />}
            onClick={onSignOut}
          >
            {ACCOUNT_WORDS.signOut}
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
