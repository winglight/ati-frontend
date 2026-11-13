# BUG-740: bound passive refresh recovery after transport failure

The browser refresh transport has a 15-second deadline. Previously a timeout or
other non-401 failure cleared the single-flight promise without stopping the next
HTTP/WS/startup consumer from starting another refresh. Multiple consumers could
therefore sustain a sequence of cancelled refresh requests even though simultaneous
requests were already coalesced.

The shared BrowserSession now retains a transient-failure gate and a visible
recovery notice. Passive consumers receive the same failure without another network
request. The existing explicit recovery UI starts one new single-flight attempt.
A successful new login also clears the gate. Stored login/logout intent is checked
before the early return, so delayed cross-tab notifications do not strand the
session or defeat logout. Older failed operations cannot alter a newer generation.
Definitive refresh 401 still ends the session and requires login.

No tokens are persisted or broadcast by this change. No credentials, permissions,
backend replay grace, cookie attributes or session lifetimes are changed. No
periodic retry/polling is introduced.

## Verification and limits

- Shared state-machine cases: concurrent and subsequent passive consumers after
  AbortError/503/429; explicit retry; 401; login/logout races; stored cross-tab
  intent without a delivered broadcast.
- Actual authApi refresh transport with controlled clock/fetch: 15-second abort,
  25 consumers but one refresh, no passive follow-up loop, explicit successful
  retry, then definitive 401. The harness substitutes URL/i18n dependencies only.
- Existing BrowserSession regressions retained; the test labelled manual retry now
  invokes recoverExplicitly rather than the passive API.

This is a partial fix. The reported screenshot also ends in a refresh 401, whose
production cause has not been established. A synthetic fresh-process backend test
can recover an existing session from the same durable SQLite file/settings. A
committed refresh rotation whose response is lost and retried after the existing
10-second replay grace can be rejected; that security boundary remains unchanged.
This patch does not claim to restore any invalidated session or prove that the
reported deployment retained the same store/settings. No deployment or actual
account state change was performed.
