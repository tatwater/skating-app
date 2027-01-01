import { useEffect, useRef } from 'react';

/** Whether the form is still on the page when its answer comes. */
export function useOpen() {
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  return open;
}
