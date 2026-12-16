import { FormEvent, useState } from 'react';
import { friendlyError } from '../api/client';
import { useAuth } from '../auth/AuthProvider';
import { Alert, Button, Card, Field } from '../components/ui';

export function SignIn(): JSX.Element {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (cause) {
      const code = (cause as { code?: string }).code ?? '';
      setError(
        code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')
          ? 'That email and password did not match.'
          : friendlyError(cause),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app app-centered">
      <main className="app-main narrow">
        <div className="hero">
          <img className="brand-icon brand-icon-large" src="/icons/icon-512.png" alt="" aria-hidden="true" width={64} height={64} />
          <h1 className="hero-title">WakeMate</h1>
          <p className="hero-sub">A private alarm a trusted friend can ring, with your consent.</p>
        </div>
        <Card>
          <form onSubmit={onSubmit} className="stack">
            <Field label="Email" value={email} onChange={setEmail} type="email" autoComplete="email" inputMode="email" />
            <Field label="Password" value={password} onChange={setPassword} type="password" autoComplete="current-password" />
            {error ? <Alert>{error}</Alert> : null}
            <Button type="submit" disabled={busy || !email || !password} full>
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </Card>
        <p className="fineprint">
          Accounts are created by the owner. There is no public sign-up. Reset a password from the owner&apos;s Firebase
          console.
        </p>
      </main>
    </div>
  );
}
