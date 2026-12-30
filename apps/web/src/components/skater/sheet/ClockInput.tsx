import { type ComponentProps, useState } from 'react';
import { Input } from '@/components/kit/input';
import { timeInputToMinuteOfDay, toTimeInput } from '@/lib/reportForm';

/**
 * A time of day, for an instant the sheet holds. While somebody types over a filled one the browser says
 * it's empty (the hour's first digit is only half an hour), and putting the held time back then took the
 * digit away: `01:23 PM` came out `12:03 AM`. So an emptied box is left empty until they've typed a time
 * or gone on, and the sheet keeps what it had meanwhile.
 */
export function ClockInput({
  ms,
  timeZone,
  onMinute,
  ...props
}: {
  ms: number | undefined;
  timeZone: string;
  /** Minutes after midnight, once there's a whole time in it. */
  onMinute: (minute: number) => void;
} & Omit<ComponentProps<typeof Input>, 'type' | 'value' | 'onChange' | 'onBlur'>) {
  const [emptied, setEmptied] = useState(false);
  return (
    <Input
      {...props}
      type="time"
      className="max-w-36"
      value={emptied || ms === undefined ? '' : toTimeInput(ms, timeZone)}
      onChange={(e) => {
        const minute = timeInputToMinuteOfDay(e.target.value);
        setEmptied(!Number.isFinite(minute));
        if (Number.isFinite(minute)) onMinute(minute);
      }}
      onBlur={() => setEmptied(false)}
    />
  );
}
