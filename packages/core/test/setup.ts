import fc from 'fast-check';
import { shrinkLimit } from './shrinkLimit';

fc.installGlobalPlugin(shrinkLimit());
