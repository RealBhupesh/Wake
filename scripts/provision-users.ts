/**
 * Provision the two private accounts, their role claims and their membership
 * documents.
 *
 * Usage (run from the repo root, Node 22):
 *   FIREBASE_SERVICE_ACCOUNT_JSON="$(cat service-account.json)" \
 *   node --experimental-strip-types scripts/provision-users.ts \
 *     --receiver-email you@example.com \
 *     --controller-email friend@example.com \
 *     [--generate] [--project your-project-id]
 *
 * Passwords are never taken from the command line. Without --generate the script
 * asks for each password with echo turned off. With --generate it creates strong
 * passwords and prints each one exactly once: save them in a password manager,
 * they cannot be shown again.
 *
 * This script writes Auth users, custom claims {role, approved} and
 * members/{uid} documents. It never prints tokens or the service account.
 */
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

interface Args {
  receiverEmail: string;
  controllerEmail: string;
  generate: boolean;
  projectId?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { receiverEmail: '', controllerEmail: '', generate: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--receiver-email') args.receiverEmail = argv[++index] ?? '';
    else if (value === '--controller-email') args.controllerEmail = argv[++index] ?? '';
    else if (value === '--project') args.projectId = argv[++index];
    else if (value === '--generate') args.generate = true;
  }
  if (!args.receiverEmail || !args.controllerEmail) {
    throw new Error('Both --receiver-email and --controller-email are required.');
  }
  if (args.receiverEmail === args.controllerEmail) {
    throw new Error('The two accounts must be different.');
  }
  return args;
}

function serviceAccount(): { projectId: string; clientEmail: string; privateKey: string } {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '';
  if (!raw.trim()) throw new Error('Set FIREBASE_SERVICE_ACCOUNT_JSON to the service account JSON (raw or base64).');
  const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  const parsed = JSON.parse(text) as Record<string, string>;
  return {
    projectId: parsed.project_id,
    clientEmail: parsed.client_email,
    privateKey: (parsed.private_key ?? '').replace(/\\n/g, '\n'),
  };
}

async function askHidden(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const stdin = process.stdin as NodeJS.ReadStream & { isTTY?: boolean };
  process.stdout.write(question);
  const wasRaw = stdin.isRaw ?? false;
  if (stdin.isTTY) stdin.setRawMode(true);
  const answer = await new Promise<string>((resolve) => {
    let buffer = '';
    const onData = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (text === '\n' || text === '\r') {
        stdin.removeListener('data', onData);
        resolve(buffer);
        return;
      }
      if (text === '\u0003') process.exit(130);
      if (text === '\u007f') buffer = buffer.slice(0, -1);
      else buffer += text;
    };
    stdin.on('data', onData);
  });
  if (stdin.isTTY) stdin.setRawMode(wasRaw);
  rl.close();
  process.stdout.write('\n');
  return answer;
}

function strongPassword(): string {
  return randomBytes(24).toString('base64url');
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const account = serviceAccount();
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: account.projectId,
        clientEmail: account.clientEmail,
        privateKey: account.privateKey,
      }),
      projectId: args.projectId ?? account.projectId,
    });
  }
  const auth = getAuth();
  const db = getFirestore();

  const people = [
    { email: args.receiverEmail, role: 'receiver' as const, displayName: 'Receiver' },
    { email: args.controllerEmail, role: 'controller' as const, displayName: 'Friend' },
  ];

  for (const person of people) {
    let user;
    try {
      user = await auth.getUserByEmail(person.email);
      console.log(`${person.email}: existing account, updating claims.`);
    } catch {
      const password = args.generate ? strongPassword() : await askHidden(`Password for ${person.email}: `);
      if (password.length < 12) throw new Error('Use a password of at least 12 characters.');
      user = await auth.createUser({ email: person.email, password, emailVerified: true });
      if (args.generate) {
        console.log(`${person.email}: created. One-time password (save it now): ${password}`);
      } else {
        console.log(`${person.email}: created.`);
      }
    }

    await auth.setCustomUserClaims(user.uid, { role: person.role, approved: true });
    await db.doc(`members/${user.uid}`).set(
      {
        role: person.role,
        enabled: true,
        displayName: person.displayName,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      },
      { merge: true },
    );
    if (person.role === 'receiver') {
      await db.doc(`receivers/${user.uid}`).set(
        {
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
          updatedAtMs: Date.now(),
        },
        { merge: true },
      );
    }
    console.log(`${person.email}: claims set (role=${person.role}, approved=true).`);
  }

  console.log('\nDone. The clients must sign in again to pick up the new claims.');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Provisioning failed.');
  process.exitCode = 1;
});
