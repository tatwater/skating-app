import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faKey } from '@fortawesome/sharp-light-svg-icons';
import { useId, useState } from 'react';
import { dayMonthYear } from '../../admin/shell/timeWords';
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
import { Button } from '../../kit/button';
import { Input } from '../../kit/input';
import { Section } from '../../kit/section-slug';
import { Actions, Block, BlockText, Row, Rows } from './SettingsParts';

/** The most passkeys Clerk keeps on one account. */
export const PASSKEY_LIMIT = 10;

/** One passkey, as the list shows it: its name, and two instants. */
export interface PasskeyRow {
  id: string;
  /** Clerk names a new one after the device or password manager; `null` if it couldn't. */
  name: string | null;
  createdAt: number;
  lastUsedAt: number | null;
}

/** What the block is doing: nothing, adding one, or working on one of the rows. */
export type PasskeysBusy =
  | { kind: 'adding' }
  | { kind: 'renaming'; id: string }
  | { kind: 'removing'; id: string }
  | null;

export interface PasskeysSectionProps {
  passkeys: readonly PasskeyRow[];
  /** Whether this browser can make a passkey. The list shows either way. */
  supported: boolean;
  busy: PasskeysBusy;
  onAdd: () => void;
  /** Resolves `true` once the name is saved, which closes the field. */
  onRename: (id: string, name: string) => Promise<boolean>;
  /** Resolves `true` once it's gone, which closes the confirm. */
  onRemove: (id: string) => Promise<boolean>;
  /** The zone the days are read in: the viewer's own, or a story's pin. */
  timeZone?: string;
  /** Where the confirm portals to (a story's themed quad); the page's body otherwise. */
  container?: HTMLElement | null;
}

const passkeyName = (row: PasskeyRow) => row.name?.trim() || 'Passkey';

/**
 * **Passkeys** (Settings › Account), props only: each passkey on the account with when it was
 * added and last used, a rename in place, a remove behind a confirm, and *Add a passkey* until the
 * account holds {@link PASSKEY_LIMIT}. The emailed code always stays, so removing the last passkey
 * never locks anyone out, and the words say so. A refusal is the page's toast, never a line here.

 *
 * One block per way of signing in: the phone number is the block beside this one (`PhoneSection`).
 */
export function PasskeysSection({
  passkeys,
  supported,
  busy,
  onAdd,
  onRename,
  onRemove,
  timeZone,
  container,
}: PasskeysSectionProps) {
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  // The row buttons' labels are fixed words, and each points at its row's name: a label is copied
  // into Sentry's click breadcrumbs, and a passkey's name ("Kate's Pixel") is the person's.
  const nameIds = useId();
  const full = passkeys.length >= PASSKEY_LIMIT;
  const inert = busy !== null;

  const save = async () => {
    if (!editing) return;
    const name = editing.name.trim();
    if (name.length === 0) return;
    if (await onRename(editing.id, name)) setEditing(null);
  };

  return (
    <Section title="Passkeys" className="ph-no-capture">
      <Block>
        <BlockText muted>
          A passkey signs you in with your device’s screen lock or a security key, instead of
          waiting for a code. Gli never sees your fingerprint or face. You can still sign in with a
          code sent to your email.
        </BlockText>
        {passkeys.length > 0 && (
          <Rows label="Passkeys">
            {passkeys.map((row, index) => {
              const name = passkeyName(row);
              const renaming = editing?.id === row.id;
              const nameId = `${nameIds}-${index}`;
              return (
                <Row
                  key={row.id}
                  label={name}
                  labelId={nameId}
                  sub={
                    row.lastUsedAt === null
                      ? 'Not used yet'
                      : `Last used ${dayMonthYear(row.lastUsedAt, timeZone)}`
                  }
                  action={
                    renaming ? (
                      <>
                        <Button
                          size="sm"
                          variant="primary"
                          loading={busy?.kind === 'renaming' && busy.id === row.id}
                          disabled={inert || editing.name.trim().length === 0}
                          onClick={() => void save()}
                        >
                          Save
                        </Button>
                        <Button size="sm" disabled={inert} onClick={() => setEditing(null)}>
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          disabled={inert}
                          aria-label="Rename passkey"
                          aria-describedby={nameId}
                          onClick={() => setEditing({ id: row.id, name: row.name ?? '' })}
                        >
                          Rename
                        </Button>
                        <AlertDialog
                          open={confirming === row.id}
                          onOpenChange={(open) => setConfirming(open ? row.id : null)}
                        >
                          <AlertDialogTrigger
                            disabled={inert}
                            aria-label="Remove passkey"
                            aria-describedby={nameId}
                            render={<Button size="sm" variant="danger" />}
                          >
                            Remove
                          </AlertDialogTrigger>
                          <AlertDialogContent container={container}>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Remove this passkey?</AlertDialogTitle>
                              <AlertDialogDescription>
                                You won’t be able to sign in with {name} anymore. You can still sign
                                in with a code sent to your email.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel />
                              <AlertDialogAction
                                loading={busy?.kind === 'removing' && busy.id === row.id}
                                onClick={async () => {
                                  if (await onRemove(row.id)) setConfirming(null);
                                }}
                              >
                                Remove passkey
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </>
                    )
                  }
                >
                  {renaming ? (
                    <Input
                      aria-label="Passkey name"
                      value={editing.name}
                      autoFocus
                      disabled={inert}
                      onValueChange={(next) => setEditing({ id: row.id, name: next })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void save();
                        if (e.key === 'Escape') setEditing(null);
                      }}
                    />
                  ) : (
                    `Added ${dayMonthYear(row.createdAt, timeZone)}`
                  )}
                </Row>
              );
            })}
          </Rows>
        )}
        {!supported ? (
          <BlockText muted>This browser can’t make passkeys.</BlockText>
        ) : full ? (
          <BlockText muted>
            That’s {PASSKEY_LIMIT} passkeys, the most an account can hold. Remove one to add
            another.
          </BlockText>
        ) : (
          <Actions>
            <Button
              loading={busy?.kind === 'adding'}
              disabled={inert}
              onClick={onAdd}
              data-attr="settings-passkey-add"
            >
              <FontAwesomeIcon icon={faKey} aria-hidden="true" />
              Add a passkey
            </Button>
          </Actions>
        )}
      </Block>
    </Section>
  );
}
