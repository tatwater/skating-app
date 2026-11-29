import type { CorpusHandlerRegistration } from '../../inspector/handlerRegistry';
import { RecurrenceHandler } from './RecurrenceHandler';

/** Board 4.8 draws every `recurrence` item: a pass task's pattern, or a read-only tab's (GR40). */
export const registration: CorpusHandlerRegistration = {
  keys: ['recurrence'],
  Handler: RecurrenceHandler,
};
