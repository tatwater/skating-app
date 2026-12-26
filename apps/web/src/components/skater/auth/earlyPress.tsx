/**
 * **What someone pressed before the page could answer.** The server draws the sign-in card whole, and
 * on a slow phone it sits there for seconds before React arrives (6.6 s on slow 4G, measured
 * 2026-12-25). Nothing in that gap is listening, so a tap on *Continue with Google* did nothing at
 * all, and the person had to work out for themselves to press it again.
 *
 * A few lines run as the page is read ({@link EarlyPress}, first on the page), remember the last such
 * press and mark its button; the card takes it over as it wakes (`CodeFlow`). Only the last thing
 * done counts: typing after a press is a change of mind, and lets it go. What is typed isn't read
 * here: it is still in the field when the card wakes, and the card reads it there.
 */

/** Where the press waits, on `document`. */
const KEY = '__gliEarlyPress';

/** The mark on a pressed button until the card takes over, styled in `MethodButton`. */
export const EARLY_MARK = 'data-early-press';

/**
 * What a press asked for: `submit` (Enter in the field, while the send button is still off), or a
 * method button's own `data-attr` (`sign-in-google`).
 */
export type EarlyPressed = string;

/**
 * The listener, as the browser runs it. A constant with nothing put into it, in old-fashioned
 * JavaScript because nothing compiles it. It takes itself out of the page, so React finds the markup
 * it expects, and stops listening once the card has asked (`takeEarlyPress`).
 */
export const EARLY_PRESS_SCRIPT = `(function(d){
var s=d.${KEY}={pressed:null},b=null;
function let_go(){s.pressed=null;if(b){b.removeAttribute('${EARLY_MARK}');b=null}}
function click(e){var t=e.target&&e.target.closest&&e.target.closest('[data-slot="other-methods"] button[data-attr]');if(!t||t.disabled)return;let_go();b=t;s.pressed=t.getAttribute('data-attr');t.setAttribute('${EARLY_MARK}','')}
function key(e){if(e.key==='Enter'&&!e.isComposing&&e.target&&e.target.tagName==='INPUT'){let_go();s.pressed='submit'}}
d.addEventListener('click',click,true);d.addEventListener('keydown',key,true);d.addEventListener('input',let_go,true);
s.stop=function(){d.removeEventListener('click',click,true);d.removeEventListener('keydown',key,true);d.removeEventListener('input',let_go,true);let_go()};
if(d.currentScript)d.currentScript.remove()
})(document)`;

interface Waiting {
  pressed: EarlyPressed | null;
  stop: () => void;
}

/**
 * The script tag, for the server's HTML only: a page drawn in the browser is awake from the start,
 * and the server's copy is gone by the time React compares.
 */
export function EarlyPress() {
  if (typeof window !== 'undefined') return null;
  // biome-ignore lint/security/noDangerouslySetInnerHtml: constant script, no interpolation
  return <script dangerouslySetInnerHTML={{ __html: EARLY_PRESS_SCRIPT }} />;
}

/** The press waiting for the card, once; listening ends here. `null` for none, or a page drawn here. */
export function takeEarlyPress(): EarlyPressed | null {
  const holder = document as unknown as { [KEY]?: Waiting };
  const waiting = holder[KEY];
  if (!waiting) return null;
  const { pressed } = waiting;
  waiting.stop();
  delete holder[KEY];
  return pressed;
}
