# Install the iPhone PWA

The iPhone is the controller. It never rings; it sends a request and shows the
truthful result.

## Install

1. Open the deployment URL in **Safari**. Chrome and Firefox on iOS cannot add a
   Home Screen web app.
2. Tap the Share button (square with an arrow).
3. Scroll and tap **Add to Home Screen**. The label varies slightly by iOS release.
4. Tap **Add**, then open WakeMate from the Home Screen.
5. Sign in once with the controller account. The session persists in the installed
   app through Firebase Auth's own persistence.

Browser mode and Home Screen mode behave the same for ringing the alarm. The page
must be open to press the button: iOS does not run unattended timers while the screen
is locked, so there is no automatic repeat from the browser.

## What the app does on the phone

- One big "Wake him up" button, disabled while a request is in flight, while the
  retry cooldown runs, or while the phone is not ready.
- Live status from `sessionViews`: requested, sent, received, ringing, stopped,
  confirmed awake, expired. A ringing status older than two minutes is labelled as
  the last reported state, not as current sound.
- "Ring again" appears only when the server says it is allowed, with a countdown.
- After a local Stop, a manual re-trigger asks for confirmation first.
- Offline: sending is disabled and cached data is marked stale. An alarm is never
  queued in a service worker.

## What it cannot do

- Receive the alarm.
- Wake the Android phone if it is powered off, force-stopped or offline.
- Turn remote wake-ups on: only the owner can arm, on the Android app.
- See anything private: no device token, no location, no history beyond the session
  view.

## Removing the app

Delete the Home Screen icon, then sign out first if you want the session gone. Removing
the icon alone leaves the Firebase session in Safari's storage for that origin.
