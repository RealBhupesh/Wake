import type { Firestore, Transaction } from 'firebase-admin/firestore';

export type DocData = Record<string, unknown>;

/**
 * The narrow slice of Firestore the transactional code needs: reads and writes
 * by document path only. No queries run inside a transaction, so every rule can
 * be unit tested against an in-memory store.
 */
export interface TxStore {
  get(path: string): Promise<DocData | null>;
  set(path: string, data: DocData, options?: { merge?: boolean }): void;
  update(path: string, data: DocData): void;
}

export function firestoreTxStore(db: Firestore, tx: Transaction): TxStore {
  const ref = (path: string) => db.doc(path);
  return {
    async get(path: string): Promise<DocData | null> {
      const snapshot = await tx.get(ref(path));
      return snapshot.exists ? (snapshot.data() as DocData) : null;
    },
    set(path: string, data: DocData, options?: { merge?: boolean }): void {
      if (options?.merge) tx.set(ref(path), data, { merge: true });
      else tx.set(ref(path), data);
    },
    update(path: string, data: DocData): void {
      tx.update(ref(path), data);
    },
  };
}

export async function withTransaction<T>(db: Firestore, work: (store: TxStore) => Promise<T>): Promise<T> {
  return db.runTransaction(async (tx) => work(firestoreTxStore(db, tx)));
}

function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

/** In-memory stand-in with Firestore-like read-your-writes and update semantics. */
export class MemoryStore implements TxStore {
  private readonly docs = new Map<string, DocData>();

  constructor(seed: Record<string, DocData> = {}) {
    for (const [path, data] of Object.entries(seed)) this.docs.set(path, clone(data));
  }

  async get(path: string): Promise<DocData | null> {
    const found = this.docs.get(path);
    return found ? clone(found) : null;
  }

  set(path: string, data: DocData, options?: { merge?: boolean }): void {
    if (options?.merge) {
      const existing = this.docs.get(path) ?? {};
      this.docs.set(path, clone({ ...existing, ...data }));
      return;
    }
    this.docs.set(path, clone(data));
  }

  update(path: string, data: DocData): void {
    const existing = this.docs.get(path);
    if (!existing) throw new Error(`NOT_FOUND: ${path}`);
    this.docs.set(path, clone({ ...existing, ...data }));
  }

  read<T = DocData>(path: string): T | null {
    const found = this.docs.get(path);
    return found ? (clone(found) as unknown as T) : null;
  }

  paths(): string[] {
    return [...this.docs.keys()].sort();
  }
}

export const asNumber = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export const asNullableNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export const asString = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

export const asBool = (value: unknown, fallback = false): boolean =>
  typeof value === 'boolean' ? value : fallback;

export const asNumberArray = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((item): item is number => typeof item === 'number' && Number.isInteger(item)) : [];

export const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
