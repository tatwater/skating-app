/** What a finished run comes to: how much was done, what broke, and how it felt in numbers. */

export interface StepTiming {
  /** From the input that decided the step to the first paint after it (ms). */
  inputToPaintMs: number | null;
  /** Chrome's own Event Timing figure for the slowest input of the step, in 8 ms steps. */
  inputToScreenMs: number | null;
  longTasks: number;
  longestTaskMs: number;
  /** Only for a gesture that moves: frames the page drew while it moved, and the worst wait between two. */
  frames?: number;
  gestureMs?: number;
  worstFrameGapMs?: number;
}

export interface StepRecord {
  step: number;
  at: string;
  kind: string;
  args: string[];
  shot: string | null;
  path: string;
  settled: boolean;
  settleMs: number;
  timing: StepTiming | null;
  consoleErrors: string[];
  failedRequests: string[];
  /** What the app's crash screen said, when it was the lab that crashed the page (`lab RUN crash`). */
  crashedByTheLab?: string;
  /** The signal was off when the step ended (`lab RUN offline on`). */
  network?: 'off';
  error?: string;
}

export function spread(values: readonly number[]) {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const at = (q: number) => v[Math.min(v.length - 1, Math.ceil(q * v.length) - 1)] as number;
  return { count: v.length, median: at(0.5), p75: at(0.75), max: at(1) };
}

/** The slowest steps, worst first, so a reader knows where to look. */
function slowest(steps: readonly StepRecord[], of: (t: StepTiming) => number | null, n = 5) {
  return steps
    .flatMap((s) => {
      const ms = s.timing ? of(s.timing) : null;
      return ms === null || ms === 0 ? [] : [{ step: s.step, kind: s.kind, ms }];
    })
    .sort((a, b) => b.ms - a.ms)
    .slice(0, n);
}

/** The step kinds that aren't the person's: the lab opening, or told or made to do something, a tester looking or waiting. */
const NOT_INPUTS = new Set(['start', 'look', 'wait', 'dialogs', 'offline', 'block', 'crash']);

/**
 * What the person did: every step that pressed, moved, typed or handed something over, and wasn't
 * refused. This is the number to compare between runs. Reads any run's `actions.jsonl`, old ones too.
 */
export function userInputsOf(steps: readonly Pick<StepRecord, 'kind' | 'error'>[]) {
  const byKind: Record<string, number> = {};
  let total = 0;
  for (const { kind, error } of steps) {
    if (NOT_INPUTS.has(kind) || error !== undefined) continue;
    byKind[kind] = (byKind[kind] ?? 0) + 1;
    total += 1;
  }
  return { total, byKind };
}

/** Each time the lab had the signal off: the first and the last step that ended without it. */
function signalOff(steps: readonly StepRecord[]) {
  const times: { from: number; to: number }[] = [];
  let off = false;
  for (const { step, network } of steps) {
    const now = times.at(-1);
    if (network === 'off' && off && now) now.to = step;
    else if (network === 'off') times.push({ from: step, to: step });
    off = network === 'off';
  }
  return times;
}

export function summarize(
  steps: readonly StepRecord[],
  run: { run: string; account: number; viewport: string; startedAt: number; endedAt: number },
  ended: string,
  looked = { snapshot: 0, targets: 0 },
) {
  const inputs: Record<string, number> = {};
  for (const s of steps) inputs[s.kind] = (inputs[s.kind] ?? 0) + 1;
  const timed = steps.flatMap((s) => (s.timing ? [s.timing] : []));
  const nums = (of: (t: StepTiming) => number | null | undefined) =>
    timed.flatMap((t) => {
      const n = of(t);
      return n === null || n === undefined ? [] : [n];
    });
  const gestures = timed.filter((t) => t.frames !== undefined);
  const frames = gestures.reduce((n, t) => n + (t.frames ?? 0), 0);
  const gestureMs = gestures.reduce((n, t) => n + (t.gestureMs ?? 0), 0);
  return {
    run: run.run,
    account: run.account,
    viewport: run.viewport,
    ended,
    startedAt: new Date(run.startedAt).toISOString(),
    wallSeconds: Math.round((run.endedAt - run.startedAt) / 1000),
    userInputs: userInputsOf(steps),
    watching: { look: inputs.look ?? 0, wait: inputs.wait ?? 0, ...looked },
    // Every step by kind, looks and waits among them: the first runs' summaries have only these two.
    steps: steps.length,
    inputs,
    commandsRefused: steps.filter((s) => s.error !== undefined).length,
    // None of these is a fault of the app's.
    crashesByTheLab: steps.flatMap((s) =>
      s.crashedByTheLab === undefined ? [] : [{ step: s.step, screen: s.crashedByTheLab }],
    ),
    signalOffByTheLab: signalOff(steps),
    consoleErrors: steps.flatMap((s) => s.consoleErrors.map((text) => ({ step: s.step, text }))),
    failedRequests: steps.flatMap((s) => s.failedRequests.map((text) => ({ step: s.step, text }))),
    timing: {
      inputToPaintMs: spread(nums((t) => t.inputToPaintMs)),
      inputToScreenMs: spread(nums((t) => t.inputToScreenMs)),
      longTasks: {
        count: timed.reduce((n, t) => n + t.longTasks, 0),
        longestMs: Math.max(0, ...timed.map((t) => t.longestTaskMs)),
      },
      gestures: {
        count: gestures.length,
        frames,
        framesPerSecond: gestureMs > 0 ? Math.round((frames / gestureMs) * 10000) / 10 : null,
        worstFrameGapMs: Math.max(0, ...gestures.map((t) => t.worstFrameGapMs ?? 0)),
      },
      slowestToPaint: slowest(steps, (t) => t.inputToPaintMs),
      longestTasks: slowest(steps, (t) => t.longestTaskMs),
    },
  };
}
