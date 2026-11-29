/**
 * *Open in Body →* for a Corpus task (both 7a handlers): the body's Names tab, where its names and
 * its class are set by hand.
 */
export const bodyNamesPath = (bodyId: string): string =>
  `/admin/body/${encodeURIComponent(bodyId)}?tab=names`;

/**
 * *Open in Body →* for a B01-7b task (Duplicates, Orphan bays): the body's console on its first tab,
 * Shape, where its outline, its bays and its merges are.
 */
export const bodyConsolePath = (bodyId: string): string =>
  `/admin/body/${encodeURIComponent(bodyId)}`;
