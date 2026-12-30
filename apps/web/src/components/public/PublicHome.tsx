import { Fragment } from 'react';

import { type Navigate, PublicLink } from './PublicLink';
import { HOME } from './publicWords';
import s from './stage/stage.module.css';

/**
 * **The home page a signed-out visitor sees at `/`** (B07 §7.1, D537): what Gli is for, the way in,
 * and a word about the ice. Signed in, `/` is the map and this never draws.
 *
 * Words only, props only: the stage around it (`stage/SignedOutStage`) draws the land, the header
 * with *Sign in*, and the footer. Nothing on it may say or imply that ice is safe (D3).
 */
export function PublicHome({ onNavigate }: { onNavigate?: Navigate }) {
  return (
    <div data-slot="public-home" className={s.hero}>
      <h1 className={s.headline}>
        {HOME.title.split(' ').map((word, i) => (
          <Fragment key={word}>
            {i > 0 && ' '}
            <span>{word}</span>
          </Fragment>
        ))}
      </h1>
      <p className={s.lede}>{HOME.lede}</p>
      <div className={s.brackets}>
        <PublicLink href="/sign-up" onNavigate={onNavigate} className={s.join}>
          {HOME.signUp}
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
            <path d="M2 12H22M14 4L22 12L14 20" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </PublicLink>
        {/* After the link, so the link's own hover and focus can push them outward. */}
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        <i aria-hidden="true" />
      </div>
      <p className={s.caution}>
        <span>{HOME.volunteer}</span> <span>{HOME.caution}</span>
      </p>
    </div>
  );
}
