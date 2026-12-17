import { cn } from '@/lib/utils';

import { buttonVariants } from '../kit/button';
import { type Navigate, PROSE, PublicFrame, PublicLink } from './PublicFrame';
import { HOME } from './publicWords';

/**
 * **The home page a signed-out visitor sees at `/`** (B07 §7.1): what Gli is in a few sentences,
 * the way in, and the footer's links to the terms, the privacy notice and support. Signed in, `/` is
 * the map and this never draws.
 *
 * A placeholder of our own until the design thread's page replaces it: one component, props only,
 * no data and no logic, so swapping it is replacing this file. It says what skaters share and asks
 * people to check the ice themselves; nothing on it may say or imply that ice is safe (D3).
 */
export function PublicHome({ onNavigate }: { onNavigate?: Navigate }) {
  return (
    <PublicFrame signedIn={false} onNavigate={onNavigate}>
      <section
        data-slot="public-home"
        className="flex flex-col gap-(--space-5) @min-[48rem]/public:pt-(--space-8)"
      >
        <h1 className="m-0 text-balance font-semibold text-[2.25rem] text-fg uppercase leading-[1.05] tracking-disp @min-[48rem]/public:text-[3rem]">
          {HOME.title}
        </h1>
        <p className="m-0 text-pretty text-[1.1875rem] text-fg1 leading-body">{HOME.lede}</p>
        <div
          data-slot="public-home-caution"
          className="flex flex-col gap-(--space-2) border-0 border-warn border-l-[3px] border-solid py-(--space-1) pl-(--space-4)"
        >
          {HOME.caution.map((line) => (
            <p key={line} className={PROSE}>
              {line}
            </p>
          ))}
        </div>
        <p className={cn(PROSE, 'text-fg2')}>{HOME.volunteer}</p>
        <div className="mt-(--space-3) flex flex-wrap gap-(--space-2)">
          <PublicLink
            href="/sign-up"
            onNavigate={onNavigate}
            className={buttonVariants({ variant: 'primary' })}
          >
            {HOME.signUp}
          </PublicLink>
          <PublicLink href="/sign-in" onNavigate={onNavigate} className={buttonVariants()}>
            {HOME.signIn}
          </PublicLink>
        </div>
      </section>
    </PublicFrame>
  );
}
