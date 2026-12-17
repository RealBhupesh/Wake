import { z } from 'zod';
import { fail } from './errors';

/**
 * The FCM data payload. Every value is a string because FCM data messages only
 * carry strings. The same shape is mirrored in contracts/command.schema.json
 * for the Android side.
 */
export const commandSchema = z
  .object({
    v: z.literal('1'),
    type: z.literal('REMOTE_ALARM'),
    sessionId: z.string().uuid(),
    attemptId: z.string().uuid(),
    sequence: z.string().regex(/^[1-9][0-9]{0,2}$/),
    pairId: z.string().uuid(),
    pairEpoch: z.string().regex(/^[1-9][0-9]{0,8}$/),
    policyRevision: z.string().regex(/^[1-9][0-9]{0,8}$/),
    deviceId: z.string().uuid(),
    registrationEpoch: z.string().regex(/^[1-9][0-9]{0,8}$/),
    issuedAtMs: z.string().regex(/^[0-9]{13}$/),
    expiresAtMs: z.string().regex(/^[0-9]{13}$/),
    maxRingSeconds: z.string().regex(/^(?:[1-9]|[1-8][0-9]|90)$/),
  })
  .strict();

export type CommandPayload = z.infer<typeof commandSchema>;

export interface BuildCommandInput {
  sessionId: string;
  attemptId: string;
  sequence: number;
  pairId: string;
  pairEpoch: number;
  policyRevision: number;
  deviceId: string;
  registrationEpoch: number;
  issuedAtMs: number;
  expiresAtMs: number;
  maxRingSeconds: number;
}

export function buildCommand(input: BuildCommandInput): CommandPayload {
  return {
    v: '1',
    type: 'REMOTE_ALARM',
    sessionId: input.sessionId,
    attemptId: input.attemptId,
    sequence: String(input.sequence),
    pairId: input.pairId,
    pairEpoch: String(input.pairEpoch),
    policyRevision: String(input.policyRevision),
    deviceId: input.deviceId,
    registrationEpoch: String(input.registrationEpoch),
    issuedAtMs: String(input.issuedAtMs),
    expiresAtMs: String(input.expiresAtMs),
    maxRingSeconds: String(input.maxRingSeconds),
  };
}

export function validateCommand(payload: unknown): CommandPayload {
  const parsed = commandSchema.safeParse(payload);
  if (!parsed.success) {
    fail('INVALID_ARGUMENT', 'Command payload failed schema validation', {
      issues: parsed.error.issues.map((issue) => issue.path.join('.')),
    });
  }
  return parsed.data;
}

/** Expired commands are rejected at both ends, including after reconnection. */
export function isCommandExpired(command: CommandPayload, nowMs: number, allowedSkewMs = 0): boolean {
  return nowMs >= Number(command.expiresAtMs) + allowedSkewMs;
}

/** FCM lifespan, clamped to the remaining validity of the command. */
export function fcmTtlSeconds(command: CommandPayload, nowMs: number): number {
  const remainingMs = Number(command.expiresAtMs) - nowMs;
  return Math.max(0, Math.floor(remainingMs / 1000));
}
