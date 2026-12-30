import { type Navigate, PublicLink } from './PublicFrame';
import { HOME } from './publicWords';
import s from './stage/stage.module.css';

/**
 * **The home page a signed-out visitor sees at `/`** (B07 §7.1, D518): what Gli is for, the way in,
 * and a word about the ice. Signed in, `/` is the map and this never draws.
 *
 * Words only, props only: the stage around it (`stage/SignedOutStage`) draws the land, the header
 * with *Sign in*, and the footer. Nothing on it may say or imply that ice is safe (D3).
 */
export function PublicHome({ onNavigate }: { onNavigate?: Navigate }) {
  return (
    <div data-slot="public-home" className={s.hero}>
      <h1 className={s.headline}>{HOME.title}</h1>
      <p className={s.lede}>{HOME.lede}</p>
      <div className={s.brackets}>
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        <PublicLink href="/sign-up" onNavigate={onNavigate} className={s.join}>
          {HOME.signUp}
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
            <path d="M2 12H22M14 4L22 12L14 20" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </PublicLink>
      </div>
      <p className={s.caution}>
        <span>{HOME.volunteer}</span> <span>{HOME.caution}</span>
      </p>
    </div>
  );
}
