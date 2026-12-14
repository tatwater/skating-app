import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef } from 'react';

import { FeedbackDialog } from './FeedbackDialog';
import { useFeedback } from './useFeedback';

/** What a menu asks of the host: open the dialog, and say which avatar opens it in this layout. */
export interface FeedbackHostValue {
  /** Opens the dialog (the phone's sheet calls it once it has closed). */
  request: () => void;
  /** A ref for the menu's own trigger: focus returns there when the dialog closes. */
  opener: (element: HTMLElement | null) => void;
}

const FeedbackContext = createContext<FeedbackHostValue | null>(null);

/**
 * **Send feedback's one home** (B06): the draft, open and sending, the opening count and the
 * in-flight guard (`useFeedback`), and the one `FeedbackDialog`, held once by the skater shell above
 * both of its skins. The desktop avatar menu and the phone's account sheet only ask it to open.
 *
 * Why here and not in each menu: the shell mounts one menu or the other by the phone breakpoint, so
 * a draft held in a menu was lost — and its dialog closed — when a window was resized or a tablet
 * turned across that edge mid-sentence. Held here, the dialog stays open with its words, and a send
 * in flight answers once.
 *
 * **Focus on close** goes to the opener in the layout on screen: each menu hands its trigger to
 * `opener`, so a dialog opened from the desktop menu and closed on the phone layout lands on the
 * phone's avatar, never on the page. The console and the signed-out pages have no skater shell, so
 * they never mount it.
 */
export function FeedbackHost({ children }: { children: ReactNode }) {
  const { request, dialog } = useFeedback();
  const openerEl = useRef<HTMLElement | null>(null);
  const opener = useCallback((element: HTMLElement | null) => {
    // Only the menu on screen holds the ref: a layout's trigger leaving clears only its own.
    if (element !== null) openerEl.current = element;
  }, []);
  const value = useMemo(() => ({ request, opener }), [request, opener]);
  const finalFocus = useCallback((): HTMLElement | true => {
    const el = openerEl.current;
    return el?.isConnected ? el : true;
  }, []);
  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <FeedbackDialog {...dialog} finalFocus={finalFocus} />
    </FeedbackContext.Provider>
  );
}

/** The host's door, for a menu under the skater shell. */
export function useFeedbackHost(): FeedbackHostValue {
  const host = useContext(FeedbackContext);
  if (host === null)
    throw new Error('Send feedback needs a FeedbackHost above it (the skater shell)');
  return host;
}
