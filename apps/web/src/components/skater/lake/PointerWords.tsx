/**
 * A sentence that tells a skater what to do to the map: `click` where there's a mouse, `tap` under
 * a finger. Both are in the page and CSS shows one, so it's right before any script runs.
 */
export function PointerWords({ click, tap }: { click: string; tap: string }) {
  return (
    <>
      <span className="pointer-coarse:hidden">{click}</span>
      <span className="hidden pointer-coarse:inline">{tap}</span>
    </>
  );
}
