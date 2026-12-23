/**
 * The partner marks drawn as paths. Strava's is Simple Icons' path (svgl has none), which
 * `StravaTile` draws in white on Strava's orange in every connected-account row (7.9). Strava's
 * "Powered by Strava" lockup is Strava's own file in `assets/brands/`, never redrawn here; the
 * *Connect with Strava* button is ours around Strava's wordmark, copied from its button file (D489). Google's "G" is the
 * one its sign-in branding rules give, in its four colors on any ground, never recolored or outlined.
 * A watch maker has no path here: its own app tile is the only mark we draw (`WatchTile.tsx`).
 */

/**
 * The Apple logo for "Continue with Apple" (Apple's Human Interface Guidelines): solid, in the
 * button's own ink, never another color. Simple Icons' path.
 */
export function AppleMark({ size = 18 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      data-slot="apple-mark"
      className="flex-none"
    >
      <path
        fill="currentColor"
        d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
      />
    </svg>
  );
}

/**
 * Google's standard "G" for a sign-in button (Google Identity's branding guidelines): the four
 * colors, unmodified, at the button's icon size. Decorative beside the button's own words.
 */
export function GoogleMark({ size = 18 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 48 48"
      width={size}
      height={size}
      data-slot="google-mark"
      className="flex-none"
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/** Strava's mark in white, for its orange tile, scaled whole (the width follows the height). */
export function StravaMark({ height }: { height: number }) {
  return (
    <svg
      role="img"
      aria-label="Strava"
      viewBox="3.46 0 17.08 24"
      width={(height * 17.08) / 24}
      height={height}
      data-slot="strava-mark"
    >
      <path
        fill="white"
        d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169"
      />
    </svg>
  );
}

/**
 * Strava's wordmark for our own *Connect with Strava* button (D489): the STRAVA path from Strava's
 * own button file (`assets/brands/btn_strava_connect_with_orange.svg`), copied unaltered, its
 * viewBox cropped to the wordmark so it scales whole. White, as Strava's orange button draws it;
 * never redrawn, recolored or stretched (the width follows the height). Decorative beside the
 * button's own name.
 */
export function StravaWordmark({ height = 11 }: { height?: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="134.225 15.5403 87.16 16.919"
      height={height}
      width={(height * 87.16) / 16.919}
      data-slot="strava-wordmark"
      className="flex-none"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        fill="white"
        d="M180.749 31.8195L180.748 31.8188H185.357L188.188 26.1268L191.019 31.8188H196.618L188.187 15.5403L180.184 30.9945L177.111 26.5078C179.008 25.5928 180.191 24.0081 180.191 21.7318V21.687C180.191 20.0803 179.7 18.9197 178.763 17.9822C177.669 16.8887 175.906 16.1968 173.139 16.1968H165.506V31.8195H170.728V27.3558H171.844L174.79 31.8195H180.749ZM212.954 15.5403L204.524 31.8188H210.124L212.955 26.1268L215.786 31.8188H221.385L212.954 15.5403ZM200.576 32.4593L209.006 16.1808H203.406L200.575 21.8729L197.744 16.1808H192.144L200.576 32.4593ZM172.982 23.6287C174.232 23.6287 174.991 23.0708 174.991 22.1112V22.0663C174.991 21.0621 174.21 20.5711 173.005 20.5711H170.728V23.6287H172.982ZM154.337 20.6158H149.74V16.1968H164.157V20.6158H159.56V31.8195H154.337V20.6158ZM137.015 26.1507L134.225 29.4761C136.211 31.2172 139.068 32.1097 142.237 32.1097C146.433 32.1097 149.133 30.101 149.133 26.82V26.7756C149.133 23.6287 146.455 22.468 142.46 21.7318C140.808 21.419 140.384 21.1515 140.384 20.7273V20.6827C140.384 20.3033 140.742 20.0355 141.523 20.0355C142.973 20.0355 144.737 20.5042 146.209 21.5754L148.754 18.0493C146.946 16.6209 144.714 15.9065 141.701 15.9065C137.394 15.9065 135.073 18.2055 135.073 21.1737V21.2185C135.073 24.5214 138.153 25.526 141.656 26.2398C143.33 26.5747 143.821 26.82 143.821 27.2665V27.3113C143.821 27.7352 143.42 27.9805 142.482 27.9805C140.652 27.9805 138.711 27.4452 137.015 26.1507Z"
      />
    </svg>
  );
}
