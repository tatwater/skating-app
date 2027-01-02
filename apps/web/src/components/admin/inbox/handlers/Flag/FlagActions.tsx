import { AUDIT_REASON_MAX } from '@skating/core';
import { type ReactNode, type RefObject, useState } from 'react';

import { ActionBar, type ActionBarGroup, type ActionBarItem } from '@/components/kit/action-bar';

import { AskDialog } from '../../../people/person/AskDialog';
import { type FlagVerb, refusedWhy, targetNoun, verbGroups } from './flagModel';
import type { FlagItem } from './flagTypes';
import { FLAG_WORDS as W } from './flagWords';
import { twinStillShownLine } from './photoModel';
import { PHOTO_WORDS as P } from './photoWords';
import type { FlagWrite } from './useFlagWrites';

/**
 * **The flag handler's bar** (2.1: *Flag* Dismiss · *Report* Hide, Remove · *Author*; 2.6: *Alert*
 * Unpin, Retract · *Flag* Dismiss): the kit `ActionBar` at the inspector's foot, each button's key
 * its letter, acting only while the inspector pane has focus. A button is drawn only when the item's
 * `can` says `null` for its verb — a sentence is the server's refusal, and the button is not drawn
 * (D217), and the sentence stands where a whole group of them would be (D686); with nothing to draw
 * there is no bar at all (the viewer's own content, D269, included).
 *
 * - **A reason when something is taken away** (D226): Hide, Remove, Unpin and Retract ask it in the
 *   console's reason dialog (People's `AskDialog`, by import); Dismiss offers one but asks none;
 *   Restore gives back and acts on one press.
 * - **Which flags a lever closes** is in its dialog's words: Hide and Remove close every open flag
 *   on the content in every lane; Dismiss clears only this item's (the founder's rule).
 * - The dialog sends with ⌘⏎, leaves with Esc, and stays open over what was typed when its write is
 *   refused (the refusal is a toast, D268).
 */

export type FlagActionsProps = {
  item: Pick<FlagItem, 'can' | 'target' | 'flags'>;
  /** Runs a write; resolves whether it landed. */
  onWrite: (write: FlagWrite) => Promise<boolean>;
  /** The inspector pane the keys act in. */
  pane?: RefObject<HTMLElement | null>;
  /** The author menu, as a control in the bar (`inspector/AuthorMenu`). */
  author?: ReactNode;
};

/** The verbs that act on one press: each gives something back, or says what's been done. */
type AtOnce = 'restore' | 'fixed';
type Asking = Exclude<FlagVerb, AtOnce>;

const LABEL: Record<FlagVerb, string> = {
  dismiss: W.dismiss,
  fixed: W.fixed,
  hide: W.hide,
  remove: W.remove,
  restore: W.restore,
  pin: W.pin,
  unpin: W.unpin,
  retract: W.retract,
};

export function FlagActions({ item, onWrite, pane, author }: FlagActionsProps) {
  const [asking, setAsking] = useState<Asking | null>(null);
  const [open, setOpen] = useState(false);
  const [serial, setSerial] = useState(0);
  const [busy, setBusy] = useState<FlagVerb | null>(null);
  const groups = verbGroups(item);
  const why = refusedWhy(item);
  const refused =
    why.length === 0 ? null : (
      <div
        data-slot="flag-refused"
        className="flex flex-col gap-(--space-1) border-0 border-t border-solid border-line px-gutter py-(--space-3) text-row leading-list text-fg2"
      >
        {why.map((sentence) => (
          <span key={sentence}>{sentence}</span>
        ))}
      </div>
    );
  if (groups.length === 0) return refused;

  const run = async (verb: FlagVerb, write: FlagWrite): Promise<boolean> => {
    setBusy(verb);
    try {
      return await onWrite(write);
    } catch {
      // The write path says every refusal itself; a throw past it changed nothing.
      return false;
    } finally {
      setBusy(null);
    }
  };

  const press = (verb: FlagVerb) => {
    if (busy !== null) return;
    if (verb === 'restore' || verb === 'fixed') {
      void run(verb, { kind: verb });
      return;
    }
    setAsking(verb);
    setSerial((s) => s + 1);
    setOpen(true);
  };
  const photo = item.target.exists && item.target.targetType === 'photo';
  const what = (verb: FlagVerb): string =>
    photo && (verb === 'hide' || verb === 'remove' || verb === 'restore')
      ? P.what[verb]
      : W.what[verb];

  const barGroups: ActionBarGroup[] = groups.map((g) => ({
    id: g.id,
    label: g.label,
    items: g.verbs.map(
      (verb): ActionBarItem => ({
        id: verb,
        label: LABEL[verb],
        what: what(verb),
        onPress: () => press(verb),
        danger: verb === 'remove' || verb === 'retract',
        loading: busy === verb,
      }),
    ),
  }));
  if (author != null) {
    barGroups.push({
      id: 'author',
      label: W.groupAuthor,
      items: [{ kind: 'control', id: 'author', control: author }],
    });
  }

  const noun = item.target.exists ? targetNoun(item.target) : '';
  const withdrawn = item.target.exists && item.target.withdrawnAt !== null;
  const words =
    asking === null
      ? null
      : photo && (asking === 'hide' || asking === 'remove')
        ? photoDialogWords(
            asking,
            withdrawn,
            item.target.exists && item.target.targetType === 'photo'
              ? twinStillShownLine(item.target.photo)
              : null,
          )
        : dialogWords(
            asking,
            noun,
            item.flags.filter((f) => f.status === 'open').length,
            withdrawn,
          );

  return (
    <>
      {refused}
      <ActionBar
        data-slot="flag-actions"
        aria-label={W.bar}
        groups={barGroups}
        {...(pane !== undefined && { pane })}
      />
      {asking !== null && words !== null && (
        <AskDialog
          key={serial}
          open={open}
          onOpenChange={setOpen}
          title={words.title}
          description={words.body}
          confirm={LABEL[asking]}
          reason={asking === 'dismiss' ? 'optional' : true}
          reasonLabel={asking === 'dismiss' ? W.reasonOptional : W.reasonLabel}
          // The server's cap on an audit reason: an over-long one is stopped here, not refused.
          maxLength={AUDIT_REASON_MAX}
          destructive={asking === 'remove' || asking === 'retract'}
          onConfirm={async (reason) => {
            const landed = await run(asking, writeOf(asking, reason));
            return landed ? 'landed' : 'refused';
          }}
        />
      )}
    </>
  );
}

/** The write a verb's dialog sends, with what was typed. */
export function writeOf(verb: Asking, reason: string): FlagWrite {
  switch (verb) {
    case 'dismiss':
      return reason.trim() === '' ? { kind: 'dismiss' } : { kind: 'dismiss', reason };
    case 'hide':
      return { kind: 'takeDown', status: 'hidden', reason };
    case 'remove':
      return { kind: 'takeDown', status: 'removed', reason };
    case 'pin':
      return { kind: 'alert', verb: 'pin', reason };
    case 'unpin':
      return { kind: 'alert', verb: 'unpin', reason };
    case 'retract':
      return { kind: 'alert', verb: 'retract', reason };
  }
}

/**
 * A photo takedown's title and words, as the dev proof showed a takedown: off its link now and shown
 * to no one, though a device that already opened it may keep it a while; a hide restorable at any
 * time, a removal deleted for good in 30 days unless restored; and the flags it closes. When the same
 * image is still shown on another photo, one sentence more says it stays up there.
 */
export function photoDialogWords(
  verb: 'hide' | 'remove',
  /** Its uploader withdrew it: the decision is kept on their record; nothing comes back. */
  withdrawn = false,
  /** {@link twinStillShownLine}: the same image still shown elsewhere, or `null`. */
  twinStillShown: string | null = null,
): { title: string; body: string } {
  const title = verb === 'hide' ? P.hideTitle : P.removeTitle;
  const body = withdrawn
    ? W.withdrawnTakeDownBody
    : `${P.offNow} ${verb === 'hide' ? P.hideAfter : P.removeAfter} ${P.closesFlags}`;
  return { title, body: twinStillShown === null ? body : `${body} ${twinStillShown}` };
}

/** A dialog's title and words: what the lever does, and which flags it closes. */
export function dialogWords(
  verb: Asking,
  noun: string,
  flags: number,
  /** Its author withdrew it: a takedown keeps a decision on the record and brings nothing back. */
  withdrawn = false,
): { title: string; body: string } {
  const takeDown = withdrawn ? W.withdrawnTakeDownBody : W.takeDownBody;
  switch (verb) {
    case 'dismiss':
      return { title: W.dismissTitle, body: W.dismissBody(flags) };
    case 'hide':
      return { title: W.hideTitle(noun), body: takeDown };
    case 'remove':
      return { title: W.removeTitle(noun), body: takeDown };
    case 'pin':
      return { title: W.pinTitle, body: W.pinBody };
    case 'unpin':
      return { title: W.unpinTitle, body: W.unpinBody };
    case 'retract':
      return { title: W.retractTitle, body: W.retractBody };
  }
}
