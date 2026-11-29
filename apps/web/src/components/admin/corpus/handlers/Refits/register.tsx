import type { CorpusHandlerRegistration } from '../../inspector/handlerRegistry';
import { RefitsHandler } from './RefitsHandler';

/** Board 4.6 draws every `chordRefits` task: a re-fit held back, applied unseen, or a stale mouth. */
export const registration: CorpusHandlerRegistration = {
  keys: ['chordRefits'],
  Handler: RefitsHandler,
};
