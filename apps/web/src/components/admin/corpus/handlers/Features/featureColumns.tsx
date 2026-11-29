import { SearchMark } from '@/components/kit/search-mark';

import type { TaskColumn } from '../../list/TaskTable';
import { COLUMN_HEADS } from '../../words/corpusWords';
import { FeatureThumb } from './FeatureThumb';
import { featureCard, typeWords } from './featuresModel';
import { FEATURE_WORDS as W } from './featureWords';

/** The card's thumbnail, px: square, beside its four lines (the board's is 120 beside a 2-up grid). */
export const FEATURE_THUMB = 76;

/**
 * **Known features' columns** (board 4.10) as the frame's table draws a lane: each row a card — the
 * shape's thumbnail, then the kind (the hazard ink, the board's red kicker), the title (its bay's
 * name, else its lake's: no name is stored, GR44), its lake when the title is a bay's, where it came
 * from, and on the *Demoted* tab when it came off. One card a row at the list's width: the board's
 * two-up grid is drawn in a pane twice as wide.
 */
export const KNOWN_FEATURE_COLUMNS: readonly TaskColumn[] = [
  {
    head: COLUMN_HEADS.knownFeatures[0] ?? '',
    width: '6rem',
    className: 'align-top',
    skeleton: { width: '4.75rem', className: 'h-[4.75rem]' },
    cell: ({ row }) =>
      row.lane !== 'knownFeatures' ? null : (
        <FeatureThumb
          rings={row.thumb}
          size={FEATURE_THUMB}
          label={W.thumb(typeWords(row.type), row.title)}
        />
      ),
  },
  {
    head: COLUMN_HEADS.knownFeatures[1] ?? '',
    width: null,
    className: 'min-w-0 align-top',
    skeleton: { width: '10rem' },
    cell: ({ row, q }) => {
      if (row.lane !== 'knownFeatures') return null;
      const card = featureCard(row);
      return (
        <div data-slot="corpus-row-feature" className="flex min-w-0 flex-col gap-(--space-1)">
          <span className="truncate text-kick leading-none font-semibold tracking-kick text-bad uppercase in-data-[dim]:text-fg3">
            {card.kicker}
          </span>
          <span className="break-words text-body leading-snug font-medium text-fg">
            <SearchMark text={card.title} query={q} />
          </span>
          {card.lake !== null && (
            <span className="truncate text-assist leading-list text-fg2">
              <SearchMark text={card.lake} query={q} />
            </span>
          )}
          <span
            data-slot="corpus-row-source"
            className="truncate text-assist leading-list text-fg3"
          >
            {card.source}
          </span>
          {card.demoted !== null && (
            <span
              data-slot="corpus-row-demoted"
              className="truncate text-assist leading-list text-fg3"
            >
              {card.demoted}
            </span>
          )}
        </div>
      );
    },
  },
];
