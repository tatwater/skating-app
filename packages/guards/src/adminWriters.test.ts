/**
 * **Every server refusal is a toast, and only a toast** (D268, the founder's call of 2026-11-16).
 * A write the server refuses, that throws, or whose send fails is said once, in a toast naming its
 * subject and what was not changed, wherever the operator is — never also printed in place, and
 * never routed by a guess at whether the place that asked is still drawn (three such guesses were
 * three defects on #138). The console keeps that by sending every write through the one helper
 * (`said`, in `components/admin/said.ts`), which says the refusal in its toast and hands its caller
 * only *that* the write was refused — never the words, so no component has anything to print.
 *
 * These lints hold the shape: a file that reaches a mutation directly is in the inventory, with
 * the path that says its refusals; only the helper reads a refusal's words or draws a refusal's
 * toast; and the prediction machinery stays gone. Lints over the source text, not proofs (the
 * write paths' own tests and `lateAnswers.test.tsx` are the proofs).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

const WEB = resolve(__dirname, '../../../apps/web/src');

/**
 * The console's tree: its components, its routes, and the moderator controls it shares — the
 * takedown on the skater panels and a profile's moderator tools (B01-4j).
 */
const ROOTS = [
  'components/admin',
  'components/moderation',
  'components/ModeratorActions.tsx',
  'components/skater/profile/ModeratorTools.tsx',
];
const ROUTES = /^routes\/admin[.\w$-]*\.tsx$/;

/** Every file allowed to reach a mutation directly, and the path that says its refusals. */
const INVENTORY: Record<string, string> = {
  'components/admin/accident/AccidentStaffActions.tsx':
    'said, naming the rescue words or the strip',
  'components/admin/said.ts': 'the one helper itself, and the Legacy net (`useSaidMutation`)',
  'components/admin/body/frame/BodyConsoleRoute.tsx': 'the boost: sendFor',
  'components/admin/body/tabs/access/AccessTab.tsx': 'the pick store; act (sendFor)',
  'components/admin/body/tabs/cams/CamsTab.tsx': 'attempt (sendFor), naming the camera',
  'components/admin/cams/TakeDownCam.tsx': 'said, naming the camera',
  'components/admin/cams/checkNow.ts': 'said, naming the camera or that some weren’t checked',
  'components/admin/cams/placing/PlacingRoute.tsx': 'said, naming the camera',
  'components/admin/body/tabs/hazards/HazardsTab.tsx': 'sendFor',
  'components/admin/body/tabs/hazards/useFeatureTask.tsx': 'the feature task: act (sendFor)',
  'components/admin/body/tabs/imagery/ImageryTab.tsx': 'sendFor, through the pick store',
  'components/admin/body/tabs/links/LinksTab.tsx': 'the list queue; sendFor',
  'components/admin/body/tabs/names/NamesTab.tsx': 'the pick store; the list queue; sendFor',
  'components/admin/body/tabs/names/useTownPins.tsx': 'the pins: sendFor',
  'components/admin/body/tabs/places/PlacesTab.tsx': 'act (sendFor)',
  'components/admin/body/tabs/places/useLandmarkTask.tsx':
    'the landmark tools (drop, move): act (sendFor)',
  'components/admin/body/tabs/shape/ShapeTabRoute.tsx': 'the merge: attempt (sendFor)',
  'components/admin/body/tabs/shape/useBayTask.tsx': 'the bay task: act (sendFor)',
  'components/admin/body/tabs/access/useAccessTask.tsx': 'the access tasks: act (sendFor)',
  'components/admin/body/tabs/access/useLotCard.tsx': 'the lot card: sendFor',
  'components/admin/body/tabs/standing/StandingTab.tsx': 'sendFor',
  'components/admin/body/tabs/water/WaterTab.tsx': 'the pick store',
  'components/admin/body/tabs/water/useSampleTask.tsx': 'the sample-point task: act (sendFor)',
  'components/admin/corpus/handlers/Bays/useBayWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the bay',
  'components/admin/corpus/handlers/Classes/useClassWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the body',
  'components/admin/corpus/handlers/Duplicates/useDuplicateWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the body',
  'components/admin/corpus/handlers/Features/useFeatureWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the known feature',
  'components/admin/corpus/handlers/Names/useNameWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the body',
  'components/admin/corpus/handlers/PlaceNames/usePlaceNameWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the place name',
  'components/admin/corpus/handlers/Promotion/usePromotionWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the lake',
  'components/admin/corpus/handlers/Recurrence/useRecurrenceWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the lake',
  'components/admin/corpus/handlers/Refits/useRefitWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the bay',
  'components/admin/corpus/merges/useMergeWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the lake',
  'components/admin/inbox/cams/TicketCamera.tsx': 'said, as “Camera not saved”',
  'components/admin/inbox/cams/SuggestedCam.tsx':
    'useRequestWrites (useDecisionRunner): said, naming the lake; asking YouTube again: said',
  'components/admin/inbox/handlers/Access/useAccessWrites.ts': 'said, naming the body',
  'components/admin/inbox/handlers/Drawn/useDrawnWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the body',
  'components/admin/inbox/handlers/Flag/useFlagWrites.ts': 'said, naming the item’s subject',
  'components/admin/inbox/handlers/Place/usePlaceWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the ask and its body',
  'components/admin/inbox/handlers/Request/useRequestWrites.ts':
    'useDecisionRunner (admin/actions): said, naming the body or the water',
  'components/admin/inbox/handlers/Ticket/useTicketWrites.ts':
    'useDecisionRunner (admin/actions), and said for an image’s delete: naming whose ticket',
  'components/admin/machinery/actions/useRunWrites.ts': 'said, naming the run',
  'components/admin/machinery/health/useHealthWrites.ts': 'said, naming the cron that didn’t run',
  'components/admin/machinery/rollovers/season/useRolloverPresses.ts':
    'said: Dry run not started / Pass not resumed, in the server’s words',
  'components/admin/machinery/notifications/groups/useGroupWrites.ts':
    'said: Group not saved, Nothing deleted',
  'components/admin/machinery/notifications/staff/useSendTest.ts':
    'said: "Test not sent", in the server’s own words',
  'components/admin/machinery/ledger/useLedgerWrites.ts':
    'said, naming the invoice or the price or limit not saved',
  'components/admin/machinery/imagery/useImageryWrites.ts':
    'said, naming what wasn’t done to the season’s imagery',
  'components/admin/machinery/weather/useWeatherWrites.ts':
    'said, naming the cron that didn’t start',
  'components/admin/people/person/usePersonWrites.ts': 'said, naming the person',
  'components/admin/people/record/RecordSheet.tsx': 'useRecordWrites: said, naming the person',
  'components/admin/shell/ConsoleLayout.tsx':
    'the presence heartbeat: no one asked, nothing to say',
  'components/admin/shell/undo.tsx': 'said: "Not undone"',
  'components/admin/shell/UnmergeLeft.tsx':
    'said: "Not resumed" / "Not abandoned" (a stalled unmerge’s Resume and Abandon)',
  'components/skater/profile/ModeratorTools.tsx':
    'said, naming the person; a write that changed nothing, the person page’s receipt',
};

function files(path: string): string[] {
  const full = join(WEB, path);
  if (!statSync(full).isDirectory()) return [path];
  return readdirSync(full, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(path, e.name)) : [join(path, e.name)],
  );
}

const SOURCE = /\.tsx?$/;
const NOT_CODE = /\.(test|stories)\.tsx?$|Fixtures\.ts$|[/\\]kit-candidates[/\\]/;

/** The walk, and each file's text, read once for every lint below. */
let walked: { files: string[]; text: Map<string, string> } | null = null;

/** The console's source files and its Legacy routes, with floors that the walk looked at both. */
function consoleSources(): string[] {
  if (walked === null) {
    const routes = readdirSync(join(WEB, 'routes'))
      .map((f) => `routes/${f}`)
      .filter((f) => ROUTES.test(f));
    const all = [...ROOTS.flatMap(files), ...routes].filter(
      (f) => SOURCE.test(f) && !NOT_CODE.test(f),
    );
    expect(all.length).toBeGreaterThan(150);
    expect(routes.length).toBeGreaterThan(10);
    walked = { files: all, text: new Map(all.map((f) => [f, readFileSync(join(WEB, f), 'utf8')])) };
  }
  return walked.files;
}

/** A console file's text, from the one walk. */
function textOf(f: string): string {
  consoleSources();
  return walked?.text.get(f) ?? readFileSync(join(WEB, f), 'utf8');
}

test('a console file reaches a mutation directly only through a write path that says its refusals', () => {
  const all = consoleSources();
  const direct = all.filter((f) => {
    const text = textOf(f);
    const hook = /\buseMutation\b/.test(text) && /from 'convex\/react'/.test(text);
    const client = /\.mutation\(\s*api\./.test(text);
    return hook || client;
  });
  expect(direct.sort()).toEqual(Object.keys(INVENTORY).sort());
});

/** The console's source files that contain `pattern`, besides `allowed`. */
function holding(pattern: RegExp, allowed: readonly string[]): string[] {
  return consoleSources().filter((f) => !allowed.includes(f) && pattern.test(textOf(f)));
}

/**
 * **Only the helper reads a refusal's words.** `errorText` (the server's sentence out of a
 * `ConvexError`) is private to `said.ts`, and no console file reads an error's `message` —
 * so a component that caught a write's error has nothing of the server's to print.
 */
test('only the one write helper reads what a server said', () => {
  expect(holding(/\berrorText\(/, ['components/admin/said.ts'])).toEqual([]);
  expect(holding(/\.message\b/, ['components/admin/said.ts'])).toEqual([]);
  // `listChanged` reads a refused list's `code` and `current` (for its queue), never its words.
  expect(
    holding(/\binstanceof ConvexError\b/, [
      'components/admin/said.ts',
      'components/admin/body/frame/currentBody.tsx',
    ]),
  ).toEqual([]);
});

/**
 * The argument text of every `toast(…)` call in `text` (and `toast.add(…)` and kin), read by a small
 * scanner that balances brackets and skips strings, comments and template literals — `${…}` nesting
 * included — so no `}` or `)` inside an id, a description or a template can end the call early.
 * (A regex stopping at the first `}` let a call whose `id` was a template literal through, B01-8d-1.)
 */
function toastCallArgs(text: string): string[] {
  const out: string[] = [];
  const call = /\btoast(?:\s*\.\s*\w+)?\s*\(/g;
  for (let m = call.exec(text); m !== null; m = call.exec(text)) {
    const start = m.index + m[0].length;
    const end = closeOf(text, start);
    out.push(text.slice(start, end));
    call.lastIndex = Math.max(call.lastIndex, start);
  }
  return out;
}

/** Where the call opened just before `from` closes (the index of its `)`, or the text's end). */
function closeOf(text: string, from: number): number {
  // Each open bracket, or a template literal's `${` (marked '$'), waiting for its close.
  const stack: string[] = [')'];
  let i = from;
  const skipString = (q: string) => {
    i += 1;
    while (i < text.length && text[i] !== q) i += text[i] === '\\' ? 2 : 1;
    i += 1;
  };
  const skipTemplate = () => {
    // From just after a backtick (or a `}` closing `${`): to the closing backtick, or into `${`.
    while (i < text.length) {
      const c = text[i];
      if (c === '\\') i += 2;
      else if (c === '`') {
        i += 1;
        return;
      } else if (c === '$' && text[i + 1] === '{') {
        stack.push('$');
        i += 2;
        return;
      } else i += 1;
    }
  };
  while (i < text.length) {
    const c = text[i] as string;
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (c === '/' && next === '*') {
      const close = text.indexOf('*/', i + 2);
      i = close === -1 ? text.length : close + 2;
    } else if (c === "'" || c === '"') skipString(c);
    else if (c === '`') {
      i += 1;
      skipTemplate();
    } else if (c === '(' || c === '{' || c === '[') {
      stack.push(c === '(' ? ')' : c === '{' ? '}' : ']');
      i += 1;
    } else if (c === ')' || c === '}' || c === ']') {
      const top = stack.pop();
      if (top === '$' && c === '}') {
        i += 1;
        skipTemplate();
        continue;
      }
      if (stack.length === 0) return i;
      i += 1;
    } else i += 1;
  }
  return text.length;
}

/**
 * A toast's arguments that ask for the refusal's tone, in any quotes, anywhere among them — either
 * arm of a ternary included (`tone: ok ? 'quiet' : 'bad'` too, not only the first).
 */
const BAD_TONE = /\btone\s*:[^,}]*?(['"`])bad\1/;

/** A template literal's `${` as source text (the scanner's input), written so no linter reads it as a slip. */
const OPEN = '$' + '{';

test('the toast scanner finds a call’s whole argument, whatever it holds', () => {
  const bad = [
    "toast({ title: 'x', tone: 'bad' })",
    `toast({ id: \`afterwards:${OPEN}runId}\`, title: W.x, tone: 'bad' })`,
    `toast({ id: \`a-${OPEN}f({ b: 1 })}-${OPEN}\`n${OPEN}x}\`}\`, tone: "bad" }, manager)`,
    "toast(\n  {\n    title: 'Not saved (})',\n    // a } in a comment\n    tone: 'bad',\n  },\n)",
    'toast.add({ description: `)`, tone: `bad` })',
    "toast({ title: 'x', tone: failed ? 'bad' : 'quiet' })",
    "toast({ title: 'x', tone: ok ? 'quiet' : 'bad' })",
  ];
  for (const t of bad) {
    const args = toastCallArgs(t);
    expect(args, t).toHaveLength(1);
    expect(BAD_TONE.test(args[0] as string), t).toBe(true);
  }
  // A good toast, then a refusal's tone outside any toast (a chip's), is not a toast's.
  const fine = `toast({ id: \`x-${OPEN}a}\`, title: 'Copied' }); const chip = { tone: 'bad' };`;
  expect(toastCallArgs(fine).some((a) => BAD_TONE.test(a))).toBe(false);
  // Two calls on a line are two arguments.
  expect(toastCallArgs("toast({ a: '}' }); toast({ tone: 'bad' })")).toEqual([
    "{ a: '}' }",
    "{ tone: 'bad' }",
  ]);
});

/** **Only the helper draws a refusal's toast**: one shape — its tone, held until dismissed. */
test('a refusal toast is drawn only by the one write helper', () => {
  const draws = consoleSources().filter(
    (f) =>
      f !== 'components/admin/said.ts' && toastCallArgs(textOf(f)).some((a) => BAD_TONE.test(a)),
  );
  expect(draws).toEqual([]);
});

/**
 * **Nothing predicts whether a place is drawn** (Greptile on #138, three times): the machinery that
 * routed a refusal between a place and a toast — a drawn-place ref, a dialog's asking place, a page's
 * place, a hold narrowed to a form, a late-refusal callback, an in-place control — stays gone.
 */
test('no console write routes a refusal by where the operator is', () => {
  const names =
    /\b(usePlace|askFrom\(place|keepAsking|PagePlace|refusalOnPage|holdFor|onLateRefusal|inPlace|refusalOn|sayRefused)\b|from '[./]*place'/;
  expect(holding(names, [])).toEqual([]);
});
