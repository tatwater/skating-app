import type { Ref } from 'react';

/**
 * **How a live camera starts by itself without sound.** `mute=1` isn't in YouTube's own documentation of
 * the player's address (checked 2027-01-01), though the player honors it. If YouTube ever drops it, browsers
 * refuse to start a video with sound, and the player waits at its own play button: nothing of ours covers it
 * or tries again. The documented way is YouTube's player API, turned down because its script would run in our
 * page, would have to be allowed on every page, and sets youtube.com cookies, which this address doesn't.
 */
const STARTS_SILENT = 'autoplay=1&mute=1';

/**
 * YouTube's player, for a live camera somebody has open. **Mounting this is what sends the viewer to
 * YouTube**, so `useLiveStart` decides when, and nothing warms it up before that. The no-cookie address,
 * and only the site's own origin as the referrer: the player refuses without one, and the lake's page is
 * nobody else's business. Nothing of ours is ever drawn over it, and its sound is turned on in it.
 */
export function CamPlayer({
  videoId,
  name,
  ref,
}: {
  videoId: string;
  name: string;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} data-slot="cam-player" className="size-full bg-black">
      <iframe
        src={`https://www.youtube-nocookie.com/embed/${videoId}?${STARTS_SILENT}&playsinline=1&rel=0`}
        title={`${name}, live on YouTube`}
        referrerPolicy="strict-origin-when-cross-origin"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
        className="block size-full border-0"
      />
    </div>
  );
}
