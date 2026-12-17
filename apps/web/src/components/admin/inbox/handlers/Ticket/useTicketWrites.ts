import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useMutation } from 'convex/react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { type ToastManager, toast } from '@/components/kit/toast';
import {
  type Decision,
  type Landed,
  useDecisionRunner,
  type WriteAnswer,
} from '../../../actions/useDecisionRunner';
import { notSavedTitle, notSavedWhat } from '../../../body/consoleWords';
import { said } from '../../../said';
import type { UndoTarget } from '../../../shell/undo';
import type { EraseChoice } from './TicketErase';
import { askerShown, type FailedWhy, type ReplyStatus, type TicketItem } from './ticketModel';
import { TICKET_WORDS as W } from './ticketWords';

/**
 * **The ticket handler's writes** (board 2.8, D284): *Send reply* is `support.reply` (⌘⏎), *Add
 * note* `support.addNote`, *Resolve* `support.resolve` (R), *Reopen* `support.reopen`, a note's
 * *Remove* `support.removeNote` and a settling reply's *Cancel* `support.cancelReply` — each with
 * the open item's ids, each through the Inbox's decision runner (`useDecisionRunner`): a refusal is
 * one toast in the server's words (D268), never printed in place; a landed write raises the shell's
 * receipt, its Undo from the write's own answer. Nothing optimistic: the thread draws what the read
 * says.
 *
 * A kept image's *Delete* (`support.deleteImage`, behind its confirm) goes through `said` alone: a
 * refusal is the same toast, in the server's words; a delete that landed raises no receipt — it has
 * no undo, and the message then lists the image as deleted by staff. An admin's *Erase*
 * (`supportErase.erase`, behind its confirm) goes the same way, and a landed one says how many
 * conversations went in a toast of its own: it has no undo, and the item is gone from the Inbox.
 * An admin's legal hold (`supportHold.place`, `supportHold.lift`, each behind its confirm) goes the
 * same way: a refusal in the server's words, a landed one said in a toast (neither has an undo).
 */

type TicketArgs = { ticketId: Id<'supportTickets'> };
/** A note or a reply, and the press's own key: the same press sent twice writes once (the server's). */
type MessageArgs = TicketArgs & { body: string; clientKey: string };
type MessageIdArgs = { messageId: Id<'supportMessages'> };
type ImageIdArgs = { imageId: Id<'emailImages'> };
/** What `supportErase.erase` answers of what it took: how many conversations. */
export type EraseAnswer = { conversations: number; capped: boolean };
/** What `supportHold.lift` answers: whether the lift erased the conversation (its account gone). */
export type HoldAnswer = { erased: boolean };

/** What `support.reply` answers of the reply as it stands. */
export type ReplyAnswer = WriteAnswer & {
  status: ReplyStatus;
  failedWhy?: FailedWhy | null | undefined;
};

/** The eight writes, as the handler calls them (a story or a test fakes them). */
export type TicketServer = {
  reply: (args: MessageArgs) => Promise<ReplyAnswer>;
  addNote: (args: MessageArgs) => Promise<WriteAnswer>;
  resolve: (args: TicketArgs) => Promise<WriteAnswer>;
  reopen: (args: TicketArgs) => Promise<WriteAnswer>;
  removeNote: (args: MessageIdArgs) => Promise<WriteAnswer>;
  cancelReply: (args: MessageIdArgs) => Promise<WriteAnswer>;
  deleteImage: (args: ImageIdArgs) => Promise<unknown>;
  erase: (args: TicketArgs & EraseChoice) => Promise<EraseAnswer>;
  placeHold: (args: TicketArgs & { note: string }) => Promise<HoldAnswer>;
  liftHold: (args: TicketArgs & { confirmErase?: boolean }) => Promise<HoldAnswer>;
};

export function useTicketServer(): TicketServer {
  const reply = useMutation(api.support.reply);
  const addNote = useMutation(api.support.addNote);
  const resolve = useMutation(api.support.resolve);
  const reopen = useMutation(api.support.reopen);
  const removeNote = useMutation(api.support.removeNote);
  const cancelReply = useMutation(api.support.cancelReply);
  const deleteImage = useMutation(api.support.deleteImage);
  const erase = useMutation(api.supportErase.erase);
  const placeHold = useMutation(api.supportHold.place);
  const liftHold = useMutation(api.supportHold.lift);
  return useMemo(
    () => ({
      reply,
      addNote,
      resolve,
      reopen,
      removeNote,
      cancelReply,
      deleteImage,
      erase,
      placeHold,
      liftHold,
    }),
    [
      reply,
      addNote,
      resolve,
      reopen,
      removeNote,
      cancelReply,
      deleteImage,
      erase,
      placeHold,
      liftHold,
    ],
  );
}

/** A reply's receipt from what `support.reply` answered (a repeat key answers the reply as it stands). */
export function replyReceipt(answer: Pick<ReplyAnswer, 'status' | 'failedWhy'> | null): {
  title: string;
  description?: string;
} {
  switch (answer?.status) {
    case 'failed':
      return answer.failedWhy === 'outcomeUnknown'
        ? { title: W.outcomeUnknown }
        : {
            title: W.replySaved,
            description: W.replyWontSend(
              answer.failedWhy == null ? W.notSentUnknown : W.notSentWhy[answer.failedWhy],
            ),
          };
    case 'sent':
      return { title: W.sent };
    case 'canceled':
      return { title: W.replyCanceled, description: W.replyCanceledDetail };
    default:
      return { title: W.replyQueued, description: W.replyQueuedDetail };
  }
}

/** A refused image delete's toast: whose ticket, and that the delete wasn't done — in the server's words. */
export const imageDeleteRefusal = (subject: string) => (why: string) => ({
  title: notSavedTitle(subject),
  description: notSavedWhat(W.theImageDelete, why),
});

/** A refused erase's toast: whose ticket, and that the erase wasn't done — in the server's words. */
export const eraseRefusal = (subject: string) => (why: string) => ({
  title: notSavedTitle(subject),
  description: notSavedWhat(W.theErase, why),
});

/** A refused hold or lift's toast: whose ticket, and what wasn't done — in the server's words. */
export const holdRefusal = (subject: string, what: string) => (why: string) => ({
  title: notSavedTitle(subject),
  description: notSavedWhat(what, why),
});

/** A hold or a lift that landed, said once (neither has an undo). */
export function sayHeld(title: string, manager?: ToastManager): void {
  const options = { title, tone: 'lit' as const };
  if (manager === undefined) toast(options);
  else toast(options, manager);
}

/** An erase that landed: how many conversations went, said once (it has no undo). */
export function sayErased(answer: EraseAnswer, manager?: ToastManager): void {
  const options = { title: W.erased(answer.conversations, answer.capped), tone: 'lit' as const };
  if (manager === undefined) toast(options);
  else toast(options, manager);
}

export type TicketAct = 'reply' | 'note' | 'resolve' | 'reopen' | 'removeNote' | 'cancelReply';

/** Every write lands on the ticket: the receipt's Undo looks there, and History files it there. */
const landedOn = (ticketId: string, answer: WriteAnswer): Landed => ({
  target: { targetType: 'supportTicket', targetId: ticketId } satisfies UndoTarget,
  answer,
});

export type TicketWrites = {
  /** Each resolves whether it landed: the dock clears its draft only on `true`. */
  reply: (body: string, clientKey: string) => Promise<boolean>;
  note: (body: string, clientKey: string) => Promise<boolean>;
  resolve: () => Promise<boolean>;
  reopen: () => Promise<boolean>;
  removeNote: (messageId: string) => Promise<boolean>;
  cancelReply: (messageId: string) => Promise<boolean>;
  /** A kept image's delete: resolves whether it landed (no receipt either way). */
  deleteImage: (imageId: string) => Promise<boolean>;
  pending: TicketAct | null;
  /** The image a delete is out for. */
  deletingImage: string | null;
  /**
   * An admin's erase (behind its confirm), with what the confirm chose — the address's others, and
   * the confirmations an open conversation or a kept appeal needs: resolves whether it landed; a
   * toast says either way.
   */
  erase: (choice: EraseChoice) => Promise<boolean>;
  /** Whether an erase is out. */
  erasing: boolean;
  /** An admin's legal hold, with its note; and its lift, with the erase's yes past the account. */
  placeHold: (note: string) => Promise<boolean>;
  liftHold: (confirmErase: boolean) => Promise<boolean>;
  /** Whether a hold or a lift is out. */
  holding: boolean;
};

export function useTicketWrites(
  item: Pick<TicketItem, 'itemId' | 'ticket' | 'person'>,
  server: TicketServer,
): TicketWrites {
  const { run, pending } = useDecisionRunner<TicketAct>({
    itemId: item.itemId,
    subject: W.subject(askerShown(item)),
  });
  const ticketId = item.ticket.ticketId;
  const reply = useCallback(
    (body: string, clientKey: string) => {
      // The receipt is what the write answered: a reply the server stored as not sent (no sender or
      // email service set up, a test person's ticket) says so, never "sends in a minute".
      let answered: ReplyAnswer | null = null;
      return run({
        act: 'reply',
        what: W.theReply,
        write: async () => {
          answered = await server.reply({ ticketId, body, clientKey });
          return landedOn(ticketId, answered);
        },
        receipt: { title: W.replyQueued, description: W.replyQueuedDetail },
        receiptOf: () => replyReceipt(answered),
      } satisfies Decision<TicketAct>);
    },
    [run, server, ticketId],
  );
  const note = useCallback(
    (body: string, clientKey: string) =>
      run({
        act: 'note',
        what: W.theNote,
        write: async () => landedOn(ticketId, await server.addNote({ ticketId, body, clientKey })),
        receipt: { title: W.noteAdded, description: W.noteAddedDetail },
      } satisfies Decision<TicketAct>),
    [run, server, ticketId],
  );
  const resolve = useCallback(
    () =>
      run({
        act: 'resolve',
        what: W.theDecision,
        write: async () => landedOn(ticketId, await server.resolve({ ticketId })),
        receipt: { title: W.resolved, description: W.resolvedDetail },
      } satisfies Decision<TicketAct>),
    [run, server, ticketId],
  );
  const reopen = useCallback(
    () =>
      run({
        act: 'reopen',
        what: W.theDecision,
        write: async () => landedOn(ticketId, await server.reopen({ ticketId })),
        receipt: { title: W.reopened, description: W.reopenedDetail },
      } satisfies Decision<TicketAct>),
    [run, server, ticketId],
  );
  const removeNote = useCallback(
    (messageId: string) =>
      run({
        act: 'removeNote',
        what: W.theRemoval,
        write: async () =>
          landedOn(
            ticketId,
            await server.removeNote({ messageId: messageId as Id<'supportMessages'> }),
          ),
        receipt: { title: W.noteRemovedReceipt },
      } satisfies Decision<TicketAct>),
    [run, server, ticketId],
  );
  const cancelReply = useCallback(
    (messageId: string) =>
      run({
        act: 'cancelReply',
        what: W.theCancel,
        write: async () =>
          landedOn(
            ticketId,
            await server.cancelReply({ messageId: messageId as Id<'supportMessages'> }),
          ),
        receipt: { title: W.replyCanceled, description: W.replyCanceledDetail },
      } satisfies Decision<TicketAct>),
    [run, server, ticketId],
  );
  const subject = W.subject(askerShown(item));
  const [deletingImage, setDeletingImage] = useState<string | null>(null);
  const deleteOut = useRef(false);
  const deleteImage = useCallback(
    async (imageId: string) => {
      // One delete at a time: a second press while one is out sends nothing.
      if (deleteOut.current) return false;
      deleteOut.current = true;
      setDeletingImage(imageId);
      try {
        const sent = await said(
          () => server.deleteImage({ imageId: imageId as Id<'emailImages'> }),
          imageDeleteRefusal(subject),
        );
        return sent.landed;
      } finally {
        deleteOut.current = false;
        setDeletingImage(null);
      }
    },
    [server, subject],
  );
  const [erasing, setErasing] = useState(false);
  const eraseOut = useRef(false);
  const erase = useCallback(
    async (choice: EraseChoice) => {
      // One erase at a time: a second press while one is out sends nothing.
      if (eraseOut.current) return false;
      eraseOut.current = true;
      setErasing(true);
      try {
        const sent = await said(() => server.erase({ ticketId, ...choice }), eraseRefusal(subject));
        if (sent.landed) sayErased(sent.value);
        return sent.landed;
      } finally {
        eraseOut.current = false;
        setErasing(false);
      }
    },
    [server, subject, ticketId],
  );
  const [holding, setHolding] = useState(false);
  const holdOut = useRef(false);
  /** One hold write at a time: a second press while one is out sends nothing. */
  const holdWrite = useCallback(
    async (what: string, write: () => Promise<HoldAnswer>, done: (a: HoldAnswer) => string) => {
      if (holdOut.current) return false;
      holdOut.current = true;
      setHolding(true);
      try {
        const sent = await said(write, holdRefusal(subject, what));
        if (sent.landed) sayHeld(done(sent.value));
        return sent.landed;
      } finally {
        holdOut.current = false;
        setHolding(false);
      }
    },
    [subject],
  );
  const placeHold = useCallback(
    (note: string) =>
      holdWrite(
        W.theHold,
        () => server.placeHold({ ticketId, note }),
        () => W.held,
      ),
    [holdWrite, server, ticketId],
  );
  const liftHold = useCallback(
    (confirmErase: boolean) =>
      holdWrite(
        W.theLift,
        () => server.liftHold({ ticketId, ...(confirmErase ? { confirmErase } : {}) }),
        (a) => (a.erased ? W.liftedErased : W.lifted),
      ),
    [holdWrite, server, ticketId],
  );
  return {
    reply,
    note,
    resolve,
    reopen,
    removeNote,
    cancelReply,
    deleteImage,
    pending,
    deletingImage,
    erase,
    erasing,
    placeHold,
    liftHold,
    holding,
  };
}
