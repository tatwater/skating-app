import logoWhite from '@/assets/gli-white-duotone.svg';

import { type Navigate, PublicLink } from '../PublicFrame';
import { FOOTER, HOME, STAGE } from '../publicWords';
import { MapCredits } from './MapCredits';
import s from './stage.module.css';
import type { StageState } from './stageState';

/**
 * The stage's header: the logo, home, and one way on. A visitor is offered *Sign in*, someone signed
 * in the map; the form is the way in itself, so it has neither, and nor does a page drawn before we
 * know who is asking.
 */
export function StageHeader({
  state,
  signedIn,
  onNavigate,
}: {
  state: StageState;
  signedIn: boolean | undefined;
  onNavigate?: Navigate;
}) {
  return (
    <header className={s.header}>
      <PublicLink href="/" onNavigate={onNavigate} className={s.logo} label={STAGE.home}>
        <img src={logoWhite} alt="" draggable={false} width={303} height={118} />
      </PublicLink>
      {state !== 'auth' && signedIn !== undefined && (
        <PublicLink href={signedIn ? '/' : '/sign-in'} onNavigate={onNavigate} className={s.wayIn}>
          {signedIn ? FOOTER.openMap : HOME.signIn}
        </PublicLink>
      )}
    </header>
  );
}

const LINKS = {
  '/privacy': STAGE.privacy,
  '/terms': STAGE.terms,
  '/support': STAGE.support,
  '/about': STAGE.about,
} as const;

/**
 * The links every page of the stage carries, and the map credits. Drawn twice, once at the foot of
 * the window and once at the end of a phone's reading page, where the first has left with the land;
 * CSS shows one or the other.
 */
export function StageLinks({ path, onNavigate }: { path: string; onNavigate?: Navigate }) {
  const link = (href: keyof typeof LINKS) => (
    <PublicLink href={href} onNavigate={onNavigate} className={s.footLink} current={path === href}>
      {LINKS[href]}
    </PublicLink>
  );
  return (
    <nav aria-label={FOOTER.navLabel} className={s.footLinks}>
      <div>
        {/* The year can turn between the server's render and the browser's. */}
        <span className={s.copyright} suppressHydrationWarning>
          {STAGE.owner(new Date().getFullYear())}
        </span>
        {link('/privacy')}
        {link('/terms')}
        {link('/support')}
      </div>
      <div>
        {link('/about')}
        <MapCredits />
      </div>
    </nav>
  );
}
