import { useCallback, useEffect, useRef, useState } from 'react';
import { callAction, friendlyError } from '../api/client';
import { MyState } from '../api/types';
import { useAuth } from '../auth/AuthProvider';

const POLL_MS = 20_000;

/** Newer snapshots win even if the phone reconnects during a slow request.
 * A failed refresh leaves the last snapshot visible, not actionable. */
export function useMyState(): {
  state: MyState | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  updatedAtMs: number | null;
} {
  const { user } = useAuth();
  const [state, setState] = useState<MyState | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAtMs, setUpdatedAtMs] = useState<number | null>(null);
  const revision = useRef(0);

  const refresh = useCallback(async () => {
    if (!user) return;
    const request = ++revision.current;
    setRefreshing(true);
    try {
      const next = await callAction<MyState>('getMyState', {});
      if (request !== revision.current) return;
      setState(next);
      setError(null);
      setUpdatedAtMs(Date.now());
    } catch (cause) {
      if (request === revision.current) setError(friendlyError(cause));
    } finally {
      if (request === revision.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [user]);

  useEffect(() => {
    void refresh();
    const onReturn = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    window.addEventListener('online', onReturn);
    const timer = window.setInterval(onReturn, POLL_MS);
    return () => {
      revision.current++;
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('online', onReturn);
      window.clearInterval(timer);
    };
  }, [refresh]);

  return { state, loading, refreshing, error, refresh, updatedAtMs };
}
