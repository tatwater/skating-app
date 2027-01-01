import { type RefObject, useRef, useState } from 'react';
import type { DecidedState } from '../../../inspector/InspectorFrame';
import { InspectorProvider, useInspectorContext } from '../../../inspector/inspectorContext';
import { said } from '../../../said';
import {
  type EmailImageSource,
  EmailImageSourceContext,
  NO_IMAGE_SOURCE,
} from '../../blocks/emailImages/emailImageSource';
import type { HandlerKey, InboxHandler } from '../../inspector/handlerRegistry';
import type { InboxRowView } from '../../list/inboxTypes';
import type { EraseChoice, EraseScope } from './TicketErase';
import { TicketView, type TicketViewProps } from './TicketView';
import { useTicketDraft } from './ticketDrafts';
import { TICKET_NOW, TICKET_TZ } from './ticketFixtures';
import { askerShown, lakeCamOf, signedReply, signoffOf, type TicketItem } from './ticketModel';
import { TICKET_WORDS as W } from './ticketWords';
import {
  type EraseAnswer,
  eraseRefusal,
  type HoldAnswer,
  holdRefusal,
  imageDeleteRefusal,
  sayErased,
  sayHeld,
  type TicketAct,
} from './useTicketWrites';

/**
 * **Story support for the ticket handler**: `TicketView` over fixtures — alone at the boards'
 * inspector size (788 × 874 of the 1440 × 900 board), or in the whole Inbox page through a story
 * registry — its writes a story's spy, its draft the real store. Only stories import this.
 */

/** What a story's writes record: which lever, and what it sent. */
export type StoryWrite = {
  act: TicketAct | 'deleteImage' | 'erase' | 'placeHold' | 'liftHold';
  text?: string;
  messageId?: string;
  imageId?: string;
};

/**
 * A story's `support.deleteImage`: lands by default; a story that refuses throws as the server does
 * (a coded `ConvexError` in its words), and the handler's toast says it.
 */
export type StoryDeleteImage = (imageId: string) => Promise<unknown>;

/**
 * A story's `supportErase`: what the confirm reads it takes (`scope`; `undefined` while it loads),
 * and the press — lands with the count by default; a story that refuses throws as the server does.
 */
export type StoryErase = {
  scope?: EraseScope | null | undefined;
  erase?: (choice: EraseChoice) => Promise<EraseAnswer>;
};

/**
 * A story's `supportHold`: the place and the lift — each lands by default; a story that refuses
 * throws as the server does (a coded `ConvexError` in its words), and the handler's toast says it.
 */
export type StoryHold = {
  place?: (note: string) => Promise<HoldAnswer>;
  lift?: (confirmErase: boolean) => Promise<HoldAnswer>;
};

/** A story's default scope: the ticket alone, open as it is, and no kept appeal. */
const storyEraseScope = (item: TicketItem): EraseScope => ({
  pressed: { open: item.ticket.status !== 'resolved', heldAppeal: false },
  others: null,
  othersNotOffered: false,
});

/** What a story draws for a ticket's lake cam; `reply` starts the dock's answer. */
export type StoryCamera = (
  item: TicketItem,
  reply: (text: string) => void,
) => TicketViewProps['camera'];

// biome-ignore lint/a11y/useAnchorContent: the view renders its label into it
const storyLink = (path: string) => <a href={`#${path}`} onClick={(e) => e.preventDefault()} />;

function Bound({
  item,
  now,
  locked,
  pane,
  onWrite,
  narrow = false,
  clock = TICKET_NOW,
  deleteImage,
  erase,
  hold,
  camera,
}: {
  item: TicketItem;
  now: number;
  locked: DecidedState | null;
  pane: RefObject<HTMLElement | null>;
  onWrite: (write: StoryWrite) => Promise<boolean>;
  narrow?: boolean;
  clock?: number;
  deleteImage?: StoryDeleteImage;
  erase?: StoryErase;
  hold?: StoryHold;
  camera?: StoryCamera;
}) {
  const [holding, setHolding] = useState(false);
  const holdWrite = async (
    act: 'placeHold' | 'liftHold',
    what: string,
    write: () => Promise<HoldAnswer>,
    done: (a: HoldAnswer) => string,
  ) => {
    setHolding(true);
    const sent = await said(
      async () => {
        await onWrite({ act });
        return write();
      },
      holdRefusal(W.subject(askerShown(item)), what),
    );
    if (sent.landed) sayHeld(done(sent.value));
    setHolding(false);
    return sent.landed;
  };
  const [eraseOpen, setEraseOpen] = useState(false);
  const [erasing, setErasing] = useState(false);
  const scope = 'scope' in (erase ?? {}) ? erase?.scope : storyEraseScope(item);
  const onErase = async (choice: EraseChoice) => {
    setErasing(true);
    const sent = await said(
      async () => {
        await onWrite({ act: 'erase' });
        return (await erase?.erase?.(choice)) ?? { conversations: 1, capped: false };
      },
      eraseRefusal(W.subject(askerShown(item))),
    );
    if (sent.landed) sayErased(sent.value);
    setErasing(false);
    setEraseOpen(false);
  };
  const [deletingImage, setDeletingImage] = useState<string | null>(null);
  const onDeleteImage = async (imageId: string) => {
    setDeletingImage(imageId);
    const sent = await said(
      async () => {
        await onWrite({ act: 'deleteImage', imageId });
        await deleteImage?.(imageId);
      },
      imageDeleteRefusal(W.subject(askerShown(item))),
    );
    setDeletingImage(null);
    return sent.landed;
  };
  const { draft, setText, setMode, setSignoff, beginSend, endSend } = useTicketDraft(
    `story:${item.ticket.ticketId}`,
  );
  const [pending, setPending] = useState<TicketAct | null>(null);
  const write = (act: TicketAct, text?: string) => {
    // A reply or note goes through the ticket's own send bracket, as the handler's does.
    // A reply closes with its sign-off, as the handler's does; the field's words alone are cleared.
    const body =
      text !== undefined && act === 'reply' ? signedReply(text, signoffOf(draft, item)) : text;
    const clientKey =
      text !== undefined && (act === 'reply' || act === 'note') ? beginSend(act, text, body) : '';
    if (clientKey === null) return;
    setPending(act);
    let landed = false;
    void onWrite({ act, ...(body !== undefined && { text: body }) })
      .then((ok) => {
        landed = ok;
      })
      .finally(() => {
        if (text !== undefined) endSend(landed);
        setPending(null);
      });
  };
  return (
    <TicketView
      item={item}
      camera={camera?.(item, (text) => setText(text))}
      locked={locked}
      now={now}
      clock={clock}
      timeZone={TICKET_TZ}
      personLink={(id) => storyLink(`/admin/people/${id}`)}
      inboxAboutLink={(id) => storyLink(`/admin/inbox?about=${id}`)}
      itemLink={(ref) => storyLink(`/admin/inbox?item=${ref}`)}
      draft={draft}
      onDraftText={setText}
      onDraftMode={setMode}
      onDraftSignoff={setSignoff}
      onReply={(text) => write('reply', text)}
      onNote={(text) => write('note', text)}
      onResolve={() => write('resolve')}
      onReopen={() => write('reopen')}
      onCancelReply={(messageId) => void onWrite({ act: 'cancelReply', messageId })}
      onRemoveNote={(messageId) => void onWrite({ act: 'removeNote', messageId })}
      onDeleteImage={onDeleteImage}
      deletingImage={deletingImage}
      erase={{
        open: eraseOpen,
        onOpenChange: setEraseOpen,
        scope: eraseOpen ? scope : undefined,
        onErase: (choice) => void onErase(choice),
        erasing,
      }}
      hold={{
        onPlace: (note) =>
          holdWrite(
            'placeHold',
            W.theHold,
            async () => (await hold?.place?.(note)) ?? { erased: false },
            () => W.held,
          ),
        onLift: (confirmErase) =>
          holdWrite(
            'liftHold',
            W.theLift,
            async () => (await hold?.lift?.(confirmErase)) ?? { erased: confirmErase },
            (a) => (a.erased ? W.liftedErased : W.lifted),
          ),
        busy: holding,
      }}
      pending={pending}
      pane={pane}
      narrow={narrow}
    />
  );
}

/** The inspector stand-in: the pane (its keys' element), the frame, at the board's size. */
export function StoryTicketInspector({
  item,
  onWrite,
  locked = null,
  width = 788,
  height = 874,
  narrow = false,
  clock,
  imageSource = NO_IMAGE_SOURCE,
  deleteImage,
  erase,
  hold,
}: {
  item: TicketItem;
  onWrite: (write: StoryWrite) => Promise<boolean>;
  locked?: DecidedState | null;
  width?: number;
  height?: number;
  narrow?: boolean;
  clock?: number;
  /** Where the story's emailed images come from (none by default: every Show fails). */
  imageSource?: EmailImageSource;
  deleteImage?: StoryDeleteImage;
  erase?: StoryErase;
  hold?: StoryHold;
}) {
  const pane = useRef<HTMLElement | null>(null);
  return (
    <EmailImageSourceContext.Provider value={imageSource}>
      <section
        ref={pane}
        tabIndex={-1}
        aria-label="Inspector"
        data-pane="inspector"
        className="relative flex overflow-hidden bg-bg outline-none"
        style={{ width, height }}
      >
        <InspectorProvider
          value={{ pane, decidedOnOpen: false, now: TICKET_NOW, timeZone: TICKET_TZ, narrow }}
        >
          <Bound
            item={item}
            now={TICKET_NOW}
            locked={locked}
            pane={pane}
            onWrite={onWrite}
            narrow={narrow}
            {...(clock !== undefined && { clock })}
            {...(deleteImage !== undefined && { deleteImage })}
            {...(erase !== undefined && { erase })}
            {...(hold !== undefined && { hold })}
          />
        </InspectorProvider>
      </section>
    </EmailImageSourceContext.Provider>
  );
}

/** The handler for a story registry: the page's own inspector context gives the pane. */
export function storyTicketRegistry(
  onWrite: (write: StoryWrite) => Promise<boolean>,
  camera?: StoryCamera,
): [HandlerKey, InboxHandler][] {
  const Handler: InboxHandler = ({ item, now, locked }) => {
    const { pane, narrow } = useInspectorContext();
    if (item.kind !== 'ticket') return null;
    return (
      <Bound
        item={item as unknown as TicketItem}
        now={now}
        locked={locked}
        pane={pane}
        onWrite={onWrite}
        narrow={narrow === true}
        {...(camera !== undefined && { camera })}
      />
    );
  };
  return [['ticket', Handler]];
}

/** A ticket's list row, as `inbox.listPage` serves it beside the item. */
export function ticketRowOf(item: TicketItem, snippet: string): InboxRowView {
  return {
    itemId: item.itemId,
    lane: item.lane,
    facet: item.facet,
    filedAt: item.filedAt,
    lastActivityAt: item.lastActivityAt,
    memberCount: item.memberCount,
    memberCountIsFloor: item.memberCountIsFloor,
    body: null,
    can: item.can,
    decided: item.decided,
    kind: 'ticket',
    category: item.ticket.category,
    lakeCam: lakeCamOf(item.ticket),
    person: item.person?.person ?? null,
    snippet,
    // An emailed ticket's row, as the server's `rowLabel` serves it: the subject, then who sent it.
    email:
      item.ticket.email == null
        ? null
        : {
            subject: item.ticket.email.subject?.trim() || null,
            fromName: item.ticket.email.fromName?.trim() || null,
            fromEmail: item.ticket.email.fromEmail,
          },
    // Read nullish: a backend a deploy behind serves neither.
    newAnswerAt: item.ticket.newAnswerAt ?? null,
    repliedAt: item.ticket.repliedAt ?? null,
    bouncedAt: null,
  } as InboxRowView;
}
