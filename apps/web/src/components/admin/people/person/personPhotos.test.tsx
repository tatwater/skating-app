import { PERSON_HISTORY_GROUPS } from '@skating/core';
import { render } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadPhotosAtOnce, photosIn } from '@/test/loadedPhotos';

import { HistoryFilterPanel } from '../../history/HistoryFilterParts';
import { NO_FILTER } from '../../history/historyFilter';
import { stubLayout } from '../list/testLayout';
import { DecisionsBlock, HistoryBlock } from './PersonFeeds';
import { NOW, ROB, ROB_HISTORY, SARAH_DECISIONS } from './personFixtures';
import { type ActionRow, statusNoteWords } from './personModel';
import { staffOf } from './usePersonHistoryControls';

/** Whoever acted is drawn with their own photo, wherever the person page names them. */

beforeAll(stubLayout);
loadPhotosAtOnce();

const PHOTO = 'https://img.example/teagan.jpg';
const withPhoto = (row: ActionRow | undefined): ActionRow => {
  if (!row?.actor) throw new Error('the fixture’s row has no actor');
  return { ...row, actor: { ...row.actor, profileImageUrl: PHOTO } };
};

describe('photos on the person page', () => {
  it('History draws the photo of whoever acted, and initials for someone without one', () => {
    const acted = ROB_HISTORY.rows.filter((r) => r.actor !== null);
    const [first, second] = acted;
    const { container } = render(
      <HistoryBlock
        history={{ ...ROB_HISTORY, rows: [withPhoto(first), second as ActionRow] }}
        now={NOW}
        onUndo={vi.fn()}
      />,
    );
    expect(photosIn(container)).toEqual([PHOTO, null]);
  });

  it('Decisions draws it too', () => {
    const { container } = render(
      <DecisionsBlock
        decisions={{ ...SARAH_DECISIONS, rows: [withPhoto(SARAH_DECISIONS.rows[0])] }}
        thisWeek={null}
        now={NOW}
        onUndo={vi.fn()}
      />,
    );
    expect(photosIn(container)).toEqual([PHOTO]);
  });

  it('the filter’s Who offers each staffer by their photo', () => {
    const { people } = staffOf([withPhoto(ROB_HISTORY.rows.find((r) => r.actor !== null))]);
    const { container } = render(
      <HistoryFilterPanel
        filter={NO_FILTER}
        groups={PERSON_HISTORY_GROUPS}
        who={people}
        machine={false}
        onChange={vi.fn()}
      />,
    );
    expect(photosIn(container)).toEqual([PHOTO]);
  });

  it('a suspension’s words carry the photo of whoever set it', () => {
    const note = ROB.statusNote;
    if (!note?.by) throw new Error('the fixture’s note names no one');
    const words = statusNoteWords({ ...note, by: { ...note.by, profileImageUrl: PHOTO } }, NOW);
    expect(words.by).toMatchObject({ src: PHOTO });
  });
});
