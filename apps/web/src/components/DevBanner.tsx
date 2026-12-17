import { DEV_BANNER } from './public/publicWords';

/**
 * **The amber strip across the top of every page of a deployment that isn't production** (B07 §5):
 * skater and staff, signed in or out, so nobody mistakes dev for the real thing or the real thing
 * for dev. One line, a fixed height (`--dev-banner-h`, set on `<html>` with it), in the page's flow:
 * every full-screen shell is `--app-h` tall, the viewport less this strip, so it pushes the page
 * down and never covers the top bar, the map's controls, the phone layout or the report sheet.
 *
 * The same amber and ink in both themes, so it reads the same on a dark map and a light one.
 * A phone gets the short line, by the strip's own width, so it reads whole rather than cut off.
 * `refreshed` is the room B07-5 fills: when dev last took production's copy, already worded.
 */
export function DevBanner({ refreshed }: { refreshed?: string }) {
  return (
    <div
      role="note"
      aria-label="Test site"
      data-slot="dev-banner"
      className="@container/banner flex h-(--dev-banner-h,2rem) items-center gap-(--space-2) overflow-hidden whitespace-nowrap bg-warning px-bar-x font-(family-name:--family-sans) text-[0.8125rem] text-warning-foreground leading-none"
    >
      <span className="flex-none font-semibold uppercase tracking-kick">{DEV_BANNER.label}</span>
      <span className="min-w-0 truncate">
        <span className="@min-[36rem]/banner:hidden">{DEV_BANNER.short}</span>
        <span className="@max-[36rem]/banner:hidden">{DEV_BANNER.text}</span>
        {refreshed !== undefined && <> {DEV_BANNER.refreshed(refreshed)}</>}
      </span>
    </div>
  );
}
