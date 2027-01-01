/**
 * **What a thumb shows and what a screen reader says for it** (D50, D730). *Helpful* has its public count;
 * *Not helpful* has no number, on the screen or read out, as on the web: it only ever feeds the moderation
 * queue, and a count anyone can read would be a pillory.
 */
export function thumbWords(
  verdict: 'helpful' | 'unhelpful',
  helpful: number,
): { face: string; label: string } {
  return verdict === 'helpful'
    ? { face: `👍 ${helpful}`, label: `Helpful, ${helpful}` }
    : { face: '👎', label: 'Not helpful' };
}
