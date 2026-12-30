import { Popover, PopoverContent, PopoverTrigger } from '../../kit/popover';
import { CREDITS } from '../publicWords';
import s from './stage.module.css';

/**
 * **Map credits**: whose maps the picture was drawn from, in the app's glass over the button that
 * opened it. The kit's popover underneath, so it takes focus, Esc and a press outside close it, and
 * on a phone Back does too; only its plate is the stage's.
 */
export function MapCredits() {
  return (
    <Popover>
      <PopoverTrigger className={s.creditsTrigger}>
        {CREDITS.title}
        <svg aria-hidden="true" viewBox="0 0 512 512" fill="currentColor">
          <path d="M256 32a224 224 0 1 1 0 448 224 224 0 1 1 0-448zm0 480a256 256 0 1 0 0-512 256 256 0 1 0 0 512zM208 352l-16 0 0 32 128 0 0-32-48 0 0-128-80 0 0 32 48 0 0 96-32 0zm72-168l0-48-48 0 0 48 48 0z" />
        </svg>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={0}
        aria-label={CREDITS.title}
        closeLabel={CREDITS.close}
        className={s.credits}
      >
        <div aria-hidden="true" className={s.glass} />
        <div aria-hidden="true" className={s.rim} />
        <div className={s.creditsBody}>
          <h2 className={s.creditsTitle}>{CREDITS.title}</h2>
          <dl className={s.sources}>
            <dt>{CREDITS.hills.label}</dt>
            <dd>{CREDITS.hills.source}</dd>
            <dt>{CREDITS.depths.label}</dt>
            <dd>{CREDITS.depths.source}</dd>
            <dt>{CREDITS.shores.label}</dt>
            <dd>
              <a href={CREDITS.shoresHref} target="_blank" rel="noreferrer">
                {CREDITS.shores.source}
                <span className="sr-only"> {CREDITS.newTab}</span>
              </a>
            </dd>
          </dl>
        </div>
      </PopoverContent>
    </Popover>
  );
}
