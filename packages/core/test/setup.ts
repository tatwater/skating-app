/** Core's tests' setup, and part of Convex's and the web's: their configs name this file too. */
import fc from 'fast-check';
import { shrinkLimit } from './shrinkLimit';

fc.installGlobalPlugin(shrinkLimit());
