/**
 * What `vi.mock('../components/photoPipeline', () => import('./sheetPhotoPipeline.fake'))` stands in
 * for the sheet's persistence tests: canvas and WASM do not run in jsdom. **It imports nothing** — a
 * mock factory that reaches a module importing the mocked one waits on itself, and the test run hangs.
 */

export async function processPhoto(file: File) {
  const thumb = new File(['thumb'], `thumb-${file.name}`, { type: 'image/jpeg' });
  // A file named `bare…` stands for one with no EXIF: nothing read, and nothing to carry.
  if (file.name.startsWith('bare')) return { full: file, thumb };
  // One named `exact…` carries a capture time with its zone (D478).
  if (file.name.startsWith('exact'))
    return { full: file, thumb, takenAtMs: 1_000, takenAtExact: true as const };
  // One named `refused…` carries a capture time the reader refused (D478): it places nothing.
  if (file.name.startsWith('refused')) return { full: file, thumb, takenAtRefused: true as const };
  if (file.name.startsWith('wall'))
    return { full: file, thumb, takenAtMs: 1_000, takenAtWall: '2026-01-10T14:05:00' };
  return { full: file, thumb, coord: { lat: 44.5, lng: -73.2 }, takenAtMs: 1_000 };
}
