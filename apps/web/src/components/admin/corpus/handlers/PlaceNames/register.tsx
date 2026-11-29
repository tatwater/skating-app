import type { CorpusHandlerRegistration } from '../../inspector/handlerRegistry';
import { PlaceNamesHandler } from './PlaceNamesHandler';

/** Board 4.7 draws every place name: open, placed or dismissed (no task row, GR23). */
export const registration: CorpusHandlerRegistration = {
  keys: ['placeNames'],
  Handler: PlaceNamesHandler,
};
