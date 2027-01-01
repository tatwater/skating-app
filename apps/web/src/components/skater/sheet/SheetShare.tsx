import { GROUP_SHARE_WINDOW_MS, listWords } from '@skating/core';
import { Link } from '@tanstack/react-router';
import { CheckboxRow } from '@/components/kit/checkbox';
import { THIN_ICE_EMAIL_NOTE } from '../thinIce/thinIceWords';

/** What `groupShares.sheetOffer` answers for the lakes on the sheet. */
export interface SheetShareOffer {
  groups: Array<{ id: string; name: string }>;
  states: string[];
  left: number;
  replyTo: string | null;
  allowed: boolean;
}

/** Whether the sheet offers the box at all: sharing on, a group takes these lakes, and they may. */
export function sheetOffers(offer: SheetShareOffer | null | undefined): offer is SheetShareOffer {
  return offer?.allowed === true && offer.groups.length > 0;
}

/** Whether a ticked box shares: offered, and a share left today. */
export function sheetShares(offer: SheetShareOffer | null | undefined, ticked: boolean): boolean {
  return ticked && sheetOffers(offer) && offer.left > 0;
}

/**
 * **"Also share to N groups"** (9.7, 9.8): one box above the sheet's foot, unticked each time the
 * sheet opens. Ticked, the post goes to the groups ten minutes after it lands, and *Post* reads
 * *Post and share*. A post with a thin-ice reading, or a thin ice mark, says the email will say so (D502, D718).
 */
export function SheetShare({
  offer,
  checked,
  disabled,
  thinIce = false,
  onCheckedChange,
}: {
  offer: SheetShareOffer;
  checked: boolean;
  disabled: boolean;
  /** One of the post's reports carries the thin-ice warning. */
  thinIce?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const names = offer.groups.map((g) => g.name);
  const lists = `the ${listWords(offer.states)} ${offer.groups.length > 1 ? 'lists' : 'list'}`;
  const full = offer.left <= 0;
  const on = checked && !full;
  const minutes = GROUP_SHARE_WINDOW_MS / 60_000;
  const goes = on
    ? `Your whole post goes to ${lists} ${minutes} minutes after you post, so you can still cancel it.`
    : `Emails your whole post to ${lists}.`;
  return (
    <div
      data-slot="sheet-share"
      className="flex shrink-0 flex-wrap items-start gap-x-(--space-3) gap-y-(--space-2) border-0 border-t border-solid border-line px-(--space-6) py-(--space-3_5) in-data-phone:px-(--space-4)"
    >
      <CheckboxRow
        data-attr="sheet-share"
        className="min-w-0 flex-1"
        checked={on}
        disabled={disabled || full}
        onCheckedChange={(next) => onCheckedChange(next === true)}
        label={
          <span className="font-medium">
            {names.length === 1
              ? `Also share to ${names[0]}`
              : `Also share to ${names.length} groups`}
          </span>
        }
        description={
          full
            ? 'You’ve shared three posts today. You can share again tomorrow.'
            : thinIce
              ? `${goes} ${THIN_ICE_EMAIL_NOTE}`
              : goes
        }
      />
      <span
        data-slot="sheet-share-left"
        className="shrink-0 font-(family-name:--family-mono) text-[0.6875rem] leading-[1.25rem] text-fg3"
      >
        {offer.left} left today
      </span>
      {on && <SheetShareReplies replyTo={offer.replyTo} />}
    </div>
  );
}

function SheetShareReplies({ replyTo }: { replyTo: string | null }) {
  return (
    <span
      data-slot="sheet-share-replies"
      className="basis-full ps-[calc(var(--type-kick)*1.4_+_var(--space-2_5))] text-assist text-fg2"
    >
      Replies go to{' '}
      <span className="ph-no-capture text-fg1">{replyTo ?? 'the address you sign in with'}</span>{' '}
      <Link
        to="/settings/$section"
        params={{ section: 'reporting' }}
        data-attr="sheet-share-change-reply"
        className="ms-(--space-2) text-acc underline"
      >
        Change
      </Link>
    </span>
  );
}
