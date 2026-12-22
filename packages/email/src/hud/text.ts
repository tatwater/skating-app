/**
 * **The plain-text version** of a {@link HudSpec}, written by hand rather than scraped from the
 * HTML: a scraper reads the layout tables as text and leaves the corner brackets' spacer cells, the
 * preview's padding and every label run together. This reads like a person typed it.
 */

import {
  DEFAULT_MARK,
  DEV_BANNER,
  DEV_BANNER_HEAD,
  devMark,
  type HudAside,
  type HudBlock,
  type HudSpec,
  type HudStory,
} from './spec';

/** The terms' `**bold**` as plain words: the text part can't draw bold, and shows no marks. */
const unbold = (text: string): string => text.replace(/\*\*([^*]+)\*\*/g, '$1');

const RULE = '—'.repeat(32);

/** The byline, with its strong tail after a dot. */
const bylineText = (spec: HudSpec): string =>
  spec.bylineStrong ? `${spec.byline} · ${spec.bylineStrong}` : (spec.byline ?? '');

function block(b: HudBlock | HudStory): string {
  switch (b.kind) {
    case 'lede':
    case 'paragraph':
      return b.text;
    case 'heading':
      return b.text.toUpperCase();
    case 'list':
      return b.items.map((item) => `- ${item}`).join('\n');
    case 'facts': {
      const width = Math.max(...b.rows.map((r) => r.label.length));
      const under = `\n${' '.repeat(width + 3)}`;
      return b.rows
        .map((r) => {
          const label = `${r.label.toUpperCase()}:`.padEnd(width + 2);
          const value = `${r.value}${r.note ?? ''}`;
          // With a line under it, a value of several lines lines up over that line.
          return `${label} ${r.sub ? `${value.replaceAll('\n', under)}${under}${r.sub}` : value}`;
        })
        .join('\n');
    }
    case 'quote': {
      const body = b.text
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      return b.label ? `${b.label.toUpperCase()}\n${body}` : body;
    }
    case 'code':
      // Unbroken, as the HTML draws it: a mail program offers to copy a code only as one run.
      return b.digits;
    case 'button':
    case 'link':
      return `${b.label}: ${b.href}`;
    case 'caution':
      return b.lead ? `${b.lead} ${b.text}` : b.text;
    case 'table':
      return [
        `    ${b.columns.join(' | ')}`,
        ...b.rows.map((row, i) => `${String(i + 1).padStart(2, '0')}  ${row.join(' | ')}`),
      ].join('\n');
    case 'report': {
      const head = [b.who, b.where].filter(Boolean).join(' · ');
      const tail = [b.when, b.rating].filter(Boolean).join(' · ');
      return [
        `${head} — ${tail}`,
        ...(b.mark ? [b.mark] : []),
        ...(b.quote ? [`> ${b.quote}`] : []),
      ].join('\n');
    }
    case 'lakes':
      return b.lakes
        .map((lake) =>
          [
            `${lake.name.toUpperCase()} (${lake.href})${
              lake.count !== undefined && lake.count > lake.reports.length
                ? `, ${lake.count} reports`
                : ''
            }`,
            ...lake.reports.map(
              (r) =>
                `- ${[r.who, r.where].filter(Boolean).join(' · ')}, ${r.time}${r.rating ? `, ${r.rating}` : ''}${r.mark ? `, ${r.mark}` : ''}`,
            ),
          ].join('\n'),
        )
        .join('\n\n');
    case 'letter':
      return [...b.paragraphs, ...(b.signoff ? [b.signoff] : [])].join('\n\n');
    case 'terms':
      return b.sections
        .map((s) =>
          [
            `${s.num} ${s.title.toUpperCase()}`,
            ...s.runs.map((run) =>
              run.kind === 'p'
                ? unbold(run.text)
                : run.items.map((item) => `- ${unbold(item)}`).join('\n'),
            ),
          ].join('\n\n'),
        )
        .join('\n\n');
    case 'image':
      return b.caption ? `[${b.alt}] ${b.caption}` : `[${b.alt}]`;
    case 'thumbs':
      return `${b.items.map((t) => `[${String(t.n).padStart(2, '0')}] ${t.alt}`).join('\n')}${
        b.more ? `\n+${b.more} more` : ''
      }`;
    case 'chips':
      return `${b.label.toUpperCase()}: ${b.items.join(', ')}`;
    case 'section': {
      const head = b.time ? `${b.head} · ${b.time}` : b.head;
      const calls = [b.calls?.who, b.calls?.rating].filter((c): c is string => !!c);
      return b.calls && calls.length > 0
        ? `${head}\n\n${b.calls.label}: ${calls.join(' · ')}`
        : head;
    }
    case 'legend': {
      const shown = [b.track, b.hazards, b.photos].filter((c): c is string => !!c);
      // "On the map" only when the map holds something besides photos: a photo count alone may
      // stand under no map at all.
      const onMap = b.track !== undefined || b.hazards !== undefined;
      const lines =
        shown.length > 0 ? [onMap ? `On the map: ${shown.join(', ')}` : shown.join(', ')] : [];
      if (b.link) lines.push(`${b.link.label}: ${b.link.href}`);
      return lines.join('\n');
    }
    case 'story':
      return [
        `${b.title.toUpperCase()}\n${b.lead}`,
        ...b.rows.map(
          (r) =>
            `${r.label.toUpperCase()}: ${[r.value, r.note].filter((w) => w !== undefined).join('\n')}`,
        ),
        b.foot,
      ].join('\n\n');
  }
}

/** The aside, its links one to a line. */
function asideText(a: HudAside): string {
  return [
    [a.title.toUpperCase(), ...(a.label ? [a.label] : [])].join('\n'),
    a.points.map((p) => `- ${p.heading}. ${p.body}`).join('\n'),
    ...a.notes.map((n) => (n.lead ? `${n.lead} ${n.text}` : n.text)),
    a.links.map((l) => `${l.label}: ${l.href}`).join('\n'),
  ]
    .filter((part) => part !== '')
    .join('\n\n');
}

export function renderHudText(spec: HudSpec): string {
  const card = spec.variant !== 'light';
  const meta = [...(card && spec.ref ? [`REF ${spec.ref}`] : []), ...spec.meta];
  const links = spec.footer.links ?? [];
  const mark = spec.dev ? devMark(spec.dev.host) : (spec.footer.mark ?? DEFAULT_MARK);
  const footer = [spec.footer.text, ...links.map((l) => `${l.label}: ${l.href}`)].join('\n');
  const parts = [
    ...(spec.dev ? [`${DEV_BANNER_HEAD} · ${spec.dev.host}\n${DEV_BANNER}`] : []),
    [`GLI · ${spec.channel}`, ...(meta.length ? [meta.join(' · ')] : [])].join('\n'),
    ...(spec.kicker ? [spec.kicker] : []),
    ...[
      [
        ...(spec.title ? [spec.title.toUpperCase()] : []),
        ...(spec.byline ? [bylineText(spec)] : []),
      ],
    ]
      .filter((head) => head.length > 0)
      .map((head) => head.join('\n')),
    ...spec.blocks.map(block),
    ...(spec.aside ? [asideText(spec.aside)] : []),
    RULE,
    footer,
    card ? `${mark} · END OF MESSAGE` : mark,
  ];
  return `${parts.join('\n\n')}\n`;
}
