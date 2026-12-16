import { createHash, createHmac, randomInt, randomUUID } from 'node:crypto';

/** 32 unambiguous characters: no 0/O, no 1/I. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;

/** Cryptographically random, unbiased pair code. About 40 bits of entropy. */
export function generatePairCode(length: number = CODE_LENGTH): string {
  let code = '';
  for (let index = 0; index < length; index += 1) {
    code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return code;
}

/** Normalization used before hashing and before comparison. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isValidCodeShape(raw: string): boolean {
  const normalized = normalizeCode(raw);
  if (normalized.length !== CODE_LENGTH) return false;
  return [...normalized].every((character) => CODE_ALPHABET.includes(character));
}

/** Only the HMAC digest is stored; the code itself is never logged or persisted. */
export function hmacDigest(code: string, secret: string): string {
  return createHmac('sha256', secret).update(normalizeCode(code)).digest('hex');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function newId(): string {
  return randomUUID();
}

export function requestKeyPath(uid: string, operation: string, idempotencyKey: string): string {
  return `requestKeys/${sha256Hex(`${uid}|${operation}|${idempotencyKey}`)}`;
}
