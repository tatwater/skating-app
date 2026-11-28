import type { CorpusHandlerRegistration } from '../../inspector/handlerRegistry';
import { DuplicatesHandler } from './DuplicatesHandler';

/** Board 4.1 draws every `duplicates` task: a pair, a solo flagged body, a catalog's feature twice. */
export const registration: CorpusHandlerRegistration = {
  keys: ['duplicates'],
  Handler: DuplicatesHandler,
};
