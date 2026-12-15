import {
  forceScheme,
  type HudSpec,
  hudSubject,
  type PreviewScheme,
  type RenderedHud,
  renderHud,
} from '@skating/email';
import { useEffect, useState } from 'react';

/**
 * **An email as an inbox shows it**, for the bench only (Storybook's *Email/…* stories): the subject
 * and preview line, then the email in an iframe, so the app's stylesheet can't reach it and its own
 * narrow-screen rules answer to the frame's width as they would to a phone's. The mode is pinned
 * with `forceScheme`, since a frame otherwise follows the computer's setting. The fonts and logo
 * load from the web app's `public/email/`, as a sent email loads them from the app.
 */

/** The widths a story can show an email at. */
export const EMAIL_WIDTHS = {
  'Small phone (320)': 320,
  'Phone (375)': 375,
  'Large phone (500)': 500,
  'Desktop (680)': 680,
} as const;
export type EmailWidth = keyof typeof EMAIL_WIDTHS;

export type EmailPart = 'html' | 'text';

export interface EmailPreviewProps {
  spec: HudSpec;
  width: EmailWidth;
  scheme: PreviewScheme;
  /** The HTML, or the plain-text part every send carries beside it. */
  part?: EmailPart;
}

/** Served from the bench's own origin: `public/email/…`. */
const ASSETS = { base: '' };

export function EmailPreview({ spec, width, scheme, part = 'html' }: EmailPreviewProps) {
  const [rendered, setRendered] = useState<RenderedHud | null>(null);
  const [height, setHeight] = useState(480);
  const [loaded, setLoaded] = useState(false);
  const px = EMAIL_WIDTHS[width];

  useEffect(() => {
    let live = true;
    setRendered(null);
    setLoaded(false);
    void renderHud(spec, ASSETS).then((r) => {
      if (live) setRendered(r);
    });
    return () => {
      live = false;
    };
  }, [spec]);

  // A new mode or width is a new document in the frame: measure it again once it loads.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the deps are the reload's causes.
  useEffect(() => setLoaded(false), [scheme, px, part]);

  const ready = rendered !== null && (part === 'text' || loaded);
  return (
    <figure
      data-email-preview
      data-ready={ready ? 'true' : undefined}
      data-width={px}
      data-scheme={scheme}
      className="flex flex-col gap-2"
      style={{ width: px }}
    >
      <figcaption className="flex flex-col gap-0.5 text-row">
        <span className="text-fg1">{hudSubject(spec)}</span>
        <span className="text-fg3 truncate">{spec.preview}</span>
      </figcaption>
      {rendered === null ? (
        <p className="text-fg3 text-row">Rendering…</p>
      ) : part === 'text' ? (
        <pre
          className="whitespace-pre-wrap break-words rounded border border-line p-4 text-mono-sm text-fg1"
          data-email-text
        >
          {rendered.text}
        </pre>
      ) : (
        <iframe
          key={`${scheme}-${px}`}
          title={`${spec.subject}, ${scheme} mode, ${px} px wide`}
          srcDoc={forceScheme(rendered.html, scheme)}
          style={{ width: px, height, border: 0, display: 'block' }}
          onLoad={(e) => {
            const doc = e.currentTarget.contentDocument;
            if (doc) setHeight(Math.max(doc.documentElement.scrollHeight, 200));
            setLoaded(true);
          }}
        />
      )}
    </figure>
  );
}

/**
 * How far an email reaches past its frame, in px: 0 when it fits. A phone scrolls sideways for
 * anything over, which is what the phone check refuses.
 */
export function emailOverflow(frame: HTMLIFrameElement): number {
  const root = frame.contentDocument?.documentElement;
  if (!root) return Number.POSITIVE_INFINITY;
  return Math.max(0, root.scrollWidth - root.clientWidth);
}
