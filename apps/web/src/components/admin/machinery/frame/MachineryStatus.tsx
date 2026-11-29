import { StatusLamp, StatusText } from '@/components/kit/status-bar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';

import { useTickingNow } from '../../body/tabs/tabParts';
import { ConsoleStatus } from '../../shell/ConsoleShell';
import { useHealthSummary } from '../healthSummary';
import { useMachineryLanes } from '../MachineryRoute';
import { clock } from '../runs/runFormat';
import {
  asOfWords,
  LOOK_NOTE,
  moreWords,
  NOTHING_LOOK_NOTE,
  NOTHING_RUNNING,
  runningSinceWords,
  runningWords,
  updatedWords,
} from './frameWords';
import { type LampView, lampOf } from './lampModel';

/**
 * **Machinery's status group** (board 6.0's status bar), stated with `ConsoleStatus` on every
 * Machinery page: the lamp — *Running · Pump live satellite imagery* **+1**, lit and breathing, or a
 * still, dim *Nothing running* — then *Updated 14:10* (the summary's answer time). The lamp's words
 * open a tooltip: *As of 14:10*, every job that was running and since when, and that the look is
 * taken about every ten minutes, so a short run can come and go unseen (Ma84). Not on the other
 * console modes.
 *
 * It reads the console's one summary (`useHealthSummary`, read in `ConsoleLayout`) and the frame's
 * lanes (`useMachineryLanes`): no read of its own.
 */
export function MachineryStatus() {
  const { summary } = useHealthSummary();
  const { lanes, judgeAt } = useMachineryLanes();
  const now = useTickingNow(LAMP_TICK_MS);
  const lamp = lampOf(summary, lanes, now, judgeAt);
  return <ConsoleStatus groups={lamp === null ? [] : [<MachineryLamp key="lamp" lamp={lamp} />]} />;
}

/** How often the lamp re-reads its runs on the browser's clock (an action past its limit drops). */
const LAMP_TICK_MS = 15_000;

/** The lamp and *Updated*, as the status bar draws them (props only: the stories draw it). */
export function MachineryLamp({ lamp, timeZone }: { lamp: LampView; timeZone?: string }) {
  const [first, ...rest] = lamp.running;
  const asOf = clock(lamp.answeredAt, timeZone);
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          data-slot="machinery-lamp"
          // A button resets the bar's type: it takes the bar's kicker caps back.
          className="inline-flex cursor-help items-center gap-(--space-2) border-0 bg-transparent p-0 [font:inherit] [letter-spacing:inherit] text-inherit [text-transform:inherit] outline-none focus-visible:shadow-focus"
        >
          <StatusLamp state={first === undefined ? 'idle' : 'live'}>
            {first === undefined ? NOTHING_RUNNING : runningWords(first.title)}
          </StatusLamp>
          {rest.length > 0 && (
            <span
              data-slot="machinery-lamp-more"
              className="border-0 border-b border-dotted border-fg3 pb-px leading-[1.1] text-fg"
            >
              {moreWords(rest.length)}
            </span>
          )}
        </TooltipTrigger>
        <TooltipContent title={asOfWords(asOf)} side="top" align="start">
          {first === undefined ? (
            NOTHING_LOOK_NOTE
          ) : (
            <span className="flex flex-col gap-(--space-1_5)">
              <span data-slot="machinery-lamp-list" className="flex flex-col">
                {lamp.running.map((run) => (
                  <span key={run.key}>
                    {run.since === null
                      ? run.title
                      : runningSinceWords(run.title, clock(run.since, timeZone))}
                  </span>
                ))}
              </span>
              <span>{LOOK_NOTE}</span>
            </span>
          )}
        </TooltipContent>
      </Tooltip>
      <StatusText data-slot="machinery-updated">{updatedWords(asOf)}</StatusText>
    </>
  );
}
