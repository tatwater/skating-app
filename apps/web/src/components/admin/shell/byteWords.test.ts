import { expect, test } from 'vitest';
import { formatBytes } from './byteWords';

test('a byte count in binary steps, one decimal under 100, whole from there, TB the last', () => {
  expect(formatBytes(0)).toBe('0 B');
  expect(formatBytes(412)).toBe('412 B');
  expect(formatBytes(1023)).toBe('1023 B');
  expect(formatBytes(1024)).toBe('1.0 KB');
  expect(formatBytes(2_202_010)).toBe('2.1 MB');
  expect(formatBytes(318 * 1024 ** 2)).toBe('318 MB');
  expect(formatBytes(1.9 * 1024 ** 3)).toBe('1.9 GB');
  expect(formatBytes(5 * 1024 ** 5)).toBe('5120 TB');
});
