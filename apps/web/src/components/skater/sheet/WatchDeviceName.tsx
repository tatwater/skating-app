import { cn } from '@/lib/utils';

/**
 * The device a skate was recorded on, by its name alone — "Garmin fēnix 8" — where the place it
 * sits already says the skate came from it: beside the lake in *From your watch*'s rows, and after
 * the lake's name on the sheet's instrument. Nothing for an empty credit.
 *
 * The server's credit is passed through untouched: the name is stored in the maker's own spelling
 * and case, and nothing here (no `uppercase`, no `capitalize`) restyles it.
 *
 * A stand-in for the shared device credit's bare form: its props are a subset of that component's,
 * so the swap is an import and a `lead` once the shared one can say a name alone.
 */
export function WatchDeviceName({
  credit,
  className,
}: {
  credit?: string | null;
  className?: string;
}) {
  if (credit === undefined || credit === null || credit.trim() === '') return null;
  return (
    <span data-slot="device-credit" className={cn('normal-case', className)}>
      {credit}
    </span>
  );
}
