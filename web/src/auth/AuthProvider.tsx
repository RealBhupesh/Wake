import { User, onAuthStateChanged, signInWithEmailAndPassword, signOut as firebaseSignOut } from 'firebase/auth';
import { ReactNode, createContext, useContext, useEffect, useState } from 'react';
import { firebaseAuth } from '../firebase';

interface Session {
  user: User | null;
  role: string | null;
  approved: boolean;
  loading: boolean;
  error: string | null;
}

interface AuthState extends Session {
  retry: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);
const signedOut: Session = { user: null, role: null, approved: false, loading: false, error: null };

export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const [session, setSession] = useState<Session>({ ...signedOut, loading: true });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Never show one account's claims after a slow refresh and an account switch.
    let revision = 0;
    let unsubscribe: (() => void) | undefined;
    try {
      const auth = firebaseAuth();
      unsubscribe = onAuthStateChanged(auth, async (user) => {
        const request = ++revision;
        if (!user) {
          setSession(signedOut);
          return;
        }
        setSession({ ...signedOut, user, loading: true });
        try {
          const { claims } = await user.getIdTokenResult(true);
          if (request !== revision) return;
          setSession({
            ...signedOut, user,
            role: typeof claims.role === 'string' ? claims.role : null,
            approved: claims.approved === true,
          });
        } catch {
          if (request !== revision) return;
          setSession({ ...signedOut, user, error: 'Could not verify this account. Check your connection and try again.' });
        }
      });
    } catch {
      setSession({ ...signedOut, error: 'Sign-in is not configured. Ask the owner to check the WakeMate web setup.' });
    }
    return () => {
      revision++;
      unsubscribe?.();
    };
  }, [attempt]);

  function retry(): void {
    setSession({ ...signedOut, loading: true });
    setAttempt((n) => n + 1);
  }

  async function signIn(email: string, password: string): Promise<void> {
    await signInWithEmailAndPassword(firebaseAuth(), email.trim(), password);
  }

  async function signOut(): Promise<void> {
    try {
      await firebaseSignOut(firebaseAuth());
    } catch {
      setSession((current) => ({ ...current, error: 'Sign-out failed. Try again before leaving this device.' }));
    }
  }

  return (
    <AuthContext.Provider value={{ ...session, retry, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
