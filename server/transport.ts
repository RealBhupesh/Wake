import { getMessaging } from 'firebase-admin/messaging';
import { PermanentTransportError, TransientTransportError, Transport } from './dispatch';

const PERMANENT_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
  'messaging/mismatched-credential',
]);

/**
 * Real FCM transport. Data-only, high priority, no notification block, so the
 * Android app receives the payload in onMessageReceived instead of the system
 * tray. A message id means FCM accepted the message, not that the phone rang.
 */
export const fcmTransport: Transport = {
  async send(token: string, data: Record<string, string>, ttlSeconds: number): Promise<string> {
    try {
      return await getMessaging().send({
        token,
        data,
        android: {
          priority: 'high',
          ttl: Math.max(0, ttlSeconds) * 1000,
        },
      });
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : 'unknown';
      const message = error instanceof Error ? error.message : 'FCM send failed';
      if (PERMANENT_CODES.has(code)) throw new PermanentTransportError(code, message);
      throw new TransientTransportError(code, message);
    }
  },
};
