import { PersonName } from '@/components/PersonName';
import { cn } from '@/lib/utils';

/**
 * **A stranger's email address and name, drawn so neither can mislead** (B06) — the Inbox row's
 * sub-line and anywhere else an address has to fit one line.
 *
 * - **The domain is never cut.** One line, the local part gives way first (its ellipsis lands just
 *   before the `@`); a domain too wide for the line on its own wraps instead. Laid out left to right
 *   whatever surrounds it, as an address is written.
 * - **A name is visibly a name, and never alone**: set in quotation marks before the address, and
 *   it gives way before the address does. With no address there is nothing to draw.
 * - **The whole of each is in the text**, cut or not, so a reader, the keyboard's listbox and a
 *   touch screen's reader hear all of it; each piece is isolated (`<bdi>`) and kept out of analytics.
 */

/** The address split where it matters: what's before the last `@`, and the `@` with the domain. */
export function splitAddress(address: string): { local: string; domain: string } {
  const at = address.lastIndexOf('@');
  return at <= 0
    ? { local: address, domain: '' }
    : { local: address.slice(0, at), domain: address.slice(at) };
}

/** An address on one line, its local part cut before its domain is. */
export function EmailAddress({ address, className }: { address: string; className?: string }) {
  const { local, domain } = splitAddress(address);
  return (
    <PersonName className={cn('flex min-w-0 max-w-full items-start', className)}>
      <bdi dir="ltr" data-slot="email-address" className="flex min-w-0 max-w-full items-start">
        <span data-slot="email-address-local" className="min-w-0 truncate">
          {local}
        </span>
        {domain !== '' && (
          <span
            data-slot="email-address-domain"
            // Never cut: kept whole, and wrapped (never clipped) when the line can't hold it.
            className="max-w-[calc(100%-1.5em)] shrink-0 whitespace-normal [overflow-wrap:anywhere]"
          >
            {domain}
          </span>
        )}
      </bdi>
    </PersonName>
  );
}

/** The name in its quotation marks, isolated inside them. */
export function QuotedName({ name, slot = 'email-sender-name' }: { name: string; slot?: string }) {
  return (
    <>
      “<bdi data-slot={slot}>{name}</bdi>”
    </>
  );
}

/**
 * The row's sender: “Name” · address on one line — the name first, giving way first, then the
 * address whose domain stays. No name, the address alone.
 */
export function EmailSenderLine({
  name,
  address,
  separator,
  slot = 'email-sender',
  className,
}: {
  name: string | null;
  address: string;
  /** How the line separates two facts (the list's " · "). */
  separator: string;
  slot?: string;
  className?: string;
}) {
  return (
    <span data-slot={slot} className={cn('flex min-w-0 items-start', className)}>
      {name !== null && (
        <>
          <PersonName className="min-w-[3ch] shrink-[999] truncate">
            <QuotedName name={name} />
          </PersonName>
          <span className="shrink-0 whitespace-pre">{separator}</span>
        </>
      )}
      <EmailAddress address={address} />
    </span>
  );
}
