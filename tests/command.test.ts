import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCommand, commandSchema, fcmTtlSeconds, isCommandExpired, validateCommand } from '../server/command';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(process.cwd(), 'contracts', 'fixtures', name), 'utf8'));

const built = buildCommand({
  sessionId: '6f1a3c9e-1c4a-4b8f-9c1e-0a1b2c3d4e5f',
  attemptId: '9b2d4e6f-2d5b-4c90-ad2f-1b2c3d4e5f60',
  sequence: 2,
  pairId: '3c4d5e6f-3e6c-4d01-be30-2c3d4e5f6071',
  pairEpoch: 3,
  policyRevision: 8,
  deviceId: '5e6f7081-4f7d-4e12-8f41-3d4e5f607182',
  registrationEpoch: 2,
  issuedAtMs: 1797487200000,
  expiresAtMs: 1797487230000,
  maxRingSeconds: 90,
});

describe('command payload', () => {
  it('serializes every field as a string', () => {
    for (const value of Object.values(built)) expect(typeof value).toBe('string');
    expect(built.sequence).toBe('2');
    expect(built.type).toBe('REMOTE_ALARM');
  });

  it('validates the committed contract fixture', () => {
    const parsed = commandSchema.safeParse(fixture('command.valid.json'));
    expect(parsed.success).toBe(true);
  });

  it('rejects the invalid fixtures', () => {
    expect(commandSchema.safeParse(fixture('command.invalid.expiry-type.json')).success).toBe(false);
    expect(commandSchema.safeParse(fixture('command.invalid.ring.json')).success).toBe(false);
    expect(commandSchema.safeParse(fixture('command.invalid.type.json')).success).toBe(false);
  });

  it('rejects unknown extra fields', () => {
    expect(commandSchema.safeParse({ ...built, soundUrl: 'https://evil.example/x.mp3' }).success).toBe(false);
  });

  it('throws a typed error for a malformed payload', () => {
    expect(() => validateCommand({ v: '1' })).toThrowError(/schema validation/);
  });

  it('expires commands at their stated instant', () => {
    const command = validateCommand(built);
    expect(isCommandExpired(command, 1797487229999)).toBe(false);
    expect(isCommandExpired(command, 1797487230000)).toBe(true);
    expect(isCommandExpired(command, 1797487230001)).toBe(true);
  });

  it('computes a bounded FCM lifespan', () => {
    const command = validateCommand(built);
    expect(fcmTtlSeconds(command, 1797487200000)).toBe(30);
    expect(fcmTtlSeconds(command, 1797487215000)).toBe(15);
    expect(fcmTtlSeconds(command, 1797487299999)).toBe(0);
  });
});
