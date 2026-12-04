# Password recovery and session integrity

## Recovery and settings

`POST /api/v1/auth/password-reset/request` accepts a normalized email and
returns a generic 202 for eligible, unknown, inactive and throttled accounts.
Account lookup and delivery happen after sending that response. The 15-minute
database budgets allow ten requests per IP, three per normalized address,
and twenty confirmations per IP. Separate IP budgets protect registration
and login. Production proxy and ingress configuration must preserve a trusted
client IP without allowing arbitrary forwarded headers.

Recovery links carry 32 random bytes in the fragment, which browsers omit
from HTTP requests and referrers. The database stores SHA-256 hashes only.
The newest link expires after 30 minutes. Confirmation consumes the link,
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
Select an HTTPS storefront `WEB_ORIGIN` for production and configure
`PASSWORD_RESET_RELAY_URL` and `PASSWORD_RESET_RELAY_TOKEN` together. The
adapter makes a bounded HTTPS POST to that configured destination with a
bearer secret and JSON `{ recipient, resetUrl }` and rejects redirects. Without
a relay, requests retain the generic response and issue no tokens. Tests
inject an in-memory delivery function.

The relay needs a verified sender, deliverability monitoring and secure
handling of reset links. Its logs and link tracking must omit link contents
and preserve the fragment. In-process dispatch can lose an email if the API
restarts after returning 202. Use relay-side queuing and retry monitoring and
provide customer retry guidance. Schedule deletion of expired recovery and
rate-limit rows by `expiresAt`. Verify throttling with the production proxy
layout and rehearse coordinated migration and token cutover before launch.
No live email was sent.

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
