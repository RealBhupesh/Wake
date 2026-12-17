import type { Firestore } from 'firebase-admin/firestore';
import { describe, expect, it, vi } from 'vitest';
import { cleanExpiredDispatchRows, parseRetentionArgs } from '../scripts/retention';

const now = Date.parse('2026-12-17T00:00:00Z');
const cutoff = now - 30 * 86_400_000;
const id = 'ad38bc28-4d7e-43d4-8111-8c988359dbe4';

function row(
  patch: { attemptId?: string; expiresAtMs?: number | string; leaseUntilMs?: number } = {},
  updateMs = cutoff,
  collection = 'dispatchOutbox',
) {
  return {
    id,
    ref: { path: collection + '/' + id },
    updateTime: { toMillis: () => updateMs },
    data: () => ({ attemptId: id, expiresAtMs: cutoff - 1, leaseUntilMs: 0, ...patch }),
  };
}

function fakeDb(docs: ReturnType<typeof row>[]) {
  const query = {
    where: vi.fn().mockReturnThis(), orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
    get: vi.fn(async () => ({ docs, size: docs.length })),
  };
  const batch = { delete: vi.fn(), commit: vi.fn(async () => []) };
  const db = { collection: vi.fn(() => query), batch: vi.fn(() => batch) };
  return { db: db as unknown as Firestore, spy: db, query, batch };
}

describe('manual delivery audit retention', () => {
  it('defaults to a bounded dry run on the explicitly named project', () => {
    expect(parseRetentionArgs(['--project', 'wake-demo'])).toEqual({ project: 'wake-demo', limit: 50, apply: false });
    expect(parseRetentionArgs(['--apply', '--limit', '100', '--project', 'wake-demo']).apply).toBe(true);
  });

  it.each([
    [], ['--project', ''], ['--project', 'not/a-project'], ['--apply'],
    ['--project', 'wake-demo', '--limit', '0'], ['--project', 'wake-demo', '--limit', '101'],
    ['--project', 'wake-demo', '--limit', '-2'], ['--project', 'wake-demo', '--limit', '2.5'],
    ['--project', 'wake-demo', '--collection', 'pairs'], ['--project', 'wake-demo', '--days', '0'],
    ['--project', 'wake-demo', '--project', 'wake-other'],
  ].map(args => [args]))('rejects unbounded, unscoped or invalid arguments: %j', (args) => {
    expect(() => parseRetentionArgs(args)).toThrow();
  });

  it('dry run counts only eligible rows and never opens a write batch', async () => {
    const { db, spy, query } = fakeDb([row(), row({ expiresAtMs: cutoff + 1 })]);
    expect(await cleanExpiredDispatchRows(db, 2, false, now)).toEqual({ checked: 2, eligible: 1, deleted: 0 });
    expect(spy.collection.mock.calls).toEqual([['dispatchOutbox']]);
    expect(query.where.mock.calls).toEqual([['expiresAtMs', '<=', cutoff]]);
    expect(query.limit.mock.calls).toEqual([[2]]);
    expect(query.select.mock.calls).toEqual([['attemptId', 'expiresAtMs', 'leaseUntilMs']]);
    expect(spy.batch).not.toHaveBeenCalled();
  });

  it('deletes only an unleased eligible row in the fixed directory and requires unchanged update time', async () => {
    const eligible = row();
    const { db, batch } = fakeDb([
      eligible,
      row({ expiresAtMs: cutoff + 1 }),
      row({ expiresAtMs: String(cutoff) }),
      row({ expiresAtMs: 1.5 }),
      row({ leaseUntilMs: now + 1 }),
      row({ leaseUntilMs: cutoff + 1 }),
      row({}, cutoff + 1),
      row({ attemptId: 'wrong' }),
      row({}, cutoff, 'sessions'),
    ]);
    expect(await cleanExpiredDispatchRows(db, 100, true, now)).toEqual({ checked: 9, eligible: 1, deleted: 1 });
    expect(batch.delete.mock.calls).toEqual([[eligible.ref, { lastUpdateTime: eligible.updateTime }]]);
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('stops and surfaces a stale-snapshot batch failure without a blind retry', async () => {
    const { db, batch } = fakeDb([row()]);
    batch.commit.mockRejectedValueOnce(new Error('write precondition failed'));
    await expect(cleanExpiredDispatchRows(db, 10, true, now)).rejects.toThrow('write precondition failed');
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('does not write if no rows qualify, and never scans more than 100', async () => {
    const { db, spy } = fakeDb([row({ expiresAtMs: cutoff + 1 })]);
    await expect(cleanExpiredDispatchRows(db, 101, true, now)).rejects.toThrow();
    expect(spy.collection).not.toHaveBeenCalled();
    expect(await cleanExpiredDispatchRows(db, 100, true, now)).toEqual({ checked: 1, eligible: 0, deleted: 0 });
    expect(spy.batch).not.toHaveBeenCalled();
  });
});
