# Password recovery and session integrity

## Recovery and settings

`POST /api/v1/auth/password-reset/request` accepts a normalized email and
returns a generic 202 for eligible, unknown, inactive and throttled accounts.
Eligible rate-budget requests are queued before the response. Account lookup
and delivery run in the worker, outside the public request. The 15-minute
database budgets allow ten requests per IP, three per normalized address,
and twenty confirmations per IP. Separate IP budgets protect registration
and login. Production proxy and ingress configuration must preserve a trusted
client IP without allowing arbitrary forwarded headers.

Recovery links carry 32 random bytes in the fragment, which browsers omit
from HTTP requests and referrers. The database stores SHA-256 hashes only.
The newest link expires after 30 minutes. A recovery watermark prevents older
queued requests from replacing it, including after successful reset or an
operator role change. Confirmation consumes the link,
updates the password and revokes all sessions for that account in one
transaction. Refresh rotation uses an atomic compare-and-set. Protected and
optional-auth routes check session ownership, expiry, revocation and active
user status. The browser shares one pending refresh per tab. Old access
tokens without a session claim require refresh or sign-in after rollout.

Account Settings continues to expose Profile, Addresses and Orders. No
preference fields are added. The previous sign-in persistence checkbox was
removed because it had no effect. Step 211 replaced immediate signup with generic responses and
email proof before activation. See [administrative and application security](security.md).

## Configuration and deployment dependencies

Apply `20261202170000_add_password_recovery` before starting the updated API.
It adds recovery and rate-limit tables and leaves users and sessions intact.
Select an HTTPS storefront `WEB_ORIGIN`. Phase 6D supports the general
transactional relay and the existing `PASSWORD_RESET_RELAY_URL` and
`PASSWORD_RESET_RELAY_TOKEN` contract. Both use a bounded HTTPS POST and
reject redirects. The legacy request body remains `{ recipient, resetUrl }`
and now includes a stable `Idempotency-Key` header. It sends account links.
The general relay also sends order notifications.

The API commits encrypted intake before returning 202. The worker locks the
customer, stores only the token hash in the recovery table, and commits the
encrypted link job in the same transaction. It rechecks the current hash and
expiry before sending. The API continues to return a generic response when
mail is unconfigured. Configure a shared `EMAIL_OUTBOX_KEY` and restricted
`WORKER_DATABASE_URL` before enabling mail. Drain outstanding account jobs
or let them expire before rotating the outbox key. The relay must preserve
the link fragment and exclude request bodies and links from tracking and
logs. See [Phase 6D worker and delivery](security.md#phase-6d-worker-and-delivery).

## Step 209 verification

The verified private-socket PostgreSQL 18 run applied all five migrations
only to its disposable database. Four authentication and account integration
cases passed. They covered generic recovery responses, token hashing and
expiry, concurrent single use, rate limits, old-password rejection, multiple
session revocation, refresh rotation, logout, profile updates and default
address ownership. The affected order authorization case also passed with
session-bound access tokens. The isolated container, socket and directory
were removed. A separate startup timeout was recovered and its container
and directory were removed before the final run.

Two pure validation contracts and API, web, test and E2E TypeScript, targeted
ESLint and whitespace checks passed. The final production-mode Chromium
stage `catalogue-Rx0FsP` passed three focused cases for recovery, settings
keyboard navigation and sign-in. Its source-preservation check passed and it
released ports 3100 and 4100 with no remaining processes. The initial browser
assertions passed, but editing the API client during that run invalidated its
source snapshot. The final run used frozen source.
