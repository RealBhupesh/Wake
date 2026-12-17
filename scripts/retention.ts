/**
 * Manual cleanup of expired delivery audit rows only. Dry-run by default.
 * See docs/data-model.md for the cloud history not covered by this command.
 */
import { basename } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';

const COLLECTION = 'dispatchOutbox';
const LIMIT_MAX = 100;
const DEFAULT_LIMIT = 50;
const RETAIN_MS = 30 * 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RetentionOptions {
  project: string;
  limit: number;
  apply: boolean;
}

class UsageError extends Error {}

export function parseRetentionArgs(argv: string[]): RetentionOptions {
  const options = { project: '', limit: DEFAULT_LIMIT, apply: false };
  const seen = new Set<string>();
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (seen.has(flag)) throw new UsageError('Do not repeat retention arguments.');
    seen.add(flag);
    if (flag === '--apply') options.apply = true;
    else if (flag === '--project') options.project = argv[++i] ?? '';
    else if (flag === '--limit') {
      const raw = argv[++i] ?? '';
      if (!/^\d{1,3}$/.test(raw)) throw new UsageError('Use --limit 1 through 100.');
      options.limit = Number(raw);
    } else throw new UsageError('Only --project, --limit and --apply are supported.');
  }
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(options.project)) {
    throw new UsageError('Provide the exact Firebase project ID with --project.');
  }
  if (options.limit < 1 || options.limit > LIMIT_MAX) throw new UsageError('Use --limit 1 through 100.');
  return options;
}

function isEpoch(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export async function cleanExpiredDispatchRows(db: Firestore, limit: number, apply: boolean, nowMs = Date.now()) {
  if (!Number.isInteger(limit) || limit < 1 || limit > LIMIT_MAX || !isEpoch(nowMs) || nowMs <= RETAIN_MS) {
    throw new UsageError('Invalid retention time or batch size.');
  }
  const cutoff = nowMs - RETAIN_MS;
  // Only this top-level fixed app-owned collection. Read no command or identity
  // fields. Query requires only the default expiresAtMs single-field index.
  const snapshot = await db.collection(COLLECTION).where('expiresAtMs', '<=', cutoff)
    .orderBy('expiresAtMs').limit(limit)
    .select('attemptId', 'expiresAtMs', 'leaseUntilMs').get();
  const rows = snapshot.docs.filter((doc) => {
    const { attemptId, expiresAtMs, leaseUntilMs } = doc.data();
    const updated = doc.updateTime.toMillis();
    return doc.ref.path === COLLECTION + '/' + doc.id && UUID.test(doc.id) && attemptId === doc.id &&
      isEpoch(expiresAtMs) && expiresAtMs <= cutoff &&
      isEpoch(leaseUntilMs) && leaseUntilMs <= cutoff &&
      isEpoch(updated) && updated <= cutoff;
  });
  if (apply && rows.length) {
    const batch = db.batch();
    for (const row of rows) {
      // All-or-nothing: if dispatch or maintenance touched one row after
      // selection, the batch fails rather than removing changed state.
      batch.delete(row.ref, { lastUpdateTime: row.updateTime });
    }
    await batch.commit();
  }
  return { checked: snapshot.size, eligible: rows.length, deleted: apply ? rows.length : 0 };
}

async function main(): Promise<void> {
  const options = parseRetentionArgs(process.argv.slice(2));
  if (options.apply && (!process.stdin.isTTY || !process.stdout.isTTY || process.env.CI)) {
    throw new UsageError('Use --apply only from an interactive terminal after reviewing a dry run.');
  }
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    throw new UsageError('Unset the Firestore emulator override before using this operator command.');
  }
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) throw new UsageError('Set FIREBASE_SERVICE_ACCOUNT_JSON privately (raw or base64).');
  const account = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
  if (account?.project_id !== options.project) {
    throw new UsageError('The service account project does not match --project. No changes made.');
  }
  if (typeof account.client_email !== 'string' || typeof account.private_key !== 'string') {
    throw new UsageError('Incomplete service account configuration.');
  }
  const app = initializeApp({
    credential: cert({
      projectId: options.project, clientEmail: account.client_email,
      privateKey: account.private_key.replace(/\\n/g, '\n'),
    }),
    projectId: options.project,
  });
  const mode = options.apply ? 'Apply' : 'Dry run (no deletions)';
  const result = await cleanExpiredDispatchRows(getFirestore(app), options.limit, options.apply);
  console.log(mode + ' for ' + options.project + ': ' + JSON.stringify(result));
}

if (process.argv[1] && basename(process.argv[1]) === 'retention.ts') {
  void main().catch((error: unknown) => {
    // Credentials, raw SDK errors, document IDs and payloads never appear.
    console.error(error instanceof UsageError ? error.message :
      'Retention stopped. Check the exact project and permissions, then run another dry run.');
    process.exitCode = 1;
  });
}
