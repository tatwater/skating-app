import { cn } from '@/lib/utils';

/**
 * **The device a skate was recorded on** (B09 §6.2), beside the author's name wherever a report filed
 * from a watch's skate is shown: *Kate Donovan via Garmin fēnix 8* (boards 6a, 6b), or on its own as
 * *Recorded on Garmin fēnix 8*, or bare where a mock shows the device alone (*Which lake?*'s watch
 * card rows, beside the lake in the report sheet). The credit comes served (`gpsActivities.getForReport`'s `credit`, a
 * feed card silhouette's `pathCredit`) and is drawn as given, in its maker's own spelling and case:
 * nothing here capitalizes, shortens or derives it. No credit, nothing drawn.
 */
export interface DeviceCreditProps {
  /** The served credit, *Garmin fēnix 8*; absent, `null` or blank draws nothing. */
  credit?: string | null;
  /**
   * `via` after a name (the default); `recordedOn` standing alone; `none`, the credit as served with
   * no words before it and no styling of its own beyond the truncation.
   */
  lead?: 'via' | 'recordedOn' | 'none';
  className?: string;
}

export function DeviceCredit({ credit, lead = 'via', className }: DeviceCreditProps) {
  const words = credit?.trim();
  if (!words) return null;
  if (lead === 'none') {
    return (
      <span data-slot="device-credit" className={cn('min-w-0 truncate', className)}>
        {credit}
      </span>
    );
  }
  return (
    <span data-slot="device-credit" className={cn('min-w-0 truncate text-fg2', className)}>
      {lead === 'via' ? 'via' : 'Recorded on'} <span className="font-medium text-fg1">{words}</span>
    </span>
  );
}
