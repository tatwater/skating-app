import { createContext, use } from 'react';

/** Whether a click on this map places something now, for what's drawn over it. */
const MapAim = createContext(false);
export const MapAimProvider = MapAim.Provider;
export const useMapAim = (): boolean => use(MapAim);
