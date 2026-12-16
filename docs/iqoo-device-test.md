# iQOO Neo 10 device test sheet

Nothing in this sheet has been run yet: there is no physical device in the build
environment. Fill it in on the real phone, twice on separate nights, and keep the
numbers. Do not describe the product as reliable until this sheet has real rows.

Record for every row: app build, Android version, network (Wi-Fi or mobile),
permission state, `issuedAtMs`, `receivedAtMs`, `startedAtMs`, whether sound was
actually heard, what the web page showed, result, defect.

## Setup before testing

1. Install the APK, sign in, complete the setup checklist.
2. In iQOO settings, allow: notifications, alarms and reminders, full-screen alerts,
   auto-start, and battery usage **unrestricted** for WakeMate. Exact menu labels
   differ by OS build; record the ones you actually see.
3. Alarm volume above zero. Test the tone in the app first.
4. Pair the iPhone, then arm remote wake-ups for a window that covers the test.

## Rows

| # | Scenario | Expected | Result |
|---|---|---|---|
| 1 | Fresh install, permissions granted | Test alarm audible; readiness accurate | |
| 2 | Safari (browser) to unlocked Android | Real alarm; live ack on the web page | |
| 3 | Home Screen app to locked Android | Same request, same status | |
| 4 | Screen off and locked 30+ min | Starts if allowed; Stop reachable; record latency | |
| 5 | Overnight idle, night 1 | Alarm arrives or a truthful miss is recorded | |
| 6 | Overnight idle, night 2 | Same | |
| 7 | Doze forced with ADB, then real unplugged idle | Best effort; no fake success | |
| 8 | Task swiped away | Behaviour recorded, not assumed | |
| 9 | App force-stopped | Expect no delivery; reopening restores state; no claim of success | |
| 10 | Silent ringer, alarm volume nonzero | Alarm still evaluated on alarm volume | |
| 11 | DND allowing alarms vs blocking alarms | Respect the setting; degraded status shown if blocked | |
| 12 | Full-screen intent denied | Notification with Stop; no crash | |
| 13 | Wi-Fi only, then mobile data only | Works on each; latency recorded | |
| 14 | Phone offline, back online after expiry | No stale ring | |
| 15 | Owner stops offline | Sound stops under 1 s; stale commands rejected; ack sent on reconnect | |
| 16 | Same attempt delivered twice (send twice from the outbox) | Exactly one playback start | |
| 17 | Friend taps rapidly 10 times | No overlapping audio; cooldown enforced | |
| 18 | Owner confirms awake, friend retries | Rejected until a new window | |
| 19 | Pair revoked just before/after send | No fresh command; local rejection of stale delivery | |
| 20 | Remote switch off during ringing | Sound stops immediately, no local repeat | |
| 21 | Reboot with a future fallback | Fallback restored; no remote replay | |
| 22 | Fallback and remote alarm in the same minute | One sound instance | |
| 23 | Bluetooth or headphones connected | Routing recorded; no forced volume change | |
| 24 | iPhone app closed and reopened mid-session | Status restored correctly | |
| 25 | App upgrade over an existing install | Pairing preserved as expected; authority fails closed if not | |

## Acceptance

- At least 20 authorized triggers spread across these states, with the count of
  successes and misses and the observed latency. The plan's target is 95% audible
  delivery and a median start within 3 s on a reachable, configured device; a small
  sample cannot prove that, so report the numbers rather than the verdict.
- Stop must silence audio in under a second, offline.
- No duplicate playback, no replay of an expired command, no unauthorized trigger.
- The web page must never show "ringing" without a device acknowledgment.

## If the vendor OS kills the app

Record it, state the limitation, and recommend the local fallback. Do not attempt
battery-optimisation bypasses or accessibility tricks.
