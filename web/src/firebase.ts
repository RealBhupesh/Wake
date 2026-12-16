import { FirebaseApp, initializeApp } from 'firebase/app';
import { Auth, getAuth } from 'firebase/auth';
import { Firestore, getFirestore } from 'firebase/firestore';

/**
 * Public Firebase web configuration only. These values ship in the bundle by
 * design; they are not secrets. The service account never appears here.
 */
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY ?? '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID ?? '',
};

export const firebaseConfigured = Boolean(config.apiKey && config.projectId && config.appId);

let app: FirebaseApp | null = null;

function ensureApp(): FirebaseApp {
  if (!firebaseConfigured) {
    throw new Error('Firebase web configuration is missing. Set the VITE_FIREBASE_* variables.');
  }
  if (!app) app = initializeApp(config);
  return app;
}

export function firebaseAuth(): Auth {
  return getAuth(ensureApp());
}

export function firestoreDb(): Firestore {
  return getFirestore(ensureApp());
}
