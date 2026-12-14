import { SUPPORT_NOT_SENT, supportFailureWords } from '@/lib/supportContext';

import { toast } from '../kit/toast';

/**
 * **The one way the skater app says a support ticket didn't go** (D268: a toast, never a line on the
 * form) — the Settings form and the Feedback dialog both call it, so a coded refusal (the hourly cap)
 * reads in the server's own words from either door, and anything else is the same plain line.
 */
export function toastSupportRefusal(error: unknown): void {
  toast({ title: supportFailureWords(error, SUPPORT_NOT_SENT), tone: 'bad' });
}
