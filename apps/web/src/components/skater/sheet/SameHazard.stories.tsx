import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { Button } from '@/components/kit/button';
import { SkaterPair } from '../storySupport';
import { SAME_HAZARD_WORDS, type SameHazardQuestion, SameHazardView } from './SameHazard';

/** The report's question about a sighting that lies on a hazard already on the map. */
const meta = { title: 'Skater/New report — is that the one you mean' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const NOW = new Date(2027, 0, 16, 12).getTime();
const DAY = 86_400_000;
const onLook = fn();
const seen = (days: number) => ({
  type: 'open_water' as const,
  firstReportedAt: NOW - days * DAY,
  createdAt: NOW - days * DAY,
  lastConfirmedAt: NOW - days * DAY,
  confirmCount: 0,
});

const QUESTIONS: SameHazardQuestion[] = [
  {
    sighting: 'a',
    said: 'Open water, by the narrows',
    hazard: { id: 'h1', type: 'open_water', seen: seen(5) },
    told: {
      label: 'Open water / lead',
      where: 'By Shaker Bridge, the north one',
      drawn: 'A line about 400 ft long',
      called: 'Open water / lead · By Shaker Bridge, the north one',
    },
  },
  {
    sighting: 'b',
    said: 'Just skimmed over, north end',
    hazard: { id: 'h2', type: 'thin_ice', seen: { ...seen(0), type: 'thin_ice' } },
  },
];

function Asked({ questions }: { questions: SameHazardQuestion[] }) {
  const [answers, setAnswers] = useState<Record<string, string | null>>({});
  return (
    <div className="flex w-90 flex-col gap-(--space-2_5) p-(--space-3)">
      <SameHazardView
        questions={questions}
        before={new Set(questions.map((q) => q.sighting))}
        answers={answers}
        onAnswer={(sighting, id) =>
          setAnswers(({ [sighting]: _, ...was }) =>
            id === undefined ? was : { ...was, [sighting]: id },
          )
        }
        now={NOW}
        onLook={onLook}
      />
    </div>
  );
}

export const One: Story = {
  render: () => <SkaterPair>{() => <Asked questions={QUESTIONS.slice(0, 1)} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    const [first] = canvasElement.querySelectorAll<HTMLElement>('[data-slot="same-hazard"]');
    const q = within(first as HTMLElement);
    await expect(q.getByText(SAME_HAZARD_WORDS.unanswered)).toBeVisible();
    // Which of theirs it asks about, and which on the map it means.
    await expect(q.getByText(/^Open water, by the narrows\./)).toBeVisible();
    await expect(
      q.getByText(/^The one on the map: By Shaker Bridge, the north one · A line/),
    ).toBeVisible();
    // An answer changes the words and moves nothing they'd press next. Its own font first: the one it
    // stands in for wraps the question onto another line.
    await document.fonts.ready;
    const no = q.getByRole('button', { name: SAME_HAZARD_WORDS.no });
    const top = no.getBoundingClientRect().top;
    const { height } = (first as HTMLElement).getBoundingClientRect();
    await userEvent.click(q.getByRole('button', { name: SAME_HAZARD_WORDS.yes }));
    await expect(q.getByText(SAME_HAZARD_WORDS.same)).toBeVisible();
    await expect(no.getBoundingClientRect().top).toBe(top);
    await expect((first as HTMLElement).getBoundingClientRect().height).toBe(height);
    // And taken back by the same press, with nothing moved again.
    await userEvent.click(q.getByRole('button', { name: SAME_HAZARD_WORDS.yes }));
    await expect(q.getByText(SAME_HAZARD_WORDS.unanswered)).toBeVisible();
    await expect(no.getBoundingClientRect().top).toBe(top);
    await expect((first as HTMLElement).getBoundingClientRect().height).toBe(height);
    await userEvent.click(q.getByRole('button', { name: /See on map/ }));
    await expect(onLook).toHaveBeenCalledWith(expect.objectContaining({ id: 'h1' }));
  },
};

/** Two sightings on two hazards: each question says which sighting it's about. */
export const Two: Story = {
  render: () => <SkaterPair>{() => <Asked questions={QUESTIONS} />}</SkaterPair>,
  play: async ({ canvasElement }) => {
    const [first] = canvasElement.querySelectorAll<HTMLElement>('[data-slot="same-hazard"]');
    await expect(within(first as HTMLElement).getByText(/by the narrows/)).toBeVisible();
  },
};

const answer = fn();
/** A phone's column, scrolled to the spot's *Done*, with the rest of the form under the fold. */
function MarkedLow() {
  const [asked, setAsked] = useState(false);
  return (
    <div data-slot="column" className="relative h-90 w-90 overflow-y-auto bg-bg p-(--space-3)">
      <div className="h-180" />
      <Button data-attr="mark" onClick={() => setAsked(true)}>
        Done
      </Button>
      <SameHazardView
        questions={asked ? QUESTIONS.slice(0, 1) : []}
        answers={{}}
        onAnswer={answer}
        now={NOW}
        onLook={onLook}
      />
      <div className="h-180" />
    </div>
  );
}

/** One that comes up under the fold is brought into view, and read out. */
export const ComesUpBelowTheFold: Story = {
  render: () => <MarkedLow />,
  play: async ({ canvasElement }) => {
    answer.mockClear();
    const column = canvasElement.querySelector('[data-slot="column"]') as HTMLElement;
    const q = within(column);
    const done = q.getByRole('button', { name: 'Done' });
    done.scrollIntoView({ block: 'end' });
    const { top } = done.getBoundingClientRect();
    await userEvent.click(done);
    const question = await q.findByRole('group', { name: /Is that the one you mean/ });
    // Nothing moves under the press that brought it.
    await expect(done.getBoundingClientRect().top).toBe(top);
    await waitFor(() => {
      const [box, room] = [question, column].map((el) => el.getBoundingClientRect());
      expect((box as DOMRect).bottom).toBeLessThanOrEqual((room as DOMRect).bottom + 0.5);
    });
    await expect(q.getByRole('status')).toHaveTextContent(/Is that the one you mean\?$/);
    // A press straight after was on its way to something else.
    const yes = q.getByRole('button', { name: SAME_HAZARD_WORDS.yes });
    await userEvent.click(yes);
    await expect(answer).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 600));
    await userEvent.click(yes);
    await expect(answer).toHaveBeenCalledWith('a', 'h1');
  },
};
