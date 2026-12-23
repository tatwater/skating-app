/**
 * **The HUD layout** (D443): the one component every email renders through, drawn from a
 * {@link HudSpec}. Tables, inline styles and a short stylesheet, because that is what mail clients
 * read: no positioning (Gmail drops it), no SVG (Gmail drops it), no CSS variables.
 *
 * - **The corner brackets** are the card table's own corner cells, bordered on two sides, so they
 *   survive every client that draws a table border.
 * - **Dark mode** is a `prefers-color-scheme` stylesheet over class names, with `color-scheme`
 *   declared. Apple Mail and iOS honor it; Gmail inverts on its own, and the light colors are the
 *   ones that read when it does. The logo is two images, one per mode.
 * - **Fonts** load from the web app; every face falls back to a system one.
 *
 * Nothing here formats a string: React escapes each one, so a stranger's words in a quote block are
 * shown exactly as typed.
 */

import { type CSSProperties, Fragment, type ReactNode } from 'react';
import { Head, Html, Preview } from 'react-email';
import { DARK, FONT, type HudPalette, LIGHT } from './palette';
import {
  DEFAULT_MARK,
  DEV_BANNER,
  DEV_BANNER_HEAD,
  devMark,
  type HudAside,
  type HudAssets,
  type HudBlock,
  type HudSpec,
  type HudStory,
  type HudTone,
} from './spec';

const P = LIGHT;
const CARD_WIDTH = 600;
const INSET = 40;

/** The class a dark override hangs on, per palette key. */
const DARK_RULES: Array<[string, string]> = (() => {
  const color = (k: keyof HudPalette) => DARK[k];
  return [
    ['.gl-field', `background-color:${color('field')}!important`],
    [
      '.gl-card',
      `background-color:${color('card')}!important;border-color:${color('line')}!important`,
    ],
    ['.gl-line', `border-color:${color('line')}!important`],
    ['.gl-line-bg', `background-color:${color('line')}!important`],
    ['.gl-fg', `color:${color('fg')}!important`],
    ['.gl-fg1', `color:${color('fg1')}!important`],
    ['.gl-fg2', `color:${color('fg2')}!important`],
    ['.gl-fg3', `color:${color('fg3')}!important`],
    ['.gl-acc', `color:${color('acc')}!important`],
    ['.gl-bad', `color:${color('bad')}!important`],
    ['.gl-acc-bd', `border-color:${color('acc')}!important`],
    ['.gl-fg-bd', `border-color:${color('fg')}!important`],
    ['.gl-bad-bd', `border-color:${color('bad')}!important`],
    ['.gl-acc-bg', `background-color:${color('acc')}!important`],
    ['.gl-bad-bg', `background-color:${color('bad')}!important`],
    ['.gl-panel', `background-color:${color('panel')}!important`],
    ['.gl-btn', `background-color:${color('invBg')}!important;color:${color('invFg')}!important`],
    ['.gl-arrow', `color:${color('arrow')}!important`],
    ['.gl-logo-light', 'display:none!important'],
    ['.gl-logo-dark', 'display:inline-block!important;max-height:none!important'],
  ];
})();

/**
 * **On a phone** (at or under {@link PHONE} px): rows that sit side by side on a desktop stack, so a
 * name never squeezes to a word a line. A client that ignores the media query keeps the desktop
 * layout, which every block still fits (the code's one box is about 230 px wide).
 */
export const PHONE = 480;

/** The most photos a thumbs block shows; the rest are counted. */
export const MAX_THUMBS = 3;
const PHONE_RULES = [
  '.gl-stack{display:block!important;width:auto!important;text-align:left!important}',
  '.gl-inl{display:inline-block!important;width:auto!important;text-align:left!important;padding-right:12px!important}',
  '.gl-split-l{padding-right:0!important}',
  '.gl-eom{padding-top:6px!important}',
  '.gl-over{padding-bottom:2px!important}',
  '.gl-under{border-top:0!important;padding-top:0!important}',
  '.gl-mark{white-space:normal!important}',
  '.gl-split-r{padding-left:0!important;padding-top:16px!important}',
  '.gl-thumb{width:68px!important;height:47px!important}',
].join('');

/** The stylesheet: fonts, the color scheme, dark overrides, and the narrow-screen rules. */
export function hudStyles(assets: HudAssets): string {
  const dark = DARK_RULES.map(([sel, decl]) => `${sel}{${decl}}`).join('');
  return [
    `@font-face{font-family:'Saira';font-style:normal;font-weight:100 900;src:url('${assets.base}/email/saira.woff2') format('woff2');}`,
    `@font-face{font-family:'Martian Mono';font-style:normal;font-weight:100 800;src:url('${assets.base}/email/martian-mono.woff2') format('woff2');}`,
    ':root{color-scheme:light dark;supported-color-schemes:light dark;}',
    `@media (prefers-color-scheme: dark){${dark}}`,
    // Past a phone but under the card's own width, the inset narrows and the photos shrink: three
    // at full size and the "+N" are wider than what is left between about 480 and 580 px.
    '@media (max-width:620px){.gl-inset{padding-left:20px!important;padding-right:20px!important}.gl-thumb{width:120px!important;height:83px!important}}',
    `@media (max-width:${PHONE}px){${PHONE_RULES}}`,
  ].join('');
}

const toneColor = (tone: HudTone | undefined) => (tone === 'safety' ? P.bad : P.acc);

const sans = (size: number, line: number, extra: CSSProperties = {}): CSSProperties => ({
  fontFamily: FONT.sans,
  fontSize: `${size}px`,
  lineHeight: `${line}px`,
  margin: 0,
  ...extra,
});
const mono = (size: number, line: number, extra: CSSProperties = {}): CSSProperties => ({
  fontFamily: FONT.mono,
  fontSize: `${size}px`,
  lineHeight: `${line}px`,
  margin: 0,
  ...extra,
});
const label: CSSProperties = sans(10.5, 20, {
  color: P.fg3,
  fontWeight: 600,
  letterSpacing: '0.22em',
  textTransform: 'uppercase',
});

/** A full-width table with no spacing: the building block every row is made of. */
function Table({
  children,
  style,
  className,
}: {
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <table
      role="presentation"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      border={0}
      style={{ borderCollapse: 'collapse', ...style }}
      className={className}
    >
      <tbody>{children}</tbody>
    </table>
  );
}

/** A row inset to the card's text column. */
function Inset({
  children,
  top = 0,
  bottom = 0,
}: {
  children: ReactNode;
  top?: number;
  bottom?: number;
}) {
  return (
    <tr>
      <td
        className="gl-inset"
        style={{ paddingLeft: INSET, paddingRight: INSET, paddingTop: top, paddingBottom: bottom }}
      >
        {children}
      </td>
    </tr>
  );
}

function Bracket({ side, tone }: { side: 'tl' | 'tr' | 'bl' | 'br'; tone?: HudTone }) {
  const edge = `2px solid ${toneColor(tone)}`;
  const style: CSSProperties = {
    width: 14,
    height: 14,
    fontSize: 0,
    lineHeight: 0,
    ...(side[0] === 't' ? { borderTop: edge } : { borderBottom: edge }),
    ...(side[1] === 'l' ? { borderLeft: edge } : { borderRight: edge }),
  };
  return (
    <td
      width={14}
      height={14}
      style={style}
      className={tone === 'safety' ? 'gl-bad-bd' : 'gl-acc-bd'}
    >
      &nbsp;
    </td>
  );
}

function BracketRow({ top, tone }: { top: boolean; tone?: HudTone }) {
  return (
    <tr>
      <td style={{ fontSize: 0, lineHeight: 0 }}>
        <Table>
          <tr>
            <Bracket side={top ? 'tl' : 'bl'} tone={tone} />
            <td style={{ fontSize: 0, lineHeight: 0 }}>&nbsp;</td>
            <Bracket side={top ? 'tr' : 'br'} tone={tone} />
          </tr>
        </Table>
      </td>
    </tr>
  );
}

function Masthead({ spec, assets }: { spec: HudSpec; assets: HudAssets }) {
  return (
    <Inset top={spec.variant === 'light' ? 30 : 16} bottom={16}>
      <Table>
        <tr>
          <td style={{ verticalAlign: 'middle' }}>
            <img
              src={`${assets.base}/email/gli-logo-light.png`}
              width={54}
              height={21}
              alt="Gli"
              className="gl-logo-light"
              style={{ display: 'inline-block', border: 0, width: 54, height: 21 }}
            />
            <img
              src={`${assets.base}/email/gli-logo-dark.png`}
              width={54}
              height={21}
              alt=""
              className="gl-logo-dark"
              style={{
                display: 'none',
                maxHeight: 0,
                overflow: 'hidden',
                border: 0,
                width: 54,
                height: 21,
              }}
            />
          </td>
          <td align="right" style={{ verticalAlign: 'middle' }}>
            <span
              className={spec.tone === 'safety' ? 'gl-bad-bg' : 'gl-acc-bg'}
              style={{
                display: 'inline-block',
                width: 6,
                height: 6,
                backgroundColor: toneColor(spec.tone),
                marginRight: 8,
                verticalAlign: 'middle',
              }}
            />
            <span
              className="gl-fg2"
              style={mono(10, 14, {
                color: P.fg2,
                letterSpacing: '0.08em',
                verticalAlign: 'middle',
              })}
            >
              {spec.channel}
            </span>
          </td>
        </tr>
      </Table>
    </Inset>
  );
}

function Rule({ tone }: { tone?: HudTone }) {
  return (
    <Inset>
      <Table>
        <tr>
          <td
            width={28}
            height={1}
            className={tone === 'safety' ? 'gl-bad-bg' : 'gl-acc-bg'}
            style={{
              width: 28,
              height: 1,
              fontSize: 0,
              lineHeight: 0,
              backgroundColor: toneColor(tone),
            }}
          >
            &nbsp;
          </td>
          <td
            height={1}
            className="gl-line-bg"
            style={{ height: 1, fontSize: 0, lineHeight: 0, backgroundColor: P.line }}
          >
            &nbsp;
          </td>
        </tr>
      </Table>
    </Inset>
  );
}

function Meta({ spec }: { spec: HudSpec }) {
  const items = [
    ...(spec.variant !== 'light' && spec.ref ? [`REF ${spec.ref}`] : []),
    ...spec.meta,
  ];
  if (items.length === 0) return null;
  return (
    <Inset top={10}>
      <p className="gl-fg3" style={mono(10, 16, { color: P.fg3, letterSpacing: '0.06em' })}>
        {items.map((item, i) => (
          <span key={`${i}-${item}`}>
            {i > 0 ? '\u00a0\u00a0 ' : null}
            <span style={{ whiteSpace: 'nowrap' }}>{item}</span>
          </span>
        ))}
      </p>
    </Inset>
  );
}

function Head_({ spec }: { spec: HudSpec }) {
  const light = spec.variant === 'light';
  if (!spec.title && !spec.kicker && !spec.byline) return null;
  return (
    <Inset top={light ? 18 : 30}>
      {spec.kicker ? (
        <p
          className="gl-acc"
          style={sans(11, 16, {
            color: P.acc,
            fontWeight: 600,
            letterSpacing: '0.22em',
            textTransform: 'uppercase',
            paddingBottom: 8,
          })}
        >
          {spec.kicker}
        </p>
      ) : null}
      {spec.title ? (
        <h1
          className="gl-fg"
          style={sans(light ? 26 : 22, light ? 32 : 28, {
            color: P.fg,
            fontWeight: light ? 400 : 500,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            textWrap: 'pretty',
          } as CSSProperties)}
        >
          {spec.title}
        </h1>
      ) : null}
      {spec.byline ? (
        <p className="gl-fg2" style={sans(14, 22, { color: P.fg2, paddingTop: 8 })}>
          {spec.byline}
          {spec.bylineTail ? (
            <>
              {' · '}
              <span className="gl-fg" style={{ color: P.fg }}>
                {spec.bylineTail}
              </span>
            </>
          ) : null}
        </p>
      ) : null}
    </Inset>
  );
}

function Facts({ rows }: { rows: Extract<HudBlock, { kind: 'facts' }>['rows'] }) {
  return (
    <Table>
      {rows.map((row, i) => {
        const edge = `1px solid ${P.line}`;
        return (
          <tr key={`${i}-${row.label}`}>
            <td
              width={120}
              className="gl-line gl-fg3"
              style={{
                ...label,
                width: 120,
                verticalAlign: 'top',
                paddingTop: 10,
                paddingBottom: 10,
                paddingRight: 16,
                borderTop: edge,
                ...(i === rows.length - 1 ? { borderBottom: edge } : {}),
              }}
            >
              {row.label}
            </td>
            <td
              className={`gl-line ${row.tone === 'safety' ? 'gl-bad' : row.strike ? 'gl-fg3' : 'gl-fg1'}`}
              style={{
                ...(row.mono
                  ? mono(12.5, 20, { letterSpacing: '0.02em' })
                  : sans(15, 20, row.tone === 'safety' ? { fontWeight: 600 } : {})),
                color: row.tone === 'safety' ? P.bad : row.strike ? P.fg3 : P.fg1,
                verticalAlign: 'top',
                // A full ID (a Clerk user, a storage key) is one long word: let it break rather than
                // widen the card past a phone. `anywhere` also shrinks the cell's min-content width,
                // which a table's layout reads; `break-word` is the same for older WebKit.
                overflowWrap: 'anywhere',
                wordBreak: 'break-word',
                // A value of several lines (a report's thickness readings) keeps its breaks.
                whiteSpace: 'pre-line',
                paddingTop: 10,
                paddingBottom: 10,
                borderTop: edge,
                ...(i === rows.length - 1 ? { borderBottom: edge } : {}),
                ...(row.strike ? { textDecoration: 'line-through' } : {}),
              }}
            >
              {row.tone === 'safety' ? (
                <span
                  className="gl-bad-bg"
                  style={{
                    display: 'inline-block',
                    width: 6,
                    height: 6,
                    backgroundColor: P.bad,
                    marginRight: 8,
                    verticalAlign: 'middle',
                  }}
                />
              ) : null}
              {row.value}
              {row.note ? (
                <span className="gl-fg3" style={{ color: P.fg3 }}>
                  {row.note}
                </span>
              ) : null}
              {row.sub ? (
                <span
                  className="gl-fg3"
                  style={mono(10.5, 16, { color: P.fg3, display: 'block', paddingTop: 2 })}
                >
                  {row.sub}
                </span>
              ) : null}
            </td>
          </tr>
        );
      })}
    </Table>
  );
}

/** A panel with a side rule: ice, safety, or (no rule tone) the quiet gray line. */
function Panel({ rule, children }: { rule?: HudTone; children: ReactNode }) {
  const edge = rule === undefined ? P.line : toneColor(rule);
  const edgeClass = rule === undefined ? 'gl-line' : rule === 'safety' ? 'gl-bad-bd' : 'gl-acc-bd';
  return (
    <Table>
      <tr>
        <td
          className={`gl-panel ${edgeClass}`}
          style={{
            backgroundColor: P.panel,
            borderLeft: `2px solid ${edge}`,
            padding: '14px 20px 16px',
          }}
        >
          {children}
        </td>
      </tr>
    </Table>
  );
}

/**
 * What happened, when someone went through the ice: a panel bordered red all the way round. A row's
 * label sits over its words on a phone, where a column of its own would leave them no width.
 */
function Story({ story }: { story: HudStory }) {
  const edge = `1px solid ${P.line}`;
  const theirs: CSSProperties = {
    // As typed: the author's own line breaks, and a long word never widens the card.
    whiteSpace: 'pre-line',
    overflowWrap: 'anywhere',
    wordBreak: 'break-word',
  };
  return (
    // Not collapsed: a collapsed table draws half of a cell's outer border outside itself.
    <Table style={{ borderCollapse: 'separate', marginBottom: 8 }}>
      <tr>
        <td
          className="gl-panel gl-bad-bd"
          style={{
            backgroundColor: P.panel,
            border: `2px solid ${P.bad}`,
            padding: '16px 20px',
          }}
        >
          <p className="gl-bad" style={{ ...label, color: P.bad }}>
            {story.title}
          </p>
          <p
            className="gl-fg"
            style={sans(18, 26, {
              color: P.fg,
              paddingTop: 4,
              paddingBottom: 14,
              textWrap: 'pretty',
            } as CSSProperties)}
          >
            <strong style={{ fontWeight: 600 }}>{story.lead}</strong>
          </p>
          {story.rows.length > 0 ? (
            <Table>
              {story.rows.map((row) => (
                <tr key={row.label}>
                  <td
                    width={120}
                    className="gl-line gl-fg3 gl-stack gl-over"
                    style={{
                      ...label,
                      width: 120,
                      verticalAlign: 'top',
                      padding: '10px 16px 10px 0',
                      borderTop: edge,
                    }}
                  >
                    {row.label}
                  </td>
                  <td
                    className="gl-line gl-stack gl-under"
                    style={{ verticalAlign: 'top', padding: '10px 0', borderTop: edge }}
                  >
                    {row.value !== undefined ? (
                      <p className="gl-fg1" style={sans(15, 20, { color: P.fg1 })}>
                        {row.value}
                      </p>
                    ) : null}
                    {row.note !== undefined ? (
                      <p
                        className="gl-fg2"
                        style={sans(14, 21, {
                          color: P.fg2,
                          ...theirs,
                          ...(row.value !== undefined ? { paddingTop: 4 } : {}),
                        })}
                      >
                        {row.note}
                      </p>
                    ) : null}
                  </td>
                </tr>
              ))}
            </Table>
          ) : null}
          <p
            className="gl-fg3 gl-line"
            style={sans(13, 20, { color: P.fg3, paddingTop: 10, borderTop: edge })}
          >
            {story.foot}
          </p>
        </td>
      </tr>
    </Table>
  );
}

/**
 * The button is 40 px tall on one line. The height is padding round an 18 px line, not a 40 px line,
 * so a label that wraps on a phone reads as one label and not two.
 */
function Button({ label: text, href }: { label: string; href: string }) {
  return (
    <table role="presentation" cellPadding={0} cellSpacing={0} border={0}>
      <tbody>
        <tr>
          <td
            className="gl-btn"
            style={{ backgroundColor: P.invBg, height: 40, padding: '0 18px' }}
          >
            <a
              href={href}
              className="gl-btn"
              style={sans(11, 18, {
                color: P.invFg,
                padding: '11px 0',
                fontWeight: 600,
                letterSpacing: '0.22em',
                textDecoration: 'none',
                textTransform: 'uppercase',
                display: 'inline-block',
              })}
            >
              {text}
              <span className="gl-arrow" style={mono(12, 18, { color: P.arrow, paddingLeft: 12 })}>
                →
              </span>
            </a>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

const monoHead: CSSProperties = mono(9.5, 16, {
  color: P.fg3,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  paddingBottom: 8,
  borderBottom: `1px solid ${P.line}`,
});

/** The terms' `**bold**`, drawn bold; a stray `**` stays as typed (core's `splitBold` rule). */
function Bold({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(/\*\*([^*]+)\*\*/g)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(
      <strong key={`b${m.index}`} className="gl-fg1" style={{ color: P.fg1, fontWeight: 600 }}>
        {m[1]}
      </strong>,
    );
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

/** A report's warning on its own line, in the safety color: "Thin ice: 1.5″". */
function Mark({ text }: { text: string }) {
  return (
    <span
      className="gl-bad"
      style={sans(13, 18, { color: P.bad, fontWeight: 600, display: 'block' })}
    >
      {text}
    </span>
  );
}

/** A rating's word: "GOOD", in the sans face's caps. */
function Rating({ text, pad }: { text: string; pad?: boolean }) {
  return (
    <span
      className="gl-fg"
      style={sans(11, 20, {
        color: P.fg,
        fontWeight: 600,
        letterSpacing: '0.18em',
        textTransform: 'uppercase',
        ...(pad ? { paddingLeft: 10 } : {}),
      })}
    >
      {text}
    </span>
  );
}

/** A table's rows: a mono number lane, the first cell in sans, the last in mono at the right. */
function Rows({ columns, rows, from }: { columns: string[]; rows: string[][]; from: number }) {
  const last = columns.length - 1;
  return (
    <Table>
      <tr>
        <td width={28} className="gl-line" style={{ ...monoHead, width: 28 }}>
          &nbsp;
        </td>
        {columns.map((c, i) => (
          <td
            key={`${i}-${c}`}
            align={i === last && i > 0 ? 'right' : 'left'}
            className="gl-fg3 gl-line"
            style={monoHead}
          >
            {c}
          </td>
        ))}
      </tr>
      {rows.map((row, r) => (
        <tr key={`r${r}`}>
          <td width={28} className="gl-fg3" style={mono(10, 26, { color: P.fg3, width: 28 })}>
            {String(from + r).padStart(2, '0')}
          </td>
          {row.map((cell, i) => (
            <td
              key={`${r}-${i}`}
              align={i === last && i > 0 ? 'right' : 'left'}
              className="gl-fg1"
              style={
                i === last && i > 0
                  ? mono(11.5, 26, { color: P.fg1, whiteSpace: 'nowrap' })
                  : sans(14, 26, { color: P.fg1 })
              }
            >
              {cell}
            </td>
          ))}
        </tr>
      ))}
    </Table>
  );
}

function Block({ block }: { block: HudBlock | HudStory }) {
  switch (block.kind) {
    case 'lede':
      return (
        <p className="gl-fg2" style={sans(15, 24, { color: P.fg2 })}>
          {block.text}
        </p>
      );
    case 'paragraph':
      return (
        <p className="gl-fg2" style={sans(15, 24, { color: P.fg2 })}>
          {block.text}
        </p>
      );
    case 'heading':
      return (
        <p className="gl-fg3" style={label}>
          {block.text}
        </p>
      );
    case 'list':
      return (
        <Table>
          {block.items.map((item, i) => (
            <tr key={`${i}-${item}`}>
              <td
                width={18}
                className="gl-fg3"
                style={mono(11, 22, { color: P.fg3, verticalAlign: 'top' })}
              >
                —
              </td>
              <td className="gl-fg1" style={sans(15, 22, { color: P.fg1 })}>
                {item}
              </td>
            </tr>
          ))}
        </Table>
      );
    case 'facts':
      return <Facts rows={block.rows} />;
    case 'story':
      return <Story story={block} />;
    case 'quote':
      return (
        <Panel {...(block.rule !== undefined ? { rule: block.rule } : {})}>
          {block.label ? (
            block.rule === 'ice' ? (
              <p className="gl-acc" style={{ ...label, color: P.acc, paddingBottom: 6 }}>
                {block.label}
              </p>
            ) : (
              <p
                className="gl-fg3"
                style={mono(10, 16, { color: P.fg3, letterSpacing: '0.06em', paddingBottom: 6 })}
              >
                {block.label}
              </p>
            )
          ) : null}
          <p className="gl-fg" style={sans(15, 24, { color: P.fg, whiteSpace: 'pre-wrap' })}>
            {block.text}
          </p>
        </Panel>
      );
    case 'code':
      // One box, the digits one unbroken run (founder, 2026-12-16): a mail program that offers to
      // copy a code (Gmail's "Copy code") finds it only as one run of digits, never split by cells.
      // The letter-spacing trails the last digit too, so the right padding is the smaller.
      return (
        <table role="presentation" cellPadding={0} cellSpacing={0} border={0}>
          <tbody>
            <tr>
              <td
                className="gl-panel gl-line gl-fg"
                style={mono(32, 40, {
                  color: P.fg,
                  backgroundColor: P.panel,
                  border: `1px solid ${P.line}`,
                  padding: '12px 14px 12px 22px',
                  letterSpacing: '0.25em',
                  whiteSpace: 'nowrap',
                })}
              >
                {block.digits}
              </td>
            </tr>
          </tbody>
        </table>
      );
    case 'button':
      return <Button label={block.label} href={block.href} />;
    case 'link':
      return (
        <p style={sans(14, 22)}>
          <a
            href={block.href}
            className="gl-acc"
            style={{ color: P.acc, textDecoration: 'underline' }}
          >
            {block.label}
          </a>
        </p>
      );
    case 'caution':
      return (
        <Table>
          <tr>
            <td
              className={`gl-fg2 ${block.tone === 'safety' ? 'gl-bad-bd' : 'gl-line'}`}
              style={sans(13, 20, {
                color: P.fg2,
                borderLeft: `2px solid ${block.tone === 'safety' ? P.bad : P.line}`,
                paddingLeft: 12,
              })}
            >
              {block.lead ? (
                <>
                  <strong className="gl-fg" style={{ color: P.fg, fontWeight: 600 }}>
                    {block.lead}
                  </strong>{' '}
                </>
              ) : null}
              {block.text}
            </td>
          </tr>
        </Table>
      );
    case 'table':
      return block.split && block.rows.length > 1 ? (
        <Table>
          <tr>
            <td
              width="50%"
              className="gl-stack gl-split-l"
              style={{ width: '50%', verticalAlign: 'top', paddingRight: 12 }}
            >
              <Rows
                columns={block.columns}
                rows={block.rows.slice(0, Math.ceil(block.rows.length / 2))}
                from={1}
              />
            </td>
            <td
              width="50%"
              className="gl-stack gl-split-r"
              style={{ width: '50%', verticalAlign: 'top', paddingLeft: 12 }}
            >
              <Rows
                columns={block.columns}
                rows={block.rows.slice(Math.ceil(block.rows.length / 2))}
                from={Math.ceil(block.rows.length / 2) + 1}
              />
            </td>
          </tr>
        </Table>
      ) : (
        <Rows columns={block.columns} rows={block.rows} from={1} />
      );
    case 'report':
      return (
        <Panel rule="ice">
          <Table>
            <tr>
              <td className="gl-fg1 gl-stack" style={sans(14, 20, { color: P.fg1 })}>
                {block.who}
                {block.where ? (
                  <span className="gl-fg3" style={{ color: P.fg3 }}>
                    {' '}
                    · {block.where}
                  </span>
                ) : null}
              </td>
              <td align="right" className="gl-stack" style={{ whiteSpace: 'nowrap' }}>
                <span
                  className="gl-fg3"
                  style={mono(10, 20, { color: P.fg3, letterSpacing: '0.06em' })}
                >
                  {block.when}
                </span>
                {block.rating ? <Rating text={block.rating} pad /> : null}
              </td>
            </tr>
          </Table>
          {block.mark ? <Mark text={block.mark} /> : null}
          {block.quote ? (
            <p
              className="gl-fg"
              style={sans(15, 24, { color: P.fg, paddingTop: 8, whiteSpace: 'pre-wrap' })}
            >
              “{block.quote}”
            </p>
          ) : null}
        </Panel>
      );
    case 'lakes':
      return (
        <Table>
          <tr>
            <td width={34} className="gl-fg3 gl-line" style={{ ...monoHead, width: 34 }}>
              #
            </td>
            <td className="gl-fg3 gl-line" style={monoHead}>
              LAKE
            </td>
            <td align="right" className="gl-fg3 gl-line" style={monoHead}>
              REPORTS
            </td>
          </tr>
          {block.lakes.map((lake, l) => (
            <tr key={`l${l}`}>
              <td
                width={34}
                className="gl-acc gl-line"
                style={mono(10.5, 20, {
                  color: P.acc,
                  width: 34,
                  verticalAlign: 'top',
                  paddingTop: 14,
                  paddingBottom: 14,
                  borderTop: l === 0 ? undefined : `1px solid ${P.line}`,
                })}
              >
                {String(l + 1).padStart(2, '0')}
              </td>
              <td
                className="gl-line"
                style={{
                  verticalAlign: 'top',
                  paddingTop: 14,
                  paddingBottom: 14,
                  borderTop: l === 0 ? undefined : `1px solid ${P.line}`,
                }}
              >
                <a
                  href={lake.href}
                  className="gl-acc"
                  style={sans(13, 20, {
                    color: P.acc,
                    fontWeight: 600,
                    letterSpacing: '0.14em',
                    textTransform: 'uppercase',
                    textDecoration: 'underline',
                  })}
                >
                  {lake.name}
                </a>
                <Table style={{ marginTop: 6 }}>
                  {lake.reports.map((r, i) => (
                    <tr key={`r${i}`}>
                      <td className="gl-fg1 gl-stack" style={sans(14, 26, { color: P.fg1 })}>
                        {r.who}
                        {r.where ? (
                          <span className="gl-fg3" style={{ color: P.fg3 }}>
                            {' '}
                            · {r.where}
                          </span>
                        ) : null}
                        {r.mark ? <Mark text={r.mark} /> : null}
                      </td>
                      <td
                        align="right"
                        width={78}
                        className="gl-fg3 gl-inl"
                        style={mono(10.5, 26, {
                          color: P.fg3,
                          letterSpacing: '0.04em',
                          width: 78,
                          whiteSpace: 'nowrap',
                        })}
                      >
                        {r.time}
                      </td>
                      <td align="right" width={64} className="gl-inl" style={{ width: 64 }}>
                        {r.rating ? <Rating text={r.rating} /> : null}
                      </td>
                    </tr>
                  ))}
                </Table>
              </td>
              <td
                align="right"
                className="gl-fg1 gl-line"
                style={mono(20, 24, {
                  color: P.fg1,
                  fontWeight: 300,
                  verticalAlign: 'top',
                  paddingTop: 12,
                  borderTop: l === 0 ? undefined : `1px solid ${P.line}`,
                })}
              >
                {lake.count ?? lake.reports.length}
              </td>
            </tr>
          ))}
        </Table>
      );
    case 'letter':
      return (
        <>
          {block.paragraphs.map((p, i) => (
            <p
              key={`p${i}`}
              className="gl-fg1"
              style={sans(15, 24, { color: P.fg1, paddingBottom: 14, whiteSpace: 'pre-wrap' })}
            >
              {p}
            </p>
          ))}
          {block.signoff ? (
            <p className="gl-fg1" style={sans(15, 24, { color: P.fg1 })}>
              {block.signoff}
            </p>
          ) : null}
        </>
      );
    case 'terms':
      return (
        <Table>
          {block.sections.map((sec, i) => (
            <tr key={`s${i}`}>
              <td
                className="gl-line"
                style={{ borderTop: `1px solid ${P.line}`, paddingTop: 14, paddingBottom: 6 }}
              >
                <p
                  className="gl-fg"
                  style={sans(13, 18, {
                    color: P.fg,
                    fontWeight: 600,
                    letterSpacing: '0.16em',
                    textTransform: 'uppercase',
                  })}
                >
                  <span
                    className="gl-acc"
                    style={mono(10.5, 18, { color: P.acc, paddingRight: 10 })}
                  >
                    {sec.num}
                  </span>
                  {sec.title}
                </p>
                {sec.runs.map((run, r) =>
                  run.kind === 'p' ? (
                    <p
                      key={`r${r}`}
                      className="gl-fg2"
                      style={sans(14.5, 23, { color: P.fg2, paddingTop: 8 })}
                    >
                      <Bold text={run.text} />
                    </p>
                  ) : (
                    <Table key={`r${r}`} style={{ marginTop: 8 }}>
                      {run.items.map((item, k) => (
                        <tr key={`i${k}`}>
                          <td
                            width={18}
                            className="gl-fg3"
                            style={mono(11, 23, { color: P.fg3, verticalAlign: 'top' })}
                          >
                            —
                          </td>
                          <td className="gl-fg2" style={sans(14.5, 23, { color: P.fg2 })}>
                            <Bold text={item} />
                          </td>
                        </tr>
                      ))}
                    </Table>
                  ),
                )}
              </td>
            </tr>
          ))}
        </Table>
      );
    case 'image':
      return (
        <>
          <img
            src={block.src}
            alt={block.alt}
            // A width and no height: a fixed height stays put while a phone shrinks the width, and
            // the Gmail app drew a two-lake post's maps squeezed tall (2026-12-17).
            width={block.width}
            style={{
              display: 'block',
              border: 0,
              width: '100%',
              maxWidth: block.width,
              height: 'auto',
            }}
          />
          {block.caption ? (
            <p
              className="gl-fg3"
              style={mono(9.5, 16, { color: P.fg3, letterSpacing: '0.06em', paddingTop: 8 })}
            >
              {block.caption}
            </p>
          ) : null}
        </>
      );
    case 'thumbs': {
      // Three across at most, on any screen: the rest are counted in the "+N".
      const shown = block.items.slice(0, MAX_THUMBS);
      const more = (block.more ?? 0) + block.items.length - shown.length;
      return (
        <table role="presentation" cellPadding={0} cellSpacing={0} border={0}>
          <tbody>
            <tr>
              {shown.map((t) => (
                <td key={`t${t.n}`} style={{ paddingRight: 8, verticalAlign: 'top' }}>
                  <img
                    src={t.src}
                    alt={t.alt}
                    width={160}
                    height={110}
                    className="gl-thumb"
                    style={{
                      display: 'block',
                      border: 0,
                      width: 160,
                      height: 110,
                      objectFit: 'cover',
                    }}
                  />
                  <p className="gl-fg3" style={mono(9.5, 16, { color: P.fg3, paddingTop: 4 })}>
                    {String(t.n).padStart(2, '0')}
                  </p>
                </td>
              ))}
              {more > 0 ? (
                <td style={{ verticalAlign: 'middle' }}>
                  <p className="gl-fg3" style={mono(11, 16, { color: P.fg3 })}>
                    +{more}
                  </p>
                </td>
              ) : null}
            </tr>
          </tbody>
        </table>
      );
    }
    case 'chips':
      return (
        <p style={sans(13, 26)}>
          <span className="gl-fg3" style={{ ...label, paddingRight: 10 }}>
            {block.label}
          </span>
          {block.items.map((c, i) => [
            // A space between chips, so a row of them wraps on a narrow screen.
            ' ',
            <span
              key={`${i}-${c}`}
              className="gl-fg1 gl-line"
              style={mono(10, 22, {
                color: P.fg1,
                border: `1px solid ${P.line}`,
                padding: '2px 8px',
                marginRight: 6,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                whiteSpace: 'nowrap',
              })}
            >
              {c}
            </span>,
          ])}
        </p>
      );
    case 'section': {
      const chip = (text: string, filled: boolean) => (
        <span
          className={filled ? 'gl-btn' : 'gl-fg1'}
          style={mono(10, 22, {
            color: filled ? P.invFg : P.fg1,
            ...(filled
              ? { backgroundColor: P.invBg, border: `1px solid ${P.invBg}` }
              : { border: `1px solid ${P.fg3}` }),
            padding: '2px 8px',
            marginRight: 6,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            whiteSpace: 'nowrap',
          })}
        >
          {text}
        </span>
      );
      const calls = block.calls;
      return (
        <>
          <Table className="gl-fg-bd" style={{ borderTop: `2px solid ${P.fg}` }}>
            <tr>
              <td
                className="gl-fg"
                style={mono(12, 20, {
                  color: P.fg,
                  fontWeight: 600,
                  letterSpacing: '0.1em',
                  paddingTop: 14,
                })}
              >
                {block.head}
              </td>
              {block.time ? (
                <td
                  align="right"
                  className="gl-fg3"
                  style={mono(11, 20, { color: P.fg3, paddingTop: 14, whiteSpace: 'nowrap' })}
                >
                  {block.time}
                </td>
              ) : null}
            </tr>
          </Table>
          {calls && (calls.who || calls.rating) ? (
            <p style={sans(13, 26, { paddingTop: 10 })}>
              <span className="gl-fg3" style={sans(12, 26, { color: P.fg3, paddingRight: 10 })}>
                {calls.label}
              </span>{' '}
              {calls.who ? chip(calls.who, false) : null}{' '}
              {calls.rating ? chip(calls.rating, true) : null}
            </p>
          ) : null}
        </>
      );
    }
    case 'legend': {
      // Raised by a length, never `middle`: that centers a mark on a lowercase x, which leaves it low
      // beside these capitals. A 2 px line needs 3 px; an 8 px square is a capital's height already.
      const mark = (swatch: CSSProperties, swatchClass: string, text: string) => (
        <span style={{ whiteSpace: 'nowrap', paddingRight: 14 }}>
          <span
            className={swatchClass}
            style={{ display: 'inline-block', marginRight: 6, ...swatch }}
          />
          <span className="gl-fg2" style={{ color: P.fg2 }}>
            {text}
          </span>
        </span>
      );
      return (
        <Table>
          <tr>
            <td
              className="gl-stack"
              style={mono(9.5, 18, { letterSpacing: '0.06em', textTransform: 'uppercase' })}
            >
              {block.track
                ? mark(
                    { width: 14, height: 2, verticalAlign: '3px', backgroundColor: P.acc },
                    'gl-acc-bg',
                    block.track,
                  )
                : null}{' '}
              {block.hazards
                ? mark(
                    { width: 8, height: 8, verticalAlign: '0', backgroundColor: P.bad },
                    'gl-bad-bg',
                    block.hazards,
                  )
                : null}{' '}
              {block.photos
                ? mark(
                    { width: 8, height: 8, verticalAlign: '0', backgroundColor: P.fg },
                    'gl-btn',
                    block.photos,
                  )
                : null}
            </td>
            {block.link ? (
              <td align="right" className="gl-stack" style={{ whiteSpace: 'nowrap' }}>
                <a
                  href={block.link.href}
                  className="gl-acc"
                  style={mono(9.5, 18, {
                    color: P.acc,
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    textDecoration: 'underline',
                  })}
                >
                  {block.link.label} →
                </a>
              </td>
            ) : null}
          </tr>
        </Table>
      );
    }
  }
}

/** The top margin above each block: a little more before the blocks that start a new part. */
function gapBefore(block: HudBlock | HudStory, i: number): number {
  if (i === 0) return block.kind === 'lede' ? 12 : 26;
  switch (block.kind) {
    case 'button':
    case 'caution':
    case 'facts':
    case 'quote':
    case 'report':
    case 'lakes':
    case 'image':
    case 'story':
    case 'table':
    case 'terms':
      return 22;
    case 'link':
      return 12;
    case 'section':
      return 34;
    case 'legend':
      return 8;
    default:
      return 14;
  }
}

/** The aside: a gray panel of small text, its points run together so it stays short on a phone. */
function Aside({ aside }: { aside: HudAside }) {
  const small = sans(13, 20, { color: P.fg2, paddingTop: 8 });
  return (
    <Panel>
      {aside.label ? (
        <p
          className="gl-fg3"
          style={mono(10, 16, { color: P.fg3, letterSpacing: '0.06em', paddingBottom: 4 })}
        >
          {aside.label}
        </p>
      ) : null}
      <p className="gl-fg1" style={sans(14, 20, { color: P.fg1, fontWeight: 600 })}>
        {aside.title}
      </p>
      {aside.points.map((point) => (
        <p key={point.heading} className="gl-fg2" style={small}>
          <strong className="gl-fg1" style={{ color: P.fg1, fontWeight: 600 }}>
            {point.heading}.
          </strong>{' '}
          {point.body}
        </p>
      ))}
      {aside.notes.map((note) => (
        <p key={note.text} className="gl-fg2" style={small}>
          {note.lead ? (
            <>
              <strong className="gl-fg1" style={{ color: P.fg1, fontWeight: 600 }}>
                {note.lead}
              </strong>{' '}
            </>
          ) : null}
          {note.text}
        </p>
      ))}
      {aside.links.map((link, i) => (
        <p key={link.href} style={sans(13, 24, i === 0 ? { paddingTop: 8 } : {})}>
          <a
            href={link.href}
            className="gl-acc"
            style={{ color: P.acc, textDecoration: 'underline' }}
          >
            {link.label}
          </a>
        </p>
      ))}
    </Panel>
  );
}

function Footer({ spec }: { spec: HudSpec }) {
  const { footer } = spec;
  const links = footer.links ?? [];
  return (
    <tr>
      <td
        className="gl-inset gl-line"
        style={{
          borderTop: `1px solid ${P.line}`,
          paddingLeft: INSET,
          paddingRight: INSET,
          paddingTop: 20,
          paddingBottom: spec.variant === 'light' ? 30 : 12,
        }}
      >
        <p className="gl-fg2" style={sans(13, 20, { color: P.fg2 })}>
          {footer.text}
          {links.map((link, i) => (
            <span key={link.href}>
              {i === 0 ? ' ' : ' or '}
              <a
                href={link.href}
                className="gl-acc"
                style={{ color: P.acc, textDecoration: 'underline' }}
              >
                {link.label}
              </a>
              {i === links.length - 1 ? '.' : ''}
            </span>
          ))}
        </p>
        <Table style={{ marginTop: 12 }}>
          <tr>
            <td
              className="gl-fg3 gl-stack gl-mark"
              style={mono(10, 14, { color: P.fg3, letterSpacing: '0.08em' })}
            >
              <MarkSegments
                mark={spec.dev ? devMark(spec.dev.host) : (footer.mark ?? DEFAULT_MARK)}
              />
            </td>
            {spec.variant === 'light' ? null : (
              <td
                align="right"
                className="gl-fg3 gl-stack gl-eom"
                style={mono(10, 14, {
                  color: P.fg3,
                  letterSpacing: '0.08em',
                  whiteSpace: 'nowrap',
                })}
              >
                END OF MESSAGE ■
              </td>
            )}
          </tr>
        </Table>
      </td>
    </tr>
  );
}

/** The dev banner (§4): amber, a hazard stripe, the host the links open. */
/**
 * The footer mark, breakable only between its parts: `GLI · DEV · <host>` keeps each part whole, so
 * a long host moves to the next line beside END OF MESSAGE instead of pushing the card wide.
 */
function MarkSegments({ mark }: { mark: string }) {
  const parts = mark.split(' · ');
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={part}>
          {i > 0 ? ' ' : null}
          <span style={{ whiteSpace: 'nowrap' }}>{i < parts.length - 1 ? `${part} ·` : part}</span>
        </Fragment>
      ))}
    </>
  );
}

function DevBanner({ host }: { host: string }) {
  return (
    <tr>
      <td className="gl-dev" style={{ backgroundColor: '#f3b71a', padding: 0 }}>
        <Table>
          <tr>
            {/* One inset cell around both: the narrow screen's inset rule pads each side once, not
                between the label and the host, and a long host breaks rather than scroll. */}
            <td
              className="gl-inset"
              style={{ paddingTop: 10, paddingLeft: INSET, paddingRight: INSET }}
            >
              <Table>
                <tr>
                  <td
                    style={mono(10, 16, {
                      color: '#0a0a0a',
                      fontWeight: 700,
                      letterSpacing: '0.08em',
                    })}
                  >
                    {DEV_BANNER_HEAD}
                  </td>
                  <td
                    align="right"
                    style={mono(10, 16, {
                      color: '#0a0a0a',
                      paddingLeft: 12,
                      wordBreak: 'break-all',
                    })}
                  >
                    {host}
                  </td>
                </tr>
              </Table>
            </td>
          </tr>
          <tr>
            <td
              className="gl-inset"
              style={sans(13, 20, { color: '#0a0a0a', padding: `4px ${INSET}px 10px` })}
            >
              {DEV_BANNER}
            </td>
          </tr>
          <tr>
            <td
              height={6}
              style={{
                height: 6,
                fontSize: 0,
                lineHeight: 0,
                backgroundColor: '#0a0a0a',
                backgroundImage: 'repeating-linear-gradient(135deg,#0a0a0a 0 8px,#f3b71a 8px 16px)',
              }}
            >
              &nbsp;
            </td>
          </tr>
        </Table>
      </td>
    </tr>
  );
}

export function HudEmail({ spec, assets }: { spec: HudSpec; assets: HudAssets }) {
  const card = spec.variant !== 'light';
  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
        <style>{hudStyles(assets)}</style>
      </Head>
      <Preview>{spec.preview}</Preview>
      {/* A plain body and our own wrapper: React Email's Body copies its style onto an inner cell
          but not its class, so the dark page color could never reach the band around the card. */}
      <body className="gl-field" style={{ backgroundColor: P.field, margin: 0, padding: 0 }}>
        <table
          role="presentation"
          width="100%"
          cellPadding={0}
          cellSpacing={0}
          border={0}
          className="gl-field"
          style={{ backgroundColor: P.field, borderCollapse: 'collapse' }}
        >
          <tbody>
            <tr>
              <td className="gl-field" style={{ backgroundColor: P.field, padding: '32px 12px' }}>
                <table
                  role="presentation"
                  align="center"
                  width={CARD_WIDTH}
                  cellPadding={0}
                  cellSpacing={0}
                  border={0}
                  className="gl-card"
                  style={{
                    width: '100%',
                    maxWidth: CARD_WIDTH,
                    margin: '0 auto',
                    borderCollapse: 'collapse',
                    backgroundColor: P.card,
                    border: `1px solid ${P.line}`,
                  }}
                >
                  <tbody>
                    {spec.dev ? <DevBanner host={spec.dev.host} /> : null}
                    {card ? <BracketRow top tone={spec.tone} /> : null}
                    <Masthead spec={spec} assets={assets} />
                    <Rule tone={spec.tone} />
                    <Meta spec={spec} />
                    <Head_ spec={spec} />
                    {spec.blocks.map((block, i) => (
                      <Inset key={`b${i}`} top={gapBefore(block, i)}>
                        <Block block={block} />
                      </Inset>
                    ))}
                    {spec.aside ? (
                      <Inset top={34}>
                        <Aside aside={spec.aside} />
                      </Inset>
                    ) : null}
                    <tr>
                      <td style={{ height: 32, fontSize: 0, lineHeight: 0 }}>&nbsp;</td>
                    </tr>
                    <Footer spec={spec} />
                    {card ? <BracketRow top={false} tone={spec.tone} /> : null}
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>
      </body>
    </Html>
  );
}
