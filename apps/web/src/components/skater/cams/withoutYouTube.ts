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
