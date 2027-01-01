import { hrefWith, type SearchEdit } from '../lake/lakeNav';

/**
 * The cameras' place in a lake's address: `act=cams`, the one that's open (`cam`), those on one spot
 * (`spot`), and what's being said about it (`ask`).
 */
export const CAMS_CLOSED: SearchEdit = { act: null, cam: null, spot: null, ask: null };

/** Opens them: one camera, those on a spot as a list, or with none named whatever the lake has. */
export function camsEdit(ids: readonly string[] = []): SearchEdit {
  return {
    ...CAMS_CLOSED,
    // What another view of the lake left in its address isn't the cameras'.
    band: null,
    frame: null,
    hazard: null,
    act: 'cams',
    ...(ids.length === 1 ? { cam: ids[0] as string } : {}),
    ...(ids.length > 1 ? { spot: ids.join(',') } : {}),
  };
}

export const camsHref = (pathname: string, search: string, ids?: readonly string[]): string =>
  hrefWith(pathname, search, camsEdit(ids));
