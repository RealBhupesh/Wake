import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { firestoreDb } from '../firebase';

export interface LiveSessionView {
  sessionId: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAtMs: number | null;
  expiresAtMs: number;
  confirmedAtMs: number | null;
  terminalReason: string | null;
  activeAttempt: {
    attemptId: string;
    sequence: number;
    dispatchStatus: string;
    deviceStatus: string;
    requestedAtMs: number;
    startedAtMs: number | null;
    endedAtMs: number | null;
    terminalReason: string | null;
  } | null;
  updatedAtMs: number | null;
}

/**
 * Live status while the page is open, from the client-safe projection only.
 * The listener is dropped on navigation or sign-out; it is never the delivery
 * mechanism for an alarm.
 */
export function useLiveSession(sessionId: string | null | undefined): LiveSessionView | null {
  const [view, setView] = useState<LiveSessionView | null>(null);

  useEffect(() => {
    if (!sessionId) {
      setView(null);
      return;
    }
    const unsubscribe = onSnapshot(
      doc(firestoreDb(), 'sessionViews', sessionId),
      (snapshot) => {
        if (!snapshot.exists()) {
          setView(null);
          return;
        }
        setView(snapshot.data() as LiveSessionView);
      },
      () => setView(null),
    );
    return () => unsubscribe();
  }, [sessionId]);

  return view;
}
