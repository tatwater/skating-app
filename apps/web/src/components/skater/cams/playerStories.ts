import { expect } from 'storybook/test';

/**
 * For a story's `beforeEach`: a live camera's player is drawn where it goes, and YouTube is never asked for
 * it. What it would have asked for is on its `data-src`.
 */
export function withoutYouTube(): () => void {
  const { setAttribute } = HTMLIFrameElement.prototype;
  HTMLIFrameElement.prototype.setAttribute = function (name: string, value: string) {
    if (name !== 'src') return setAttribute.call(this, name, value);
    setAttribute.call(this, 'src', 'about:blank');
    setAttribute.call(this, 'data-src', value);
  };
  return () => {
    HTMLIFrameElement.prototype.setAttribute = setAttribute;
  };
}

/** What a player may never be: small, or under anything of ours. */
export async function playerIsClear(player: HTMLElement): Promise<void> {
  const box = player.getBoundingClientRect();
  await expect(box.width).toBeGreaterThanOrEqual(200);
  await expect(box.height).toBeGreaterThanOrEqual(200);
  for (const x of [0.02, 0.25, 0.5, 0.75, 0.98])
    for (const y of [0.02, 0.25, 0.5, 0.75, 0.98])
      await expect(
        document.elementFromPoint(box.left + x * box.width, box.top + y * box.height),
      ).toBe(player);
}
