import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { firebaseConfigured, firestoreDb } from '../firebase';
import type { SessionView } from '../api/types';

/**
 * Live status while the page is open, from the client-safe projection only.
 * The listener is dropped on navigation or sign-out; it is never the delivery
 * mechanism for an alarm.
 */
export function useLiveSession(sessionId: string | null | undefined): SessionView | null {
  const [view, setView] = useState<SessionView | null>(null);

  useEffect(() => {
    if (!sessionId || !firebaseConfigured) {
      setView(null);
      return;
    }
    const unsubscribe = onSnapshot(
      doc(firestoreDb(), 'sessionViews', sessionId),
      { includeMetadataChanges: true },
      (snapshot) => {
        if (snapshot.metadata.fromCache) return;
        if (!snapshot.exists()) {
          setView(null);
          return;
        }
        setView(snapshot.data() as SessionView);
      },
      () => setView(null),
    );
    return () => unsubscribe();
  }, [sessionId]);

  return view?.sessionId === sessionId ? view : null;
}
