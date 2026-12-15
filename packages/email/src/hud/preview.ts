/**
 * **An email pinned to one mode, for a preview.** A real inbox picks light or dark from the reader's
 * system through the layout's `prefers-color-scheme` query; a bench wants to show either on demand.
 * This rewrites that one query so the dark rules always apply (`dark`) or never do (`light`), and
 * leaves every other byte of the email alone. Never used on a send.
 */

export type PreviewScheme = 'light' | 'dark';

const DARK_QUERY = '@media (prefers-color-scheme: dark){';

export function forceScheme(html: string, scheme: PreviewScheme): string {
  return html.replaceAll(DARK_QUERY, scheme === 'dark' ? '@media all{' : '@media not all{');
}
