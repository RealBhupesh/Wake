import { Link } from 'react-router-dom';
import { Shell } from '../components/Shell';
import { Card } from '../components/ui';

export function Install(): JSX.Element {
  const standalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);

  return (
    <Shell title="Add to Home Screen">
      <Card>
        {standalone ? (
          <h2 className="card-lead">You’re using the installed app.</h2>
        ) : (
          <>
            <h2 className="card-lead">On iPhone</h2>
            <p className="muted">This shortcut is optional. You can also use WakeMate directly in Safari.</p>
            <ol className="steps">
              <li>Open WakeMate in Safari and tap Share (the square with an arrow).</li>
              <li>Choose Add to Home Screen. If asked, turn on Open as Web App.</li>
              <li>Tap Add, then open WakeMate from your Home Screen.</li>
              <li>If prompted, sign in with the same account. You won’t need to pair again.</li>
            </ol>
          </>
        )}
        <Link className="btn btn-primary btn-full" to="/">Open Wake</Link>
      </Card>
      <Card>
        <h2 className="card-lead">How it works</h2>
        <p className="muted">
          Open WakeMate and tap the wake button yourself. The alarm rings on the paired Android phone, not this iPhone.
          Both phones need internet, but they can use different networks.
        </p>
        <p className="muted">
          A sent request is not proof of sound. Check the phone’s reported status. If it is offline,
          powered off or the app was force-stopped, use another way to reach your friend.
        </p>
      </Card>
    </Shell>
  );
}
