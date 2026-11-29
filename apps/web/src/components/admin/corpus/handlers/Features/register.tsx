import type { CorpusHandlerRegistration } from '../../inspector/handlerRegistry';
import { FeaturesHandler } from './FeaturesHandler';

/** Board 4.10 draws every known feature: on the map or demoted (no task row, GR44). */
export const registration: CorpusHandlerRegistration = {
  keys: ['knownFeatures'],
  Handler: FeaturesHandler,
};
