import { useCallback, useEffect, useRef, useState } from 'react';
import { callAction } from '../api/client';
import { MyState } from '../api/types';
import { useAuth } from '../auth/AuthProvider';

const POLL_MS = 20_000;

/**
 * Authoritative state from the server, refreshed on mount, on focus, when the
 * tab becomes visible and on a slow poll while visible. Nothing is cached to
 * storage; a stale snapshot is shown with its own timestamp only.
 */
export function useMyState(): {
  state: MyState | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  updatedAtMs: number | null;
} {
  const { user } = useAuth();
  const [state, setState] = useState<MyState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAtMs, setUpdatedAtMs] = useState<number | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const next = await callAction<MyState>('getMyState', {});
      if (!mounted.current) return;
      setState(next);
      setError(null);
      setUpdatedAtMs(Date.now());
    } catch (cause) {
      if (!mounted.current) return;
      setError(cause instanceof Error ? cause.message : 'Could not load your state.');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const onFocus = () => void refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [refresh]);

  return { state, loading, error, refresh, updatedAtMs };
}
