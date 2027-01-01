import {
  ACCIDENT_QUESTIONS,
  ACCIDENT_RESCUE_MAX_CHARS,
  ACCIDENT_STORY_TITLE,
  type AccidentRow,
} from '@skating/core';
import { Link } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';

import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { Button } from '../../kit/button';
import { Textarea } from '../../kit/textarea';
import { CardSection } from '../panels/InsetCard';
import { panelTriggerProps } from '../panels/panelNavigation';

/** The spot, as an ordinary hazard of the lake's: the pin to open, and its place in the lake's own words. */
export interface AccidentStorySpot {
  hazardId: string;
  /** "In the Narrows, by Shaker Bridge"; absent where nothing nearby has a name. */
  place?: string;
}

/** *What happened*, already in words: core's lead, time, rows and rescue date. */
export interface AccidentStoryData {
  /** "Pat went through the ice." */
  lead: string;
  /** "around noon on Saturday". */
  when: string;
  /** Where they went through; `null` when they put no spot on the map. */
  spot: AccidentStorySpot | null;
  rows: readonly AccidentRow[];
  /** "Rescue details added Jan 11", once there are any. */
  rescueLine: string | null;
  /** Who helped, as the author wrote it: what their own editor opens on. */
  rescue: string | null;
}

/**
 * *What happened* on an open report (D503): who went in, about when, and what the author said of it,
 * with no blank for what they didn't. How everyone is isn't here for anybody, the author included, unless
 * a moderator shows it: then it's the first row, and the same for all of them.
 */
export function AccidentStory({
  story,
  onSaveRescue,
}: {
  story: AccidentStoryData;
  /** The author's own: who helped, any time later. `false` when it didn't save. */
  onSaveRescue?: (rescue: string | null) => Promise<boolean>;
}) {
  return (
    <CardSection
      label={ACCIDENT_STORY_TITLE}
      className="ph-no-capture border-0 border-s-(length:--stroke-note) border-solid border-warn ps-(--space-3)"
    >
      <div data-slot="accident-story" className="flex flex-col gap-(--space-4)">
        <p className="m-0 text-body leading-body text-fg [text-wrap:pretty]">
          <strong className="font-semibold">{story.lead}</strong>{' '}
          <span className="text-fg1">{sentence(story.when)}</span>
        </p>
        {(story.rows.length > 0 || story.spot !== null) && (
          <dl className="m-0 flex flex-col gap-(--space-3)">
            {story.spot !== null && <Where spot={story.spot} />}
            {story.rows.map((row) => (
              <div key={row.label} className="flex flex-col gap-[0.1875rem]">
                <dt className="text-[0.75rem] text-fg3">{row.label}</dt>
                {row.value !== undefined && (
                  <dd className="m-0 text-row leading-body text-fg1">{row.value}</dd>
                )}
                {row.note !== undefined && (
                  <dd className="m-0 text-row leading-body whitespace-pre-wrap text-fg1 [text-wrap:pretty]">
                    {row.note}
                  </dd>
                )}
              </div>
            ))}
          </dl>
        )}
        {story.rescueLine !== null && (
          <p className="-mt-(--space-2) mb-0 text-[0.78125rem] text-fg3">{story.rescueLine}</p>
        )}
        {onSaveRescue !== undefined && <RescueEditor rescue={story.rescue} onSave={onSaveRescue} />}
      </div>
    </CardSection>
  );
}

/** First of the rows: where to keep away from. The spot itself is on the map, a press away. */
function Where({ spot }: { spot: AccidentStorySpot }) {
  return (
    <div data-slot="accident-where" className="flex flex-col gap-[0.1875rem]">
      <dt className="text-[0.75rem] text-fg3">{ACCIDENT_WEB_WORDS.where}</dt>
      {spot.place !== undefined && (
        <dd className="m-0 text-row leading-body text-fg1">{spot.place}</dd>
      )}
      <dd className="m-0">
        <Link
          to="/hazard/$id"
          params={{ id: spot.hazardId }}
          data-attr="accident-spot-link"
          {...panelTriggerProps('hazard', spot.hazardId)}
          className="text-row text-fg1 underline decoration-line2 underline-offset-[3px] hover:decoration-fg2"
        >
          {ACCIDENT_WEB_WORDS.seeSpot}
        </Link>
      </dd>
    </div>
  );
}

const sentence = (words: string) => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;

/** The author's own small action, apart from *Edit report*: only these words change. */
function RescueEditor({
  rescue,
  onSave,
}: {
  rescue: string | null;
  onSave: (rescue: string | null) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const labelId = useId();
  const hintId = useId();
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const open = draft !== null;
  // Into the box as it opens, and back to the button as it closes.
  useEffect(() => {
    if (open) box.current?.querySelector('textarea')?.focus();
    else if (wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (draft === null) {
    return (
      <div>
        <Button
          ref={opener}
          size="xs"
          data-attr="accident-rescue-edit"
          aria-label={
            rescue === null
              ? undefined
              : `${ACCIDENT_WEB_WORDS.rescueChange}: ${ACCIDENT_QUESTIONS.rescue}`
          }
          onClick={() => setDraft(rescue ?? '')}
        >
          {rescue === null ? ACCIDENT_QUESTIONS.rescueLater : ACCIDENT_WEB_WORDS.rescueChange}
        </Button>
      </div>
    );
  }
  const words = draft.trim();
  const save = async () => {
    setBusy(true);
    const saved = await onSave(words === '' ? null : words);
    setBusy(false);
    if (saved) setDraft(null);
  };
  return (
    <div ref={box} data-slot="accident-rescue" className="flex flex-col gap-(--space-2)">
      <span id={labelId} className="text-row font-medium text-fg">
        {ACCIDENT_QUESTIONS.rescue}
      </span>
      <Textarea
        aria-labelledby={labelId}
        aria-describedby={hintId}
        rows={3}
        maxLength={ACCIDENT_RESCUE_MAX_CHARS}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <p id={hintId} className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]">
        {ACCIDENT_QUESTIONS.rescueThanks}
      </p>
      <div className="flex gap-(--space-2)">
        <Button
          size="sm"
          variant="primary"
          data-attr="accident-rescue-save"
          loading={busy}
          disabled={words === (rescue ?? '')}
          onClick={() => void save()}
        >
          {ACCIDENT_WEB_WORDS.rescueSave}
        </Button>
        <Button
          size="sm"
          data-attr="accident-rescue-cancel"
          disabled={busy}
          onClick={() => setDraft(null)}
        >
          {ACCIDENT_WEB_WORDS.rescueCancel}
        </Button>
      </div>
    </div>
  );
}
