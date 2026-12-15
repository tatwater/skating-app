import { describe, expect, it } from 'vitest';
import {
  TLD_LIST_COUNTS,
  TLD_LIST_FETCHED,
  TLD_LIST_UPDATED,
  TLD_LIST_VERSION,
  TOP_LEVEL_DOMAINS,
} from './topLevelDomains';

/**
 * The generated list, held to sanity: a regeneration from a truncated or garbled file fails here
 * before an excerpt quietly stops replacing links.
 */
describe('the list of top-level domains', () => {
  it('holds the endings that matter, as a person types them and as the list writes them', () => {
    for (const label of ['com', 'org', 'net', 'uk', 'it', 'io', 'zip', 'mov', 'рф', 'xn--p1ai']) {
      expect(TOP_LEVEL_DOMAINS.has(label), label).toBe(true);
    }
  });

  it('does not hold common file extensions or one-letter abbreviations', () => {
    for (const label of ['html', 'jpg', 'pdf', 'txt', 'png', 'doc', 'csv', 'g', 'e', 'm', 's']) {
      expect(TOP_LEVEL_DOMAINS.has(label), label).toBe(false);
    }
  });

  it('is a sane size, every entry lowercase and one label, each internationalized one twice', () => {
    expect(TLD_LIST_COUNTS.ascii).toBeGreaterThanOrEqual(1200);
    expect(TLD_LIST_COUNTS.ascii).toBeLessThanOrEqual(2000);
    const ascii = [...TOP_LEVEL_DOMAINS].filter((l) => /^[a-z0-9-]+$/.test(l));
    expect(ascii).toHaveLength(TLD_LIST_COUNTS.ascii);
    expect(ascii.filter((l) => l.startsWith('xn--'))).toHaveLength(
      TLD_LIST_COUNTS.internationalized,
    );
    expect(TOP_LEVEL_DOMAINS.size).toBe(TLD_LIST_COUNTS.ascii + TLD_LIST_COUNTS.internationalized);
    for (const label of TOP_LEVEL_DOMAINS) {
      expect(label).toBe(label.normalize('NFKC').toLowerCase());
      expect(label).not.toMatch(/[\s.\u3002]/u);
    }
  });

  it('records the list’s version line and when it was fetched', () => {
    expect(TLD_LIST_VERSION).toMatch(/^\d{10}$/);
    expect(TLD_LIST_UPDATED).toMatch(/^\w{3} \w{3} \d{1,2} \d\d:\d\d:\d\d \d{4} UTC$/);
    expect(TLD_LIST_FETCHED).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
});
