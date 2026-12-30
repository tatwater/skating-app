import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { pageScrollName } from '@/lib/pageScroll';
import { cn } from '@/lib/utils';

import type { Navigate } from '../PublicLink';
import { BeforeSwap, useCameraMove } from './cameraMove';
import { useEntrance } from './entrance';
import { LakeMark } from './LakeMark';
import { useReadingPlace } from './readingPlace';
import { StageHeader, StageLinks } from './StageChrome';
import s from './stage.module.css';
import { useStageKeys } from './stageKeys';
import { TALL_LAND, WIDE_LAND_SIZES, WIDE_LAND_SRCSET, WIDE_STAGE } from './stageLand';
import { readingTitle, type StageState, stageStateAt } from './stageState';

/** A title longer than this is set a step smaller on a phone. */
const LONG_TITLE = 9;

/**
 * **The one stage every signed-out page stands on** (D537): the hills around Mascoma Lake, and a
 * camera that moves across them between the home page or the way in and a reading page. Mounted by
 * the gate around the routes' page and kept from one address to the next, so the picture never loads
 * twice and a move can start from wherever the last one had got to.
 *
 * It draws the frame: land, shades, the lake's name, the header and footer, the `main` landmark, and
 * a reading page's title. `children` is the page itself, in one of two places: where home's words
 * stand (`/`, `/sign-in`, `/sign-up`), or the reading column. CSS does the moving, off `data-state`
 * (`stage.module.css`); `cameraMove.ts` keeps the page that's leaving in view.
 *
 * With no `children` it's the ground alone: what a likely visitor sees while their session loads.
 */
export function SignedOutStage({
  path,
  signedIn,
  onNavigate,
  cover,
  children,
}: {
  /** The address being drawn; one of `stageState`'s. */
  path: string;
  /** Who is looking: `undefined` while the session loads. */
  signedIn: boolean | undefined;
  onNavigate?: Navigate;
  /** Drawn over all of it, when there's something to draw: the first load's offline screen. */
  cover?: ReactNode;
  children?: ReactNode;
}) {
  const state: StageState = stageStateAt(path) ?? 'home';
  const reading = state === 'reading';
  const title = readingTitle(path);
  const { parts, leave } = useCameraMove();
  const h1 = useRef<HTMLHeadingElement>(null);

  // What each side last held, for while it's sliding away.
  const [lastTitle, setLastTitle] = useState(title);
  if (title !== null && title !== lastTitle) setLastTitle(title);
  const [lastWords, setLastWords] = useState<StageState>(reading ? 'home' : state);
  if (!reading && state !== lastWords) setLastWords(state);
  const heading = title ?? lastTitle;

  // Words that arrive on a stage already up fade in; a page opened by its address is just there.
  const [first] = useState({ path, ground: children === undefined });
  const [fresh, setFresh] = useState(false);
  if (!fresh && (path !== first.path || (first.ground && children !== undefined))) setFresh(true);
  const land = useRef<HTMLImageElement>(null);
  const arriving = useEntrance(!reading, parts.stage, land);

  // A new page takes focus at its heading, unless something on it already has (a form's first field).
  const at = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per address; the refs are stable
  useEffect(() => {
    const before = at.current;
    at.current = path;
    if (before === null || before === path) return;
    const words = parts.words.current;
    if (!reading && words?.contains(document.activeElement)) return;
    const target = reading ? h1.current : words?.querySelector('h1');
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, [path]);

  const keys = useMemo(
    () => ({
      goHome: () => (onNavigate ? onNavigate('/') : window.location.assign('/')),
      scrollers: [parts.pageScroller, parts.scroller],
    }),
    [onNavigate, parts.pageScroller, parts.scroller],
  );
  useStageKeys({ reading, ...keys });
  useReadingPlace({ reading, path, ...parts });

  return (
    <BeforeSwap path={path} state={state} leave={leave}>
      <div
        ref={parts.stage}
        data-slot="signed-out-stage"
        data-surface="skater"
        data-mode="dark"
        data-state={state}
        data-fresh={fresh ? '' : undefined}
        data-entrance={arriving ? '' : undefined}
        className={cn(s.stage, 'dark')}
      >
        <div
          ref={parts.scroller}
          className={s.scroller}
          data-scroll-restoration-id={pageScrollName(path)}
        >
          <div className={s.flow}>
            <div className={s.backdrop}>
              <div className={s.land}>
                <picture>
                  <source media={WIDE_STAGE} srcSet={WIDE_LAND_SRCSET} sizes={WIDE_LAND_SIZES} />
                  <img ref={land} src={TALL_LAND} alt="" draggable={false} fetchPriority="high" />
                </picture>
                <div className={s.dusk} />
              </div>
              <div className={s.shadeTop} />
              <div className={s.shadeFoot} />
              <div className={s.hush} />
            </div>
            <div className={cn(s.backdrop, s.labels)} aria-hidden={reading || undefined}>
              <div className={s.mark}>
                <LakeMark />
              </div>
            </div>
            <StageHeader state={state} signedIn={signedIn} onNavigate={onNavigate} />
            <div
              data-slot="stage-words"
              data-words={lastWords}
              className={s.words}
              role={reading ? undefined : 'main'}
              inert={reading}
              aria-hidden={reading || undefined}
            >
              <div className={s.slot}>
                <div className={s.wordsShade} />
                <div ref={parts.words} className={s.live}>
                  {reading ? null : children}
                </div>
                <div ref={parts.wordsLeaving} data-slot="stage-leaving" className={s.out} />
              </div>
            </div>
            <div
              data-slot="stage-reading"
              role={reading ? 'main' : undefined}
              inert={!reading}
              aria-hidden={!reading || undefined}
            >
              <div className={s.title}>
                {heading !== null && (
                  <h1
                    ref={h1}
                    tabIndex={-1}
                    data-long={heading.join(' ').length > LONG_TITLE ? '' : undefined}
                  >
                    {heading.map((line, i) => (
                      <Fragment key={line}>
                        {i > 0 && ' '}
                        <span>{line}</span>
                      </Fragment>
                    ))}
                  </h1>
                )}
              </div>
              <div className={s.page}>
                <div className={s.pageShade} />
                <div
                  ref={parts.pageScroller}
                  className={s.pageScroll}
                  data-scroll-restoration-id={`${pageScrollName(path)}:column`}
                >
                  <div className={s.text}>
                    <div ref={parts.page}>{reading ? children : null}</div>
                    <div ref={parts.pageLeaving} data-slot="stage-leaving" />
                  </div>
                  <div className={s.pageFoot}>
                    <StageLinks path={path} onNavigate={onNavigate} />
                  </div>
                </div>
              </div>
            </div>
            <footer className={s.footer}>
              <StageLinks path={path} onNavigate={onNavigate} />
            </footer>
          </div>
        </div>
        {cover !== undefined && <div className={s.cover}>{cover}</div>}
      </div>
    </BeforeSwap>
  );
}
