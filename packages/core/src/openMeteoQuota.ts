/**
 * **D158's spending guard for Open-Meteo** (B01-8c, B01-8f-2): the server's own line, never a drawn
 * limit.
 *
 * Open-Meteo's free-plan limits are **not constants**: since B01-8f-2 every page that draws a limit
 * (Weather's meter, Health's Quotas, the ledger's *Free tiers*, the Overview's cost block) reads the
 * limit the founder typed in the Cost ledger (`ledger.totals`' `limits`, D362) and draws none where he
 * hasn't typed one. The invented 10,000 a day and its siblings were retired with that (D158 amended).
 *
 * {@link OPEN_METEO_PAID_TRIGGER_PER_DAY} stays as the **server's undrawn spending guard** (fork 12,
 * ruled (a)): a weather *Run now* that would pass it today is refused, and the partial gap repair stops
 * there. It is a rule of ours, not the provider's limit, in **weighted** calls (the unit the provider
 * counts and `externalApiCalls.weightedCalls` stores, a real number). The meter's day is the UTC day
 * (an assumption, Ma43).
 */

/** D158: the weighted calls a day past which the server refuses more weather work (never drawn). */
export const OPEN_METEO_PAID_TRIGGER_PER_DAY = 7_000;
