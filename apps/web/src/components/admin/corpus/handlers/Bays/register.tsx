import type { CorpusHandlerRegistration } from '../../inspector/handlerRegistry';
import { BaysHandler } from './BaysHandler';

/** Board 4.5 draws every `orphanBays` task. */
export const registration: CorpusHandlerRegistration = {
  keys: ['orphanBays'],
  Handler: BaysHandler,
};
