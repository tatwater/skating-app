import { useEffect, useState } from 'react';

/** `value`, once it has rested `ms` unchanged: what a search asks with. */
export function useResting(value: string, ms: number): string {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setRested(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return rested;
}
