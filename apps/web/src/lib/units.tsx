import { api } from '@skating/convex/api';
import { type Units, unitsOf } from '@skating/core';
import { useQuery } from 'convex/react';
import { createContext, type ReactNode, use } from 'react';

/** US with nothing around it: the signed-out pages, the staff console, a component on its own. */
const UnitsContext = createContext<Units>('us');

/** The units everything inside is read and typed in (D558). */
export function UnitsProvider({ units, children }: { units: Units; children: ReactNode }) {
  return <UnitsContext value={units}>{children}</UnitsContext>;
}

/** The signed-in person's own, for the skater app. The auth gate has their profile before it draws. */
export function MyUnits({ children }: { children: ReactNode }) {
  return (
    <UnitsProvider units={unitsOf(useQuery(api.profiles.current, {}))}>{children}</UnitsProvider>
  );
}

export const useUnits = (): Units => use(UnitsContext);
