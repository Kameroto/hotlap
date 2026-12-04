# Administrative and application security

## Authorization and audit

The permission map grants database probe access to staff and administrators.
Only administrators can grant or remove STAFF through
`PUT /api/v1/admin/users/:userId/role`. Targets must be active, email verified
and neither administrators nor the acting user. Other operations have no
administrative route. Session validation reads the current role and user
state. Role changes lock the relevant users, recheck authority and revoke
target sessions and recovery links in the same transaction as the audit
record. Staff and administrators are excluded from customer email recovery.

Grant or revoke ADMIN through an authenticated, individually accountable
database-owner session using
`set_bootstrap_admin(target_user_uuid, enabled, correlation_uuid)`. The
function is not executable by PUBLIC. A non-owner cannot write ADMIN role
transitions through direct DML. Verify the target account and positive email
proof before provisioning. Do not grant the runtime principal owner
membership, role escalation, schema DDL or privileges on the bootstrap
function. Use an independent migration owner and restricted runtime principal
in production. Maintain a separately controlled administrator recovery route.

Administrative audit rows contain an actor ID or database login, action,
resource, UTC timestamp, outcome and server-generated correlation ID. They
contain no request bodies, secrets, tokens or payment data. Successful role
changes and their audit rows commit together. Application DML triggers deny
update, delete and truncate. Database owners and superusers can alter these
controls, so protect the deployment credentials and export audit records to
an independently access-controlled sink. Allow the runtime to insert audit
rows without mutation or DDL permissions. Rate-exceeded requests and malformed
traffic rejected before routing do not generate per-request audit rows.
Monitor ingress rejection counts separately.

## Signup and request hardening

Signup always returns a generic 202 for valid submissions, including duplicate
and throttled requests. It signs nobody in. A new account remains inactive
until the recipient sets a password via the single-use email link. Existing
accounts are not overwritten. Public profile and signup parsers exclude role
fields. IP and account budgets limit credential operations using database
counters. Use the existing HTTPS mail relay to enable signup and recovery.
Monitor pending signup expiry alongside recovery and rate-limit cleanup.

Set `WEB_ORIGIN` to the exact HTTPS storefront origin. Unsafe requests with a
different supplied Origin or cross-site fetch metadata without Origin are
rejected. Refresh cookies remain HttpOnly and SameSite=Lax, with Secure in
production. Use same-site production hosts and test cookies and preflights at
the edge. Leave `TRUSTED_PROXY_CIDRS` empty for direct API access. Behind an
edge, trust only its exact addresses or narrow CIDRs and prevent direct access
and spoofed forwarded headers. Configure generated, distinct base64url secrets.
Keep access tokens at or below one hour in production. Use a managed database
credential and verify TLS outside the disposable environment.

The API caps request bodies at 64 KiB, suppresses internal exception details,
sends security headers and marks private responses no-store. Public health
only reports liveness. Database diagnostics require staff or administrator
authorization and are audited. The storefront sends content-type and framing
protections. A deployment-tested script CSP remains open.

## Migration and local dependency review

Apply `20261204150000_admin_security` via the deployment owner before the API
and coordinate the storefront switch to registration's 202 contract. Existing
accounts remain active. New accounts require email delivery and proof. No
existing database was migrated during this assessment.

Installed manifests reviewed locally included Fastify 5.11.2, Fastify CORS
11.3.0, Cookie 11.1.2, JWT 10.2.1, Prisma Client
7.9.1, pg 8.22.0, Zod 4.4.3, Next 16.2.12 and React 19.2.4. No trust
decision was based on a package version alone.

**Unresolved vulnerability verification.** No advisory service was queried.
Current direct and transitive vulnerability status, production image and OS
packages still need a dated advisory scan and triage.

## Proposed Phase 5D exit checks

Rehearse production role grants, secured bootstrap and administrator recovery.
Confirm MFA policy and independently retained audit evidence before exposing
operator access. Verify proxy trust, throttling, CORS and cookies with the
actual topology. Prove mail delivery, expiry cleanup, migration rollback
planning and dependency triage. Carry forward the existing UI.7 manual
accessibility and device requirements. Phase 6 owns the operating console.

## Step 211 verification

The verified Unix-socket PostgreSQL 18 environment applied all six migrations
in order after confirming ownership, database identity and disabled TCP. Three
security cases, four authentication and account cases and the affected checkout
authorization case passed. The admin-only rerun verified the final abuse
guard. Security cases checked direct-DML and bootstrap denial from a non-owner
role, forged and revoked privileges, protected diagnostics, correlation,
append-only audit records, signup enumeration, profile mass assignment, origin
checks, body limits and credential budgets. Both disposable clusters and their
containers, sockets and run directories were removed.

Use the disposable isolation plan from [order integrity](order-integrity.md)
to reproduce. The bootstrap role must create a synthetic NOLOGIN
`hotlap_211_runtime` role and grant it to the disposable database owner for
the test's SET LOCAL ROLE probe. Create and grant this test role only inside
the disposable cluster. Run `admin-security.integration.ts` with the same
verified identity guard. The test suite grants the synthetic role temporary
table rights solely to check the database boundary.

Three pure contracts and API, web, E2E and test TypeScript, targeted ESLint
and whitespace checks passed. Production-mode Chromium stage
`catalogue-wwtWq5` passed four cases for registration and recovery, validation,
sign-in and checkout conflict reconciliation. No order POST reached the
fixture server. The initial run passed the same assertions and released both
ports, but its preservation check detected a change in the existing API
process identity. The frozen-source rerun preserved the observed services and
released ports 3100 and 4100 with no owned processes or cleanup errors.
