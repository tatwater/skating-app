import { type ReactNode, useEffect, useState } from 'react';

import { type Leaving, loadAgain, page } from '@/lib/startAfresh';
import { useBrowserOnline } from '@/lib/useConnection';

import { Splash } from '../Splash';
import { FirstLoadHold } from './OfflineBoundary';
import { RegionBackdrop } from './RegionBackdrop';
import { BACKDROP_FILL, LeavingView } from './SystemScreens';

/** How long the page has to go by itself, and how long Clerk has to sign somebody out, before a word. */
export const GONE_BY_MS = 5_000;
export const SIGNED_OUT_BY_MS = 10_000;

// With no way to the site a load would only leave the browser's own error here.
const reloadIfThere = () => void page.answers().then((there) => there && loadAgain());

/**
 * In place of the whole app once whoever was signed in leaves (`lib/startAfresh`): `children`, the page's
 * own hold, for the moment before it loads again, and what's so if it doesn't. No Convex in it: its
 * connection is closed by now.
 */
export function LeavingPage({ why, children }: { why: Leaving; children: ReactNode }) {
  const online = useBrowserOnline();
  const [late, setLate] = useState<Leaving | null>(null);
  useEffect(() => {
    const wait = why === 'signingOut' ? SIGNED_OUT_BY_MS : GONE_BY_MS;
    const timer = window.setTimeout(() => setLate(why), wait);
    return () => window.clearTimeout(timer);
  }, [why]);
  const pressed = why === 'signedOut';
  const waitsForNetwork = (why === 'left' || pressed) && !online;
  if (why !== 'notSignedOut' && !waitsForNetwork && late !== why) return children;
  return (
    <LeavingView
      // Nothing that would have to be fetched.
      backdrop={online ? <RegionBackdrop className={BACKDROP_FILL} /> : null}
      why={waitsForNetwork ? (pressed ? 'signedOutOffline' : 'offline') : why}
      onReload={reloadIfThere}
    />
  );
}

/**
 * *Sign out* was pressed on the page before, and Clerk hasn't said whether it worked. It may never: a
 * network can let everything through but Clerk.
 */
export function SignOutUnsure() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), SIGNED_OUT_BY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <FirstLoadHold>
      {late ? (
        <LeavingView
          backdrop={<RegionBackdrop className={BACKDROP_FILL} />}
          why="unsure"
          onReload={reloadIfThere}
        />
      ) : (
        <Splash />
      )}
    </FirstLoadHold>
  );
}
