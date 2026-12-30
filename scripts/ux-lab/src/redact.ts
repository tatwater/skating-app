/** Nothing that signs anyone in reaches a file or a terminal: tickets, sessions, keys, signed URLs. */

const PARAM =
  /([?&#;\s"'](?:__clerk[a-z_]*|__session|__client[a-z_]*|token|ticket|sig|signature|key|code)=)[^&#\s"']+/gi;
const JWT = /\beyJ[\w-]{8,}(?:\.[\w-]+){0,2}/g;
const KEY = /\b(?:sk|pk|whsec|re)_(?:test_|live_)?[\w-]{8,}/g;

export function redact(text: string): string {
  return text.replace(PARAM, '$1…').replace(JWT, '…').replace(KEY, '…');
}

/** A page's address as a tester may see it: path and search, with anything secret blanked. */
export function shownPath(url: string): string {
  try {
    const u = new URL(url);
    return redact(`${u.pathname}${u.search}${u.hash}`);
  } catch {
    return redact(url);
  }
}

/** A request's address without its query, which can hold a signed upload's token. */
export function shownRequest(url: string): string {
  try {
    const u = new URL(url);
    return redact(`${u.host}${u.pathname}`).slice(0, 160);
  } catch {
    return 'an unreadable address';
  }
}
