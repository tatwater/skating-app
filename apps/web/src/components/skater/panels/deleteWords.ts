import { type HazardType, type HazardVerdict, sheetAnswerLabel } from '@skating/core';

/**
 * What a delete confirmation says about a skater's own report (Ma281, B07 §7.1): the same promise
 * `PRIVACY.md` makes ("Deleting one thing you posted"). The app's curly apostrophes; the words are the
 * founder's, here and for a comment.
 */
export const DELETE_OWN_POST_WORDS =
  'It comes off the lake and the feed now, and you can’t bring it back. We erase it for good after 30 days. If it’s been flagged or a moderator stepped in, we keep it until that’s settled.';

/** What a report put up elsewhere that is still there once it's deleted. */
export interface LeftUp {
  /** What it said of getting on, under *Getting there*; `kept` of them can't be taken back. */
  access: { count: number; kept: number };
  /** Its hazards on the map now. */
  hazards: readonly { mayTakeBack: boolean }[];
  /** What it answered about hazards that aren't its own, and that are on the map now. */
  answers: readonly { type: HazardType; verdict: HazardVerdict }[];
}

/**
 * What stays, who it says it's from, and how to take it down: a line for each kind there is, and none for a
 * report that leaves nothing. Every word is about the marker or the note, never the ice (D3).
 */
export function staysUpWords({ access, hazards, answers }: LeftUp): string[] {
  const lines: string[] = [];
  if (access.count > 0) {
    const how =
      access.kept === 0
        ? 'You can take it back there.'
        : access.kept === access.count
          ? 'A moderator has confirmed it, so you can’t take it back.'
          : 'You can take back what a moderator hasn’t confirmed there.';
    lines.push(
      `What you said about getting on stays on the lake’s page, under Getting there: your words and when you saw it, not your name. ${how}`,
    );
  }
  if (hazards.length > 0) {
    const one = hazards.length === 1;
    const named = hazards.every((hazard) => hazard.mayTakeBack) ? ', with your name' : '';
    const stays = one
      ? `The hazard from this report stays on the map${named}.`
      : `The ${hazards.length} hazards from this report stay on the map${named}.`;
    const how = hazards.some((hazard) => hazard.mayTakeBack)
      ? ` If ${one ? 'it' : 'one'} was a mistake, its own page is where to take it back.`
      : '';
    lines.push(stays + how);
  }
  if (answers.length > 0) {
    const said = [
      ...new Set(answers.map(({ type, verdict }) => `“${sheetAnswerLabel(verdict, type)}”`)),
    ];
    lines.push(
      answers.length === 1
        ? `You answered ${said[0]} about another hazard, and that answer stays. Change it on that hazard’s own page.`
        : `You answered about ${answers.length} other hazards (${said.join(', ')}), and those answers stay. Change one on that hazard’s own page.`,
    );
  }
  return lines;
}

export const DELETE_COMMENT_TITLE = 'Delete this comment?';

/** A comment is on its report and nowhere else, and what was said under it isn't its author's to take. */
export const DELETE_COMMENT_WORDS =
  'It comes off the report now, and you can’t bring it back. Replies to it stay.';
