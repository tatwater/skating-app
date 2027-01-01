import type { Ref } from 'react';

/**
 * YouTube's player, for a live camera somebody asked to watch. **Mounting this is what sends the
 * viewer to YouTube**, so it's drawn only after their tap and never warmed up before it. The
 * no-cookie address, and only the site's own origin as the referrer: the player refuses without one,
 * and the lake's page is nobody else's business. Nothing of ours is ever drawn over it.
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
        src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0`}
        title={`${name}, live on YouTube`}
        referrerPolicy="strict-origin-when-cross-origin"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
        className="block size-full border-0"
      />
    </div>
  );
}
