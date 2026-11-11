# Bounded browser WebSocket authentication recovery

## Evidence and scope

The backend `guard_browser_websocket` revalidates the access expiry fixed on each connection and session validity before incoming/outgoing messages. Expiry or revocation closes with `4401 authentication expired or revoked`; it is not safe to ignore this close or extend access lifetime. `welcome` is sent only after access, session and EULA checks. A browser `open` only proves the transport upgrade.

Frontend baseline: `7e3fd171eb0d9e219b4fdba0c6511c27838c381a`. An authenticated-close recovery whose refresh temporarily fails could schedule a new socket using the same rejected, locally unexpired access token. The regression against the unchanged baseline reproduces a second socket after refresh 503. The old implementation also resets its transport failure state on open, without a bounded authentication recovery budget.

Public entry inspected during investigation loaded `dashboard-core-BwT5ycWU.js`, SHA256 `593a39043f6ea35670558466f635c3556fd2e3565fd3153f0cdf23efeffb7ea7`, and contained the same recovery control flow. This is different from the user's `dashboard-core-BbWeNOi0.js`. The old bundle could not be retrieved; the running backend's deployment commit was not verified. Thus the code defect is reproduced, but the complete causal chain of the user's original session is not claimed proven. Neither the preceding 1006 network close nor `runtime.lastError` browser messaging error has a verified cause.

## Changes

- Only the shared WebSocket hub owns authentication-close recovery; subscribers update their own disconnected/error UI instead of launching duplicate recovery.
- A failed refresh leaves an explicit recovery barrier. Reconnect retries refresh, never the rejected token.
- At most three automatic recovery attempts between authenticated `welcome` frames, with 5/10/20-second backoff. Further failures pause automatic retry and keep a visible, localized Retry session notice. No forced logout on network or server errors.
- Only a successful explicit Retry session action resets paused connections. Another chart or HTTP request's automatic token renewal neither resumes paused peers nor hides their recovery notice.
- Final refresh 401 retains the established session-ended flow. Late promises cannot resurrect a disposed transport. No credentials in URLs/storage, no backend security relaxation, no automatic replay of trading writes.

## Verification

Deterministic fake transport/clock coverage exercises refresh 503, repeated 4401 after successful upgrades, normal repeated expiry with welcome, explicit resume, concurrent chart paths, definitive refresh 401 and disposal while recovery is pending. Real BrowserSession tests verify the paused notice survives background refresh, explicit recovery releases it, and normal session generation/refresh behavior remains intact. The original baseline fails the rejected-token barrier assertion; the fixed implementation passes.

Production long-duration soak, original-session refresh responses and rendered-browser acceptance are not covered. This patch does not deploy or modify a user's live authentication, research or trading state.
