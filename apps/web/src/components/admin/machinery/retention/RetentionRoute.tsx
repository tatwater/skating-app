/**
 * **Machinery › Retention, wired** (B01-8g-1, D375–D380) — the page `/admin/machinery/retention`
 * mounts. The seams land the binding only; W-B builds the page on the family scaffold
 * (`../family/FamilyPage`): the thirteen crons in the board's three groups, the ruler, *Account
 * deletions* (`machineryRetention.deletions`, handles only for a viewer with `people.read`), each
 * cron's *Runs on schedule only* with its reason (R1, D377), and the last 30 days' totals (D376).
 * Until W-B lands, it renders nothing, and nothing links here: `HEALTH_FAMILY_PAGE.retention` stays
 * `mocked` until the page and its lane land together.
 */
export function RetentionRoute() {
  return null;
}
