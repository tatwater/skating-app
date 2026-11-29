import type { CorpusHandlerRegistration } from '../../inspector/handlerRegistry';
import { PromotionHandler } from './PromotionHandler';

/** Board 4.9 draws every `promotion` task: a pin of last winter the season's pass opened with. */
export const registration: CorpusHandlerRegistration = {
  keys: ['promotion'],
  Handler: PromotionHandler,
};
