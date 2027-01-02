// Builds the founder's page of the usability register. Run it through `register.mjs`, which builds the
// register first; on its own, `node scripts/ux-lab/register-page.mjs` only redraws the page.
// Reads `.runs/register.json`, the cited screenshots and the scenario matrix, and writes one
// self-contained file, `.runs/register.html`. No network, no dependencies; `sips` shrinks the images.
//
// What is about one session (the title, the words for each severity, the letter its ids begin with) comes
// from `.runs/session.json`. Without that file the page is the first session's, on writing reports. The
// matrix and the effort numbers may be missing, and any list at the end empty: that part is then left out.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNS = join(HERE, '.runs');
const OUT = join(RUNS, 'register.html');
const RUNS_FROM_ROOT = 'scripts/ux-lab/.runs';

/** The page must stay under 1.8 MB; images stop here so the text always has room. */
const PAGE_BYTES = 1_780_000;
/** AVIF holds small interface text at about two thirds of JPEG's size, so the shots can stay wider. */
const ENCODINGS = [
  { format: 'avif', mime: 'image/avif', quality: 42, phone: 390, desktop: 1000 },
  { format: 'jpeg', mime: 'image/jpeg', quality: 45, phone: 300, desktop: 640 },
];

const register = JSON.parse(readFileSync(join(RUNS, 'register.json'), 'utf8'));
const { issues, effort, status } = register;
const SESSION = join(RUNS, 'session.json');
/**
 * What is about one session, every part of it optional. `STATUS.md` says what each is for: `title`, `intro`
 * (paragraphs), `idPrefix`, `severities`, `issuesNote`, `left` (`title`, `intro`, `unit`), `target`,
 * `questionsNote`, `stands` (`intro`, `ready`, `read`, `first`, `hand`, `after`), `phone` (`title`, `intro`,
 * `lists`) and `answered`.
 */
const session = existsSync(SESSION) ? JSON.parse(readFileSync(SESSION, 'utf8')) : {};
const ID_PREFIX = session.idPrefix ?? 'R';
// It goes into a pattern and into the page's script as it is.
if (!/^[A-Z]$/.test(ID_PREFIX)) throw new Error('session.json: idPrefix is one capital letter.');
const ID_IN_TEXT = new RegExp(`\\b(${ID_PREFIX}\\d+)\\b`, 'g');

const warnings = [];
const warn = (message) => warnings.push(message);

// ---------------------------------------------------------------------------------------------
// Words

const CLASSES = {
  'wrong-data': 'Wrong information',
  gap: 'Missing',
  bug: 'Bug',
  'by-design': 'By design',
  layout: 'Layout',
  words: 'Wording',
  effort: 'Extra steps',
  'lab-artifact': 'Lab side effect',
  'wrong-belief': 'Misread',
  motion: 'Motion',
};
const SEVERITIES = {
  1: 'Couldn’t post, lost an entry, or the post says something the skater didn’t mean',
  2: 'Something the skater wanted to share couldn’t be done or found, or didn’t survive',
  3: 'Done, but with wrong turns, repetition or a wait',
  4: 'Polish',
  ...session.severities,
};

const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** Takes the register's own shorthand out of a sentence, and says so when some is left. */
function plain(text, where) {
  const out = String(text ?? '')
    .replace(/\s*\((?:part of )?(?:s\d+ ?F\d+|K\d+)[^)]*\)/g, '')
    .replace(/^None found/, 'No earlier decision found')
    .replace(/Lab artifact/g, 'Side effect of the lab')
    .replace(/a lab artifact/g, 'a side effect of the lab')
    .replace(/`/g, '')
    .trim();
  const left = out.match(/\b(?:D\d+|K\d+|s\d+ ?F\d+|suspicions? \d+)\b/);
  if (left) warn(`${where}: "${left[0]}" is shorthand the reader will not know`);
  return out;
}

/** `ideas.md` by number, for suggestions that only say "See ideas.md 3". */
function readIdeas() {
  const path = join(RUNS, 'ideas.md');
  if (!existsSync(path)) return new Map();
  const ideas = new Map();
  for (const [, number, body] of readFileSync(path, 'utf8').matchAll(
    /^(\d+)\. ([\s\S]*?)(?=\n\d+\. |\n\n|$(?![\s\S]))/gm,
  )) {
    const text = body.replace(/\s+/g, ' ').replace(/`(\w+)`/g, (_, w) => w.replace(/_/g, ' '));
    const lead = text.match(/^\*\*(.+?)\*\* (.+?)\.(?: |$)/);
    const short = lead ? `${lead[1]} ${lead[2]}.` : text.split(' (')[0];
    ideas.set(Number(number), short.replace(/ \([^)]*\)/g, ''));
  }
  return ideas;
}

/** What each run's card was, from the scenario matrix: never the card's text. */
function readCards() {
  const cards = new Map();
  const path = join(RUNS, 'scenarios/matrix.md');
  if (!existsSync(path)) return cards;
  let head = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells[0] === 'Card') head = cells;
    // Later tables list the same cards again for other reasons; the first is the one that describes them.
    else if (/^[A-Z]\d\d$/.test(cells[0]) && !cards.has(cells[0]) && head.length === cells.length) {
      cards.set(cells[0], Object.fromEntries(head.map((name, i) => [name, cells[i]])));
    }
  }
  return cards;
}

const ideas = readIdeas();
const cards = readCards();
const cardId = ({ run, card }) => card ?? run.split('-').at(-1).toUpperCase();
const cardOf = (run) => cards.get(cardId({ run }));
const testerRuns = effort?.perRun ?? register.runs ?? [];
// The verifiers' runs aren't testers' runs, but their screenshots are cited.
const runViewport = new Map(
  [...(register.verifiers ?? []), ...testerRuns].map((r) => [r.run, r.viewport]),
);

/** A screenshot is its run's size. A picture made for the founder says its own in its name. */
const viewportOf = (shot) =>
  runViewport.get(shot.split('/')[0]) ?? (/\/phone-[^/]*$/.test(shot) ? 'phone' : 'desktop');

/**
 * Every question waiting for the founder. An issue's `held` is one, in words, or a list of them:
 * `{ n, title, asks, pictures }`, where `n` is the number it is answered by and a picture is `{ shot, shows }`.
 */
function heldQuestions() {
  const all = issues.flatMap((issue) =>
    [issue.status.held ?? []].flat().map((q) => {
      const own = typeof q === 'string' ? { asks: q } : q;
      return { n: Number.POSITIVE_INFINITY, title: issue.title, pictures: [], ...own, issue };
    }),
  );
  all.sort(
    (a, b) =>
      (a.first ?? 99) - (b.first ?? 99) ||
      (a.n === b.n ? 0 : a.n - b.n) ||
      a.issue.severity - b.issue.severity ||
      Number(a.issue.id.slice(1)) - Number(b.issue.id.slice(1)),
  );
  // A question keeps its number for good, wherever it stands, so an answer given yesterday still fits.
  const taken = [...all, ...(session.answered ?? [])].map((q) => q.n).filter(Number.isFinite);
  let free = Math.max(0, ...taken);
  return all.map((q) => (Number.isFinite(q.n) ? q : { ...q, n: ++free }));
}

// ---------------------------------------------------------------------------------------------
// Images

/**
 * Worst first, each issue's best picture before anyone's third. When the page's size runs out, what is
 * last goes without: so issues fixed and verified come after all the others, whatever their severity.
 */
function shotOrder() {
  const wanted = new Set(heldQuestions().flatMap((q) => q.pictures.map((p) => p.shot)));
  const done = (issue) => issue.status.state === 'fixed';
  for (const group of [issues.filter((i) => !done(i)), issues.filter(done)]) {
    const add = (severities, from, to) => {
      for (const issue of group.filter((i) => severities.includes(i.severity))) {
        for (const e of issue.evidence.slice(from, to)) wanted.add(e.shot);
      }
    };
    add([1], 0, 2);
    add([2], 0, 1);
    add([2], 1, 2);
    add([1, 2], 2, undefined);
    add([3, 4], 0, 2);
  }
  return [...wanted];
}

/** Encodes in priority order until the budget is spent. Returns `{ shot: { src, w, h } }`. */
function encodeShots(budget) {
  const images = {};
  if (spawnSync('sips', ['--version']).status !== 0) return { images, missing: true };
  const dir = mkdtempSync(join(tmpdir(), 'register-page-'));
  let spent = 0;
  try {
    for (const [index, shot] of shotOrder().entries()) {
      const source = join(RUNS, shot);
      if (!existsSync(source)) {
        warn(`${shot}: cited, but the file is not there`);
        continue;
      }
      const desktop = viewportOf(shot) === 'desktop';
      for (const encoding of ENCODINGS) {
        const file = join(dir, `${index}.${encoding.format}`);
        const width = desktop ? encoding.desktop : encoding.phone;
        const args = ['-s', 'format', encoding.format, '-s', 'formatOptions', encoding.quality];
        const run = spawnSync('sips', [...args, '--resampleWidth', width, source, '--out', file]);
        if (run.status !== 0 || !existsSync(file)) continue;
        const src = `data:${encoding.mime};base64,${readFileSync(file).toString('base64')}`;
        if (spent + src.length + shot.length + 8 > budget) return { images, missing: false };
        spent += src.length + shot.length + 8;
        images[shot] = src;
        break;
      }
      if (!images[shot]) warn(`${shot}: sips could not convert it`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { images, missing: false };
}

// ---------------------------------------------------------------------------------------------
// Issues

const fileLink = (path, line, label) =>
  `<a class="file" href="delta-file://workspace/${esc(encodeURI(path))}${line ? `#L${line}` : ''}">${esc(label)}</a>`;

function codeRef(ref) {
  const [, path, line] = ref.match(/^(.*?)(?::(\d+))?(?:-\d+)?$/);
  const name = path.split('/').at(-1);
  const link = fileLink(path, line, line ? `${name}:${line}` : name);
  return `${link} <span class="path">${esc(dirname(path))}</span>`;
}

function figure(issue, evidence, embedded) {
  const viewport = viewportOf(evidence.shot);
  const path = `${RUNS_FROM_ROOT}/${evidence.shot}`;
  const caption = `<figcaption>${esc(evidence.shows)} <span class="path">${esc(evidence.shot)}</span></figcaption>`;
  if (!embedded.has(evidence.shot)) {
    return `<figure class="noshot"><figcaption>${esc(evidence.shows)} ${fileLink(path, null, path)}</figcaption></figure>`;
  }
  return `<figure class="shot ${viewport}"><button type="button" class="zoom" aria-expanded="false" aria-label="Enlarge the screenshot for ${esc(issue.id)}"><img data-shot="${esc(evidence.shot)}" alt="${esc(evidence.shows)}"></button>${caption}</figure>`;
}

const runLabel = (run) =>
  `<span class="run">${esc(run)}</span> <span class="muted">${esc(runViewport.get(run) ?? '')}</span>`;

function sightingList(issue) {
  const rows = issue.sightings.map((s) => {
    const notes = [];
    if (s.partOfFinding) notes.push('in passing');
    if (s.retried) notes.push('again when retried');
    if (s.after) notes.push(`after #${esc(s.after)}`);
    const note = notes.length ? ` <span class="muted">(${notes.join(', ')})</span>` : '';
    return `<li>${runLabel(s.run)}<br>${esc(s.testerTitle)}${note}</li>`;
  });
  return `<ul class="sightings">${rows.join('')}</ul>`;
}

function suggestionList(issue) {
  const rows = issue.suggestions.map((s) => {
    const idea = s.text.match(/^See ideas\.md (\d+)$/);
    if (idea) {
      const text = ideas.get(Number(idea[1]));
      // One of the notes only restates the problem, which is no suggestion.
      return text && !/^A hazard has no\b/.test(text)
        ? `<li>${esc(text)} <span class="muted">(noted during the session)</span></li>`
        : '';
    }
    const by = runViewport.has(s.by.split(' ')[0]) ? s.by.split(' ')[0] : 'session notes';
    return `<li>${esc(plain(s.text, issue.id))} <span class="run">${esc(by)}</span></li>`;
  });
  return rows.join('') && `<ul>${rows.join('')}</ul>`;
}

const part = (title, body, extra = '') =>
  body ? `<section class="part ${extra}"><h4>${title}</h4>${body}</section>` : '';

/** Who met it: the testers, and the founder or verifier who raised it. Only a register that says so has `people`. */
const people = (issue) => issue.people ?? issue.testers;
const PEOPLE = issues.some((i) => i.people !== undefined) ? 'people' : 'testers';
const PERSON = PEOPLE === 'people' ? 'person' : 'tester';
const RAISER = { founder: 'Founder', verifier: 'Verifier', code: 'Code reading' };

function raised({ raisedBy, evidence }) {
  if (!raisedBy) return '';
  const who = {
    founder: 'The founder',
    verifier: 'A verifier',
    tester: 'A tester',
    code: evidence?.length
      ? 'Found by reading the code'
      : 'Found by reading the code, not seen in a browser',
  }[raisedBy.who];
  const when = raisedBy.on ? `, ${esc(raisedBy.on)}` : '';
  const run = raisedBy.run ? ` <span class="run">${esc(raisedBy.run)}</span>` : '';
  return `<p>${who}${when}.${run}</p>${raisedBy.words ? `<p>“${esc(raisedBy.words)}”</p>` : ''}`;
}

const reproduced = (issue) => issue.verification?.state.startsWith('reproduced') ?? false;
/** A verifier has looked at it: saw it happen again, or saw it fixed. */
const checked = (issue) =>
  reproduced(issue) || issue.status.state === 'fixed' || issue.raisedBy?.who === 'verifier';

/** What a verifier found when they tried it again, in a sentence. */
function verified(issue) {
  const v = issue.verification;
  if (!v) return '';
  const note = v.note ? ` ${esc(plain(v.note, issue.id))}` : '';
  if (v.state === 'not tested') return `<p>Not yet. ${note.trim()}</p>`;
  if (v.state === 'not reproduced')
    return `<p><b>Did not happen again</b>.${note} <span class="run">${esc(v.by)}</span></p>`;
  const how = v.state === 'reproduced' ? 'Reproduced' : 'Reproduced, with a difference';
  return `<p><b>${how}</b>, ${esc(v.times)}. ${note.trim()} <span class="run">${esc(v.by)}</span></p>`;
}

const gestureTable = (g) =>
  `<p><b>${esc(g.label)}.</b> ${esc(g.pages)}.</p>${table(
    g.head.map(esc),
    g.rows.map((row) => row.map(esc)),
  )}<p>${esc(g.note)}</p>`;

// ---------------------------------------------------------------------------------------------
// Fix status, from `status.json` by way of the register

const prLink = (number) => {
  const pr = status.prs.find((p) => p.number === number);
  return pr ? `<a href="${esc(pr.url)}">#${esc(number)}</a>` : `#${esc(number)}`;
};
const linkIds = (html) => html.replace(ID_IN_TEXT, '<a href="#$1">$1</a>');
const latestFix = (issue) => issue.status.fixes.at(-1);

/** The marks an issue wears: `[shape, words]`. The words carry the meaning; the shape only helps the eye. */
function marks(issue) {
  const { state, slates = [], held, decision } = issue.status;
  const fix = latestFix(issue);
  const by = fix?.pr ? ` in #${esc(fix.pr)}` : '';
  const out = [];
  if (state === 'fixed') out.push(['fixed', `<b>Fixed${by}</b> verified`]);
  if (state === 'unverified') out.push(['unverified', `<b>Fixed${by}</b> not yet verified`]);
  if (state === 'partly') out.push(['partly', `<b>Partly fixed${by}</b>`]);
  if (state === 'still')
    out.push(['still', `<b>Still there after ${fix.pr ? `#${esc(fix.pr)}` : 'a fix'}</b>`]);
  if (state === 'waiting') out.push(['waiting', `<b>Fix waiting${by}</b> not merged`]);
  for (const slate of slates) {
    const name = slate.key === 'next' ? 'Queued next' : `In a slate: ${esc(slate.name)}`;
    const notes = [slate.pr && `#${esc(slate.pr)}`, slate.part && 'part of it']
      .filter(Boolean)
      .join(', ');
    out.push([slate.key === 'next' ? 'next' : 'current', `<b>${name}</b>${notes && ` ${notes}`}`]);
  }
  if (held) out.push(['held', '<b>Question for the founder</b>']);
  if (decision?.closes) out.push(['decided', '<b>Decided: no change</b>']);
  else if (decision) out.push(['decided', '<b>Decided</b> part stays as it is']);
  return out;
}

const badges = (issue) => {
  const all = marks(issue);
  if (!all.length) return '';
  const left = ['partly', 'still'].includes(issue.status.state)
    ? latestFix(issue).note
    : heldQuestions()
        .filter((q) => q.issue === issue)
        .map((q) => `Question ${q.n}: ${q.title}`)
        .join('. ');
  return `<span class="badges">${all.map(([shape, words]) => `<span class="badge ${shape}">${words}</span>`).join('')}</span>${left ? `<span class="leftover">${esc(plain(left, issue.id))}</span>` : ''}`;
};

/** What the status filter matches: the one state, then whatever is also true of the issue. */
const statusKeys = ({ status: s }) =>
  [
    s.state,
    ...(s.slates ?? []).map(({ key }) => (key === 'next' ? key : `slate-${key}`)),
    s.slates?.some(({ key }) => key !== 'next') && 'in-slate',
    s.held && 'held',
    s.decision && !s.decision.closes && 'part-decided',
    !['fixed', 'unverified', 'decided'].includes(s.state) && 'unfinished',
  ].filter(Boolean);

const VERIFIED = {
  fixed: 'Fixed, verified',
  partly: 'Partly fixed',
  'not verified': 'Not yet verified',
  'still there': 'Still there',
};

/** A held question in three parts: what happens now, "Either … Or …" as lettered options, "Suggested: …". */
function question({ issue, asks }) {
  const say = (text) => linkIds(esc(plain(text, issue.id)));
  const [asked, ...rest] = asks.split(/ (?=(?:Either|Or|Suggested:) )/);
  const options = rest.filter((text) => !text.startsWith('Suggested:'));
  const suggested = rest.find((text) => text.startsWith('Suggested:'));
  const option = (text) => {
    const words = text.replace(/^(?:Either|Or) /, '');
    return `<li>${say(words[0].toUpperCase() + words.slice(1))}</li>`;
  };
  return `<p>${say(asked)}</p>${options.length ? `<ol class="options">${options.map(option).join('')}</ol>` : ''}${suggested ? `<p><b>Suggested:</b> ${say(suggested.slice('Suggested:'.length))}</p>` : ''}`;
}

/** What the founder has answered, a line each: `answered` in the session's file. */
function answers() {
  const given = session.answered ?? [];
  if (!given.length) return '';
  const say = (text) => linkIds(esc(text));
  const line = (a) =>
    `<li data-answered="${esc(a.n)}"><b>${a.n ? `${esc(a.n)}. ` : ''}${esc(a.title)}</b>${a.issue ? ` <span class="muted">(<a href="#${esc(a.issue)}">${esc(a.issue)}</a>)</span>` : ''}<br>${say(a.answer)} <span class="muted">${say(a.then)}</span></li>`;
  const group = (name, state) => {
    const list = given.filter((a) => a.state === state);
    return list.length
      ? `<h3>${name}: ${list.length}</h3><ul class="plainlist">${list.map(line).join('')}</ul>`
      : '';
  };
  const open = heldQuestions().length ? '' : '<p>No question is open.</p>';
  return `<section id="answered"><h2>Answered by the founder</h2>${open}${group('Being built', 'building')}${group('Built, not merged yet', 'built')}${group('Merged, and not all of it checked', 'merged')}${group('Done, or stays as it is', 'done')}</section>\n`;
}

/** Every held question, whole, in one place: the founder answers from here. */
function questions(embedded) {
  const held = heldQuestions();
  if (!held.length) return '';
  return `<section id="questions"><h2>Waiting for the founder: ${plural(held.length, 'question')}</h2>
<p class="muted small">The question’s number and a letter are enough for an answer, such as “${esc(held[0].n)} B”.${session.questionsNote ? ` ${esc(session.questionsNote)}` : ''}</p>
${held
  .map((q) => {
    const shots = q.pictures.map((p) => figure(q.issue, p, embedded)).join('');
    return `<div class="question" data-question="${esc(q.n)}"><h3>${esc(q.n)}. ${esc(q.title)} <span class="muted">(<a href="#${esc(q.issue.id)}">${esc(q.issue.id)}</a>)</span></h3>${question(q)}${shots && `<div class="shots">${shots}</div>`}</div>`;
  })
  .join('')}</section>\n`;
}

function fixStatus(issue) {
  const { fixes, slates = [], held, decision } = issue.status;
  const say = (text) => (text ? linkIds(esc(plain(text, issue.id))) : '');
  const rows = fixes.map(
    (f) =>
      `<li><b>${VERIFIED[f.verified]}</b>, ${f.pr ? `${prLink(f.pr)} (${esc(f.state)})` : 'pull request not known'}. ${say(f.note)}${f.verifiedIn ? ` <span class="run">${esc(f.verifiedIn)}</span>` : ''}</li>`,
  );
  for (const slate of slates) {
    const name = slate.key === 'next' ? 'Queued next' : `In a slate now: ${esc(slate.name)}`;
    rows.push(
      `<li><b>${name}</b>${slate.pr ? `, ${prLink(slate.pr)}` : ''}${slate.part ? ', part of it' : ''}. ${say(slate.note)}</li>`,
    );
  }
  for (const q of held ? heldQuestions().filter((one) => one.issue === issue) : []) {
    rows.push(
      `<li><b>Question ${esc(q.n)} for the founder</b>: ${esc(q.title)}.${question(q)}</li>`,
    );
  }
  for (const a of (session.answered ?? []).filter((one) => one.issue === issue.id)) {
    rows.push(
      `<li><b>${a.n ? `Question ${esc(a.n)}, answered` : 'Answered by the founder'}</b>: ${esc(a.title)}. ${say(a.answer)} ${say(a.then)}</li>`,
    );
  }
  if (decision) {
    rows.push(
      `<li><b>${decision.closes ? 'Decided: no change' : 'Decided: part stays as it is'}</b>. ${say(decision.note)}</li>`,
    );
  }
  return rows.length ? `<ul>${rows.join('')}</ul>` : '';
}

const STATUS_LINES = [...status.states, ...status.also];
const shownLines = STATUS_LINES.filter((l) => l.all || !['waiting', 'still'].includes(l.key));

const badgeShape = (key) => {
  if (key === 'part-decided') return 'decided';
  return key === 'in-slate' || key.startsWith('slate-') ? 'current' : key;
};

/** What only a real phone can show, in one place: `phone` in the session's file. */
function phoneList() {
  const { phone } = session;
  if (!phone) return '';
  const line = ({ pr, what }) => `<li>${pr ? `${prLink(pr)} ` : ''}${linkIds(esc(what))}</li>`;
  return `<section id="phone"><h2>${esc(phone.title)}</h2>
<p class="muted small">${esc(phone.intro)}</p>
${phone.lists.map((l) => `<h3>${esc(l.name)}</h3><ul>${l.items.map(line).join('')}</ul>`).join('')}</section>\n`;
}

/** Whether an issue is in a slate that is built and waits for the founder (`waits` on the slate). */
function waitsForFounder(issue) {
  const waiting = status.currentSlates.filter((s) => s.waits === 'founder').map((s) => s.key);
  return (issue.status.slates ?? []).some((s) => waiting.includes(s.key));
}

/** What severity 1 and 2 come to, when the session has a `target` for them: the page's first answer. */
function targetStrip() {
  if (!session.target) return '';
  const settled = { fixed: 0, unverified: 1, decided: 4 };
  const place = (i) => settled[i.status.state] ?? (waitsForFounder(i) ? 3 : 2);
  const kinds = [
    'Fixed and verified',
    'Fixed, not yet verified',
    'Not fixed yet',
    'Waiting for the founder',
    'Decided: no change',
  ];
  const rows = [
    ['Severity 1', (i) => i.severity === 1],
    ['Severity 2', (i) => i.severity === 2],
    ['Both', serious],
  ].map(([label, among]) => ({
    label,
    cells: kinds.map((_, at) => issues.filter((i) => among(i) && place(i) === at)),
  }));
  const cell = (list, label, kind) =>
    list.length
      ? `<button type="button" data-ids="${esc(list.map((i) => i.id).join(' '))}" aria-label="${esc(label)}: ${list.length} ${esc(kind)}">${list.length}</button>`
      : '<span class="muted">0</span>';
  const both = rows.at(-1).cells;
  const why = (i) => {
    const { fixes, slates = [], decision } = i.status;
    if (i.status.state === 'decided') return decision?.note;
    if (i.status.state === 'unverified') return fixes.at(-1)?.note;
    return slates.map((s) => status.currentSlates.find((c) => c.key === s.key)?.note).find(Boolean);
  };
  // Issues with the same reason share it: it is said once, under the last of them.
  const line = (i, at, list) => {
    const reason = why(i);
    const again = list[at + 1] && why(list[at + 1]) === reason;
    return `<li><a href="#${esc(i.id)}">${esc(i.id)}</a> <b>${esc(i.title)}</b>${reason && !again ? `<br><span class="muted">${linkIds(esc(plain(reason, i.id)))}</span>` : ''}</li>`;
  };
  const rest = [3, 2, 1, 4]
    .filter((at) => both[at].length)
    .map(
      (at) =>
        `<h3>${esc(kinds[at])}: ${both[at].length}</h3><ul class="plainlist">${both[at].map(line).join('')}</ul>`,
    )
    .join('');
  return `<section id="target"><h2>Severity 1 and 2: ${both[0].length} of ${both.flat().length} are fixed and verified</h2>
<p class="muted small">${linkIds(esc(session.target))} As of ${esc(status.asOf)}.</p>
<div class="scroll"><table class="goal"><thead><tr><th scope="col"></th><th scope="col">All</th>${kinds.map((k) => `<th scope="col">${esc(k.split(':')[0])}</th>`).join('')}</tr></thead><tbody>${rows
    .map(
      ({ label, cells }) =>
        `<tr><th scope="row">${label}</th><td>${cells.flat().length}</td>${cells.map((list, at) => `<td>${cell(list, label, kinds[at])}</td>`).join('')}</tr>`,
    )
    .join('')}</tbody></table></div>
${rest}</section>`;
}

/**
 * For somebody coming back after a while: `stands` in the session's file. What can be counted is, so a
 * verdict changed in the status file changes it here too.
 */
function standsStrip() {
  const { stands } = session;
  if (!stands) return '';
  const say = (text) => linkIds(esc(text));
  const kinds = [
    ['Fixed and checked', 'fixed'],
    ['Fixed, not all checked', 'unverified'],
    ['Ready to merge', 'waiting'],
    ['Left', null],
    ['Decided: no change', 'decided'],
  ];
  // Every other state is something left to do, so the columns always add up to the first.
  const settled = kinds.map(([, state]) => state);
  const place = ({ status: { state } }) => (settled.includes(state) ? state : null);
  const cell = (list, label) =>
    list.length
      ? `<button type="button" data-ids="${esc(list.map((i) => i.id).join(' '))}" aria-label="${esc(label)}: ${list.length}">${list.length}</button>`
      : '<span class="muted">0</span>';
  const rows = [1, 2, 3, 4, 0].map((n) => {
    const among = issues.filter((i) => !n || i.severity === n);
    const label = n ? `Severity ${n}` : 'All';
    const cells = kinds.map(([kind, state]) => {
      const list = among.filter((i) => place(i) === state);
      return `<td>${cell(list, `${label}, ${kind}`)}</td>`;
    });
    return `<tr><th scope="row">${label}</th><td>${among.length}</td>${cells.join('')}</tr>`;
  });
  const open = status.prs.filter((p) => p.state === 'open');
  const list = (items) =>
    `<ul class="plainlist">${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
  const ready = open.length
    ? `<h3>Ready to merge</h3>${list(open.map((p) => `${prLink(p.number)} ${esc(p.title)}`))}${open.length > 1 && stands.ready ? `<p class="muted small">${say(stands.ready)}</p>` : ''}`
    : '';
  const waiting = [
    ...heldQuestions().map((q) => `<a href="#questions">Question ${esc(q.n)}</a>: ${esc(q.title)}`),
    ...(stands.read ? [say(stands.read)] : []),
  ];
  const first = (stands.first ?? []).map(
    (f) => `${say(f.what)} <span class="muted">${say(f.ids.join(', '))}</span>`,
  );
  const hand = (stands.hand ?? []).map((h) => `${prLink(h.pr)} ${say(h.what)}`);
  const part = (name, items) => (items.length ? `<h3>${name}</h3>${list(items)}` : '');
  return `<section id="stands"><h2>Where this stands</h2>
<p>${say(stands.intro)}</p>
<div class="scroll"><table class="goal"><thead><tr><th scope="col"></th><th scope="col">All</th>${kinds.map(([k]) => `<th scope="col">${esc(k.split(':')[0])}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>
${ready}${part('Worth doing first', first)}${part('Waiting for the founder', waiting)}${part('To try by hand, still owed', hand)}${stands.after ? `<h3>Dev and production</h3><p>${say(stands.after)}</p>` : ''}</section>\n`;
}

/** Severity 1 and 2, every issue in one place only: what the founder reads first. */
function goalStrip() {
  const cell = (row, { key, label }) => {
    const ids = row.places[key];
    return ids.length
      ? `<button type="button" data-ids="${esc(ids.join(' '))}" aria-label="Severity ${row.severity}: ${ids.length} ${esc(label)}">${ids.length}</button>`
      : '<span class="muted">0</span>';
  };
  const places = status.places.filter(
    ({ key }) => key !== 'decided' || status.goal.some((row) => row.places[key].length),
  );
  const line = (row, key) => linkIds(esc(row.places[key].join(', '))) || 'none';
  const waiting = (row) =>
    issues
      .filter((i) => i.severity === row.severity)
      .filter((i) => waitsForFounder(i) || row.places.held.includes(i.id))
      .map((i) => i.id)
      .join(', ');
  return `<div class="scroll"><table class="goal"><thead><tr><th scope="col"></th><th scope="col">All</th>${places.map((p) => `<th scope="col">${esc(p.label)}</th>`).join('')}</tr></thead><tbody>${status.goal
    .map(
      (row) =>
        `<tr><th scope="row"><span class="sev s${row.severity}">Severity ${row.severity}</span></th><td>${row.all}</td>${places.map((p) => `<td>${cell(row, p)}</td>`).join('')}</tr>`,
    )
    .join('')}</tbody></table></div>
<ul class="plainlist goalnotes">${status.goal
    .map(
      (row) =>
        `<li><b>Severity ${row.severity}.</b> Open with no slate: ${line(row, 'no-slate')}. Partly fixed with no slate: ${line(row, 'partly')}. Waiting for the founder: ${linkIds(esc(waiting(row))) || 'none'}. Of the ${row.places['in-slate'].length} in a slate, ${row.partlyInSlate.length} had a first fix that left something.</li>`,
    )
    .join('')}</ul>`;
}

function statusStrip() {
  const cell = (line, severities, n) =>
    `<button type="button" data-status-is="${line.key}" data-severities="${severities}" aria-label="${n} ${esc(line.label)}${severities === '1234' ? '' : `, severity ${severities}`}">${n}</button>`;
  const row = (line) => [
    `<span class="badge ${badgeShape(line.key)}"><b>${esc(line.label)}</b></span>`,
    cell(line, '1234', line.all),
    cell(line, '1', line.severity[1]),
    cell(line, '2', line.severity[2]),
  ];
  const first = shownLines.filter((l) => status.states.includes(l));
  const also = shownLines.filter((l) => status.also.includes(l));
  const body = (lines) =>
    lines
      .map((l) => {
        const [name, ...cells] = row(l);
        return `<tr><th scope="row">${name}</th>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
      })
      .join('');
  const extra = [...status.currentSlates, status.nextSlate]
    .flatMap((s) => s.items)
    .filter((item) => !item.ids.length).length;
  return `<section id="status"><h2>Where the fixes stand</h2>
<p class="muted small">As of ${esc(status.asOf)}. Press a number to list those issues.</p>
${goalStrip()}
<h3>All issues</h3>
<table class="strip"><thead><tr><th scope="col">Status</th><th scope="col">All</th><th scope="col">Severity 1</th><th scope="col">Severity 2</th></tr></thead>
<tbody>${body(first)}</tbody><tbody class="also"><tr><td colspan="4" class="muted small">Counted above too:</td></tr>${body(also)}</tbody></table>${extra ? `<p class="muted small">The slates also hold ${plural(extra, 'change')} that no tester asked for: see <a href="#changed">What changed</a>.</p>` : ''}</section>`;
}

function whatChanged() {
  const { prs, currentSlates, nextSlate } = status;
  if (!prs.length && !currentSlates.length && !nextSlate.items.length) {
    return '<section class="block" id="changed"><h2>What changed</h2><p>Nothing yet: no fix is merged or being built.</p></section>';
  }
  const ids = (list) => list.map((id) => `<a href="#${esc(id)}">${esc(id)}</a>`).join(', ');
  const byVerdict = (pr) =>
    Object.keys(VERIFIED)
      .map((v) => [v, pr.fixes.filter((f) => f.verified === v)])
      .filter(([, list]) => list.length)
      .map(([v, list]) => `<b>${VERIFIED[v]}:</b> ${ids(list.map((f) => f.id))}.`)
      .join(' ');
  // Said of a pull request whether or not it fixed anything a tester found.
  const alsoLine = (pr) =>
    pr.also?.length
      ? `<p><b>Also, not from the testers:</b> ${pr.also.map((a) => esc(a)).join('; ')}.</p>`
      : '';
  const prRow = (
    pr,
  ) => `<li><a href="${esc(pr.url)}">#${esc(pr.number)}</a> <b>${esc(pr.title)}</b> <span class="muted">${pr.state === 'merged' ? 'Merged' : 'Open'}${pr.where ? `, ${esc(pr.where)}` : ''}</span>
${pr.fixes.length || pr.note ? `<br>${byVerdict(pr)} ${esc(pr.note ?? '')}` : ''}${
  pr.fixes.length
    ? fold(
        pr.fixes.length === 1
          ? 'What it was, and what is left'
          : `What the ${pr.fixes.length} were, and what is left`,
        `${alsoLine(pr)}<ul class="plainlist">${pr.fixes.map((f) => `<li><a href="#${esc(f.id)}">${esc(f.id)}</a> ${esc(f.title)}<br><b>${VERIFIED[f.verified]}.</b> ${linkIds(esc(plain(f.note, f.id)))}</li>`).join('')}</ul>`,
      )
    : alsoLine(pr)
}</li>`;
  const slate = (s) => {
    const touched = new Set(s.items.flatMap((item) => item.ids)).size;
    const lines = s.items.map((item) => {
      const part = (id) =>
        issues.find((i) => i.id === id).status.slates?.[0].part
          ? ' <span class="muted">(part)</span>'
          : '';
      const links = item.ids
        .map((id) => `<a href="#${esc(id)}">${esc(id)}</a>${part(id)}`)
        .join(', ');
      return `<li>${esc(item.what)} <span class="muted">${links ? '' : 'not one of the testers’ issues'}</span>${links}</li>`;
    });
    return fold(
      `${esc(s.name)}${s.pr ? `, #${esc(s.pr)}` : ''}: ${plural(s.items.length, 'change')}, ${touched ? `touching ${plural(touched, 'issue')}` : 'none for an issue in this list'}`,
      `<p>${s.pr ? `${prLink(s.pr)}. ` : ''}${esc(s.note ?? '')}${s.branch ? ` Branch <span class="run">${esc(s.branch)}</span>.` : ''}</p><ul>${lines.join('')}</ul>`,
    );
  };
  const unknown = issues.filter((i) => i.status.fixes.some((f) => f.pr === null));
  return `<section class="block" id="changed"><h2>What changed</h2>
<ul class="plainlist prs">${prs.map(prRow).join('')}${unknown.length ? `<li><b>Better, but which pull request did it isn’t known:</b> ${ids(unknown.map((i) => i.id))}</li>` : ''}</ul>
<h3>${currentSlates.length ? 'Being built now' : 'Waiting, and not being built'}</h3>
${currentSlates.map(slate).join('')}${nextSlate.items.length ? slate(nextSlate) : ''}</section>`;
}

function issueRow(issue, embedded) {
  const viewports = [
    ...new Set([...issue.sightings.map((s) => s.viewport), ...(issue.seenOn ?? [])]),
  ]
    .sort()
    .reverse();
  const className = CLASSES[issue.class] ?? issue.class;
  const code = Array.isArray(issue.code) ? issue.code : [];
  const shots = issue.evidence.map((e) => figure(issue, e, embedded)).join('');
  const sightings = issue.sightings.length ? sightingList(issue) : '';
  const seen = shots ? `<div class="shots">${shots}</div>` : sightings;
  const lone = people(issue) === 1;
  const raiser = RAISER[issue.raisedBy?.who];
  const safety = issue.safety ? '<span class="mark safety">Safety</span>' : '';
  let seenBy = plural(issue.testers, 'tester');
  if (raiser) {
    const tried = issue.raisedBy.who === 'founder' && checked(issue) ? ', checked' : '';
    seenBy = issue.testers ? `${raiser} + ${issue.testers}` : `${raiser}${tried}`;
  } else if (lone) seenBy = checked(issue) ? '1 + verifier' : '1 tester only';
  const testers = `<span class="mark ${lone && !checked(issue) ? 'lone' : 'many'}">${seenBy}</span>`;
  const body = [
    part('Fix status', fixStatus(issue), 'fixstatus'),
    part('Who raised it', raised(issue)),
    part('What was seen', seen),
    part('Tried again by a verifier', verified(issue)),
    part('What lets a gesture through', (issue.gestures ?? []).map(gestureTable).join('')),
    part(
      'What it could mean for safety',
      issue.safetyReason && `<p>${esc(plain(issue.safetyReason, issue.id))}</p>`,
      'safetynote',
    ),
    part(
      'Cause in the code',
      code.length
        ? `<ul>${code.map((c) => `<li>${c.ref ? `${codeRef(c.ref)}<br>` : ''}${esc(plain(c.says, issue.id))}</li>`).join('')}</ul>`
        : issue.severity > 2 && '<p class="muted">Not looked for yet (severity 3 or 4).</p>',
    ),
    part(
      'What was decided before',
      issue.decision && `<p>${esc(plain(issue.decision, issue.id))}</p>`,
    ),
    part('Suggestions (ideas, not findings)', suggestionList(issue)),
    part(
      'Why this severity',
      issue.severityReason && `<p>${esc(plain(issue.severityReason, issue.id))}</p>`,
    ),
    shots ? part('Which runs hit it, in the testers’ words', sightings) : '',
  ].join('');
  return `<details class="issue" id="${esc(issue.id)}" data-severity="${issue.severity}" data-class="${esc(issue.class)}" data-testers="${people(issue)}" data-checked="${checked(issue)}" data-safety="${issue.safety}" data-status="${statusKeys(issue).join(' ')}" data-viewports="${viewports.join(' ')}" data-title="${esc(issue.title)}">
<summary><span class="id">${esc(issue.id)}</span><span class="title">${esc(issue.title)}${badges(issue)}</span><span class="meta"><span class="sev s${issue.severity}">Severity ${issue.severity}</span>${testers}<span class="cls">${esc(className)}</span>${safety}<span class="on">${esc(viewports.join(', '))}</span></span></summary>
<div class="body">${body}</div>
</details>`;
}

// ---------------------------------------------------------------------------------------------
// Headline and filters

const count = (test) => issues.filter(test).length;
const serious = (i) => i.severity <= 2;
const lone = (i) => people(i) === 1;
const unconfirmed = (i) => lone(i) && !checked(i);

function checkCounts() {
  const { counts } = register;
  const pairs = [
    ['issues', issues.length, counts.issues],
    ['seen by two or more', count((i) => !lone(i)), counts.replicated],
    ['bearing on safety', count((i) => i.safety), counts.safety],
    [
      'serious with one tester',
      count((i) => serious(i) && lone(i)),
      counts.singleTesterSev12.length,
    ],
    [
      'serious and unconfirmed',
      count((i) => serious(i) && unconfirmed(i)),
      counts.unconfirmedSev12.length,
    ],
    ['reproduced', count(reproduced), counts.verified],
    ...[1, 2, 3, 4].map((s) => [
      `severity ${s}`,
      count((i) => i.severity === s),
      counts.severity[s],
    ]),
    ...STATUS_LINES.map((line) => [
      `status "${line.label}"`,
      count((i) => statusKeys(i).includes(line.key)),
      line.all,
    ]),
  ];
  for (const [name, counted, stated] of pairs) {
    if (counted !== stated) warn(`${name}: ${counted} counted, register says ${stated}`);
  }
}

function headline(embedded) {
  const { counts } = register;
  const phone = testerRuns.filter((r) => r.viewport === 'phone').length;
  const desktop = testerRuns.length - phone;
  const ran = new Set(testerRuns.map(cardId));
  const left = [...cards.keys()].filter((id) => !ran.has(id)).length;
  const stat = (value, label, preset) =>
    `<button type="button" class="stat" data-preset="${preset}"><b>${value}</b><span>${label}</span></button>`;
  const severities = [1, 2, 3, 4].map(
    (s) =>
      `<li><button type="button" class="sevline" data-preset="severity-${s}"><b>${count((i) => i.severity === s)}</b><span><span class="sev s${s}">Severity ${s}</span> ${esc(SEVERITIES[s])}</span></button></li>`,
  );
  const byFounder = count((i) => i.raisedBy?.who === 'founder');
  const founders = byFounder ? ` and ${byFounder} the founder raised` : '';
  const runs = `${testerRuns.length} runs so far, ${phone} on a phone and ${desktop} on a desktop.${counts.rerunRuns ? ` ${counts.rerunRuns} of them repeat a card on the build with the first fixes.` : ''}`;
  const tried = ` Verifiers tried ${counts.verified} of those again, before any fix for them, and each happened again.`;
  const found = `${counts.rawFindings} findings: ${counts.goodFindings} were things that worked, ${counts.droppedFindings} were dropped, and the other ${counts.problemFindings}, with ${counts.verifierOnlyFindings} that only a verifier saw${founders}, come down to ${issues.length} separate issues.`;
  const byCode = count((i) => i.raisedBy?.who === 'code');
  const fromCode = byCode
    ? ` ${byCode} were found by reading the code and have not been seen in a browser.`
    : '';
  const raisedSoFar = `${plural(issues.length, 'issue')} so far, ${byFounder} of them raised by the founder.`;
  return `<header>
<h1>${esc(session.title ?? 'What testers ran into while posting a report')}</h1>
${standsStrip()}${questions(embedded)}${targetStrip()}${phoneList()}${answers()}${session.intro ? `<div style="margin-bottom:22px">${session.intro.map((p) => `<p>${esc(p)}</p>`).join('')}</div>\n` : ''}${statusStrip()}
<h2>What was found</h2>
<p>${testerRuns.length ? runs : 'No tester has finished a run yet.'}${left ? ` Still to come: ${plural(left, 'more card')}.` : ''}</p>
<p>${counts.rawFindings ? found : raisedSoFar}${fromCode}${counts.verified ? tried : ''}</p>
<div class="stats">
${stat(issues.length, 'issues in all', 'all')}
${stat(
  count((i) => !lone(i)),
  `seen by two or more ${PEOPLE}`,
  'many',
)}
${stat(
  count((i) => i.safety),
  'bear on safety: what a reader may conclude about ice or a hazard',
  'safety',
)}
${stat(
  count((i) => serious(i) && unconfirmed(i)),
  `serious (severity 1 or 2) but seen by one ${PERSON} only, and not tried again`,
  'serious-lone',
)}
</div>
<ul class="sevlist">${severities.join('')}</ul>
<p class="muted small">Press a number to list those issues.</p>
</header>`;
}

function filters() {
  const classes = Object.keys(CLASSES).filter((c) => count((i) => i.class === c));
  const press = (name, value, label, on) =>
    `<button type="button" class="chip" data-${name}="${value}" aria-pressed="${on}">${label}</button>`;
  return `<div class="filters" role="group" aria-label="Filter the issues">
<label class="search"><span>Search titles</span><input type="search" id="q" autocomplete="off"></label>
<div class="field" role="group" aria-label="Severity"><span>Severity</span><div>${[1, 2, 3, 4].map((s) => press('sev', s, s, s <= 2)).join('')}</div></div>
<div class="field" role="group" aria-label="Seen by"><span>Seen by</span><div>${press('seen', 'any', 'Any', true)}${press('seen', 'many', PEOPLE === 'people' ? '2+' : '2+ testers', false)}${press('seen', 'lone', PEOPLE === 'people' ? 'One' : 'One tester', false)}${press('seen', 'unchecked', 'One, unchecked', false)}</div></div>
<div class="field" role="group" aria-label="Safety"><span>Safety</span><div>${press('safe', 'only', 'Bears on safety', false)}</div></div>
<label class="field"><span>Fix status</span><select id="fix"><option value="">Any status</option><option value="unfinished">Not finished (${count((i) => statusKeys(i).includes('unfinished'))})</option>${shownLines.map((l) => `<option value="${l.key}">${esc(l.label)} (${l.all})</option>`).join('')}</select></label>
<label class="field"><span>Kind</span><select id="cls"><option value="">All kinds</option>${classes.map((c) => `<option value="${c}">${CLASSES[c]} (${count((i) => i.class === c)})</option>`).join('')}</select></label>
<label class="field"><span>Screen</span><select id="view"><option value="">Phone or desktop</option><option value="phone">Seen on a phone</option><option value="desktop">Seen on a desktop</option></select></label>
<label class="field"><span>Sort by</span><select id="sort"><option value="severity">Severity, then ${PEOPLE}</option><option value="testers">Most ${PEOPLE}</option><option value="title">Title</option></select></label>
</div>
<div class="tally"><span id="tally" role="status"></span><button type="button" class="link" data-preset="default">Severity 1 and 2</button><button type="button" class="link" data-preset="all">Show all ${issues.length}</button></div>`;
}

// ---------------------------------------------------------------------------------------------
// Effort

const task = (name, viewport) =>
  effort.byTask.find((t) => t.task === name && t.viewport === viewport);
const budget = (start) => effort.budgets.find((b) => b.budget.startsWith(start));
const numbers = (text) => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

function budgetRows() {
  const smallest = budget('Smallest report');
  const measured = (name) =>
    ['phone', 'desktop']
      .map((v) => task(name, v))
      .filter(Boolean)
      .map((t) => ({
        viewport: t.viewport,
        median: t.median,
        low: t.low,
        high: t.high,
        n: t.samples,
      }));
  const rows = [
    {
      label: 'Smallest report, from a lake’s page',
      budget: smallest,
      marks: (smallest?.marks ?? []).map((m) => ({ ...m, low: m.median, high: m.median, n: 1 })),
    },
    ['Each later thickness reading', 'Each extra thickness', 'Thickness, each later reading'],
    ['Moving a reading', 'Move or change a reading', 'Move a reading'],
    ['Correcting a reading’s number', 'Move or change a reading', "Correct a reading's number"],
    ['A hazard at one spot', 'A spot hazard', 'Hazard, a spot'],
    ['A ridge crossing', 'A ridge crossing', 'Hazard, a ridge crossing'],
    ['A hazard drawn as a line', 'A line of', 'Hazard, a line'],
    ['A hazard drawn as an area', null, 'Hazard, an area'],
    ['A hazard along the shore', null, 'Hazard, along the shore'],
  ].map((row) =>
    Array.isArray(row)
      ? { label: row[0], budget: row[1] && budget(row[1]), marks: measured(row[2]) }
      : row,
  );
  for (const row of rows) if (!row.marks.length) warn(`effort chart: nothing for "${row.label}"`);
  return rows.filter((row) => row.marks.length);
}

const range = (m) => (m.low === m.high ? '' : `${m.low} to ${m.high}`);

function budgetChart(rows) {
  const W = 480;
  const left = 62;
  const right = 336;
  const highs = rows.flatMap((r) => r.marks.map((m) => m.high)).sort((a, b) => b - a);
  // One outlier (an area that took 64) would squeeze every other row flat, so it runs off the edge
  // with an arrow, and its number is printed beside it.
  const top = Math.ceil((highs[0] > highs[1] * 1.5 ? highs[1] : highs[0]) / 10) * 10;
  const x = (v) => left + (Math.min(v, top) / top) * (right - left);
  let y = 34;
  const out = [];
  for (const row of rows) {
    const target = row.budget && Math.max(...numbers(row.budget.target));
    const start = y;
    out.push(`<text class="rowname" x="0" y="${y + 12}">${esc(row.label)}</text>`);
    out.push(
      `<text class="${row.budget ? 'target' : 'soft'}" x="${W}" y="${y + 12}" text-anchor="end">${row.budget ? `budget ${esc(row.budget.target)}` : 'no budget set'}</text>`,
    );
    y += 20;
    for (const m of row.marks) {
      const cy = y + 9;
      const say = `${row.label}, ${m.viewport}: ${range(m) ? `middle ${m.median}, from ${range(m)}` : m.median}, measured ${plural(m.n, 'time')}${row.budget ? `, budget ${row.budget.target}` : ''}`;
      const over = m.high > top;
      out.push(
        `<g><title>${esc(say)}</title><rect x="0" y="${y}" width="${W}" height="18" fill="transparent"/>`,
        `<text class="soft" x="${left - 10}" y="${cy + 4}" text-anchor="end">${sentence(m.viewport)}</text>`,
        `<line class="range" x1="${x(m.low)}" x2="${x(m.high) - (over ? 5 : 0)}" y1="${cy}" y2="${cy}"/>`,
        over
          ? `<path class="arrow" d="M${right - 6} ${cy - 5}L${right + 2} ${cy}L${right - 6} ${cy + 5}Z"/>`
          : '',
        `<circle class="dot" cx="${x(m.median)}" cy="${cy}" r="5"/>`,
        `<text class="value" x="${right + 50}" y="${cy + 4}" text-anchor="end">${m.median}</text>`,
        `<text class="soft" x="${right + 60}" y="${cy + 4}">${range(m) || (m.n === 1 ? 'once' : '')}</text></g>`,
      );
      y += 19;
    }
    if (target) {
      out.push(
        `<line class="budget" x1="${x(target)}" x2="${x(target)}" y1="${start + 18}" y2="${y}"/>`,
      );
    }
    y += 12;
  }
  const ticks = [];
  for (let v = 0; v <= top; v += 10) {
    ticks.push(
      `<line class="grid" x1="${x(v)}" x2="${x(v)}" y1="24" y2="${y - 8}"/><text class="soft" x="${x(v)}" y="16" text-anchor="middle">${v}</text>`,
    );
  }
  return `<svg class="chart" viewBox="0 0 ${W} ${y}" role="img" aria-label="Inputs each task took, by screen, beside its budget. The same numbers are in the table below.">
${ticks.join('')}<text class="soft" x="${right + 50}" y="16" text-anchor="end">middle</text><text class="soft" x="${right + 60}" y="16">range</text>
${out.join('')}</svg>`;
}

const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];
const ordinal = (n) => ORDINALS[n - 1] ?? `${n}th`;

function practiceChart(kind, title, target) {
  const points = effort.byPosition[kind];
  const runs = Object.entries(effort.withinRun[kind]);
  const W = 440;
  const [left, right, topY, baseY] = [30, 424, 34, 176];
  const top = Math.ceil(Math.max(...runs.flatMap(([, v]) => v)) / 10) * 10;
  const longest = Math.max(8, ...runs.map(([, v]) => v.length));
  const x = (position) => left + 14 + ((position - 1) / (longest - 1)) * (right - left - 28);
  const y = (v) => baseY - (v / top) * (baseY - topY);
  const line = (values) => values.map((v, i) => `${x(i + 1)},${y(v)}`).join(' ');
  const grid = [];
  for (let v = 0; v <= top; v += 10) {
    grid.push(
      `<line class="grid" x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}"/><text class="soft" x="${left - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`,
    );
  }
  const each = runs.map(
    ([run, values]) =>
      `<g class="each"><title>${esc(run)}: ${values.join(', ')}</title><polyline points="${line(values)}"/>${values.map((v, i) => `<circle cx="${x(i + 1)}" cy="${y(v)}" r="2.5"/>`).join('')}</g>`,
  );
  const middle = points.map(
    (p) =>
      `<g><title>${ordinal(p.position)}: middle ${p.median}, from ${p.low} to ${p.high}, ${plural(p.samples, 'run')}</title><circle class="dot" cx="${x(p.position)}" cy="${y(p.median)}" r="5"/><text class="value halo" x="${x(p.position)}" y="${y(p.median) - 10}" text-anchor="middle">${p.median}</text></g><text class="soft" x="${x(p.position)}" y="${baseY + 17}" text-anchor="middle">${ordinal(p.position)}</text><text class="soft" x="${x(p.position)}" y="${baseY + 33}" text-anchor="middle">${plural(p.samples, 'run')}</text>`,
  );
  const goal = target
    ? `<line class="budget" x1="${left}" x2="${right}" y1="${y(target)}" y2="${y(target)}"/><text class="target halo" x="${right}" y="${y(target) - 5}" text-anchor="end">budget ${target}</text>`
    : '';
  return `<svg class="chart" viewBox="0 0 ${W} ${baseY + 40}" role="img" aria-label="${esc(title)}: middle ${points.map((p) => `${ordinal(p.position)} ${p.median}`).join(', ')}">
<text class="rowname" x="0" y="13">${esc(title)}</text>${grid.join('')}${each.join('')}<polyline class="median" points="${line(points.map((p) => p.median))}"/>${goal}${middle.join('')}</svg>`;
}

const table = (head, rows) =>
  `<div class="scroll"><table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
const fold = (title, body) =>
  `<details class="fold"><summary>${title}</summary><div>${body}</div></details>`;

function reruns() {
  const wrong = (n) => plural(n, 'wrong turn');
  const cell = (n, w) => (w ? `${n} <span class="muted">(${wrong(w)})</span>` : `${n}`);
  const total = (r) =>
    `<b>${r.total}</b> inputs, ${wrong(r.wrongTurns)}<br><span class="run">${esc(r.run)}</span>`;
  return `<h3>Before and after the first fixes</h3>
<p>Two cards were run again by new testers on the build with #353. That is one run each way, so small differences mean little. These runs are left out of the charts and middle values.</p>
${table(
  ['Card', 'Before', 'After', ''],
  effort.reruns.map((r) => [esc(r.card), total(r.before), total(r.after), esc(r.note)]),
)}
${fold(
  'Step by step',
  effort.reruns
    .map(
      (r) =>
        `<p><b>${esc(r.card)}</b></p>${table(
          ['Task', 'Before', 'After'],
          r.rows.map((t) => [
            esc(t.task),
            cell(t.before, t.beforeWrong),
            cell(t.after, t.afterWrong),
          ]),
        )}`,
    )
    .join('<br>'),
)}`;
}

/** What each tester believed after reading, and every belief that was wrong. */
function beliefSection() {
  const rows = register.beliefs.map((b) => [
    `${esc(b.run)} <span class="muted">${esc(b.viewport)}</span>`,
    b.steps,
    b.wrongTurns,
    b.yes,
    b.unsure,
    b.no,
  ]);
  const wrong = register.beliefs.flatMap((b) =>
    b.wrong.map(
      (w) =>
        `<li><b>${esc(w.fact)}:</b> “${esc(w.said)}”.${w.truth ? ` ${linkIds(esc(w.truth))}` : ''} <span class="path">${esc(w.shot)}</span></li>`,
    ),
  );
  return `<section class="block" id="beliefs"><h2>What readers came away believing</h2>
<p>After each report a tester wrote down, from memory, what they now believed, then looked again. Steps are what they did, looking and waiting left out.</p>
${table(['Run', 'Steps', 'Wrong turns', 'Right', 'Unsure', 'Wrong'], rows)}
<h3>The wrong ones</h3><ul class="plainlist">${wrong.join('')}</ul></section>
`;
}

function effortSection() {
  const rows = budgetRows();
  const budgeted = rows.filter((r) => r.budget);
  const met = budgeted.filter((r) =>
    r.marks.every((m) => m.median <= Math.max(...numbers(r.budget.target))),
  );
  const readings = effort.byPosition.readings;
  const last = readings.at(-1);
  const later = budget('Each extra thickness');
  const smallest = budget('Smallest report');
  const speed = budget('Any input answered');
  const taskCell = (t) =>
    t
      ? `<b>${t.median}</b>${range(t) ? ` (${range(t)})` : ''}<br><span class="muted">${plural(t.samples, 'time')}, ${plural(t.wrongTurns, 'wrong turn')}</span>`
      : '<span class="muted">none</span>';
  const names = [...new Set(effort.byTask.map((t) => t.task))];
  const back = effort.readBackTotals;
  const backRows = [
    ['shown', 'Shown as meant'],
    ['onlyInWords', 'Only in the written story'],
    ['changed', 'Changed: a reader sees something else'],
    ['lost', 'Lost'],
    ['nowhere', 'Had nowhere to go'],
  ].filter(([key]) => back[key]);
  const { response } = effort;

  return `<section class="block" id="effort"><h2>Effort against the budgets</h2>
<p>An input is a click, tap, key, typed entry, drag, scroll or zoom. Looking and waiting don’t count. ${met.length ? `${met.length} of ${budgeted.length} budgeted tasks came in on budget.` : 'No budgeted task came in on budget.'}</p>
<p class="legend"><span><svg width="34" height="12" aria-hidden="true"><line class="range" x1="1" x2="33" y1="6" y2="6"/><circle class="dot" cx="14" cy="6" r="5"/></svg> middle value on the lowest-to-highest range</span><span><svg width="10" height="14" aria-hidden="true"><line class="budget" x1="5" x2="5" y1="0" y2="14"/></svg> budget</span></p>
${budgetChart(rows)}
<p class="muted small">The smallest report: ${esc(smallest.measured)}. ${esc(smallest.note)}</p>
${reruns()}
<h3>Does it get quicker with practice?</h3>
<p>The 1st reading in a run took ${readings[0].median} inputs (the middle value) and the 2nd took ${readings[1].median}. It then levels off, well above the budget of ${esc(later.target)}. ${esc(later.note)}${last.samples < 3 ? ` The ${ordinal(last.position)} rests on ${plural(last.samples, 'run')}, so don’t read much into it.` : ''}</p>
<div class="pair">${practiceChart('readings', 'Inputs per thickness reading', Math.max(...numbers(later.target)))}${practiceChart('hazards', 'Inputs per hazard, any shape', null)}</div>
<p class="muted small">The heavy line is the middle value; each thin line is one run. Hazard cost follows the shape more than the order.</p>
<h3>What reached the reader</h3>
<p>Of ${back.all} things the testers set out to report before the first fixes, ${back.shown} were shown as meant. ${back.changedBecauseReadingPlaceDropped} of the ${back.changed} that changed are thickness readings that lost their place (<a href="#R2">R2</a>).</p>
<ul class="bars">${backRows.map(([key, label]) => `<li><span>${label}</span><span class="bar"><i style="width:${((back[key] / back.all) * 100).toFixed(1)}%"></i><b>${back[key]}</b></span></li>`).join('')}</ul>
${fold(
  'The budgets in full',
  table(
    ['Budget', 'Target', 'Measured', 'Note'],
    effort.budgets.map((b) => [
      esc(b.budget),
      esc(b.target),
      esc(b.measured),
      esc(plain(b.note, b.budget)),
    ]),
  ),
)}
${fold(
  'Every task measured',
  `<p>Middle value, then lowest to highest.</p>${table(
    ['Task', 'Phone', 'Desktop'],
    names.map((n) => [esc(n), taskCell(task(n, 'phone')), taskCell(task(n, 'desktop'))]),
  )}`,
)}
${fold(
  'Response times',
  `<p>${esc(speed.measured)} than ${esc(speed.target)}. ${esc(speed.note)}</p>${table(
    ['Step', 'Phone, ms', 'Desktop, ms'],
    response.byKind.map((k) => [esc(k.kind), esc(k.phone), esc(k.desktop)]),
  )}<p class="muted small">Middle value / the slowest tenth starts here.</p><p>Steps that stood well apart:</p><ul>${response.stoodApart.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`,
)}
${fold(
  `The ${effort.perRun.length} runs`,
  table(
    [
      'Run',
      'Screen',
      'Report size',
      'Tester’s behavior',
      'Inputs',
      'Wrong turns',
      'Shown as meant',
      'Only in words',
      'Changed',
      'Lost',
    ],
    effort.perRun.map((r) => [
      `${esc(r.run)}${r.after ? ` <span class="muted">(after #${esc(r.after)})</span>` : ''}`,
      esc(r.viewport),
      esc(r.cardLevel),
      esc((cardOf(r.run)?.Behavior ?? '').replace('straight', 'straight through')),
      r.inputsStartToPosted,
      r.wrongTurns,
      ...['shown', 'onlyInWords', 'changed', 'lost'].map((key) => r.readBack?.[key] ?? 'no tally'),
    ]),
  ),
)}
</section>`;
}

// ---------------------------------------------------------------------------------------------
// The lists at the end

function lists() {
  const row = (n, text) =>
    `<li><span class="n"><b>${n}</b> ${n === 1 ? 'tester' : 'testers'}</span><span>${text}</span></li>`;
  const byDesign = issues.filter((i) => i.class === 'by-design');
  const more = register.nowhereToPutIt?.some(
    (n) => n.testers !== issues.find((i) => i.id === n.issue)?.testers,
  );
  // Called only when there is something to list: a session's register may leave any of these out.
  const section = (list, html) => (list?.length ? html() : '');
  const dropped = register.dropped ?? [];
  const left = {
    title: 'Left on dev that is wrong',
    intro:
      'Public posts from this testing that say something untrue, or don’t say they are a test. Dev only.',
    unit: 'posts',
    ...session.left,
  };
  return `${section(
    register.workedWell,
    () => `<section class="block" id="worked"><h2>Worked well</h2><p>Things to protect when the layout changes.</p>
<ul class="counted">${register.workedWell.map((w) => row(w.testers, esc(w.what))).join('')}</ul></section>`,
  )}
${section(
  register.nowhereToPutIt,
  () => `<section class="block" id="nowhere"><h2>Nowhere to put it</h2><p>What skaters wanted to say that the form has no place for.</p>
<ul class="counted">${register.nowhereToPutIt.map((n) => row(n.testers, `${esc(n.what)} <a href="#${esc(n.issue)}">${esc(n.issue)}</a>`)).join('')}</ul>
${more ? '<p class="muted small">Some counts here differ from the linked issue’s: this list counts the runs where it came up, reported as a problem or not.</p>' : ''}</section>`,
)}
${section(
  register.leftOnDev,
  () => `<section class="block" id="left"><h2>${esc(left.title)}</h2><p>${esc(left.intro)}</p>
${fold(
  `${register.leftOnDev.length} ${esc(left.unit)}`,
  table(
    ['Lake', 'What', 'What is wrong', 'Address', 'Run'],
    register.leftOnDev.map((p) => [
      esc(p.lake),
      esc(p.what),
      esc(p.wrong),
      `<span class="path">${esc(p.path)}</span>`,
      `<span class="run">${esc(p.run)}</span>`,
    ]),
  ),
)}</section>`,
)}
${section(register.labNotes, () => `<section class="block" id="lab"><h2>Lab notes</h2><ul class="plainlist">${register.labNotes.map((n) => `<li>${esc(n).replace(/`([^`]+)`/g, '<code>$1</code>')}</li>`).join('')}</ul></section>`)}
${section(
  [...dropped, ...byDesign],
  () => `<section class="block" id="dropped"><h2>Dropped and by design</h2>
${fold(`Dropped (${dropped.length})`, `<ul class="plainlist">${dropped.map((d) => `<li><b>${esc(d.what)}</b><br>${linkIds(esc(plain(d.why, d.what)))}</li>`).join('')}</ul>`)}
${fold(`Working as decided, and still in the way (${byDesign.length})`, `<p>These are also in the list of issues above.</p><ul class="plainlist">${byDesign.map((i) => `<li><a href="#${esc(i.id)}">${esc(i.id)}</a> <b>${esc(i.title)}</b><br>${esc(plain(i.decision, i.id))}</li>`).join('')}</ul>`)}
</section>`,
)}`;
}

// ---------------------------------------------------------------------------------------------
// Page

const CSS = `
:root{color-scheme:light;--bg:var(--delta-bg,#fff);--surface:var(--delta-surface,#f6f7f8);--raised:var(--delta-elevated,#fff);--fg:var(--delta-fg,#1b1d20);--muted:var(--delta-muted,#5d636b);--border:var(--delta-border,#d9dce0);--accent:var(--delta-accent,#1f66c1);--warning:var(--delta-warning,#b76b00);--error:var(--delta-error,#c62f2f);--good:var(--delta-success,#15803d)}
@media (prefers-color-scheme:dark){:root:not([data-delta-theme]){color-scheme:dark;--bg:var(--delta-bg,#15171a);--surface:var(--delta-surface,#1d2024);--raised:var(--delta-elevated,#25292e);--fg:var(--delta-fg,#e8eaed);--muted:var(--delta-muted,#a0a7b0);--border:var(--delta-border,#363b42);--accent:var(--delta-accent,#6cabf5);--warning:var(--delta-warning,#e6a23c);--error:var(--delta-error,#f0716e);--good:var(--delta-success,#6cc07a)}}
:root[data-delta-theme=dark]{color-scheme:dark;--bg:var(--delta-bg,#15171a);--surface:var(--delta-surface,#1d2024);--raised:var(--delta-elevated,#25292e);--fg:var(--delta-fg,#e8eaed);--muted:var(--delta-muted,#a0a7b0);--border:var(--delta-border,#363b42);--accent:var(--delta-accent,#6cabf5);--warning:var(--delta-warning,#e6a23c);--error:var(--delta-error,#f0716e);--good:var(--delta-success,#6cc07a)}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-wrap:anywhere}
main{max-width:1080px;margin:0 auto;padding:20px 16px 64px}
h1{font-size:20px;line-height:1.3;margin:0 0 8px}h2{font-size:17px;line-height:1.3;margin:0 0 6px}h3{font-size:14px;margin:24px 0 4px}h4{font-size:12px;margin:0 0 4px;color:var(--muted);font-weight:600}
p{margin:0 0 8px;max-width:70ch}ul{margin:0;padding-left:18px}
a{color:var(--accent)}button,input,select{font:inherit;color:inherit}button{cursor:pointer}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.muted,.path{color:var(--muted)}.small{font-size:12.5px}.path{font-size:12px}
.block{margin-top:40px;padding-top:20px;border-top:1px solid var(--border)}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin:14px 0 8px}
.stat,.sevline{display:flex;gap:10px;align-items:baseline;text-align:left;background:none;border:1px solid transparent;border-radius:6px;padding:6px 8px;width:100%}
.stat{background:var(--surface);border-color:var(--border)}
.stat b,.sevline b{font-size:18px;line-height:1.2;min-width:1.7em;text-align:right;font-variant-numeric:tabular-nums}
.stat:hover,.sevline:hover{border-color:var(--accent)}
.sevlist{list-style:none;padding:0;margin:0 0 6px}
.sev{display:inline-flex;align-items:center;gap:5px;font-weight:600;white-space:nowrap}
.sev::before{content:"";width:9px;height:9px;border-radius:2px;border:1.5px solid var(--muted)}
.sev.s1::before{background:var(--error);border-color:var(--error)}.sev.s2::before{background:linear-gradient(to top,var(--warning) 50%,transparent 50%);border-color:var(--warning)}.sev.s4::before{border-style:dotted}
.filters{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:end;margin:12px 0 10px}
.filters span{display:block;font-size:12px;color:var(--muted);margin-bottom:3px}
.search{flex:1 1 100%}.search input{width:100%}
input,select{background:var(--raised);border:1px solid var(--border);border-radius:6px;padding:0 8px;height:32px;max-width:100%}
.field>div{display:flex}
.chip{background:var(--raised);border:1px solid var(--border);height:32px;padding:0 11px;margin-left:-1px}
.chip:first-child{border-radius:6px 0 0 6px;margin-left:0}.chip:last-child{border-radius:0 6px 6px 0}.chip:only-child{border-radius:6px}
.chip[aria-pressed=true]{background:color-mix(in srgb,var(--accent) 20%,var(--bg));border-color:var(--accent);font-weight:600;position:relative;z-index:1}
.tally{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:baseline;margin-bottom:8px}
#tally{font-weight:600}.link{background:none;border:0;padding:2px 0;color:var(--accent);text-decoration:underline}
.group{margin:18px 0 6px;font-weight:400;color:var(--muted);font-size:13px}.group .sev{color:var(--fg);margin-right:4px}
.issue{border:1px solid var(--border);border-bottom-width:0;scroll-margin-top:8px}
.issue.first{border-radius:6px 6px 0 0}.issue.last{border-bottom-width:1px;border-radius:0 0 6px 6px}.issue.first.last{border-radius:6px}
.issue>summary{display:grid;grid-template-columns:38px 1fr;gap:2px 8px;padding:9px 12px;cursor:pointer;list-style:none}
.issue>summary::-webkit-details-marker{display:none}
.issue>summary:hover{background:var(--surface)}.issue[open]>summary{background:var(--surface);border-bottom:1px solid var(--border)}
.id{color:var(--muted);font-variant-numeric:tabular-nums}.title{font-weight:600;line-height:1.4}
.meta{grid-column:2;display:flex;flex-wrap:wrap;gap:2px 12px;align-items:center;font-size:12.5px;color:var(--muted)}
.meta .sev{color:var(--fg);font-weight:500}
.mark{white-space:nowrap}.many{color:var(--fg)}
.safety,.lone{border:1px solid var(--border);border-radius:4px;padding:0 6px;color:var(--fg)}
.safety{border-color:var(--error);font-weight:600}.lone{border-style:dashed;border-color:var(--muted)}
.badges{display:flex;flex-wrap:wrap;gap:4px 6px;margin-top:4px}
.badge{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--border);border-radius:4px;padding:1px 7px 1px 6px;font-size:12px;line-height:1.5;font-weight:400;color:var(--fg);background:var(--raised)}
.badge b{font-weight:600}.badge::before{content:"";flex:none;width:9px;height:9px;border-radius:50%;border:1.5px solid var(--muted)}
.badge.fixed{border-color:var(--good)}.badge.fixed::before{background:var(--good);border-color:var(--good)}
.badge.unverified{border-color:var(--good);border-style:dashed}.badge.unverified::before{border-color:var(--good)}
.badge.partly{border-color:var(--warning)}.badge.partly::before{background:linear-gradient(to right,var(--warning) 50%,transparent 50%);border-color:var(--warning)}
.badge.still{border-color:var(--error)}.badge.still::before{border-radius:0;background:var(--error);border-color:var(--error)}
.badge.current,.badge.waiting{border-color:var(--accent)}.badge.current::before,.badge.waiting::before{width:0;height:0;border-radius:0;border:5px solid transparent;border-left:8px solid var(--accent);border-right:0}
.badge.next{border-style:dashed;border-color:var(--accent)}.badge.next::before{width:0;height:0;border-radius:0;border:5px solid transparent;border-left:8px solid var(--muted);border-right:0}
.badge.held{border-color:var(--fg);border-style:dashed}.badge.held::before{width:5px;height:9px;border-radius:0;border-width:0 2px;border-color:var(--fg)}
.question{border:1px solid var(--border);border-left:3px solid var(--accent);border-radius:6px;background:var(--surface);padding:10px 14px;margin:10px 0}.question h3{margin:0 0 4px}.question p{max-width:80ch;margin:6px 0}#questions,#answered,#target,#phone{margin-bottom:22px}#phone ul{max-width:90ch}#phone li{margin:6px 0}.question .zoom img{aspect-ratio:auto}
.options{list-style:upper-alpha;margin:6px 0;padding-left:24px;max-width:78ch}.options li+li{margin-top:4px}
.badge.decided::before{height:0;border-radius:0;border-width:1.5px 0 0}
.badge.open::before{border-style:dotted}
.leftover{display:block;margin-top:3px;font-weight:400;font-size:12.5px;color:var(--muted);max-width:75ch}
.strip{max-width:560px;margin:4px 0 10px}#status+h2{margin-top:24px}.strip th,.strip td{padding:4px 12px 4px 0;vertical-align:middle}.strip th+th,.strip td+td,.strip th+td{text-align:right}.strip td[colspan]{padding-top:12px;text-align:left}
.goal{width:auto;margin:6px 0 8px;font-size:14px}.goal th,.goal td{padding:7px 18px 7px 0;vertical-align:bottom}.goal thead th{max-width:96px}.goal tbody th,.goal tbody td{vertical-align:baseline}.goal td{font-weight:600;font-variant-numeric:tabular-nums}.goalnotes{margin-bottom:6px;font-size:13px}.goalnotes li{max-width:90ch}.goalnotes li+li{margin-top:4px}
#stands{margin-bottom:26px}@media (max-width:480px){.goal{width:100%;font-size:13px}.goal th,.goal td{padding-right:5px}.goal tbody th{white-space:nowrap}.goal thead th{font-size:11px;overflow-wrap:normal}.goal button{min-width:0;padding:2px 4px;margin-left:-5px}}
.strip button,.goal button{background:none;border:1px solid transparent;border-radius:4px;min-width:40px;padding:2px 8px;text-align:right;font-weight:600;font-variant-numeric:tabular-nums;text-decoration:underline;text-decoration-color:var(--border);text-underline-offset:3px}.goal button{min-width:32px;padding:2px 6px;margin-left:-6px;text-align:left}.strip button:hover,.goal button:hover{border-color:var(--accent)}
.prs{margin-bottom:12px}.prs .fold{border:0;padding:4px 0 0}.prs .fold>summary{font-weight:400;color:var(--accent)}
.fixstatus{border-left:3px solid var(--border);padding-left:10px}
.body{padding:14px 12px 18px;display:grid;gap:16px}
.part{min-width:0}.part p:last-child{margin:0}.part li+li{margin-top:6px}
.safetynote{border:1px solid var(--error);border-radius:6px;padding:8px 10px}
.sightings{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px 16px}.part .sightings li{margin:0}
.run,.file{font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace}.run{color:var(--muted);white-space:nowrap}
.shots{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start}
figure{margin:0;min-width:0}figcaption{font-size:12.5px;margin-top:5px}
.shot.phone{flex:0 0 200px}.shot.desktop{flex:1 1 300px;max-width:480px}.noshot{flex:1 1 100%}.noshot figcaption{margin:0}
.zoom{display:block;width:100%;padding:0;border:1px solid var(--border);border-radius:4px;background:var(--surface);cursor:zoom-in;overflow:auto}
.zoom img{display:block;width:100%;height:auto}.desktop .zoom img{aspect-ratio:16/10}.phone .zoom img{aspect-ratio:390/844}
.shot.big{flex:1 1 100%;max-width:100%}.big .zoom{cursor:zoom-out}
.phone.big .zoom{width:min(100%,392px)}.desktop.big .zoom img{width:max(100%,920px)}
.empty{padding:20px 0}
.chart{display:block;width:100%;max-width:620px;height:auto;margin:10px 0}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:8px 28px}
svg text{font:12px system-ui,-apple-system,"Segoe UI",sans-serif;fill:var(--fg)}
svg .soft{fill:var(--muted);font-size:11.5px}svg .rowname{font-weight:600;font-size:12.5px}svg .value{font-weight:600}
svg .halo{paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
.grid{stroke:var(--border);stroke-width:1}.range{stroke:var(--accent);stroke-width:4;stroke-linecap:round;opacity:.4}
.dot{fill:var(--accent);stroke:var(--bg);stroke-width:2}.arrow{fill:var(--accent)}
.budget{stroke:var(--fg);stroke-width:1.5;stroke-dasharray:4 3}
.median{fill:none;stroke:var(--accent);stroke-width:2;stroke-linejoin:round}
.each polyline{fill:none;stroke:var(--muted);stroke-width:1;opacity:.35}.each circle{fill:var(--muted);opacity:.45}
.legend{display:flex;flex-wrap:wrap;gap:4px 18px;font-size:12.5px}.legend span{display:inline-flex;gap:6px;align-items:center}
.bars{list-style:none;padding:0;margin:8px 0 18px;max-width:620px}.bars li{display:grid;grid-template-columns:minmax(120px,38%) 1fr;gap:10px;align-items:center;margin-top:6px}
.bar{display:flex;gap:8px;align-items:center}.bar i{display:block;height:16px;min-width:2px;background:var(--accent);border-radius:0 4px 4px 0}
.fold{border-top:1px solid var(--border);padding:8px 0}.fold>summary{cursor:pointer;font-weight:600}.fold>div{padding:8px 0 6px}
.scroll{overflow-x:auto;max-width:100%}table{border-collapse:collapse;font-size:13px;width:100%}
th,td{text-align:left;vertical-align:top;padding:6px 12px 6px 0;border-bottom:1px solid var(--border);font-weight:400;overflow-wrap:normal}thead th{color:var(--muted);font-size:12px;vertical-align:bottom}
td b{font-weight:600}tbody th{min-width:76px}
.counted{list-style:none;padding:0}.counted li{display:grid;grid-template-columns:78px 1fr;gap:8px;padding:6px 0;border-bottom:1px solid var(--border)}.counted .n{color:var(--muted)}.counted b{color:var(--fg);display:inline-block;min-width:1.4em;text-align:right}
.plainlist{list-style:none;padding:0}.plainlist li+li{margin-top:10px}
@media (min-width:1000px){.issue>summary{grid-template-columns:42px minmax(0,1fr) 492px;align-items:baseline;gap:2px 14px}.meta{grid-column:3;display:grid;grid-template-columns:80px 92px 122px 58px 96px;gap:2px 8px;align-items:baseline}.meta>*{grid-row:1;justify-self:start}.meta .cls{grid-column:3}.meta .safety{grid-column:4}.meta .on{grid-column:5}}
`;

/** Room for “Founder, checked” where the others say “2 testers”. */
const RAISED_CSS =
  '@media (min-width:1000px){.meta{grid-template-columns:80px 104px 122px 58px 96px}}\n';

/** Runs in the page. Written as a function so it is linted, then printed into the document. */
/* c8 ignore start */
function inPage() {
  const $ = (id) => document.getElementById(id);
  const images = JSON.parse($('images').textContent);
  const list = $('list');
  const all = [...list.querySelectorAll('.issue')];
  const groups = [...list.querySelectorAll('.group')];
  const chips = (name) => [...document.querySelectorAll(`.chip[data-${name}]`)];
  const DEFAULT = {
    q: '',
    sev: ['1', '2'],
    seen: 'any',
    safe: false,
    cls: '',
    view: '',
    fix: '',
    ids: '',
    sort: 'severity',
  };
  const EVERY = { ...DEFAULT, sev: ['1', '2', '3', '4'] };
  const PRESETS = {
    default: DEFAULT,
    all: EVERY,
    many: { ...EVERY, seen: 'many' },
    safety: { ...EVERY, safe: true },
    'serious-lone': { ...DEFAULT, seen: 'unchecked' },
    ...Object.fromEntries(
      ['1', '2', '3', '4'].map((s) => [`severity-${s}`, { ...EVERY, sev: [s] }]),
    ),
  };
  let state = { ...DEFAULT };

  const matches = (el) => {
    const d = el.dataset;
    const words = state.q.toLowerCase().split(/\s+/).filter(Boolean);
    const text = `${el.id} ${d.title}`.toLowerCase();
    return (
      state.sev.includes(d.severity) &&
      (state.seen === 'any' || (state.seen !== 'many') === (d.testers === '1')) &&
      (state.seen !== 'unchecked' || d.checked !== 'true') &&
      (!state.safe || d.safety === 'true') &&
      (!state.cls || d.class === state.cls) &&
      (!state.view || d.viewports.split(' ').includes(state.view)) &&
      (!state.fix || d.status.split(' ').includes(state.fix)) &&
      (!state.ids || state.ids.split(' ').includes(el.id)) &&
      words.every((w) => text.includes(w))
    );
  };
  const number = (el) => Number(el.id.slice(1));
  const testers = (a, b) => b.dataset.testers - a.dataset.testers;
  const severity = (a, b) => a.dataset.severity - b.dataset.severity;
  const SORTS = {
    severity: (a, b) => severity(a, b) || testers(a, b) || number(a) - number(b),
    testers: (a, b) => testers(a, b) || severity(a, b) || number(a) - number(b),
    title: (a, b) => a.dataset.title.localeCompare(b.dataset.title),
  };

  function show() {
    for (const c of chips('sev')) c.setAttribute('aria-pressed', state.sev.includes(c.dataset.sev));
    for (const c of chips('seen')) c.setAttribute('aria-pressed', state.seen === c.dataset.seen);
    for (const c of chips('safe')) c.setAttribute('aria-pressed', state.safe);
    for (const id of ['q', 'cls', 'view', 'fix', 'sort'])
      if ($(id).value !== state[id]) $(id).value = state[id];

    const grouped = state.sort === 'severity';
    const sorted = [...all].sort(SORTS[state.sort]);
    const shown = sorted.filter(matches);
    const visible = new Set(shown);
    for (const el of all) {
      el.hidden = !visible.has(el);
      el.classList.remove('first', 'last');
    }
    const order = [];
    for (const g of groups) {
      const mine = shown.filter((el) => el.dataset.severity === g.dataset.severity);
      g.hidden = !grouped || !mine.length;
      if (!grouped) continue;
      order.push(g, ...sorted.filter((el) => el.dataset.severity === g.dataset.severity));
      mine[0]?.classList.add('first');
      mine.at(-1)?.classList.add('last');
    }
    if (!grouped) {
      order.push(...groups, ...sorted);
      shown[0]?.classList.add('first');
      shown.at(-1)?.classList.add('last');
    }
    list.append(...order);
    $('tally').textContent = `Showing ${shown.length} of ${all.length} issues`;
    $('empty').hidden = shown.length > 0;
  }

  // A list opened from the top table is only that list; the first filter touched after it lets go of it.
  const set = (change) => {
    state = { ...state, ids: '', ...change };
    show();
  };
  for (const c of chips('sev')) {
    c.addEventListener('click', () => {
      const s = c.dataset.sev;
      set({ sev: state.sev.includes(s) ? state.sev.filter((x) => x !== s) : [...state.sev, s] });
    });
  }
  for (const c of chips('seen')) c.addEventListener('click', () => set({ seen: c.dataset.seen }));
  for (const c of chips('safe')) c.addEventListener('click', () => set({ safe: !state.safe }));
  $('q').addEventListener('input', () => set({ q: $('q').value }));
  for (const id of ['cls', 'view', 'fix', 'sort']) {
    $(id).addEventListener('change', () => set({ [id]: $(id).value }));
  }
  for (const b of document.querySelectorAll('[data-preset]')) {
    b.addEventListener('click', () => {
      state = { ...PRESETS[b.dataset.preset] };
      show();
      if (b.closest('header')) $('issues').scrollIntoView();
    });
  }

  for (const b of document.querySelectorAll('[data-status-is]')) {
    b.addEventListener('click', () => {
      state = { ...EVERY, fix: b.dataset.statusIs, sev: [...b.dataset.severities] };
      show();
      $('issues').scrollIntoView();
    });
  }

  for (const b of document.querySelectorAll('[data-ids]')) {
    b.addEventListener('click', () => {
      state = { ...EVERY, ids: b.dataset.ids };
      show();
      $('issues').scrollIntoView();
    });
  }

  // Images are decoded when an issue is first opened, and each is stored once however often it is cited.
  const fill = (issue) => {
    for (const img of issue.querySelectorAll('img:not([src])')) {
      img.addEventListener('error', () => {
        const note = document.createElement('p');
        note.textContent = `This screenshot could not be shown: ${img.dataset.shot}`;
        img.closest('button').replaceWith(note);
      });
      img.src = images[img.dataset.shot];
    }
  };
  for (const issue of all) issue.addEventListener('toggle', () => issue.open && fill(issue));
  const asked = document.getElementById('questions');
  if (asked) fill(asked);
  for (const button of document.querySelectorAll('.zoom')) {
    button.addEventListener('click', () => {
      const big = button.closest('figure').classList.toggle('big');
      button.setAttribute('aria-expanded', big);
      button.setAttribute(
        'aria-label',
        button.getAttribute('aria-label').replace(/^\w+/, big ? 'Shrink' : 'Enlarge'),
      );
      button.scrollLeft = 0;
      button.scrollIntoView({ block: 'nearest' });
    });
  }

  // A link to an issue has to work even when the filters are hiding it.
  const reveal = (id) => {
    const issue = all.find((el) => el.id === id);
    if (!issue) return false;
    if (!matches(issue)) state = { ...EVERY };
    issue.open = true;
    show();
    issue.scrollIntoView();
    issue.querySelector('summary').focus({ preventScroll: true });
    return true;
  };
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#R"]');
    if (link && reveal(link.getAttribute('href').slice(1))) event.preventDefault();
  });
  show();
  if (location.hash) reveal(location.hash.slice(1));
}
/* c8 ignore stop */

/** The page opens on severity 1 and 2; a session with none yet would open on an empty list. */
const openOnAll = count(serious)
  ? ''
  : `<script>document.querySelector('.tally [data-preset=all]').click();</script>\n`;

function page(images, sipsMissing) {
  const embedded = new Set(Object.keys(images));
  const sorted = [...issues].sort((a, b) => a.severity - b.severity || people(b) - people(a));
  const groups = [1, 2, 3, 4].map(
    (s) =>
      `<h3 class="group" data-severity="${s}"><span class="sev s${s}">Severity ${s}</span> ${esc(SEVERITIES[s])}</h3>${sorted
        .filter((i) => i.severity === s)
        .map((i) => issueRow(i, embedded))
        .join('\n')}`,
  );
  const unshown = issues.flatMap((i) => i.evidence).some((e) => !embedded.has(e.shot));
  const imageNote = sipsMissing
    ? '<p class="muted small">Screenshots are left out: this page was built on a machine without <code>sips</code>, the tool that shrinks them. Each issue gives the file’s path instead.</p>'
    : unshown
      ? '<p class="muted small">Some screenshots did not fit in this page. Those issues give the file’s path instead.</p>'
      : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(session.title ?? 'Usability register')}</title>
<style>${CSS}${PEOPLE === 'people' ? RAISED_CSS : ''}</style>
</head>
<body>
<main>
${headline(embedded)}
${whatChanged()}
<section class="block" id="issues"><h2>Issues</h2>
<p>Open a row for what was seen, the cause and the screenshots. Press a screenshot to enlarge it.</p>${imageNote}
${filters()}
<div id="list">${groups.join('\n')}</div>
<p id="empty" class="empty" hidden>No issue matches these filters.</p>
<p class="muted small" style="margin-top:10px">${session.issuesNote ? esc(session.issuesNote) : `Tester counts include people who mentioned a problem in passing. Without those, ${register.counts.replicatedCountingDirectFindingsOnly} issues were seen by two or more. R1 to R100 are the first round’s numbers, R101 to R135 came later, R136 to R154 are from the runs after #353, R155 to R164 from the checks after #354, R165 to R197 from the checks after #357, R198 to R228 from the checks after #370, R229 to R252 from the checks after #372, R253 to R271 from the checks after #373, R272 to R285 from the checks after #377, R286 to R297 from the checks after #380, R298 to R315 from the checks after #385, and R316 on from the scouting run after them; R92 is now part of R90. Causes were read before #353, so a line number can be a little off.`}</p>
</section>
${register.beliefs?.length ? beliefSection() : ''}${effort ? effortSection() : ''}
${lists()}
<p class="muted small" style="margin-top:32px">Built from the register as of ${esc(register.generated)}.</p>
</main>
<script type="application/json" id="images">${JSON.stringify(images)}</script>
<script>(${String(inPage).replace('"#R"', `"#${ID_PREFIX}"`)})();</script>
${openOnAll}</body>
</html>
`;
}

checkCounts();
const textBytes = Buffer.byteLength(page({}, false));
const { images, missing } = encodeShots(PAGE_BYTES - textBytes - 10_000);
const html = page(images, missing);
writeFileSync(OUT, html);

const cited = new Set(issues.flatMap((i) => i.evidence.map((e) => e.shot)));
console.log(`${OUT}\n${(Buffer.byteLength(html) / 1e6).toFixed(2)} MB`);
console.log(
  missing
    ? 'sips is not installed, so no images were embedded.'
    : `${Object.keys(images).length} images embedded, of ${cited.size} cited.`,
);
for (const warning of new Set(warnings)) console.warn(`Check: ${warning}`);
