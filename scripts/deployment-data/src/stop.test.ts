import { describe, expect, test } from 'vitest';
import { encodeId } from './ids';
import { describeError, redact, Stop } from './stop';

describe('what an error may say', () => {
  test('a Stop is printed as written', () => {
    expect(describeError(new Stop('profiles: 3 rows'))).toBe('stopped: profiles: 3 rows');
  });

  test('anything else loses its quotes, emails and ids', () => {
    const id = encodeId(10_001, new Uint8Array(16).fill(1));
    const message = `Unexpected token in JSON at "{\\"secretKey\\":\\"a@b.co\\"}" near 'Jane' and \`x\` for ${id} from jane@example.com`;
    const said = describeError(new SyntaxError(message));
    expect(said.startsWith('unexpected SyntaxError: ')).toBe(true);
    for (const leak of ['a@b.co', 'Jane', id, 'jane@example.com', 'secretKey'])
      expect(said).not.toContain(leak);
  });

  test('a thrown non-error and a long message are handled', () => {
    expect(describeError('plain')).toBe('unexpected Error: plain');
    expect(redact('x'.repeat(1000))).toHaveLength(300);
  });
});
