import { Note } from '@/components/kit/note';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { cn } from '@/lib/utils';

import { count } from '../runs/runFormat';
import type { LadderModel } from './enrichmentModel';
import * as W from './enrichmentWords';

/**
 * **Depth on file** (board 6.3's ladder) — a promotion candidate's shape, drawn from props: one rung
 * per depth source, best first (core's `DEPTH_SOURCES`), each with its share of every body with a
 * depth (a bar on a track that is all of them), its bodies, and *This run*: how many bodies the run
 * moved onto (+) or off (−) the rung — the sign says it, nothing is lit (review 8).
 *
 * While the counts fill, *Bodies* and the bars wait (a dash), and a note says why; a run whose loader
 * didn't count its moves says so under the ladder. A rung is a stored figure's source, never a word
 * about the water (D3).
 */
export function DepthLadder({ model, className }: { model: LadderModel; className?: string }) {
  const num = 'font-(family-name:--family-mono) text-assist font-medium tabular-nums';
  return (
    <div
      data-slot="depth-ladder"
      className={cn('flex min-w-0 flex-col gap-(--space-2)', className)}
    >
      <Table inset aria-label={W.DEPTH_ON_FILE} className="table-fixed">
        <TableHeader>
          <TableRow>
            <TableHead className="w-[46%]">{W.SOURCE}</TableHead>
            <TableHead>
              <span
                title={model.total === null ? undefined : W.shareTip(model.total)}
                className="border-0 border-b border-dotted border-fg3"
              >
                {W.SHARE}
              </span>
            </TableHead>
            <TableHead align="end" className="w-[4.125rem]">
              {W.LADDER_BODIES}
            </TableHead>
            {model.showMoves && (
              <TableHead align="end" className="w-[4rem]">
                {W.LADDER_THIS_RUN}
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {model.rungs.map((r) => {
            const moved = r.move === null ? '' : W.move(r.move);
            return (
              <TableRow key={r.source} data-slot="ladder-rung" data-source={r.source}>
                <TableCell className="truncate whitespace-nowrap">{r.label}</TableCell>
                <TableCell>
                  <span aria-hidden="true" className="block h-(--space-1) w-full bg-panel">
                    <span
                      data-slot="ladder-bar"
                      className="block h-full bg-fg3"
                      style={{ width: `${r.share === null ? 0 : r.share * 100}%` }}
                    />
                  </span>
                </TableCell>
                <TableCell align="end" data-slot="ladder-bodies" className={cn(num, 'text-fg2')}>
                  {r.bodies === null ? '—' : count(r.bodies)}
                </TableCell>
                {model.showMoves && (
                  <TableCell
                    align="end"
                    data-slot="ladder-move"
                    className={cn(num, 'text-fg3')}
                    {...(moved !== '' && { 'aria-label': W.ladderMovesLabel(r.label, moved) })}
                  >
                    {model.movesRecorded ? moved : '—'}
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {model.total === null && model.counting && (
        <p data-slot="ladder-counting" className="m-0 text-assist text-fg3">
          {W.LADDER_COUNTING}
        </p>
      )}
      {model.showMoves && !model.movesRecorded && (
        <Note data-slot="ladder-not-recorded">{W.LADDER_NOT_RECORDED}</Note>
      )}
    </div>
  );
}
