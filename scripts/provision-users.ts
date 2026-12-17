/**
 * Provision two private accounts in a dedicated WakeMate project (Node 22).
 * Export FIREBASE_SERVICE_ACCOUNT_JSON privately, then run from a local TTY:
 *
 *   node --experimental-strip-types scripts/provision-users.ts \
 *     --receiver-email you@example.com --controller-email friend@example.com \
 *     [--receiver-name Alex] [--controller-name Sam] [--generate] [--project your-project-id]
 *
 * No passwords on the command line. --generate displays new passwords only
 * on the interactive terminal. Do not record the session. Existing accounts
 * are never granted access by email alone or changed by a rerun.
 */
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { cert, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

class SetupError extends Error {}

interface Args {
  receiverEmail: string;
  controllerEmail: string;
  receiverName?: string;
  controllerName?: string;
  generate: boolean;
  projectId?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { receiverEmail: '', controllerEmail: '', generate: false };
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (seen.has(flag)) throw new SetupError('Do not repeat provisioning arguments.');
    seen.add(flag);
    if (flag === '--generate') {
      args.generate = true;
      continue;
    }
    const value = argv[++index]?.trim();
    if (!value || value.startsWith('--')) throw new SetupError('Missing argument value.');
    if (flag === '--receiver-email') args.receiverEmail = value;
    else if (flag === '--controller-email') args.controllerEmail = value;
    else if (flag === '--receiver-name' || flag === '--controller-name') {
      if (value.length > 40 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) {
        throw new SetupError('Use a short display name (40 characters or less).');
      }
      if (flag === '--receiver-name') args.receiverName = value;
      else args.controllerName = value;
    }
    else if (flag === '--project') args.projectId = value;
    else throw new SetupError('Unexpected argument. Never pass passwords on the command line.');
  }
  if (![args.receiverEmail, args.controllerEmail].every((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new SetupError('Provide both --receiver-email and --controller-email.');
  }
  if (args.receiverEmail.toLowerCase() === args.controllerEmail.toLowerCase()) {
    throw new SetupError('The two accounts must be different.');
  }
  return args;
}

function serviceAccount(): { projectId: string; clientEmail: string; privateKey: string } {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) throw new SetupError('Set FIREBASE_SERVICE_ACCOUNT_JSON privately (raw or base64).');
  const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  const account = JSON.parse(text) as Record<string, string>;
  if (!account.project_id || !account.client_email || !account.private_key) {
    throw new SetupError('Incomplete service account configuration.');
  }
  return {
    projectId: account.project_id,
    clientEmail: account.client_email,
    privateKey: account.private_key.replace(/\\n/g, '\n'),
  };
}

async function askHidden(role: string): Promise<string> {
  // readline owns raw mode. Its echo, including pasted input, goes only to
  // the sink; the prompt itself is written separately to the terminal.
  const sink = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const rl = createInterface({ input: process.stdin, output: sink, terminal: true });
  const abort = new AbortController();
  rl.once('SIGINT', () => abort.abort());
  process.stdout.write('Password for ' + role + ' (12+ characters): ');
  try {
    return await rl.question('', { signal: abort.signal });
  } finally {
    rl.close();
    sink.end();
    process.stdout.write('\n');
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.CI) {
    throw new SetupError('Run provisioning from a private interactive terminal, not CI or a pipe.');
  }
  const account = serviceAccount();
  if (args.projectId && args.projectId !== account.projectId) {
    throw new SetupError('Project does not match the service account. No changes made.');
  }
  if (Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST) !== Boolean(process.env.FIRESTORE_EMULATOR_HOST)) {
    throw new SetupError('Use both Auth and Firestore emulators together, or neither.');
  }
  const app = initializeApp({ credential: cert(account), projectId: account.projectId });
  const auth = getAuth(app);
  const db = getFirestore(app);
  const people = [
    { email: args.receiverEmail, role: 'receiver', displayName: args.receiverName ?? 'Receiver' },
    { email: args.controllerEmail, role: 'controller', displayName: args.controllerName ?? 'Friend' },
  ] as const;

  // Check both identities before creating either account. A previously
  // unapproved login must be reviewed by its administrator, not promoted.
  const missing: Array<(typeof people)[number]> = [];
  for (const person of people) {
    let user;
    try {
      user = await auth.getUserByEmail(person.email);
    } catch (error) {
      if ((error as { code?: string })?.code !== 'auth/user-not-found') throw error;
      missing.push(person);
      continue;
    }
    const member = (await db.doc('members/' + user.uid).get()).data();
    if (user.disabled || member?.enabled !== true || member.role !== person.role ||
        user.customClaims?.approved !== true || user.customClaims.role !== person.role ||
        (person.role === 'receiver' && !(await db.doc('receivers/' + user.uid).get()).exists)) {
      throw new SetupError('Existing ' + person.role + ' needs an administrator identity and role review. No changes made.');
    }
    console.log(person.role + ': already provisioned, unchanged.');
  }

  for (const person of missing) {
    const password = args.generate ? randomBytes(24).toString('base64url') : await askHidden(person.role);
    if (password.length < 12) throw new SetupError('Use a password of at least 12 characters.');
    // This is an explicit admin-approved identity, not proof of mailbox ownership.
    // Only a user actually created by this invocation can receive new claims.
    const user = await auth.createUser({ email: person.email, password });
    if (args.generate) {
      process.stdout.write(person.role + ' password (save it now): ' + password + '\n');
    }
    const now = Date.now();
    const batch = db.batch();
    batch.create(db.doc('members/' + user.uid), {
      role: person.role, enabled: true, displayName: person.displayName,
      createdAtMs: now, updatedAtMs: now,
    });
    if (person.role === 'receiver') {
      batch.create(db.doc('receivers/' + user.uid), {
        displayName: person.displayName,
        armed: false,
        allowedDays: [0, 1, 2, 3, 4, 5, 6],
        startMinute: 330,
        endMinute: 420,
        timezone: 'Asia/Kolkata',
        requireConfirmation: false,
        localRepeatEnabled: false,
        maxRingSeconds: 90,
        policyRevision: 1,
        activePairId: null,
        activeDeviceId: null,
        activeSessionId: null,
        updatedAtMs: now,
      });
    }
    await batch.commit();
    // Claims last: incomplete provisioning never grants API access.
    await auth.setCustomUserClaims(user.uid, { role: person.role, approved: true });
    console.log(person.role + ': provisioned.');
  }
  console.log('Done. Sign in again to refresh claims.');
}

main().catch((error: unknown) => {
  // Parse errors and SDK messages can contain fragments of credentials.
  console.error(error instanceof SetupError ? error.message :
    'Provisioning stopped. Review Auth and membership records for partial setup before retrying.');
  process.exitCode = 1;
});
