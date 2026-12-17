import { isProductionTier, readTier, type ShownTier } from './deploymentTier';

/**
 * **A page's `<head>`** (B07 §7.1, §5): its tab title and description, the share card a link
 * preview draws, the icons, and on anything that isn't production, the dev marking — a `[Dev]`
 * title, the amber icon and `noindex`. The root route sets the site's; a public page sets its own
 * over it (the router keeps the deepest `title` and the last tag of each name).
 */

export interface PageWords {
  title: string;
  description: string;
}

/** The root route's loader answer: the tier, and the site's own origin for the share card. */
export interface SiteFacts {
  tier: ShownTier;
  origin: string;
}

/** The share card, 1200 × 630, in `public/`. */
export const SHARE_IMAGE = '/og-image.png';

/** The site facts the root route's loader put on its match, from any route's `head`. */
export function siteFacts(matches: ReadonlyArray<{ loaderData?: unknown }>): SiteFacts {
  const data = matches[0]?.loaderData as Partial<SiteFacts> | undefined;
  return {
    tier: readTier(data?.tier),
    origin: typeof data?.origin === 'string' ? data.origin : '',
  };
}

/** The tab title: production's as written; anything else's marked, so two tabs never look alike. */
export function tabTitle(title: string, tier: ShownTier): string {
  return isProductionTier(tier) ? title : `[Dev] ${title}`;
}

type Meta =
  | { title: string }
  | { name: string; content: string }
  | { property: string; content: string };

/** The title, the description and the share card's tags for one page. */
export function pageMeta(words: PageWords, facts: SiteFacts): Meta[] {
  const title = tabTitle(words.title, facts.tier);
  return [
    { title },
    { name: 'description', content: words.description },
    { property: 'og:title', content: words.title },
    { property: 'og:description', content: words.description },
    { property: 'og:image', content: `${facts.origin}${SHARE_IMAGE}` },
    { name: 'twitter:title', content: words.title },
    { name: 'twitter:description', content: words.description },
  ];
}

/** The site-wide tags the root route sets once: the card's frame, and dev's `noindex`. */
export function siteMeta(facts: SiteFacts): Meta[] {
  return [
    { property: 'og:type', content: 'website' },
    { property: 'og:site_name', content: 'Gli' },
    { property: 'og:image:width', content: '1200' },
    { property: 'og:image:height', content: '630' },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:image', content: `${facts.origin}${SHARE_IMAGE}` },
    ...(isProductionTier(facts.tier) ? [] : [{ name: 'robots', content: 'noindex, nofollow' }]),
  ];
}

/** The tab's icons: production's dark mark, or dev's amber one. */
export function siteIcons(
  tier: ShownTier,
): { rel: string; href: string; type?: string; sizes?: string }[] {
  const dev = !isProductionTier(tier);
  return [
    { rel: 'icon', href: dev ? '/favicon-dev.svg' : '/favicon.svg', type: 'image/svg+xml' },
    { rel: 'icon', href: dev ? '/favicon-dev.ico' : '/favicon.ico', sizes: '32x32' },
    { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
  ];
}
