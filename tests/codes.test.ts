import { describe, expect, it } from 'vitest';
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  generatePairCode,
  hmacDigest,
  isValidCodeShape,
  normalizeCode,
  requestKeyPath,
  sha256Hex,
} from '../server/codes';

describe('pairing codes', () => {
  it('generates codes from the unambiguous alphabet', () => {
    for (let index = 0; index < 200; index += 1) {
      const code = generatePairCode();
      expect(code).toHaveLength(CODE_LENGTH);
      expect([...code].every((character) => CODE_ALPHABET.includes(character))).toBe(true);
      expect(code).not.toMatch(/[01IO]/);
    }
  });

  it('does not repeat codes in a small sample', () => {
    const codes = new Set(Array.from({ length: 500 }, () => generatePairCode()));
    expect(codes.size).toBe(500);
  });

  it('normalizes case, spaces and dashes', () => {
    expect(normalizeCode(' abcd-efgh ')).toBe('ABCDEFGH');
    expect(normalizeCode('AB CD EF GH')).toBe('ABCDEFGH');
  });

  it('rejects codes with the wrong length or forbidden characters', () => {
    expect(isValidCodeShape('ABCDEFGH')).toBe(true);
    expect(isValidCodeShape('ABCDEFG')).toBe(false);
    expect(isValidCodeShape('ABCDEFG0')).toBe(false);
    expect(isValidCodeShape('ABCDEFGI')).toBe(false);
  });

  it('stores only an HMAC digest, keyed by the server secret', () => {
    const a = hmacDigest('ABCDEFGH', 'secret-one');
    const b = hmacDigest('ABCDEFGH', 'secret-two');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    expect(hmacDigest('abcd efgh', 'secret-one')).toBe(a);
    expect(a).not.toContain('ABCDEFGH');
  });

  it('derives stable, actor-scoped idempotency keys', () => {
    const one = requestKeyPath('uid-a', 'triggerAlarm', 'key-1');
    const two = requestKeyPath('uid-b', 'triggerAlarm', 'key-1');
    expect(one).not.toBe(two);
    expect(requestKeyPath('uid-a', 'triggerAlarm', 'key-1')).toBe(one);
    expect(one.startsWith('requestKeys/')).toBe(true);
    expect(sha256Hex('x')).toHaveLength(64);
  });
});
