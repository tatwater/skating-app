import { Collapsible as CollapsiblePrimitive } from '@base-ui/react/collapsible';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faEnvelope } from '@fortawesome/sharp-regular-svg-icons';
import {
  type ComponentProps,
  cloneElement,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useState,
} from 'react';
import { Collapsible, CollapsibleChevron, CollapsibleContent } from '@/components/kit/collapsible';
import { Note } from '@/components/kit/note';
import { ThreadEvent, ThreadMessage } from '@/components/kit/thread-message';
import { PersonName } from '@/components/PersonName';
import { cn } from '@/lib/utils';
import { QuotedName } from '../../blocks/EmailSender';
import { EmailImages } from '../../blocks/emailImages/EmailImages';
import { imagesOf } from '../../blocks/emailImages/imageModel';
import { dayTime } from '../Flag/flagFormat';
import {
  type AttachmentsLine,
  type EmailHead,
  foldOf,
  type InboundView,
  inboundView,
  type TicketItem,
  type TicketMessage,
} from './ticketModel';
import { TICKET_WORDS as W } from './ticketWords';

/**
 * **What email adds to a ticket's thread** (B06): the emailed ticket's head, each message that came
 * in by email, and the fold over what is quoted or automated.
 *
 * - **An email sender is not a person record**: the mail glyph, never a circle, wherever one is
 *   named; the address is always shown, and the name the email carried only ever beside it, in
 *   quotation marks after a visible *From*, so a name that reads like the console's words can't
 *   pass for them.
 * - **A failed sender check is a warning wherever it is said** — its own line, the hint drawn as a
 *   warning, an answer's line — and such an answer is never marked as from this address.
 * - **A stranger's text is isolated** (`dir="auto"` / `<bdi>`): a subject, a name or a body in
 *   another direction, or one with a direction change inside it, never reorders what is around it.
 * - **The hint is a hint** (D430): the one line saying whose account the address is on, its handle
 *   linked to their People record inside the console — and the warning that anyone can fake a
 *   sender. Nothing here acts on the account.
 * - **A name, an address, a subject or a filename** is kept out of analytics (`PersonName`), and
 *   each is isolated in its own direction (`<bdi>`); an address wraps here, never cut.
 */

/** The mail glyph: in the circle's place for a sender who is not a person. */
export const MAIL = <FontAwesomeIcon icon={faEnvelope} className="h-(--type-row)" />;

/** The fold: closed by default, its toggle always drawn, saying which way it goes. */
export function Fold({
  show,
  hide,
  slot,
  className,
  toggleClassName,
  children,
}: {
  show: string;
  hide: string;
  slot: string;
  className?: string;
  toggleClassName?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      data-slot={slot}
      className={cn('items-start gap-(--space-2) whitespace-normal', className)}
    >
      <CollapsiblePrimitive.Trigger
        data-slot={`${slot}-toggle`}
        className={cn(
          'group/collapsible inline-flex cursor-pointer items-center gap-(--space-1_5) outline-none',
          'border-0 bg-transparent p-0 text-assist leading-list text-fg2',
          'transition-[color,box-shadow] duration-(--duration-fast) ease-standard',
          'lit:text-fg1 focus-visible:shadow-focus',
          toggleClassName,
        )}
      >
        <CollapsibleChevron />
        {open ? hide : show}
      </CollapsiblePrimitive.Trigger>
      <CollapsibleContent className="w-full">{children}</CollapsibleContent>
    </Collapsible>
  );
}

/** An email's words: what's new, and the quoted history under it, folded. */
export function EmailWords({ body }: { body: string }) {
  const { fresh, quoted } = foldOf(body);
  if (quoted === null) return <>{fresh}</>;
  return (
    <>
      {fresh}
      <Fold slot="ticket-quoted" show={W.showQuoted} hide={W.hideQuoted} className="mt-(--space-2)">
        <div
          data-slot="ticket-quoted-text"
          dir="auto"
          className="text-row leading-body break-words whitespace-pre-wrap text-fg2"
        >
          {quoted}
        </div>
      </Fold>
    </>
  );
}

/**
 * The top of an emailed ticket's thread: its subject as its title, who it came from, and the lines
 * staff need before they answer — the failed check, a reply link for a conversation gone, the hint.
 */
export function EmailHeadBlock({
  head,
  personLink,
}: {
  head: EmailHead;
  personLink: (userId: string) => ReactElement;
}) {
  const { hint } = head;
  return (
    <div data-slot="ticket-email-head" className="flex min-w-0 flex-col gap-(--space-3)">
      {head.subject !== null && (
        <h3
          data-slot="ticket-subject"
          dir="auto"
          className="m-0 text-body leading-(--lead-snug) font-medium [overflow-wrap:anywhere] text-fg"
        >
          <PersonName>{head.subject}</PersonName>
        </h3>
      )}
      <p
        data-slot="ticket-sender"
        className="m-0 flex min-w-0 items-start gap-(--space-2) text-row leading-list text-fg2"
      >
        <span aria-hidden="true" className="shrink-0 text-fg3">
          {MAIL}
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span data-slot="ticket-sender-label" className="text-fg3">
            {W.senderLabel}
          </span>{' '}
          {head.name !== null && (
            <>
              <PersonName className="font-medium text-fg">
                <QuotedName name={head.name} slot="ticket-sender-name" />
              </PersonName>{' '}
            </>
          )}
          <PersonName className="font-(family-name:--family-mono) text-mono-sm">
            <bdi data-slot="ticket-sender-address">{head.address}</bdi>
          </PersonName>
        </span>
      </p>
      {head.caution && (
        <Note tone="warn" data-slot="ticket-check-failed">
          {W.checkFailed}
        </Note>
      )}
      {head.stray && <Note data-slot="ticket-stray">{W.stray}</Note>}
      {hint !== null && (
        // A failed check said in the hint: the whole line a warning, as the caution is alone.
        <Note data-slot="ticket-hint" tone={hint.failed ? 'warn' : 'default'}>
          {hint.before}
          <PersonName>
            {cloneElement(
              personLink(hint.profileId) as ReactElement<ComponentProps<'a'>>,
              {
                'data-slot': 'ticket-hint-link',
                className: 'text-fg underline underline-offset-2',
                children: hint.handle,
              } as ComponentProps<'a'>,
            )}
          </PersonName>
          {hint.after} {hint.tail}
        </Note>
      )}
    </div>
  );
}

/** The lines under an emailed message: how its sender stands, its check, the cut, what was dropped. */
function inboundLines(v: InboundView): ReactNode[] {
  const lines: ReactNode[] = [];
  if (v.mark?.kind === 'answeredHere') {
    lines.push(
      <span key="mark" data-slot="ticket-answered-here" className="basis-full">
        {W.answeredHere}
      </span>,
    );
  } else if (v.mark?.kind === 'different') {
    const { address, repliesTo } = v.mark;
    lines.push(
      <span key="mark" data-slot="ticket-different" className="flex basis-full flex-col">
        <span className="font-medium text-warn">{W.differentAddress}</span>
        <span data-slot="ticket-replies-to" className="[overflow-wrap:anywhere]">
          {address === null ? (
            repliesTo
          ) : (
            <>
              {W.repliesStillToLead}
              <PersonName>
                <bdi>{address}</bdi>
              </PersonName>
              {W.repliesStillToEnd}
            </>
          )}
        </span>
      </span>,
    );
  }
  if (v.caution) {
    lines.push(
      <span key="check" data-slot="ticket-message-check-failed" className="basis-full text-warn">
        {W.checkFailed}
      </span>,
    );
  }
  if (v.cut) {
    lines.push(
      <span key="cut" data-slot="ticket-email-cut" className="basis-full">
        {W.emailCut}
      </span>,
    );
  }
  if (v.attachments !== null) {
    lines.push(<Attachments key="files" line={v.attachments} />);
  }
  return lines;
}

/**
 * What wasn't kept: the lead, then each file on its own line — its cleaned name, isolated, its size,
 * and why it wasn't kept when the server says. A name is never cut — it wraps — so its extension,
 * and a second one after it (`invoice.pdf.exe`), is always in view.
 */
function Attachments({ line }: { line: AttachmentsLine }) {
  return (
    <span
      data-slot="ticket-attachments"
      className="flex basis-full flex-col [overflow-wrap:anywhere]"
    >
      <span data-slot="ticket-attachments-lead">{line.lead}</span>
      {line.files.map((f, i) => (
        // Their order is the email's, and two may share a name: the index is the key.
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, never reordered
        <span key={i} data-slot="ticket-attachment">
          <PersonName>
            <bdi data-slot="ticket-attachment-name">{f.name}</bdi>
          </PersonName>
          {f.size !== null && (
            <span data-slot="ticket-attachment-size">
              {W.attachmentPartsSeparator}
              {f.size}
            </span>
          )}
          {f.why !== null && (
            <span data-slot="ticket-attachment-why">
              {W.attachmentPartsSeparator}
              {f.why}
            </span>
          )}
        </span>
      ))}
    </span>
  );
}

/** What the thread hands an emailed message's images: whether Delete is drawn, and its write. */
export type ImageLevers = {
  /** The server's `can.deleteImage` is `null` for this viewer. */
  canDelete: boolean;
  onDelete?: (imageId: string) => Promise<boolean>;
  /** The image a delete is out for. */
  deleting?: string | null;
  /** Where focus goes after a delete leaves no image to take it: the inspector pane. */
  fallbackFocus?: RefObject<HTMLElement | null>;
};

/** One email in the thread, under its sender's address, with no lever. */
function EmailMessage({
  message,
  view,
  timeZone,
  imageLevers,
}: {
  message: TicketMessage;
  view: InboundView;
  timeZone: string | undefined;
  imageLevers: ImageLevers;
}) {
  const lines = inboundLines(view);
  const { images, pending } = imagesOf(message.inbound ?? {});
  const hasImages = images.length > 0 || pending > 0;
  return (
    <ThreadMessage
      data-slot="ticket-inbound"
      data-opening={view.opening ? '' : undefined}
      name={<PersonName>{view.author}</PersonName>}
      face={null}
      glyph={MAIL}
      kicker={W.inbound}
      at={dayTime(message.createdAt, timeZone)}
      {...(hasImages && {
        attachments: (
          <EmailImages
            images={images}
            pending={pending}
            words={W}
            canDelete={imageLevers.canDelete}
            {...(imageLevers.onDelete !== undefined && { onDelete: imageLevers.onDelete })}
            deleting={imageLevers.deleting ?? null}
            {...(imageLevers.fallbackFocus !== undefined && {
              fallbackFocus: imageLevers.fallbackFocus,
            })}
          />
        ),
      })}
      {...(lines.length > 0 && { status: lines })}
    >
      <EmailWords body={message.body ?? ''} />
    </ThreadMessage>
  );
}

/**
 * A message that came in by email: the opening email or an answer, drawn under its address — or,
 * for an auto-reply or a bounce, a line across the thread saying what came back, its email folded
 * under it.
 */
export function InboundMessage({
  item,
  message,
  timeZone,
  imageLevers = { canDelete: false },
}: {
  item: Pick<TicketItem, 'ticket'>;
  message: TicketMessage;
  timeZone: string | undefined;
  imageLevers?: ImageLevers;
}) {
  if (message.inbound === null) return null;
  const view = inboundView(item, message.inbound);
  // The email that opened the ticket is drawn as itself, a machine's too: it answers nothing, so
  // "An automatic reply came back" would be wrong, and Send's own warning says what its sender is.
  if (view.automated === null || view.opening) {
    return (
      <EmailMessage message={message} view={view} timeZone={timeZone} imageLevers={imageLevers} />
    );
  }
  const bounce = view.automated === 'bounce';
  return (
    <div
      data-slot="ticket-automated"
      data-automated={view.automated}
      className="flex min-w-0 flex-col gap-(--space-2)"
    >
      <ThreadEvent>
        <span className={cn(bounce && 'text-warn')}>{bounce ? W.bounced : W.autoReply}</span>
      </ThreadEvent>
      <Fold
        slot="ticket-automated-fold"
        show={W.showEmail}
        hide={W.hideEmail}
        toggleClassName="ms-[calc(var(--size-avatar-lg)+var(--space-3))]"
      >
        <EmailMessage message={message} view={view} timeZone={timeZone} imageLevers={imageLevers} />
      </Fold>
    </div>
  );
}
