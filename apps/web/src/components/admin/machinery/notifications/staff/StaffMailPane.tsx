import type { ReactNode } from 'react';

/**
 * **The *To staff* tab** (B01-8g-2, N6 (b), D390; W-B): the staff email records of the 30 UTC days
 * ending with today (`machineryNotifications.staffMail`, up to the next midnight; at most 100, `more`
 * past that), newest first, each its kind, time and *N of M accepted*, and
 * the selected one's detail (kind, when, how many staff, how many accepted, its reference as a link
 * where it names an Inbox item or a page). Never a body, an address or a name. A failed read is a
 * toast (D268).
 *
 * The seams: the props are the contract; the body draws nothing until W-B.
 */
export type StaffMailPaneProps = {
  /** The selected record (the URL's `mail`), or none: the newest. */
  selected: string | undefined;
  onSelect: (id: string) => void;
};

export function StaffMailPane(_props: StaffMailPaneProps): ReactNode {
  return null;
}
