import { Shell } from '../components/Shell';
import { Card } from '../components/ui';

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && 'maxTouchPoints' in navigator && navigator.maxTouchPoints > 1);
  const webkit = /WebKit/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
  return iOS && webkit;
}

export function Install(): JSX.Element {
  const standalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);

  return (
    <Shell title="Add to Home Screen">
      {standalone ? (
        <Card>
          <p className="card-lead">You are using the installed app.</p>
          <p className="muted">It opens full screen and keeps you signed in. Browser mode works too.</p>
        </Card>
      ) : (
        <Card>
          <p className="card-lead">{isIosSafari() ? 'In Safari' : 'On iPhone, open this page in Safari'}</p>
          <ol className="steps">
            <li>Tap the Share button (the square with an arrow).</li>
            <li>Scroll and tap Add to Home Screen. The label can differ slightly between iOS versions.</li>
            <li>Tap Add, then open WakeMate from the Home Screen.</li>
            <li>Sign in once. The session persists in the installed app.</li>
          </ol>
          <p className="muted">
            Home Screen mode and browser mode behave the same for ringing his alarm. The page must be open to press the
            button: iOS does not run unattended timers while the screen is locked.
          </p>
        </Card>
      )}
      <Card>
        <p className="card-lead">What this app cannot do</p>
        <p className="muted">
          The iPhone cannot receive the alarm. Only the Android phone rings. WakeMate cannot wake a phone that is powered
          off, force-stopped or offline.
        </p>
      </Card>
    </Shell>
  );
}
