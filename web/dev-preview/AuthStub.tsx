/**
 * Preview-only stand-in for AuthProvider, used by vite.preview.config.ts to render
 * the signed-in screens without a Firebase project. It is never part of the shipped
 * bundle: the production build does not alias this file.
 */
import { ReactNode, createContext, useContext } from 'react';

const stub = {
  user: { email: 'friend@example.com' } as unknown as import('firebase/auth').User,
  role: 'controller',
  approved: true,
  loading: false,
  signIn: async () => undefined,
  signOut: async () => undefined,
};

const Ctx = createContext(stub);

export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  return <Ctx.Provider value={stub}>{children}</Ctx.Provider>;
}

export function useAuth(): typeof stub {
  return useContext(Ctx);
}
