import { countOf } from '../../words/inboxWords';

/**
 * **Board 2.8's words** — the ticket handler's copy in one place, for the founder's copy pass. The
 * board's where it drew them (*Reply by email*, *Note*, *Note · staff only*, *Send reply*,
 * *Resolve*, *User*, *Related*, *Open in People*); the rest coined, each marked.
 *
 * Nothing here says or implies anything about the ice (D3), and none of it names a decision number,
 * a section or a phase.
 */
export const TICKET_WORDS = {
  /** The head's kicker: "Support · account". */
  title: (category: string) => `Support · ${category}`,
  openInPeople: 'Open in People',

  // ── The thread ─────────────────────────────────────────────────────────────────────────────
  /** The ticket line over the thread: "Ticket · 13 Oct 09:12 · from the app · Android 1.4.2". */
  ticketLine: 'Ticket',
  fromTheApp: 'from the app',
  fromTheWeb: 'from the web',
  /** Coined: the window a ticket was sent from, "1280 × 720". */
  viewport: (width: string, height: string) => `${width} × ${height}`,
  /** Coined: the line's reader-only name for the page and window beside it. */
  whereSent: 'Sent from',
  thread: 'The thread',
  /** Coined: who wrote a message, once their account is gone or going (never their name). */
  formerSkater: 'A former skater',
  formerStaff: 'A former staffer',
  /** Coined: a ticket filed from a signed-in account before its profile was made. */
  noProfile: 'Someone signed in, before their profile was made',
  note: 'Note · staff only',
  reply: 'Reply by email',
  /** Coined: an answer the person emailed into the ticket, and who it came from when unknown. */
  inbound: 'Emailed in',
  inboundSender: 'The sender',

  // ── An emailed ticket ──────────────────────────────────────────────────────────────────────
  /**
   * Coined: the sender line's label under the subject — "From “Sam Lee” sam@example.test". The name
   * the email carried is set in quotation marks, so a name that reads like the console's own words
   * can't pass for them.
   */
  senderLabel: 'From',
  /**
   * The plan's: the opening email's sender check failed (DMARC) — in the hint line when there is
   * one, in place of "The sender check passed" and the line drawn as a warning, else on its own
   * warning line. Also on an answer whose own failed, which is then never marked as from this address.
   */
  checkFailed: 'The sender check failed — treat this as unverified.',
  /** The plan's: the email carried a reply token for a ticket that is gone. */
  stray: 'Sent to a conversation we no longer have.',
  /**
   * The plan's hint (D430): the one account whose address is the sender's, never stored. Its parts,
   * so `@sam` can be the link: "This address is on ‹@sam›’s account, which is suspended. Anyone can
   * fake a sender, so don’t change anything on the account from an email alone."
   */
  hintBefore: 'This address is on ',
  /** The link's words: the account's handle, or "an account" when it has none. */
  hintHandle: (username: string) => (username === '' ? 'an account' : `@${username}`),
  hintAfter: (standing: 'active' | 'suspended' | 'banned', named: boolean) =>
    `${named ? '’s account' : ''}${
      standing === 'suspended'
        ? ', which is suspended'
        : standing === 'banned'
          ? ', which is banned'
          : ''
    }.`,
  hintWarning:
    'Anyone can fake a sender, so don’t change anything on the account from an email alone.',
  /** Added to the hint when the opening email's check passed (a failed check's caution is said instead). */
  hintPassed: 'The sender check passed.',
  /** Coined: the User block of a ticket that came by email, which no account is attached to. */
  emailedNoAccount: 'They wrote in by email, so no account is attached to this ticket.',
  /**
   * Coined, a draft for the founder's pass: over the User block of an emailed ticket whose sender
   * check passed and whose address is on one account — that account, shown, never attached.
   */
  matchedByEmail: 'Matched by email address. They weren’t signed in.',
  /**
   * The plan's: an answer that came back through its reply link, from the ticket's own address —
   * and whose own sender check did not fail.
   */
  answeredHere: 'Answered from this address',
  /** The plan's: an answer from an address the conversation isn't with. */
  differentAddress: 'From a different address',
  /** Coined: where replies still go once an answer came from elsewhere (the address isolated). */
  repliesStillTo: (address: string) => `Replies still go to ${address}.`,
  repliesStillToLead: 'Replies still go to ',
  repliesStillToEnd: '.',
  repliesStillToAccount: 'Replies still go to the account’s address.',
  repliesStillToTicket: 'Replies still go to the ticket’s own address.',
  /** Coined: an email whose body was cut at its cap. */
  emailCut: 'This email was cut to fit.',
  /**
   * The plan's lead over what arrived and wasn't kept — "2 attachments weren’t kept:" — then each
   * file on its own line, by its cleaned name, its size and (an image's) why. Email in lists ten at
   * most and keeps no total, so at ten the count is a floor: "10 or more attachments weren’t kept:".
   */
  attachmentsDropped: (count: number, floor: boolean) =>
    `${count.toLocaleString('en-US')}${floor ? ' or more' : ''} ${
      count === 1 && !floor ? 'attachment wasn’t' : 'attachments weren’t'
    } kept:`,
  /** Coined: between a file's name, its size and why it wasn't kept, each file on its own line. */
  attachmentPartsSeparator: ' · ',

  // ── An emailed message's images ────────────────────────────────────────────────────────────
  /** Coined: the list's name for a reader. */
  images: 'Images emailed with this message',
  /** The brief's: how many of its images are still being fetched and cleaned. */
  imagesPending: (count: number) =>
    count === 1
      ? '1 image is still being brought in.'
      : `${countOf(count)} images are still being brought in.`,
  /** Coined: an image's type as a person says it, beside its size — "JPEG · 2.1 MB". */
  imageKind: { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', heic: 'HEIC' },
  imageFacts: (kind: string, size: string) => `${kind} · ${size}`,
  /**
   * Coined, a draft for the founder's pass: when the photo's file says it was taken, on the camera's
   * own clock — never the reader's zone — with that clock's offset when the file gave one.
   */
  imageTaken: (when: string, offset: string | null) =>
    `Taken ${when} (camera’s clock${offset === null ? '' : `, ${offset}`})`,
  /** The brief's levers on each image, and on the list when it holds more than one. */
  showImage: 'Show',
  hideImage: 'Hide',
  showAllImages: 'Show all',
  downloadImage: 'Download',
  deleteImage: 'Delete',
  /** Coined: a Show still fetching, for a reader. */
  imageLoading: 'Loading the image',
  /**
   * The image's text alternative, by its place among the message's images — never its name, which a
   * stranger chose and which sits as text beside it (an attribute reaches error reports' click trail).
   */
  imageAlt: (n: number, of: number) => (of === 1 ? 'Emailed image' : `Emailed image ${n} of ${of}`),
  /** Coined: the shown image is a button that opens it larger, named by its place, never its name. */
  openImage: (n: number, of: number) =>
    of === 1 ? 'Open the image larger' : `Open image ${n} larger`,
  /** Coined: the viewer's own close. */
  closeImage: 'Close',
  /** The brief's: the route answered its 404 — the image was deleted, or its file is gone. */
  imageGone: 'This image isn’t available anymore.',
  /** The brief's: the fetch failed (a network error, or any answer but the image or a 404). */
  imageFailed: 'Couldn’t load this image. Try again.',
  /** The brief's: a HEIC this browser can't draw and couldn't convert. */
  heicCantShow: 'This browser can’t show HEIC images. Download it to open it.',
  /** The brief's: any other image the browser couldn't draw. */
  imageCantShow: 'This image couldn’t be shown. Download it to open it.',
  /** Coined, a draft for the founder's pass: an image too large to draw here (Download still works). */
  imageTooLarge: 'Too large to show here.',
  /** Coined, a draft for the founder's pass: showing it would pass what may be open at once. */
  imageTooMany: 'Too many images open. Hide one to show this.',
  /** The brief's delete confirm. */
  deleteImageTitle: 'Delete this image?',
  deleteImageBody:
    'It’s removed for good and can’t be brought back. The email will show it as deleted by staff.',
  deleteImageConfirm: 'Delete',
  /** Coined: what a refused delete's toast says was not done. */
  theImageDelete: 'Deleting the image',

  // ── Erase (an admin's, when the person asks) ─────────────────────────────────────────────────
  /** Drafts for the founder's pass. The lever, at the side's foot, drawn only to an admin. */
  erase: 'Erase this conversation',
  /**
   * The confirm's title: one conversation, or every one from the address — "50+" when the count
   * stopped at its bound, never passed off as a total.
   */
  eraseTitle: (conversations: number, capped: boolean) =>
    conversations <= 1 && !capped
      ? 'Erase this conversation for good?'
      : `Erase all ${countOf(conversations, capped)} conversations from this address for good?`,
  /** The confirm's body, singular or plural as its title is. */
  eraseBody: (conversations: number, capped: boolean) =>
    `Every message on ${conversations <= 1 && !capped ? 'it' : 'them'} goes, our replies and any kept images too. This can’t be undone. Do this when the person asks.`,
  /**
   * The confirm's added line when an emailed ticket's sender check didn't pass and its address has
   * sent others: why they aren't offered.
   */
  eraseUnconfirmed:
    'We couldn’t confirm who sent this, so only this conversation can go, not the others from this address.',
  /** The box that adds the address's other conversations: unticked until the admin ticks it. */
  eraseAlsoAddress: (others: number, capped: boolean) =>
    `Also erase the ${countOf(others, capped)} other ${others === 1 && !capped ? 'conversation' : 'conversations'} from this address`,
  /** Its sub-line, when some of those are open or appeals being kept (of those read). */
  eraseOthersHold: (open: number, held: number, capped: boolean) =>
    [
      open > 0 ? `${open} ${open === 1 ? 'is' : 'are'} still open.` : null,
      held > 0 ? `${held} ${held === 1 ? 'is an appeal' : 'are appeals'} we’re keeping.` : null,
      capped ? 'Past the first 50 we haven’t checked, so you’ll confirm both below.' : null,
    ]
      .filter((part) => part !== null)
      .join(' '),
  /** A required box: something in what's selected is still open. */
  eraseConfirmOpen: (many: boolean) =>
    many
      ? 'Some of these conversations may still be open. Erase them anyway.'
      : 'This conversation is still open. Erase it anyway.',
  /** A required box: something in what's selected is an appeal the July clear-out keeps. */
  eraseConfirmHeld: (many: boolean) =>
    many
      ? 'Some of these may be appeals we’re keeping while a suspension or ban is in place. Erase them anyway.'
      : 'This is an appeal we’re keeping while the suspension or ban is in place. Erase it anyway.',
  eraseConfirm: 'Erase',
  /** The done toast, from the count the press answered with. */
  erased: (conversations: number, capped: boolean) =>
    conversations <= 1 && !capped
      ? 'Conversation erased.'
      : `${countOf(conversations, capped)} conversations erased.`,
  /** Coined: what a refused erase's toast says was not done. */
  theErase: 'Erasing the conversation',
  /** The Erase confirm's line about the address's conversations kept for a legal reason. */
  eraseKept: (kept: number, capped: boolean) =>
    `${countOf(kept, capped)} ${kept === 1 && !capped ? 'is' : 'are'} kept for a legal reason and won’t be erased.`,

  // ── A legal hold (an admin's) ──────────────────────────────────────────────────────────────
  /** Drafts for the founder's pass. The panel, where the Erase lever sits. */
  holdTitle: 'Kept for a legal reason',
  /**
   * Coined: the panel's byline — "Kept by Sam Lee · 16 Dec 09:12"; a placer no longer here, as
   * Machinery's list says it, "a former staffer".
   */
  holdBy: (name: string | null, at: string) => `Kept by ${name ?? 'a former staffer'} · ${at}`,
  holdWhy: 'Why it’s kept',
  holdAccountGone:
    'The account this came from has been deleted. We’re keeping this conversation only because of the hold.',
  hold: 'Keep for a legal reason',
  liftHold: 'Lift the hold',
  holdDialogTitle: 'Keep this conversation for a legal reason?',
  holdDialogBody:
    'It won’t be cleared out in July, erased on request, or erased when the person deletes their account, until an admin lifts the hold. Its images can’t be deleted while it’s kept.',
  holdNote: 'Why it’s being kept',
  /** The note's help; the period is the record's keep, from core's settings. */
  holdNoteHelp: (keep: string) =>
    `Only staff can see this note. Say who it’s from and what it’s kept for, like the request or case. We keep the note for ${keep} after the hold is lifted.`,
  holdConfirm: 'Keep it',
  liftTitle: 'Lift the hold?',
  liftBody: 'It goes back to the usual rules: the July clear-out, and an erase if someone asks.',
  liftConfirm: 'Lift the hold',
  liftEraseTitle: 'Lift the hold and erase this conversation?',
  liftEraseBody:
    'The account it came from has been deleted, so lifting the hold erases it for good, with its messages and images. This can’t be undone.',
  liftEraseConfirm: 'Lift and erase',
  /** The done toasts. */
  held: 'Kept for a legal reason.',
  lifted: 'Hold lifted.',
  liftedErased: 'Hold lifted. The conversation is being erased.',
  /** Coined: what a refused hold's or lift's toast says was not done. */
  theHold: 'Keeping the conversation',
  theLift: 'Lifting the hold',
  /** The plan's: a reply of ours that bounced back. */
  bounced: 'The reply to this address bounced.',
  /** Coined: an out-of-office or other auto-reply. */
  autoReply: 'An automatic reply came back.',
  /** Coined: the fold over a stranger's quoted history, and over an automated email's words. */
  showQuoted: 'Show quoted text',
  hideQuoted: 'Hide quoted text',
  showEmail: 'Show the email',
  hideEmail: 'Hide the email',
  /**
   * Coined: an emailed ticket whose first email isn't in what the thread shows, so its stored
   * excerpt stands in — said as the start of it; and, when the thread was cut, that the rest is
   * further back (the cut line above says how many it shows).
   */
  excerptStart: 'This is the start of their first email.',
  excerptFurther: 'The full email is further back than this view shows.',
  /** Coined: a note its writer took back (its Undo); its words are not kept on screen. */
  noteRemoved: 'A note was removed',
  /** Coined: the thread holds more than the read served — "Showing the newest 100 of 100+ messages". */
  shownOf: (shown: number, total: number, floor: boolean) =>
    `Showing the newest ${countOf(shown)} of ${countOf(total, floor)} ${
      total === 1 && !floor ? 'message' : 'messages'
    }`,

  // ── A reply's state ────────────────────────────────────────────────────────────────────────
  /** Coined: "Sending in 42 s". */
  sendingIn: (seconds: number) => `Sending in ${seconds} s`,
  sendingNow: 'Sending now',
  /** A settling reply's cancel (`support.cancelReply`), drawn where the server's `cancel` is null. */
  cancel: 'Cancel',
  cancelWhat: 'Cancel this reply before it is sent',
  sent: 'Sent',
  canceled: 'Canceled · never sent',
  notSent: 'Not sent',
  /** Why a reply was not sent: a class, never an address or a provider's words. Coined. */
  notSentWhy: {
    /** No support sender, or no email service key, on the deployment. */
    unconfigured: 'no sending address or email service is set up',
    seed: 'a test person’s ticket: test people are never emailed',
    noAddress: 'there is no email address for them',
    /** The provider refused it, or its send never ran. */
    sendFailed: 'the email service didn’t take it, or its send never ran',
  },
  /**
   * Coined (`outcomeUnknown`): its send didn't finish with an answer — it stopped, timed out, or the
   * email service answered with its own error. Never worded as sent, never as not sent: it may or may
   * not have reached them, and it is never resent by itself.
   */
  outcomeUnknown: 'Sending didn’t finish · it may or may not have been sent',
  notSentUnknown: 'the reason wasn’t recorded',

  // ── The dock ───────────────────────────────────────────────────────────────────────────────
  modes: 'Reply or note',
  replyMode: 'Reply by email',
  noteMode: 'Note',
  /** The dock's right end: who the reply goes to (an address isolated after `toLead`). */
  to: (name: string) => `To ${name}`,
  toLead: 'To ',
  toThem: 'To the person who wrote in',
  /** The note's right end (coined): who reads it. */
  staffOnly: 'Staff only',
  replyLabel: 'Your reply',
  /** Coined: the line under the reply that closes it with the staffer's name, theirs to edit. */
  signoffLabel: 'Signed',
  noteLabel: 'Your note',
  sendReply: 'Send reply',
  addNote: 'Add note',
  /**
   * The reply's foot: where it goes from, and that their answer by email isn't read (D284: the
   * sending domain takes no mail; every reply's footer tells them to write back from the app).
   */
  sentFrom: (address: string) => `Sent from ${address}.`,
  /** Coined: the variable is unset, so a reply would read Not sent — said before it is written. */
  noSender: 'No sending address is set up, so a reply won’t be sent: it will read Not sent.',
  /** Coined: a test person's ticket (`replyBlocked: 'seed'`) — the seed's people are never emailed. */
  seedNoSend: 'A test person’s ticket: a reply is saved here and never emailed.',
  answersNotRead: 'Their answer by email isn’t read.',
  /** Coined: answers emailed back join the ticket (the deployment has an inbound address). */
  answersByReply: 'They can answer by replying to the email.',
  /**
   * Coined for the plan's standing line on an emailed ticket (D430): email proves nothing about who
   * is writing, so an account's business goes through the app.
   */
  emailCantProve:
    'Email can’t prove who’s writing. For anything about an account — deleting it, exporting data, changing the address, a suspension — point them to the app.',
  /**
   * The plan's: an emailed ticket whose newest email was an automatic reply (an out-of-office), said
   * above Send, which still sends.
   */
  automatedSender: 'This looks like an automated sender',
  noteFoot: 'Seen only by staff who answer support.',
  /** A form's own check (D268: in place, never a toast). */
  tooLong: (max: number, length: number, what: string) =>
    `A ${what} holds ${max.toLocaleString('en-US')} characters · this one is ${length.toLocaleString('en-US')}.`,
  replyNoun: 'reply',
  noteNoun: 'note',

  // ── The side ───────────────────────────────────────────────────────────────────────────────
  user: 'User',
  untilLabel: 'Until',
  /** "15 Oct · set by Matt" (the board's words). */
  until: (day: string, by: string) => `${day} · set by ${by}`,
  related: 'Related',
  /** Coined: a flag on Related, by its reason ("Unsafe false report flag"). */
  flagTitle: (reason: string) => `${reason} flag`,
  /** Coined: an open flag's line ("report · 4 days ago"). */
  openFlagSub: (target: string, age: string) => `${target} · ${age}`,
  /** Coined: an actioned flag's line ("Actioned 11 Oct"). */
  actionedSub: (when: string) => `Actioned ${when}`,
  inbox: 'Inbox',
  /** Coined: the server cut Related's list. */
  moreFlags: 'More flags on them',
  moreFlagsSub: 'The rest are in the Inbox',
  /** Board 2.8's *Tickets* row: "2 · 1 resolved", a floor past the server's bound. */
  tickets: 'Tickets',
  ticketsCount: (total: number, resolved: number, floor: boolean) =>
    `${countOf(total, floor)} · ${countOf(resolved, floor)} resolved`,
  nothingRelated: 'Nothing else open on them',
  resolve: 'Resolve',
  resolveWhat: 'Close the ticket: it leaves the queue, and Undo or Reopen brings it back',
  reopen: 'Reopen',
  reopenWhat: 'Put the ticket back in the queue',
  /** Coined: a resolved ticket's line in the side. */
  resolvedBy: (who: string | null, when: string) =>
    who === null ? `Resolved · ${when}` : `Resolved by ${who} · ${when}`,

  // ── Receipts and refusals (the shell's toasts) ─────────────────────────────────────────────
  bar: 'Ticket actions',
  /** The receipt's subject: whose ticket, by name — never a departed person's. */
  subject: (name: string | null) => (name === null ? 'A support ticket' : `${name}’s ticket`),
  theReply: 'The reply',
  theNote: 'The note',
  theDecision: 'The decision',
  /**
   * A reply written to settle: saved, and sent in about a minute unless canceled — never a promise
   * that it goes (it may yet be canceled, or fail), as History's words say it was written.
   */
  replyQueued: 'Reply saved',
  replyQueuedDetail: 'It sends in about a minute unless it is canceled',
  noteAdded: 'Note added',
  noteAddedDetail: 'Seen only by staff',
  resolved: 'Resolved',
  resolvedDetail: 'It leaves the queue',
  reopened: 'Reopened',
  reopenedDetail: 'It is back in the queue',
  /** Coined: a reply written while the server says it won't be sent (`replyBlocked`). */
  replySaved: 'Reply saved, not sent',
  replyWontSend: (why: string) => `It won’t be emailed: ${why}`,
  /** Coined: a note's *Remove* (`support.removeNote`), drawn where the server's `remove` is null. */
  remove: 'Remove',
  removeWhat: 'Remove this note from the thread',
  theRemoval: 'Removing the note',
  theCancel: 'Canceling the reply',
  noteRemovedReceipt: 'Note removed',
  replyCanceled: 'Reply canceled',
  replyCanceledDetail: 'It was never sent',
} as const;
