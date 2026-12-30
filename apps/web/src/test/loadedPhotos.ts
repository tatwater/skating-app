import { afterEach, beforeEach, vi } from 'vitest';

/**
 * jsdom never loads an image, and the kit's `Avatar` draws its photo only once it has loaded, so a
 * face with a photo and one without look the same to a test. This makes every photo load at once.
 */
export function loadPhotosAtOnce() {
  beforeEach(() => {
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null;
        complete = true;
        naturalWidth = 1;
        src = '';
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
}

/** The photo each face under `root` draws, in order; `null` for one showing its initials. */
export function photosIn(root: Element | null): (string | null)[] {
  return [...(root?.querySelectorAll('[data-slot="avatar"]') ?? [])].map(
    (face) => face.querySelector('[data-slot="avatar-image"]')?.getAttribute('src') ?? null,
  );
}
