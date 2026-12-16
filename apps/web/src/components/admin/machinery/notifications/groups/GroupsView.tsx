import { type ReactNode, useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { CheckboxRow } from '@/components/kit/checkbox';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/kit/dialog';
import { Field, FieldLabel, Input } from '@/components/kit/input';
import { Section } from '@/components/kit/section-slug';
import { SkeletonText } from '@/components/kit/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';

import {
  dayGridOf,
  deletionWords,
  draftOf,
  draftReady,
  type GroupDraft,
  type GroupMailDaysRead,
  type GroupMailDeletion,
  type SkatingGroupRow,
  STATE_CHOICES,
} from './groupsModel';
import * as G from './groupsWords';

/**
 * **The *Groups* tab, drawn** (B08-3a): what `GroupsPane` hands it.
 *
 * - **Skating groups** — every group Gli's member address belongs to: its name, posting address and
 *   states, *Test* and *Off* in its sub-line; *Edit* on each and *Add a group* for an admin, both
 *   opening the editor (a dialog: name, address, states, *Test group*, *Active*). A refusal is the
 *   write path's toast (D268): the editor stays open over what was typed.
 * - **Mail received** — the archive's day counter: each group and the unmatched row across the 14
 *   UTC days (said so in the title), the window's total, and what couldn't be fetched or came past the
 *   day's cap. Counts only.
 * - **Delete by address** (admins) — one sender's archived mail, after a confirm; the deletion's
 *   progress under the form, read live, never the address (the field clears once it landed).
 *
 * A read not in yet is its skeleton; a failed one (its toast said so) draws nothing for it.
 */
export type GroupsViewProps = {
  /** The groups, by name; `undefined` while loading or after a failed read. */
  groups: readonly SkatingGroupRow[] | undefined;
  groupsFailed: boolean;
  days: GroupMailDaysRead | undefined;
  daysFailed: boolean;
  /** The viewer holds `machinery.notifications`: the editor and the deletion are theirs. */
  canWrite: boolean;
  onSave: (draft: GroupDraft, id?: string) => Promise<boolean>;
  onDelete: (address: string) => Promise<boolean>;
  /** The deletion pressed from this tab, as it runs; `null` when none (or it isn't read yet). */
  deletion: GroupMailDeletion | null;
};

export function GroupsView(props: GroupsViewProps): ReactNode {
  const { groups, groupsFailed, days, daysFailed, canWrite } = props;
  // `null`: adding; a group: editing it; `undefined`: closed.
  const [editing, setEditing] = useState<SkatingGroupRow | null | undefined>(undefined);
  return (
    <div
      data-slot="groups-tab"
      className="flex min-h-0 flex-1 flex-col gap-(--space-7) overflow-y-auto px-gutter py-(--space-5)"
    >
      <Section
        title={G.LIST_TITLE}
        {...(groups !== undefined && { count: groups.length })}
        {...(canWrite && {
          end: (
            <Button size="xs" data-slot="group-add" onClick={() => setEditing(null)}>
              {G.ADD}
            </Button>
          ),
        })}
      >
        {groups === undefined ? (
          groupsFailed ? null : (
            <div
              aria-busy="true"
              data-slot="groups-loading"
              className="flex flex-col gap-(--space-2)"
            >
              <SkeletonText className="text-row" width="50%" />
              <SkeletonText className="text-row" width="40%" />
            </div>
          )
        ) : groups.length === 0 ? (
          <p data-slot="groups-none" className="m-0 text-body text-fg2">
            {G.NO_GROUPS}
          </p>
        ) : (
          <Table data-slot="groups-list">
            <TableHeader>
              <TableRow>
                <TableHead sticky={false}>{G.COL_NAME}</TableHead>
                <TableHead sticky={false}>{G.COL_ADDRESS}</TableHead>
                <TableHead sticky={false}>{G.COL_STATES}</TableHead>
                {canWrite && <TableHead sticky={false} align="end" aria-label={G.EDIT} />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g) => (
                <TableRow key={g.id} data-slot="group-row" dim={!g.active}>
                  <TableCell lead>
                    <span className="flex flex-col">
                      <span>{g.name}</span>
                      {(g.test || !g.active) && (
                        <span data-slot="group-flags" className="text-assist text-fg3">
                          {[g.test && G.TAG_TEST, !g.active && G.TAG_OFF]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell mono>{g.address}</TableCell>
                  <TableCell mono>{g.states.join(' ')}</TableCell>
                  {canWrite && (
                    <TableCell align="end">
                      <Button
                        size="xs"
                        variant="link"
                        data-slot="group-edit"
                        aria-label={G.editLabel(g.name)}
                        onClick={() => setEditing(g)}
                      >
                        {G.EDIT}
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Section title={G.DAYS_TITLE}>
        <DayGridTable groups={groups} days={days} failed={daysFailed || groupsFailed} />
      </Section>

      {canWrite && (
        <Section title={G.DELETE_TITLE}>
          <DeleteByAddress onDelete={props.onDelete} deletion={props.deletion} />
        </Section>
      )}

      <GroupEditor editing={editing} onClose={() => setEditing(undefined)} onSave={props.onSave} />
    </div>
  );
}

function DayGridTable({
  groups,
  days,
  failed,
}: {
  groups: readonly SkatingGroupRow[] | undefined;
  days: GroupMailDaysRead | undefined;
  failed: boolean;
}) {
  if (groups === undefined || days === undefined) {
    return failed ? null : (
      <div aria-busy="true" data-slot="days-loading">
        <SkeletonText className="text-row" width="60%" />
      </div>
    );
  }
  const grid = dayGridOf(groups, days);
  return (
    <div className="flex min-w-0 flex-col gap-(--space-2)">
      <div className="min-w-0 overflow-x-auto">
        <Table data-slot="days-grid">
          <TableHeader>
            <TableRow>
              <TableHead sticky={false}>{G.COL_NAME}</TableHead>
              {grid.days.map((d) => (
                <TableHead key={d.at} sticky={false} align="end">
                  {d.label}
                </TableHead>
              ))}
              <TableHead sticky={false} align="end">
                {G.COL_TOTAL}
              </TableHead>
              <TableHead sticky={false} align="end">
                {G.COL_FAILED}
              </TableHead>
              <TableHead sticky={false} align="end">
                <span title={G.CAPPED_WHAT}>{G.COL_CAPPED}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {grid.rows.map((row) => (
              <TableRow key={row.key} data-slot="days-row" data-group={row.key}>
                <TableCell lead {...(row.unmatched && { title: G.UNMATCHED_WHAT })}>
                  {row.name}
                </TableCell>
                {row.cells.map((count, i) => {
                  const day = grid.days[i];
                  return (
                    <TableCell
                      key={day?.at ?? i}
                      mono
                      align="end"
                      aria-label={G.cellLabel(row.name, day?.label ?? '', count)}
                    >
                      {count === 0 ? '·' : count.toLocaleString('en-US')}
                    </TableCell>
                  );
                })}
                <TableCell mono align="end" data-slot="days-total">
                  {row.total.toLocaleString('en-US')}
                </TableCell>
                <TableCell mono align="end" data-slot="days-failed">
                  {row.failed.toLocaleString('en-US')}
                </TableCell>
                <TableCell mono align="end" data-slot="days-capped">
                  {row.capped.toLocaleString('en-US')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {grid.empty && (
        <p data-slot="days-none" className="m-0 text-body text-fg2">
          {G.NONE_YET}
        </p>
      )}
    </div>
  );
}

function GroupEditor({
  editing,
  onClose,
  onSave,
}: {
  editing: SkatingGroupRow | null | undefined;
  onClose: () => void;
  onSave: (draft: GroupDraft, id?: string) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={editing !== undefined}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent data-slot="group-editor">
        {/* The popup's subtree unmounts while closed, so each opening starts from its group. */}
        {editing !== undefined && (
          <EditorBody
            key={editing?.id ?? 'new'}
            group={editing}
            busy={busy}
            onSubmit={async (draft) => {
              setBusy(true);
              const landed = await onSave(draft, editing?.id);
              setBusy(false);
              if (landed) onClose();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditorBody({
  group,
  busy,
  onSubmit,
}: {
  group: SkatingGroupRow | null;
  busy: boolean;
  onSubmit: (draft: GroupDraft) => void;
}) {
  const [draft, setDraft] = useState<GroupDraft>(() => draftOf(group));
  const set = (patch: Partial<GroupDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const ready = draftReady(draft);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) onSubmit(draft);
      }}
    >
      <DialogHeader>
        <DialogTitle>{group === null ? G.ADD_TITLE : G.editTitle(group.name)}</DialogTitle>
        <DialogDescription>{G.EDITOR_DESCRIPTION}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-(--space-4)">
        <Field>
          <FieldLabel>{G.NAME}</FieldLabel>
          <Input
            data-slot="group-name"
            value={draft.name}
            placeholder={G.NAME_PLACEHOLDER}
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel>{G.ADDRESS}</FieldLabel>
          <Input
            data-slot="group-address"
            inputMode="email"
            value={draft.address}
            placeholder={G.ADDRESS_PLACEHOLDER}
            onChange={(e) => set({ address: e.target.value })}
          />
        </Field>
        <fieldset className="m-0 flex flex-col gap-(--space-2) border-0 p-0">
          <legend className="mb-(--space-2) text-kick font-semibold tracking-kick text-fg2 uppercase">
            {G.STATES}
          </legend>
          <div className="flex flex-wrap gap-x-(--space-4) gap-y-(--space-2)">
            {STATE_CHOICES.map((code) => (
              <CheckboxRow
                key={code}
                data-slot={`group-state-${code}`}
                label={code}
                checked={draft.states.includes(code)}
                onCheckedChange={(on) =>
                  set({
                    states: on ? [...draft.states, code] : draft.states.filter((s) => s !== code),
                  })
                }
              />
            ))}
          </div>
        </fieldset>
        <CheckboxRow
          data-slot="group-test"
          label={G.TEST}
          description={G.TEST_WHAT}
          checked={draft.test}
          onCheckedChange={(on) => set({ test: on })}
        />
        <CheckboxRow
          data-slot="group-active"
          label={G.ACTIVE}
          description={G.ACTIVE_WHAT}
          checked={draft.active}
          onCheckedChange={(on) => set({ active: on })}
        />
      </DialogBody>
      <DialogFooter>
        <DialogClose render={<Button size="sm" disabled={busy} />}>{G.CANCEL}</DialogClose>
        <Button
          size="sm"
          variant="primary"
          type="submit"
          data-slot="group-save"
          disabled={!ready}
          loading={busy}
        >
          {G.SAVE}
        </Button>
      </DialogFooter>
    </form>
  );
}

function DeleteByAddress({
  onDelete,
  deletion,
}: {
  onDelete: (address: string) => Promise<boolean>;
  deletion: GroupMailDeletion | null;
}) {
  const [address, setAddress] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const typed = address.trim();
  return (
    <div className="flex min-w-0 flex-col gap-(--space-3)">
      <p className="m-0 text-body text-fg2">{G.DELETE_WHAT}</p>
      <form
        className="flex flex-wrap items-end gap-(--space-3)"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed !== '') setAsking(true);
        }}
      >
        <Field className="min-w-[16rem] flex-1">
          <FieldLabel>{G.DELETE_ADDRESS}</FieldLabel>
          <Input
            data-slot="delete-address"
            inputMode="email"
            autoComplete="off"
            value={address}
            placeholder={G.DELETE_PLACEHOLDER}
            onChange={(e) => setAddress(e.target.value)}
          />
        </Field>
        <Button size="sm" type="submit" data-slot="delete-press" disabled={typed === ''}>
          {G.DELETE}
        </Button>
      </form>
      {deletion !== null && (
        <p data-slot="deletion-progress" className="m-0 text-body text-fg1">
          {deletionWords(deletion)}
        </p>
      )}
      <AlertDialog
        open={asking}
        onOpenChange={(open) => {
          if (!open && !busy) setAsking(false);
        }}
      >
        <AlertDialogContent data-slot="delete-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{G.CONFIRM_TITLE}</AlertDialogTitle>
            <AlertDialogDescription>{G.CONFIRM_BODY}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel />
            <AlertDialogAction
              data-slot="delete-confirm-press"
              loading={busy}
              onClick={() => {
                if (busy) return;
                setBusy(true);
                void onDelete(typed).then((landed) => {
                  setBusy(false);
                  setAsking(false);
                  // Landed: the address leaves the screen (the request was to forget it).
                  if (landed) setAddress('');
                });
              }}
            >
              {G.CONFIRM}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
