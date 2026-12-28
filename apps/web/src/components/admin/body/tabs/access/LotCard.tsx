import { AUDIT_REASON_MAX, MAX_PLACE_NAME_CHARS } from '@skating/core';
import { type FormEvent, type ReactNode, useState } from 'react';
import { isFailed, type Loadable } from '@/components/admin/reads/consoleReads';
import { Tag } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { Input } from '@/components/kit/input';
import { InsetCard, InsetCardFoot } from '@/components/kit/inset-card';
import { Kbd } from '@/components/kit/kbd';
import { Section } from '@/components/kit/section-slug';
import { Textarea } from '@/components/kit/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/kit/toggle-group';
import { UnavailableButton } from '@/components/kit/unavailable-button';
import { formatLatLng } from '@/lib/latLngText';
import { cn } from '@/lib/utils';
import { historyWhen } from '../../../shell/consoleTime';
import { LoadingLine } from '../tabStates';
import {
  alertLabel,
  capacityOf,
  draftOf,
  draftToSave,
  LOT_AMENITIES,
  LOT_WORDS,
  type LotCardData,
  type LotDraft,
  type LotExpected,
  leftLine,
  lotTitle,
  nameTooLongWords,
  sameAsStored,
  sourceTag,
  takesWords,
} from './lotCardModel';

/**
 * **A lot's card** (boards *5.4.4 Access | Edit a Lot*, *| Remove a Lot*, *| Lots | States*): opened
 * from the lot's mark on the map, an inset card over the Access tab. *Edit a lot* holds its name,
 * amenities, capacity, fee and the bodies it serves, with the put-ins that walk from it, and where
 * it is, with *Move* (founder, 2026-12-28), which turns to the map; saving
 * asks no reason and makes the lot official. *Remove lot* turns the card to what removing takes —
 * the lot off the map everywhere, each put-in's walk, the alerts on it — and asks why. A viewer
 * who can't edit access reads the same card with no Save and no Remove. Props only: the wiring is
 * `useLotCard`'s.
 */

export interface LotCardProps {
  /** `accessPoints.lotCard`; `null` for a lot that no longer exists. */
  lot: Loadable<LotCardData | null>;
  /** The console's body: a put-in on another body is named with its body. */
  bodyId: string;
  now: number;
  timeZone?: string;
  onBack: () => void;
  /** Save every field, built on `expected`; resolves whether it landed. Absent: read-only. */
  onSave?: (fields: LotExpected, expected: LotExpected) => Promise<boolean>;
  /** Take it off the map, with why, built on `expected`; resolves whether it landed. */
  onRemove?: (reason: string, expected: LotExpected) => Promise<boolean>;
  /** Put it somewhere else, on the map. Rests while the card holds other changes: they'd be lost. */
  onMove?: (lot: LotCardData) => void;
}

/** A field's kicker over its control (the card's `.lf`). */
function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-(--space-1_5)">
      <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
        {label}
      </span>
      {children}
      {hint}
    </div>
  );
}

const HINT = 'text-assist leading-list text-fg3';

const CARD_PLACE = 'absolute -inset-x-(--space-2) -top-(--space-3) bottom-(--space-3)';

export function LotCard(props: LotCardProps) {
  const { lot, onBack } = props;
  if (lot === undefined || lot === null || isFailed(lot) || lot.status === 'hidden') {
    return (
      <InsetCard back={LOT_WORDS.back} onBack={onBack} className={CARD_PLACE}>
        <div data-slot="lot-card" className="flex flex-col gap-(--space-2) pb-(--space-5)">
          {lot === undefined ? (
            <>
              <LoadingLine width="10rem" />
              <LoadingLine width="14rem" />
            </>
          ) : (
            <p className={cn('m-0', HINT)}>
              {lot === null ? LOT_WORDS.gone : isFailed(lot) ? LOT_WORDS.failed : LOT_WORDS.hidden}
            </p>
          )}
        </div>
      </InsetCard>
    );
  }
  // A fresh draft for each state the lot is stored in: another staffer's edit, an Undo or this
  // card's own save reloads the fields.
  return <LotCardOpen key={JSON.stringify(lot.expected)} {...props} lot={lot} />;
}

function LotCardOpen({
  lot,
  bodyId,
  now,
  timeZone,
  onBack,
  onSave,
  onRemove,
  onMove,
}: Omit<LotCardProps, 'lot'> & { lot: LotCardData }) {
  const [mode, setMode] = useState<'edit' | 'remove'>('edit');
  const [draft, setDraft] = useState<LotDraft>(() => draftOf(lot));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = onSave !== undefined;
  const save = draftToSave(draft);
  const unchanged = sameAsStored(draft, lot);
  // Only a name this edit introduces is held to the cap, as the server holds it: a lot whose stored
  // name runs past it keeps that name through an edit around it.
  const tooLong =
    draft.name.trim() === (lot.name ?? '').trim() ? null : nameTooLongWords(draft.name);
  const badCapacity = capacityOf(draft.capacity) === undefined;
  const run = async (send: () => Promise<boolean>, after?: () => void) => {
    setBusy(true);
    try {
      if (await send()) after?.();
    } finally {
      setBusy(false);
    }
  };
  const submitEdit = (e?: FormEvent) => {
    e?.preventDefault();
    if (onSave === undefined || save === null || unchanged || tooLong !== null || busy) return;
    void run(() => onSave(save, lot.expected));
  };
  const submitRemove = () => {
    if (onRemove === undefined || reason.trim() === '' || busy) return;
    void run(() => onRemove(reason.trim(), lot.expected));
  };
  const removing = mode === 'remove';
  const foot = !editable ? (
    <InsetCardFoot>
      <Button onClick={onBack}>Close</Button>
    </InsetCardFoot>
  ) : removing ? (
    <InsetCardFoot
      end={
        <span className="flex items-center gap-(--space-2_5)">
          <Button variant="bare" disabled={busy} onClick={() => setMode('edit')}>
            Cancel
          </Button>
          <Button
            variant="danger"
            data-slot="lot-remove-confirm"
            disabled={reason.trim() === ''}
            loading={busy}
            onClick={submitRemove}
          >
            Remove lot
            <Kbd variant="dim" aria-hidden="true">
              ⌘⏎
            </Kbd>
          </Button>
        </span>
      }
    />
  ) : (
    <InsetCardFoot
      end={
        <span className="flex items-center gap-(--space-2_5)">
          <Button variant="bare" disabled={busy} onClick={onBack}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={`lot-form-${lot.id}`}
            data-slot="lot-save"
            disabled={save === null || unchanged || tooLong !== null}
            loading={busy}
          >
            Save
            <Kbd variant="dim" aria-hidden="true">
              ⏎
            </Kbd>
          </Button>
        </span>
      }
    >
      {onRemove && (
        <Button variant="danger" data-slot="lot-remove" onClick={() => setMode('remove')}>
          Remove lot
        </Button>
      )}
    </InsetCardFoot>
  );
  return (
    <InsetCard
      back={LOT_WORDS.back}
      onBack={onBack}
      className={CARD_PLACE}
      foot={foot}
      onKeyDown={(e) => {
        if (removing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          submitRemove();
        }
      }}
    >
      <div data-slot="lot-card" className="flex flex-col gap-(--space-4) pb-(--space-5)">
        <Subject
          lot={lot}
          kicker={!editable ? LOT_WORDS.read : removing ? LOT_WORDS.remove : LOT_WORDS.edit}
          removing={removing}
          now={now}
          timeZone={timeZone}
        />
        {removing ? (
          <RemoveBody
            lot={lot}
            bodyId={bodyId}
            now={now}
            timeZone={timeZone}
            reason={reason}
            onReason={setReason}
          />
        ) : (
          <form
            id={`lot-form-${lot.id}`}
            data-slot="lot-form"
            onSubmit={submitEdit}
            // ⏎ in a field saves (the board's key on Save), whichever control the browser counts
            // as the form's submitter.
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
                e.preventDefault();
                submitEdit();
              }
            }}
            className="flex flex-col gap-(--space-4)"
          >
            <Field
              label="Name"
              hint={
                tooLong !== null && (
                  <span data-slot="lot-name-long" className="text-assist leading-list text-bad">
                    {tooLong}
                  </span>
                )
              }
            >
              {editable ? (
                <Input
                  aria-label="Name"
                  maxLength={MAX_PLACE_NAME_CHARS}
                  aria-invalid={tooLong !== null || undefined}
                  value={draft.name}
                  placeholder={LOT_WORDS.namePlaceholder}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              ) : (
                <span className="text-body leading-list text-fg">{lot.name ?? 'None'}</span>
              )}
            </Field>
            <Field
              label="Where it is"
              hint={
                onMove &&
                !unchanged && (
                  <span data-slot="lot-move-first" className={HINT}>
                    {LOT_WORDS.moveFirst}
                  </span>
                )
              }
            >
              <span className="flex items-center justify-between gap-(--space-2)">
                <span
                  data-slot="lot-coord"
                  className="font-(family-name:--family-mono) text-row text-fg"
                >
                  {formatLatLng(lot.coord)}
                </span>
                {onMove && (
                  <Button
                    size="xs"
                    data-slot="lot-move"
                    disabled={!unchanged || busy}
                    onClick={() => onMove(lot)}
                  >
                    {LOT_WORDS.move}
                  </Button>
                )}
              </span>
            </Field>
            <Field label="Amenities">
              {/* biome-ignore lint/a11y/useSemanticElements: a row of toggles inside the card's form; a fieldset would draw its own frame */}
              <span
                role="group"
                aria-label="Amenities"
                className="flex flex-wrap gap-(--space-1_5)"
              >
                {LOT_AMENITIES.filter((a) => editable || draft.amenities.includes(a.key)).map(
                  (a) => {
                    const on = draft.amenities.includes(a.key);
                    return editable ? (
                      <Button
                        key={a.key}
                        size="xs"
                        variant={on ? 'primary' : 'outline'}
                        aria-pressed={on}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            amenities: on
                              ? draft.amenities.filter((x) => x !== a.key)
                              : [...draft.amenities, a.key],
                          })
                        }
                      >
                        {a.label}
                      </Button>
                    ) : (
                      <Tag key={a.key}>{a.label}</Tag>
                    );
                  },
                )}
                {!editable && draft.amenities.length === 0 && (
                  <span className="text-body text-fg3">None recorded</span>
                )}
              </span>
            </Field>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-(--space-3)">
              <Field
                label="Capacity"
                hint={
                  badCapacity && (
                    <span className="text-assist leading-list text-bad">{LOT_WORDS.capacity}</span>
                  )
                }
              >
                {editable ? (
                  <span className="flex items-center gap-(--space-2)">
                    <Input
                      aria-label="Capacity in cars"
                      inputMode="numeric"
                      value={draft.capacity}
                      onChange={(e) => setDraft({ ...draft, capacity: e.target.value })}
                    />
                    <span className="font-(family-name:--family-mono) text-kick text-fg3">
                      cars
                    </span>
                  </span>
                ) : (
                  <span className="text-body text-fg">
                    {lot.capacity === null ? 'Not recorded' : `${lot.capacity} cars`}
                  </span>
                )}
              </Field>
              <Field label="Fee">
                {editable ? (
                  <ToggleGroup
                    variant="well"
                    aria-label="Fee"
                    value={draft.fee === null ? 'unknown' : draft.fee ? 'paid' : 'free'}
                    onValueChange={(v) =>
                      setDraft({ ...draft, fee: v === 'unknown' ? null : v === 'paid' })
                    }
                  >
                    <ToggleGroupItem value="free">Free</ToggleGroupItem>
                    <ToggleGroupItem value="paid">Paid</ToggleGroupItem>
                    <ToggleGroupItem value="unknown">Unknown</ToggleGroupItem>
                  </ToggleGroup>
                ) : (
                  <span className="text-body text-fg">
                    {lot.fee === null ? 'Unknown' : lot.fee ? 'Paid' : 'Free'}
                  </span>
                )}
              </Field>
            </div>
            <Field
              label="Serves"
              hint={
                editable && draft.waterBodyIds.length > 1 ? (
                  <span className={HINT}>
                    {lot.bodiesCapped && `${LOT_WORDS.moreServed} `}
                    {LOT_WORDS.manyServed}
                  </span>
                ) : (
                  lot.bodiesCapped && <span className={HINT}>{LOT_WORDS.moreServed}</span>
                )
              }
            >
              <span className="flex flex-wrap items-center gap-(--space-1_5)">
                {lot.bodies
                  .filter((b) => draft.waterBodyIds.includes(b.id))
                  .map((b) => (
                    <span
                      key={b.id}
                      data-slot="lot-serves"
                      className="inline-flex h-(--size-btn-sm) items-center gap-(--space-1_5) bg-raise ps-(--space-2_5) pe-(--space-1) text-row text-fg shadow-[inset_0_0_0_var(--stroke-hair)_var(--line2)]"
                    >
                      {b.name ?? 'Unnamed body'}
                      {editable && draft.waterBodyIds.length > 1 ? (
                        <Button
                          size="icon-xs"
                          variant="bare"
                          aria-label={`Stop serving ${b.name ?? 'this body'}`}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              waterBodyIds: draft.waterBodyIds.filter((id) => id !== b.id),
                            })
                          }
                        >
                          ×
                        </Button>
                      ) : (
                        <span className="w-(--space-1_5)" />
                      )}
                    </span>
                  ))}
                {editable && (
                  <UnavailableButton size="xs" variant="bare" what={LOT_WORDS.addBody}>
                    Add a body
                  </UnavailableButton>
                )}
              </span>
            </Field>
            <PutInRows
              title="Put-ins it serves"
              lot={lot}
              line={(p) =>
                p.waterBodyId !== bodyId && p.bodyName !== null ? `On ${p.bodyName}` : null
              }
            />
            {editable && (
              <p data-slot="lot-official-note" className={cn('m-0', HINT)}>
                {lot.source === 'official' ? LOT_WORDS.official : LOT_WORDS.becomesOfficial}
              </p>
            )}
          </form>
        )}
      </div>
    </InsetCard>
  );
}

function Subject({
  lot,
  kicker,
  removing,
  now,
  timeZone,
}: {
  lot: LotCardData;
  kicker: string;
  removing: boolean;
  now: number;
  timeZone?: string | undefined;
}) {
  const sub = removing
    ? `Lot · ${lot.source === 'official' ? 'official' : 'from OpenStreetMap'}`
    : lot.name === null
      ? LOT_WORDS.unnamed
      : lot.source === 'official' && lot.edited !== null
        ? `Set by ${lot.edited.by?.displayName ?? 'someone'} · ${historyWhen(lot.edited.at, now, timeZone)}`
        : `Lot · ${lot.source === 'official' ? 'official' : 'from OpenStreetMap'}`;
  return (
    <div data-slot="lot-subject" className="flex flex-col gap-(--space-1_5)">
      <span className="text-kick leading-none font-semibold tracking-kick text-fg3 uppercase">
        {kicker}
      </span>
      <span className="text-h leading-(--lead-snug) font-medium text-fg">
        {lotTitle(lot)}
        <Tag className="ms-(--space-2)">{sourceTag(lot.source)}</Tag>
      </span>
      <span className={HINT}>{sub}</span>
    </div>
  );
}

function PutInRows({
  title,
  lot,
  line,
}: {
  title: string;
  lot: LotCardData;
  line: (p: LotCardData['putIns'][number]) => string | null;
}) {
  return (
    <Section
      title={title}
      count={lot.putIns.length}
      data-slot="lot-put-ins"
      end={lot.putInsCapped ? <span className={HINT}>{LOT_WORDS.more}</span> : undefined}
    >
      {lot.putIns.length === 0 ? (
        <span className={HINT}>None walks from this lot</span>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {lot.putIns.map((p) => {
            const sub = line(p);
            return (
              <li
                key={p.id}
                data-slot="lot-put-in"
                className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-(--space-3) gap-y-(--space-0_5) border-0 border-b border-dotted border-line py-(--space-1_5) last:border-b-0"
              >
                <span className="truncate text-row text-fg">{p.name ?? 'Unnamed put-in'}</span>
                <span className="font-(family-name:--family-mono) text-mono-sm text-fg1 tabular-nums">
                  {p.walkMeters === null ? (
                    <span className="text-fg3">No walk</span>
                  ) : (
                    <>
                      {p.atLeast && (
                        <span className="me-(--space-1) text-kick text-fg3">at least</span>
                      )}
                      {p.walkMeters.toLocaleString('en-US')}
                      <span className="ms-(--space-1_5) text-kick text-fg3">m</span>
                    </>
                  )}
                </span>
                {sub !== null && <span className={cn('col-span-2', HINT)}>{sub}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function RemoveBody({
  lot,
  bodyId,
  now,
  timeZone,
  reason,
  onReason,
}: {
  lot: LotCardData;
  bodyId: string;
  now: number;
  timeZone?: string | undefined;
  reason: string;
  onReason: (reason: string) => void;
}) {
  const takes = takesWords(lot);
  return (
    <div className="flex flex-col gap-(--space-4)">
      <div
        data-slot="lot-takes"
        className="flex flex-col gap-(--space-1_5) border border-solid border-bad-dim bg-bad-wash px-(--space-3) py-(--space-2_5)"
      >
        <span className="text-row leading-list font-medium text-fg">{takes.title}</span>
        <span className="text-assist leading-list text-fg2">{takes.line}</span>
      </div>
      <PutInRows title="Put-ins left with no lot" lot={lot} line={(p) => leftLine(p, bodyId)} />
      {(lot.alerts.length > 0 || lot.alertsCapped) && (
        <Section
          title="Alerts on this lot"
          count={lot.alerts.length}
          data-slot="lot-alerts"
          end={lot.alertsCapped ? <span className={HINT}>{LOT_WORDS.more}</span> : undefined}
        >
          <ul className="m-0 flex list-none flex-col p-0">
            {lot.alerts.map((a) => (
              <li
                key={a.id}
                data-slot="lot-alert"
                className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-(--space-3) gap-y-(--space-0_5) border-0 border-b border-dotted border-line py-(--space-1_5) last:border-b-0"
              >
                <span className="text-row text-fg">{alertLabel(a.reason)}</span>
                <span className="text-assist text-fg2">{LOT_WORDS.leaves}</span>
                <span className={cn('col-span-2', HINT)}>
                  {a.author?.displayName ?? 'A former account'} ·{' '}
                  {historyWhen(a.createdAt, now, timeZone)} · stays on their record, and comes back
                  if the lot does
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Field label={LOT_WORDS.reasonLabel}>
        <Textarea
          aria-label={LOT_WORDS.reasonLabel}
          placeholder={LOT_WORDS.reasonPlaceholder}
          maxLength={AUDIT_REASON_MAX}
          value={reason}
          onChange={(e) => onReason(e.target.value)}
        />
      </Field>
      <p className={cn('m-0', HINT)}>{LOT_WORDS.keepsSaved}</p>
    </div>
  );
}
