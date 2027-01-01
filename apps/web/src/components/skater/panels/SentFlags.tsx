import { Button } from '../../kit/button';
import { type FlagReason, type FlagTarget, reasonWords } from './flagReasons';
import { agoInSentence } from './panelTime';

/** One flag this reader has sent that no moderator has decided, as `contentFlags.mine` says it. */
export interface SentFlag {
  flagId: string;
  reason: FlagReason;
  note?: string;
  sentAt: number;
  canTakeBack: boolean;
  /** Sending it emailed the staff, which taking it back can't undo. */
  emailedStaff: boolean;
}

/**
 * What somebody has already flagged this for, in their words, each with the way to take it back (D671). One
 * just taken back is said in its place, with what couldn't be: an email that had gone.
 */
export function SentFlags({
  target,
  flags,
  taking,
  gone,
  now,
  onTakeBack,
}: {
  target: FlagTarget;
  flags: readonly SentFlag[];
  /** The one on its way back. */
  taking: string | null;
  /** The one just taken back. */
  gone: SentFlag | null;
  now: number;
  onTakeBack: (flag: SentFlag) => void;
}) {
  return (
    <>
      {/* Always here, so that what comes into it is read out. Empty, it takes no room. */}
      <div role="status" className="empty:-mb-(--space-3)">
        {gone !== null
          ? takenBackWords(gone, target)
          : flags.length === 0
            ? 'Nothing you’ve sent about this is waiting for a moderator now.'
            : null}
      </div>
      {flags.length > 0 && (
        <ul data-slot="sent-flags" className="m-0 flex list-none flex-col p-0">
          {flags.map((flag) => (
            <li
              key={flag.flagId}
              className="flex items-start gap-(--space-3) border-b border-dotted border-line py-(--space-2_5) first:pt-0 last:border-b-0 last:pb-0"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
                <span className="text-body leading-snug text-fg">
                  {reasonWords(flag.reason, target)}
                </span>
                <span className="text-assist leading-snug text-fg2">
                  Sent {agoInSentence(flag.sentAt, now)}
                </span>
                {flag.note !== undefined && (
                  <p className="ph-no-capture m-0 text-row leading-body wrap-anywhere whitespace-pre-wrap text-fg1">
                    {flag.note}
                  </p>
                )}
              </div>
              {flag.canTakeBack && (
                <Button
                  size="sm"
                  className="flex-none text-fg2"
                  data-attr="flag-take-back"
                  loading={taking === flag.flagId}
                  disabled={taking !== null && taking !== flag.flagId}
                  aria-label={`Take it back: ${reasonWords(flag.reason, target)}`}
                  onClick={() => onTakeBack(flag)}
                >
                  Take it back
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** What was undone with it, and what couldn't be. */
const takenBackWords = (flag: SentFlag, target: FlagTarget): string =>
  `Taken back: ${reasonWords(flag.reason, target)}. ${
    flag.emailedStaff
      ? 'Our staff got an email about it when you sent it, and that can’t be undone, so they may still take a look.'
      : 'It’s off the moderators’ list.'
  }`;
