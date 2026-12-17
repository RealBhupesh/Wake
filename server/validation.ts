import { z } from 'zod';
import { fail } from './errors';
import { ACK_EVENT_TYPES } from './stateMachine';

const uuid = z.string().uuid();
const minute = z.number().int().min(0).max(1439);
const revision = z.number().int().min(1).max(999_999_999);

export const registerDeviceSchema = z
  .object({
    installationId: uuid,
    fcmToken: z.string().min(20).max(4096),
    appVersion: z.string().min(1).max(32),
    platform: z.literal('android'),
    confirmReplace: z.boolean().optional(),
  })
  .strict();

export const createPairCodeSchema = z.object({}).strict();

export const redeemPairCodeSchema = z
  .object({
    code: z.string().min(1).max(32),
  })
  .strict();

export const resolvePairSchema = z
  .object({
    pairId: uuid,
    decision: z.enum(['approve', 'reject']),
  })
  .strict();

export const setPolicySchema = z
  .object({
    expectedRevision: revision,
    armed: z.boolean().optional(),
    allowedDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    startMinute: minute.optional(),
    endMinute: minute.optional(),
    timezone: z.string().min(1).max(64).optional(),
    requireConfirmation: z.boolean().optional(),
    localRepeatEnabled: z.boolean().optional(),
    maxRingSeconds: z.number().int().min(10).max(90).optional(),
  })
  .strict();

export const reportReadinessSchema = z
  .object({
    deviceId: uuid,
    policyRevision: revision,
    appVersion: z.string().min(1).max(32),
    readiness: z
      .object({
        notifications: z.boolean(),
        foregroundService: z.boolean(),
        fullScreen: z.boolean(),
        exactAlarm: z.boolean(),
        dndAllowsAlarms: z.boolean().optional(),
        alarmVolumeAudible: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

export const triggerAlarmSchema = z
  .object({
    pairId: uuid,
    idempotencyKey: z.string().min(8).max(128),
    requestedRingSeconds: z.number().int().min(5).max(90).optional(),
    // Reject a delayed browser request before it mints a fresh FCM command.
    intentExpiresAtMs: z.number().int().positive().safe().optional(),
  })
  .strict();

export const ackEventSchema = z
  .object({
    deviceId: uuid,
    sessionId: uuid,
    attemptId: uuid,
    eventId: uuid,
    eventType: z.enum(ACK_EVENT_TYPES as [string, ...string[]]),
    localOccurredAtMs: z.number().int().min(0),
    reason: z.string().max(64).optional(),
    appVersion: z.string().max(32).optional(),
  })
  .strict();

export const revokePairSchema = z.object({ pairId: uuid }).strict();
export const unregisterDeviceSchema = z.object({ deviceId: uuid }).strict();
export const emptySchema = z.object({}).strict();

export function parsePayload<T>(schema: z.ZodType<T>, payload: unknown): T {
  const parsed = schema.safeParse(payload ?? {});
  if (!parsed.success) {
    fail('INVALID_ARGUMENT', 'Request payload failed validation', {
      issues: parsed.error.issues.slice(0, 8).map((issue) => issue.path.join('.') || '(root)'),
    });
  }
  return parsed.data;
}
