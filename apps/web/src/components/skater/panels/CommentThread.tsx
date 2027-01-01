import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faReply } from '@fortawesome/sharp-light-svg-icons';
import {
  COMMENT_BODY_MAX_LENGTH,
  isValidCommentBody,
  REDACTED_COMMENT_NOTICE,
} from '@skating/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';

import { toastServerRefusal } from '../../../lib/limitToast';
import { sending, useSending } from '../../../lib/sends';
import { useCoarsePointer } from '../../../lib/useCoarsePointer';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../../kit/alert-dialog';
import { Avatar } from '../../kit/avatar';
import { Button } from '../../kit/button';
import { SectionSlug } from '../../kit/section-slug';
import { Textarea } from '../../kit/textarea';
import { toast } from '../../kit/toast';
import { PersonName } from '../../PersonName';
import { CharactersLeft } from '../feedback/CharactersLeft';
import { useRoomToWrite } from '../feedback/useRoomToWrite';
import { StillWaiting } from '../StillWaiting';
import { DELETE_COMMENT_TITLE, DELETE_COMMENT_WORDS } from './deleteWords';
import { useCardEscape } from './InsetCard';
import { ageLabel } from './panelTime';
import { DOUBLE_TAP_MS, writeError } from './RatingsRow';
import { type CommentPlace, editOf, type UnsentComments, useOwnComments } from './unsentComments';
import { useCaretAtEnd } from './useCaretAtEnd';

/** A comment's author as the server sends it (`publicAuthor`). */
export interface CommentAuthor {
  username: string;
  displayName: string;
  profileImageUrl?: string;
  /** A tombstone: the name shows, nothing links. */
  deleted?: true;
}

/** One node of the two-level thread. `comment: null` is the placeholder of one that isn't shown. */
export interface CommentNodeData {
  id: string;
  hidden: boolean;
  /** Its author deleted it. Without this, the placeholder doesn't say why it's hidden. */
  deletedByAuthor?: boolean;
  comment: {
    body: string;
    /** The author left; the standing-in line renders instead (D62). */
    redacted?: boolean;
    authorId: string;
    author: CommentAuthor | null;
    isOwn: boolean;
    createdAt: number;
    editedAt?: number;
  } | null;
  replies: CommentNodeData[];
}

/** The viewer, for the compose box's face. */
export interface CommentViewer {
  displayName: string;
  profileImageUrl?: string;
}

export interface CommentThreadViewProps {
  /** `undefined` while the thread is unknown: no count and no "No comments yet", only the box. */
  nodes: readonly CommentNodeData[] | undefined;
  now: number;
  /** Signed in, active, an adult, not leaving (D41, D62). Otherwise the thread is read-only. */
  viewer: CommentViewer | null;
  onCreate: (body: string, parentId?: string) => Promise<void>;
  onEdit: (commentId: string, body: string) => Promise<void>;
  onRemove: (commentId: string) => Promise<void>;
  /** A line over the compose box, for someone about to write (D503). */
  note?: string;
  /** What's typed and not posted, kept past this thread. Without it, the thread's own to forget. */
  unsent?: UnsentComments;
  /** Flag and moderator controls, injected so the thread stays Convex-free. */
  renderActions?: (node: CommentNodeData) => ReactNode;
}

/**
 * The comments under a report (board 2.4): the slug with its count, one row per comment — a circle,
 * the name, how long ago, the words — replies indented under their parent, then the compose box with
 * the viewer's face. Two levels, as the server keeps them (D21/D25).
 */
export function CommentThreadView({
  nodes,
  now,
  viewer,
  onCreate,
  onEdit,
  onRemove,
  note,
  unsent,
  renderActions,
}: CommentThreadViewProps) {
  const own = useOwnComments();
  const words = unsent ?? own;
  return (
    <section data-slot="comment-thread" className="flex flex-col gap-(--space-4)">
      <SectionSlug
        title="Comments"
        {...(nodes !== undefined ? { count: countVisible(nodes) } : {})}
        level={3}
      />
      {nodes === undefined ? null : nodes.length === 0 ? (
        <p className="m-0 text-assist text-fg2">No comments yet.</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-(--space-4) p-0">
          {nodes.map((node) => (
            <CommentRow
              key={node.id}
              node={node}
              depth={0}
              now={now}
              canComment={viewer !== null}
              words={words}
              onCreate={onCreate}
              onEdit={onEdit}
              onRemove={onRemove}
              renderActions={renderActions}
            />
          ))}
        </ol>
      )}
      {viewer !== null && (
        <Compose
          viewer={viewer}
          {...(note !== undefined ? { note } : {})}
          submitLabel="Post"
          placeholder="Add a comment…"
          box={boxFor(words)}
          onSubmit={(body) => onCreate(body)}
        />
      )}
    </section>
  );
}

/** What a compose box holds, and what it tells as it goes: `UnsentComments` for one place. */
interface ComposeBox {
  body: string;
  /** Words in it that are nowhere else: not the posted ones an edit starts from. */
  unsaved: boolean;
  sending: boolean;
  onType: (body: string) => void;
  onDrop: () => void;
  onSending: () => void;
  onSent: (body: string) => void;
  onFailed: () => void;
}

function boxFor(words: UnsentComments, place?: CommentPlace, posted = ''): ComposeBox {
  const held = words.read(place);
  return {
    body: held?.body ?? posted,
    unsaved: held !== undefined && held.body !== posted,
    sending: held?.sending ?? false,
    onType: (body) => words.type(body, place),
    onDrop: () => words.drop(place),
    onSending: () => words.sending(place),
    onSent: (body) => words.sent(body, place),
    onFailed: () => words.failed(place),
  };
}

function countVisible(nodes: readonly CommentNodeData[]): number {
  return nodes.reduce(
    (n, node) => n + (node.comment === null ? 0 : 1) + countVisible(node.replies),
    0,
  );
}

function CommentRow({
  node,
  depth,
  now,
  canComment,
  words,
  onCreate,
  onEdit,
  onRemove,
  renderActions,
}: {
  node: CommentNodeData;
  depth: number;
  now: number;
  canComment: boolean;
  words: UnsentComments;
  onCreate: (body: string, parentId?: string) => Promise<void>;
  onEdit: (commentId: string, body: string) => Promise<void>;
  onRemove: (commentId: string) => Promise<void>;
  renderActions?: ((node: CommentNodeData) => ReactNode) | undefined;
}) {
  const c = node.comment;
  const name = c?.author?.displayName ?? 'Unknown';
  // Open because they asked, or because it holds words: one left half written is open again when they
  // come back, or nobody would know it's there.
  const [askedReply, setAskedReply] = useState(false);
  const [askedEdit, setAskedEdit] = useState(false);
  const reply = boxFor(words, node.id);
  const edit = boxFor(words, editOf(node.id), c?.body);
  const replying = askedReply || reply.body !== '' || reply.sending;
  const editing = askedEdit || words.read(editOf(node.id)) !== undefined;

  // A box that closes with the focus in it hands it to the button that opened it. *Edit* is only drawn
  // again once its box has gone, so that waits for the render.
  const replyButton = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const replyField = useRef<HTMLInputElement>(null);
  const [closed, setClosed] = useState<'reply' | 'edit' | null>(null);
  useEffect(() => {
    if (closed === null) return;
    setClosed(null);
    const opener = closed === 'reply' ? !replying && replyButton : !editing && editButton;
    if (opener) opener.current?.focus({ preventScroll: true });
  }, [closed, replying, editing]);

  return (
    <li
      data-slot="comment"
      data-reply={depth > 0 ? '' : undefined}
      className="flex flex-col gap-(--space-3)"
    >
      {c === null ? (
        <p className="m-0 text-assist text-fg3 italic">
          {node.deletedByAuthor ? 'Deleted by the person who wrote it.' : 'This comment is hidden.'}
        </p>
      ) : (
        <div className="flex gap-(--space-3)">
          <Avatar
            name={name}
            {...(c.author?.profileImageUrl ? { src: c.author.profileImageUrl } : {})}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
            <div className="flex items-baseline gap-(--space-2) text-assist">
              <AuthorName author={c.author} name={name} />
              <span className="font-(family-name:--family-mono) text-[0.65625rem] text-fg3">
                {ageLabel(c.createdAt, now)}
                {c.editedAt !== undefined ? ' · edited' : ''}
              </span>
            </div>
            {editing ? (
              // Nothing else to press under a comment while it's being changed.
              <Compose
                submitLabel="Save"
                placeholder="Edit your comment…"
                autoFocus={askedEdit}
                box={edit}
                onClose={(heldFocus) => {
                  setAskedEdit(false);
                  if (heldFocus) setClosed('edit');
                }}
                onSubmit={async (body) => {
                  if (body !== c.body) await onEdit(node.id, body);
                }}
              />
            ) : (
              <>
                <p
                  className={
                    c.redacted
                      ? 'm-0 text-row text-fg3 italic'
                      : 'm-0 text-row leading-body whitespace-pre-wrap text-fg1'
                  }
                >
                  {c.redacted ? REDACTED_COMMENT_NOTICE : c.body}
                </p>
                <div className="mt-(--space-1) flex flex-wrap items-center gap-(--space-1_5)">
                  {canComment && depth === 0 && (
                    <Button
                      ref={replyButton}
                      size="xs"
                      data-attr="comment-reply"
                      aria-expanded={replying}
                      onClick={() => {
                        // A second press closes an empty box; words typed in it are never put out of sight.
                        if (reply.body === '') setAskedReply((was) => !was);
                        else replyField.current?.focus();
                      }}
                    >
                      <FontAwesomeIcon icon={faReply} aria-hidden="true" className="h-2.5" />
                      Reply
                    </Button>
                  )}
                  {c.isOwn && !c.redacted && (
                    <>
                      <Button
                        ref={editButton}
                        size="xs"
                        data-attr="comment-edit"
                        onClick={() => setAskedEdit(true)}
                      >
                        Edit
                      </Button>
                      <DeleteComment commentId={node.id} onDelete={() => onRemove(node.id)} />
                    </>
                  )}
                  {renderActions?.(node)}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {replying && (
        <div className="pl-[2.375rem]">
          <Compose
            submitLabel="Reply"
            placeholder="Write a reply…"
            autoFocus={askedReply}
            field={replyField}
            box={{
              ...reply,
              onType: (body) => {
                // Taking every word out again isn't closing it.
                setAskedReply(true);
                reply.onType(body);
              },
            }}
            onClose={(heldFocus) => {
              setAskedReply(false);
              if (heldFocus) setClosed('reply');
            }}
            onSubmit={(body) => onCreate(body, node.id)}
          />
        </div>
      )}
      {node.replies.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-(--space-4) p-0 pl-[2.375rem]">
          {node.replies.map((reply) => (
            <CommentRow
              key={reply.id}
              node={reply}
              depth={depth + 1}
              now={now}
              canComment={canComment}
              words={words}
              onCreate={onCreate}
              onEdit={onEdit}
              onRemove={onRemove}
              renderActions={renderActions}
            />
          ))}
        </ol>
      )}
    </li>
  );
}

function AuthorName({ author, name }: { author: CommentAuthor | null; name: string }) {
  const label = <PersonName className="font-medium text-fg">{name}</PersonName>;
  if (author === null || author.deleted || author.username === '') return label;
  return (
    <Link
      to="/u/$username"
      params={{ username: author.username }}
      className="text-fg no-underline hover:underline"
    >
      {label}
    </Link>
  );
}

/**
 * The compose box: a face (top level), the boxed field, the action. One with an `onClose` is a reply's
 * or an edit's: *Cancel* beside the action, and it's done with once its words land.
 */
function Compose({
  viewer,
  note,
  box,
  submitLabel,
  placeholder,
  autoFocus = false,
  field: outerField,
  onSubmit,
  onClose,
}: {
  viewer?: CommentViewer;
  note?: string;
  box: ComposeBox;
  submitLabel: string;
  placeholder: string;
  autoFocus?: boolean;
  field?: RefObject<HTMLInputElement | null>;
  onSubmit: (body: string) => Promise<void>;
  /** `heldFocus`: the focus was in here, or nowhere, and has to go somewhere. */
  onClose?: (heldFocus: boolean) => void;
}) {
  const [failed, setFailed] = useState(false);
  const room = useRoomToWrite(COMMENT_BODY_MAX_LENGTH);
  const root = room.around;
  const ownField = useRef<HTMLInputElement>(null);
  const field = outerField ?? ownField;
  const toEnd = useCaretAtEnd();
  const finger = useCoarsePointer();
  const valid = isValidCommentBody(box.body.trim());
  const label = placeholder.replace('…', '');

  const close = () => {
    const focus = document.activeElement;
    const heldFocus = focus === document.body || root.current?.contains(focus) === true;
    if (onClose) onClose(heldFocus);
    // *Post* has nothing to press once the box is empty, and a button that goes dead drops the focus. Back
    // in the box, what they type next is the next comment; under a finger that would raise the keyboard
    // over the one just posted.
    else if (heldFocus) (finger ? root : field).current?.focus({ preventScroll: true });
  };
  const cancel = () => {
    box.onDrop();
    close();
  };

  // Esc while writing is out of the words, not out of the report: they stay, and the next one closes
  // the card. A reply's or an edit's box with nothing new in it closes instead.
  const [typing, setTyping] = useState(false);
  // Asked a moment later, and not of a box that's out of sight: a phone being turned hides the box on its
  // way to the other frame (`Carried`), and a render in the middle of that lost it the focus.
  const onBlur = () =>
    setTimeout(() => {
      const el = field.current;
      if (el !== document.activeElement && (el?.checkVisibility?.() ?? true)) setTyping(false);
    });
  useCardEscape(typing && (box.unsaved || onClose !== undefined), () => {
    setTyping(false);
    if (box.unsaved || box.sending) root.current?.focus({ preventScroll: true });
    else cancel();
  });

  const submit = async () => {
    // This render's box, to the end: whoever pressed Post is whose words are done with.
    box.onSending();
    setFailed(false);
    try {
      await onSubmit(box.body.trim());
      box.onSent(box.body);
      // Back in the box already, they're writing the next one: it's theirs to stay in.
      if (onClose !== undefined || document.activeElement !== field.current) close();
    } catch (error) {
      // The words stay either way. A refusal is a toast, in the server's own (D268); the line under the
      // box is for one that never got an answer.
      box.onFailed();
      setFailed(!toastServerRefusal(error));
    }
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a place for the focus to rest beside the words; a fieldset would draw its own frame.
    <div
      ref={root}
      role="group"
      aria-label={label}
      tabIndex={-1}
      data-slot="comment-compose"
      className="flex flex-col gap-(--space-2) outline-none focus-visible:shadow-focus"
    >
      {note !== undefined && (
        <p data-slot="comment-note" className="m-0 text-assist leading-body text-fg1">
          {note}
        </p>
      )}
      <div className="flex items-end gap-(--space-2_5)">
        {viewer !== undefined && (
          <Avatar
            name={viewer.displayName}
            {...(viewer.profileImageUrl ? { src: viewer.profileImageUrl } : {})}
          />
        )}
        <Textarea
          ref={field}
          onPointerDown={toEnd.onPointerDown}
          onFocus={(event) => {
            setTyping(true);
            toEnd.onFocus(event);
          }}
          onBlur={onBlur}
          aria-label={label}
          placeholder={placeholder}
          maxLength={COMMENT_BODY_MAX_LENGTH}
          autoFocus={autoFocus}
          grows
          className="min-w-0 flex-1"
          value={box.body}
          onPaste={room.onPaste}
          onValueChange={(body) => {
            room.changed(body);
            box.onType(body);
          }}
        />
        <Button
          size="sm"
          data-attr="comment-submit"
          disabled={!valid}
          loading={box.sending}
          onClick={() => void submit()}
        >
          {submitLabel}
        </Button>
        {onClose !== undefined && (
          // What's on its way can't be called back, and a box opened afresh would send it twice.
          <Button
            size="sm"
            variant="bare"
            // The height of what it's beside, and no bleed: that put its focus ring past the card's edge.
            className="m-0 h-btn-sm"
            disabled={box.sending}
            onClick={cancel}
          >
            Cancel
          </Button>
        )}
      </div>
      <CharactersLeft
        length={box.body.length}
        max={COMMENT_BODY_MAX_LENGTH}
        cut={room.cut}
        className="self-end"
      />
      <StillWaiting waiting={box.sending} />
      {failed && (
        <p role="alert" className="m-0 text-assist text-bad">
          Not posted. Check your connection and try again.
        </p>
      )}
    </div>
  );
}

/** The thread's own compose box (not a reply's), where a deleted comment's focus lands. */
function threadCompose(thread: Element | null): HTMLElement | null {
  return (
    thread?.querySelector<HTMLElement>(':scope > [data-slot="comment-compose"] textarea') ?? null
  );
}

/**
 * A comment's *Delete*, asked first (Ma281): it can't be brought back, so the same confirmation a
 * report's *Delete* asks. A refusal is a toast, and the dialog stays open to try again (D268); a
 * delete that lands closes it, and the comment leaves the thread. Once sent there's no calling it back,
 * so what said *Cancel* only closes.
 *
 * Focus, as the dialog closes: back on *Delete* when the comment stays (canceled, or refused). A
 * deleted comment takes its *Delete* with it, so focus goes to the thread's compose box, the next
 * thing someone who just tidied a thread is likely to want, rather than falling to the page.
 */
export function DeleteComment({
  commentId,
  onDelete,
}: {
  commentId: string;
  onDelete: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  // On its way still, when it's closed and opened again with no signal.
  const what = `comment:delete:${commentId}`;
  const busy = useSending(what);
  const trigger = useRef<HTMLButtonElement>(null);
  // Found when the dialog opens: by the time it closes, the row (and the trigger) may be gone.
  const thread = useRef<Element | null>(null);
  const deleted = useRef(false);
  const finalFocus = (): HTMLElement | true => {
    if (!deleted.current && trigger.current?.isConnected) return trigger.current;
    return threadCompose(thread.current) ?? true;
  };
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          deleted.current = false;
          thread.current = trigger.current?.closest('[data-slot="comment-thread"]') ?? null;
        }
        setOpen(next);
      }}
    >
      <AlertDialogTrigger ref={trigger} data-attr="comment-delete" render={<Button size="xs" />}>
        Delete
      </AlertDialogTrigger>
      <AlertDialogContent finalFocus={finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{DELETE_COMMENT_TITLE}</AlertDialogTitle>
          <AlertDialogDescription>{DELETE_COMMENT_WORDS}</AlertDialogDescription>
        </AlertDialogHeader>
        <StillWaiting
          waiting={busy}
          className="shrink-0 px-gutter py-(--space-3) max-md:px-(--space-5)"
        />
        <AlertDialogFooter>
          <AlertDialogCancel>{busy ? 'Close' : 'Cancel'}</AlertDialogCancel>
          <AlertDialogAction
            destructive
            apart={DOUBLE_TAP_MS}
            loading={busy}
            data-attr="comment-delete-confirm"
            onClick={async () => {
              try {
                await sending(what, onDelete());
                deleted.current = true;
                setOpen(false);
              } catch (err) {
                toast({
                  title: 'Not deleted',
                  description: writeError(err, 'Check your connection and try again.'),
                  tone: 'bad',
                });
              }
            }}
          >
            Delete comment
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
