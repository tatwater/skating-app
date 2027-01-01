import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { Badge } from '../../kit/badge';

/**
 * What a report claims and what it saw, shared by the card and the open report so the two can't
 * drift: the **claims** are badges (the author's call on who it's for and how good it was, then how
 * they saw it), the **observations** are chips (the ice types and surfaces, each with its place).
 * Both are the author's words, labeled as such — never the app's reading of the ice (D3).
 */

export interface ReportClaims {
  /** `Went through the ice` (D503): before every other mark, *Don't go* included. */
  accidentLabel?: string | null;
  /** "Don't go", "Experienced only" — the who-claim leads (D190). */
  suitabilityLabel: string | null;
  /** The who-claim is "don't go": red, first. */
  isDontGo: boolean;
  /** `Thin ice: 1.5″` on a card (D502). The open report says it in its banner instead. */
  thinIceLabel?: string | null;
  /**
   * `3″ · measured once` on a card (D628): the author's number, in the plain gray of any other fact. The open
   * report has its readings in full instead.
   */
  thicknessLabels?: readonly string[];
  /** "Good" — the how-good claim, after the who-claim. */
  qualityLabel: string | null;
  /** "From shore" — only off the ice, where it changes how a reading reads (D191). */
  vantageLabel: string | null;
  /** What the author saw rather than skated, each with its place (D210). */
  sightingLabels: readonly string[];
  /** Another recent report strongly disagreed and the weather doesn't explain it (D56). */
  conflicting?: boolean;
}

/**
 * The claims, in the order a reader needs them: that someone went in, who it's for, that the ice was thin,
 * how it was, how it was seen, how thick they found it.
 */
export function ClaimBadges({ claims, className }: { claims: ReportClaims; className?: string }) {
  const any =
    claims.accidentLabel != null ||
    claims.suitabilityLabel !== null ||
    claims.thinIceLabel != null ||
    claims.qualityLabel !== null ||
    claims.vantageLabel !== null ||
    (claims.thicknessLabels?.length ?? 0) > 0 ||
    claims.sightingLabels.length > 0 ||
    claims.conflicting === true;
  if (!any) return null;
  return (
    <div
      data-slot="claim-badges"
      className={cn('flex flex-wrap items-center gap-(--space-1_5)', className)}
    >
      {claims.accidentLabel != null && <AccidentMark label={claims.accidentLabel} />}
      {claims.suitabilityLabel !== null &&
        (claims.isDontGo ? (
          <Badge tone="bad">{claims.suitabilityLabel}</Badge>
        ) : (
          <Badge variant="outline">{claims.suitabilityLabel}</Badge>
        ))}
      {claims.thinIceLabel != null && <ThinIceMark label={claims.thinIceLabel} />}
      {claims.qualityLabel !== null && <Badge>{claims.qualityLabel}</Badge>}
      {claims.vantageLabel !== null && <Badge variant="outline">{claims.vantageLabel}</Badge>}
      {claims.thicknessLabels?.map((label) => (
        <Badge
          key={label}
          variant="outline"
          data-attr="thickness-mark"
          className={cn(WRAPS, 'min-h-pill')}
        >
          {label}
        </Badge>
      ))}
      {claims.sightingLabels.map((label) => (
        <Badge key={label} variant="outline">
          {label}
        </Badge>
      ))}
      {claims.conflicting === true && <Badge variant="outline">{CONFLICTING}</Badge>}
    </div>
  );
}

/**
 * The warnings among the claims, as they're drawn: what the name of a card's link says, since it stands in
 * for every badge inside. That beginners are fine there, and how good it was, are no warnings.
 */
export function warningsSaid(claims: ReportClaims, beginnersToo: boolean): string[] {
  return [
    claims.accidentLabel,
    beginnersToo ? null : claims.suitabilityLabel,
    claims.thinIceLabel,
    claims.conflicting === true ? CONFLICTING : null,
  ].flatMap((said) => said ?? []);
}

const CONFLICTING = 'Conflicting reports';

/**
 * The thin-ice mark on a compact row (D502): solid amber, second only to *Don't go*'s red. Its words
 * can run long (*through without a poke*), so in a narrow column it wraps rather than run past the edge.
 */
export function ThinIceMark({ label }: { label: string }) {
  return <WarnMark label={label} attr="thin-ice-mark" />;
}

/** That someone went through (D503), in the same amber, and ahead of it wherever both are due. */
export function AccidentMark({ label }: { label: string }) {
  return <WarnMark label={label} attr="accident-mark" />;
}

/** Words that can run long wrap in a narrow column rather than past its edge. */
const WRAPS = 'h-auto max-w-full shrink py-[0.25em] leading-[1.15] whitespace-normal';

function WarnMark({ label, attr }: { label: string; attr: string }) {
  return (
    <Badge tone="warn" data-attr={attr} className={cn(WRAPS, 'min-h-badge')}>
      {label}
    </Badge>
  );
}

/** One observation, in sentence case: square, a hairline, the row's ink. Not pressable. */
export function Chip({ children }: { children: ReactNode }) {
  return (
    <span
      data-slot="chip"
      className="inline-flex h-6 items-center border border-solid border-line px-[0.5625rem] text-assist whitespace-nowrap text-fg1"
    >
      {children}
    </span>
  );
}

export function Chips({ values, className }: { values: readonly string[]; className?: string }) {
  if (values.length === 0) return null;
  return (
    <div data-slot="chips" className={cn('flex flex-wrap gap-(--space-1_5)', className)}>
      {values.map((value) => (
        <Chip key={value}>{value}</Chip>
      ))}
    </div>
  );
}
