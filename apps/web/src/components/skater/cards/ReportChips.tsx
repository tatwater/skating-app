import { CONFLICTING_LABEL, CONFLICTING_WHY, type WordChip } from '@skating/core';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { Badge } from '../../kit/badge';
import { InfoTip } from '../../kit/info-tip';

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
  /** The hazards its author marked, on a card (D657). The open report lists them in a section instead. */
  hazardLabels?: readonly string[];
  /**
   * `3″ · measured once` on a card (D628): the author's number, in the plain gray of any other fact. Beside the
   * thin-ice mark it's all they found, and the mark is always before it (D704). The open report has its
   * readings in full instead.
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

/** Is there a badge to draw? */
export const anyClaims = (claims: ReportClaims): boolean =>
  claims.accidentLabel != null ||
  claims.suitabilityLabel !== null ||
  claims.thinIceLabel != null ||
  (claims.hazardLabels?.length ?? 0) > 0 ||
  claims.qualityLabel !== null ||
  claims.vantageLabel !== null ||
  (claims.thicknessLabels?.length ?? 0) > 0 ||
  claims.sightingLabels.length > 0 ||
  claims.conflicting === true;

/**
 * The claims, in the order a reader needs them: that someone went in, who it's for, that the ice was thin,
 * what else they marked, how it was, how it was seen, how thick they found it. With a thin-ice mark, how thick is
 * right after the warnings.
 */
export function ClaimBadges({
  claims,
  explain = false,
  className,
}: {
  claims: ReportClaims;
  /** *Conflicting reports* can be pressed for what it means. Not on a card, which is one link already. */
  explain?: boolean;
  className?: string;
}) {
  if (!anyClaims(claims)) return null;
  const thickness = claims.thicknessLabels?.map((label) => (
    <Badge
      key={label}
      variant="outline"
      data-attr="thickness-mark"
      className={cn(WRAPS, 'min-h-pill')}
    >
      {label}
    </Badge>
  ));
  const thin = claims.thinIceLabel != null;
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
      {claims.hazardLabels && <HazardMarks labels={claims.hazardLabels} />}
      {thin && thickness}
      {claims.qualityLabel !== null && <Badge>{claims.qualityLabel}</Badge>}
      {claims.vantageLabel !== null && <Badge variant="outline">{claims.vantageLabel}</Badge>}
      {!thin && thickness}
      {claims.sightingLabels.map((label) => (
        <Badge key={label} variant="outline" className={WRAPS_ON_A_PHONE}>
          {label}
        </Badge>
      ))}
      {claims.conflicting === true &&
        (explain ? (
          <InfoTip
            title={CONFLICTING_LABEL}
            content={CONFLICTING_WHY}
            // Above, it would lie over the report's head and the way back.
            side="bottom"
            data-attr="conflicting-reports"
            className="inline-flex"
          >
            <Badge variant="outline" className={cn(MORE_HERE, 'underline-offset-2')}>
              {CONFLICTING_LABEL}
            </Badge>
          </InfoTip>
        ) : (
          <Badge variant="outline">{CONFLICTING_LABEL}</Badge>
        ))}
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
    claims.hazardLabels,
    claims.conflicting === true ? CONFLICTING_LABEL : null,
  ].flatMap((said) => said ?? []);
}

/** The dotted rule under words that say more when pressed: the kit's own hint, inside a box. */
const MORE_HERE = 'underline decoration-dotted decoration-fg3 underline-offset-[3px]';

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

/** What else its author marked there that day (D657): outlined, after the filled ones. */
export function HazardMarks({ labels }: { labels: readonly string[] }) {
  return labels.map((label) => (
    <Badge
      key={label}
      variant="outline"
      tone="warn"
      data-attr="hazard-mark"
      className={WRAPS_ON_A_PHONE}
    >
      {label}
    </Badge>
  ));
}

/** Words that can run long wrap in a narrow column rather than past its edge. */
const WRAPS = 'h-auto max-w-full shrink py-[0.25em] leading-[1.15] whitespace-normal';

/** What they saw and where can be longer than a phone is wide. */
const WRAPS_ON_A_PHONE =
  'max-md:h-auto max-md:min-h-pill max-md:max-w-full max-md:shrink max-md:py-[0.25em] max-md:leading-[1.15] max-md:whitespace-normal';

function WarnMark({ label, attr }: { label: string; attr: string }) {
  return (
    <Badge tone="warn" data-attr={attr} className={cn(WRAPS, 'min-h-badge')}>
      {label}
    </Badge>
  );
}

/** One observation, in sentence case: square, a hairline, the row's ink. Not pressable by itself. */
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

/**
 * The open report's ice and surface chips. One whose word needs explaining can be pressed for what it means,
 * with the dotted rule under the word and not its place. Under a finger they stand further apart, so none
 * takes its neighbor's press.
 */
export function ExplainedChips({ chips }: { chips: readonly WordChip[] }) {
  return (
    <div
      data-slot="chips"
      className="flex flex-wrap gap-(--space-1_5) pointer-coarse:gap-x-(--gap-hit-x) pointer-coarse:gap-y-(--gap-hit-y)"
    >
      {chips.map(({ word, text, meaning }) =>
        meaning === undefined ? (
          <Chip key={text}>{text}</Chip>
        ) : (
          <InfoTip
            key={text}
            title={word}
            content={meaning}
            side="bottom"
            data-attr="ice-word"
            className="inline-flex"
          >
            <Chip>
              {/* One run of text: the chip is a flex row, and two items in it would be read apart. */}
              <span>
                <span className={MORE_HERE}>{word}</span>
                {text.slice(word.length)}
              </span>
            </Chip>
          </InfoTip>
        ),
      )}
    </div>
  );
}
