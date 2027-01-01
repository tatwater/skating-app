/** The launch list, read fresh so a test may change it. Test-only. */
import { readFileSync } from 'node:fs';
import type { CameraList } from './types';

export const readList = () =>
  JSON.parse(readFileSync(new URL('../cameras.json', import.meta.url), 'utf8')) as CameraList;
