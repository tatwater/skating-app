import {
  CAMERA_PERMISSIONS,
  type CameraPermission,
  MAX_CAMERA_ADDRESS_CHARS,
  MAX_CAMERA_CREDIT_CHARS,
  MAX_CAMERA_NAME_CHARS,
  MAX_CAMERA_NOTE_CHARS,
  MAX_CAMERA_OWNER_CHARS,
  MAX_CAMERA_PLACE_CHARS,
} from '@skating/core';
import { type ReactNode, useState } from 'react';

import { Button } from '@/components/kit/button';
import { CheckboxRow } from '@/components/kit/checkbox';
import { ChipInput } from '@/components/kit/chip-input';
import { Field, FieldLabel, Input } from '@/components/kit/input';
import { InsetCard, InsetCardFoot } from '@/components/kit/inset-card';
import { Kbd } from '@/components/kit/kbd';
import { RadioGroup, RadioRow } from '@/components/kit/radio';
import { Section } from '@/components/kit/section-slug';
import { Textarea } from '@/components/kit/textarea';
import { PERMISSION_WORDS } from '../../../cams/camWords';
import { TabBody } from '../tabParts';
import { CamText } from './CamText';
import {
  asKind,
  blockerOf,
  type CamDraft,
  type CamDraftKind,
  kindOf,
  needsChannel,
} from './camDraft';

/** Where an inset card sits over its tab. */
export const OVER_TAB = 'absolute -inset-x-(--space-2) -top-(--space-3) bottom-(--space-3)';

const KINDS: readonly { value: Exclude<CamDraftKind, 'feed'>; label: string }[] = [
  { value: 'youtube', label: 'A YouTube stream' },
  { value: 'still', label: 'A picture that keeps changing' },
  { value: 'link', label: 'Just a link to their page' },
];

const ADDRESS_LABEL: Record<Exclude<CamDraftKind, 'feed'>, string> = {
  youtube: 'The stream or its channel',
  still: 'The picture’s address',
  link: 'Their page',
};

/** Add a camera by pasting its address, or edit one. It asks only what the kind of camera needs. */
export function CamForm({
  adding,
  opensOn,
  busy,
  lake,
  also,
  onSave,
  onBack,
  back = adding ? 'Back to lake cams' : 'Back to the camera',
  className = OVER_TAB,
}: {
  adding: boolean;
  opensOn: CamDraft;
  busy: boolean;
  /** *Another lake*, for one that was put on the wrong one. */
  lake?: ReactNode;
  /** What *Save* does besides, beside it: where the camera moves. */
  also?: string | undefined;
  onSave: (draft: CamDraft) => void;
  onBack: () => void;
  back?: string;
  /** Where the card sits. */
  className?: string;
}) {
  const [draft, setDraft] = useState(opensOn);
  const set = (change: Partial<CamDraft>) => setDraft((d) => ({ ...d, ...change }));
  const kind = kindOf(draft);
  // A word typed and not added is neither kept nor dropped without a say.
  const [halfWord, setHalfWord] = useState('');
  const blocker =
    blockerOf(draft, !adding) ??
    (kind === 'youtube' && halfWord.trim() !== '' ? `Add “${halfWord.trim()}” or clear it` : null);
  const save = () => {
    if (blocker === null && !busy) onSave(draft);
  };
  const bind = (
    key: 'address' | 'channel' | 'name' | 'place' | 'ownerName' | 'page' | 'credit' | 'evidence',
  ) => ({ value: draft[key], onText: (text: string) => set({ [key]: text }) });
  const notes = (key: 'noLink' | 'toConfirm' | 'notes', label: string) => (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Textarea
        grows
        value={draft[key]}
        maxLength={MAX_CAMERA_NOTE_CHARS}
        onChange={(e) => set({ [key]: e.currentTarget.value })}
      />
    </Field>
  );
  return (
    <InsetCard
      data-slot="cam-form"
      back={back}
      onBack={onBack}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          save();
        }
        // Esc in a field leaves the field: it never throws away what was typed.
        if (
          e.key === 'Escape' &&
          e.target instanceof HTMLElement &&
          e.target.closest('input, textarea')
        ) {
          e.preventDefault();
          e.target.blur();
        }
      }}
      className={className}
      foot={
        <InsetCardFoot>
          <Button variant="primary" disabled={blocker !== null} loading={busy} onClick={save}>
            {adding ? 'Add it' : 'Save'}
            <Kbd variant="dim" aria-hidden="true">
              ⌘⏎
            </Kbd>
          </Button>
          {(blocker ?? also) !== undefined && (
            <span className="min-w-0 text-assist leading-snug text-fg3">{blocker ?? also}</span>
          )}
        </InsetCardFoot>
      }
    >
      <TabBody className="pb-(--space-8)">
        {kind !== 'feed' && (
          <Section title="Where it is online">
            <div className="flex min-w-0 flex-col gap-(--space-4)">
              <CamText
                {...bind('address')}
                label={adding ? 'Address' : ADDRESS_LABEL[kind]}
                maxLength={MAX_CAMERA_ADDRESS_CHARS}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                {...(adding && { placeholder: 'Paste it here' })}
              />
              {draft.address.trim() !== '' && (
                <RadioGroup
                  aria-label="What it is"
                  value={kind}
                  onValueChange={(v) =>
                    setDraft((d) => asKind(d, v as Exclude<CamDraftKind, 'feed'>, !adding))
                  }
                >
                  {KINDS.map((k) => (
                    <RadioRow key={k.value} {...k} />
                  ))}
                </RadioGroup>
              )}
              {needsChannel(draft) && (
                <CamText
                  {...bind('channel')}
                  label="Channel"
                  maxLength={MAX_CAMERA_ADDRESS_CHARS}
                  hint="A stream’s address changes when it restarts, so we go by the channel. On its page: more, Share channel, Copy channel ID."
                  spellCheck={false}
                />
              )}
              {kind === 'youtube' && (
                <>
                  <div className="flex min-w-0 flex-col gap-(--space-1_5)">
                    <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
                      Words its title always has
                    </span>
                    <ChipInput
                      aria-label="Words its title always has"
                      placeholder="Add a word"
                      value={draft.matchWords}
                      maxLength={MAX_CAMERA_NAME_CHARS}
                      onQueryChange={setHalfWord}
                      onValueChange={(matchWords) => set({ matchWords: [...matchWords] })}
                    />
                  </div>
                  <CheckboxRow
                    label="It’s the only stream on the channel"
                    checked={draft.onlyStream}
                    onCheckedChange={(onlyStream) => set({ onlyStream })}
                  />
                </>
              )}
              {kind === 'still' && (
                <CheckboxRow
                  label="Their robots.txt says not to fetch it"
                  description="Then we only link to their page"
                  checked={draft.robotsSayNo}
                  onCheckedChange={(robotsSayNo) => set({ robotsSayNo })}
                />
              )}
              {kind !== 'link' && (
                <CamText
                  {...bind('page')}
                  label="The owner’s page"
                  maxLength={MAX_CAMERA_ADDRESS_CHARS}
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </div>
          </Section>
        )}
        <Section title="What skaters read">
          <div className="flex min-w-0 flex-col gap-(--space-4)">
            <CamText {...bind('name')} label="Name" maxLength={MAX_CAMERA_NAME_CHARS} />
            <CamText
              {...bind('place')}
              label="Where it is"
              maxLength={MAX_CAMERA_PLACE_CHARS}
              placeholder="On the beach house roof"
            />
            <CamText {...bind('ownerName')} label="Owner" maxLength={MAX_CAMERA_OWNER_CHARS} />
            <CamText {...bind('credit')} label="Credit line" maxLength={MAX_CAMERA_CREDIT_CHARS} />
            {kind === 'feed' && (
              <CamText
                {...bind('page')}
                label="The owner’s page"
                maxLength={MAX_CAMERA_ADDRESS_CHARS}
                inputMode="url"
              />
            )}
            <CheckboxRow
              label="The lake is hard to see in it"
              checked={draft.weakView}
              onCheckedChange={(weakView) => set({ weakView })}
            />
          </div>
        </Section>
        <Section title="Why we may show it">
          <div className="flex min-w-0 flex-col gap-(--space-4)">
            <RadioGroup
              aria-label="Why we may show it"
              value={draft.basis}
              onValueChange={(v) => set({ basis: v as CameraPermission })}
            >
              {CAMERA_PERMISSIONS.map((v) => (
                <RadioRow key={v} value={v} label={PERMISSION_WORDS[v]} />
              ))}
            </RadioGroup>
            <CamText
              {...bind('evidence')}
              label="Where it says so"
              maxLength={MAX_CAMERA_NOTE_CHARS}
            />
            <Field>
              <FieldLabel>Looked on</FieldLabel>
              <Input
                type="date"
                className="w-auto self-start font-(family-name:--family-mono)"
                value={draft.lookedOn}
                onChange={(e) => set({ lookedOn: e.currentTarget.value })}
              />
            </Field>
            {(kind === 'still' || kind === 'feed') && (
              <CheckboxRow
                label="Show only its newest picture"
                description="Skaters can’t look back through its last day. Saving this deletes the earlier pictures we have."
                checked={draft.newestOnly}
                onCheckedChange={(newestOnly) => set({ newestOnly })}
              />
            )}
          </div>
        </Section>
        <Section title="Staff only">
          <div className="flex min-w-0 flex-col gap-(--space-4)">
            <CheckboxRow
              label="It’s at somebody’s home"
              description="Skaters never see where it stands"
              checked={draft.privateHome}
              onCheckedChange={(privateHome) => set({ privateHome })}
            />
            {/* Only where there's one to clear: a page that has gone bad may be put right, or changed. */}
            {opensOn.noLink !== '' && notes('noLink', 'Why we don’t link to their page')}
            {notes('toConfirm', 'Still to settle')}
            {notes('notes', 'Notes')}
          </div>
        </Section>
        {lake}
      </TabBody>
    </InsetCard>
  );
}
