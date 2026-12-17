import { App, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { Firestore, getFirestore } from 'firebase-admin/firestore';

interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/**
 * The service account is a server-only secret. It arrives from Vercel
 * environment variables (FIREBASE_SERVICE_ACCOUNT_JSON, base64 or raw JSON, or
 * the three FIREBASE_* parts). It is never bundled into the web app, never
 * logged, and never committed.
 */
function readServiceAccount(): ServiceAccount {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (rawJson && rawJson.trim().length > 0) {
    const trimmed = rawJson.trim();
    const text = trimmed.startsWith('{') ? trimmed : Buffer.from(trimmed, 'base64').toString('utf8');
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON or base64-encoded JSON.');
    }
    const projectId = String(parsed.project_id ?? '');
    const clientEmail = String(parsed.client_email ?? '');
    const privateKey = String(parsed.private_key ?? '').replace(/\\n/g, '\n');
    if (!projectId || !clientEmail || !privateKey) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing project_id, client_email or private_key.');
    }
    return { projectId, clientEmail, privateKey };
  }

  const projectId = process.env.FIREBASE_PROJECT_ID ?? '';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL ?? '';
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(
      'Firebase Admin credentials missing. Set FIREBASE_SERVICE_ACCOUNT_JSON (recommended) or FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.',
    );
  }
  return { projectId, clientEmail, privateKey };
}

function adminApp(): App {
  const existing = getApps();
  if (existing.length > 0) return existing[0] as App;
  const account = readServiceAccount();
  return initializeApp({
    credential: cert({
      projectId: account.projectId,
      clientEmail: account.clientEmail,
      privateKey: account.privateKey,
    }),
    projectId: account.projectId,
  });
}

let cachedDb: Firestore | null = null;

export function db(): Firestore {
  if (cachedDb) return cachedDb;
  const firestore = getFirestore(adminApp());
  firestore.settings({ ignoreUndefinedProperties: true });
  cachedDb = firestore;
  return firestore;
}

export function auth() {
  return getAuth(adminApp());
}

/** Invite codes are stored only as HMAC digests keyed by this secret. */
export function inviteSecret(): string {
  const secret = process.env.WAKEMATE_INVITE_HMAC_KEY ?? '';
  if (secret.length < 32) {
    throw new Error('WAKEMATE_INVITE_HMAC_KEY must be set to at least 32 characters.');
  }
  return secret;
}

export function cronSecret(): string | null {
  const secret = process.env.WAKEMATE_CRON_SECRET ?? '';
  return secret.length >= 16 ? secret : null;
}

/** Never infer trusted origins from a request's Host or forwarded headers. */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const development = (env.VERCEL_ENV ?? env.NODE_ENV) === 'development';
  const origins = new Set(development
    ? ['http://localhost:5173', 'http://localhost:3000', 'http://127.0.0.1:5173']
    : []);
  const configured = (env.WAKEMATE_ALLOWED_ORIGINS ?? '').split(',');
  for (const host of [env.VERCEL_URL, env.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (host && /^[a-z0-9.-]+$/i.test(host)) configured.push('https://' + host);
  }
  for (const candidate of configured) {
    const value = candidate.trim();
    if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(value)) continue;
    try {
      const url = new URL(value);
      if (!development && /(^|\.)localhost\.?$|^127\.|^0\.0\.0\.0$/.test(url.hostname)) continue;
      origins.add(url.origin);
    } catch {
      // Invalid configuration does not grant access.
    }
  }
  return [...origins];
}
