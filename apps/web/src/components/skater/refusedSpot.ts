import { toast, toastManager } from '@/components/kit/toast';

let shown: string | undefined;

/** Says why a tap on the map wasn't taken. The map goes on listening. */
export function sayRefusedSpot(words: string): void {
  forgetRefusedSpot();
  shown = toast({ title: words });
}

/**
 * The next tap answers the last refusal: a good one shouldn't be told off by words about the one
 * before, which on a phone stand over the frame's own answer.
 */
export function forgetRefusedSpot(): void {
  if (shown !== undefined) toastManager.close(shown);
  shown = undefined;
}
