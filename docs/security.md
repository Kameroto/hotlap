# Administrative and application security

## Authorization and audit

The permission map grants database probe access to staff and administrators.
Only administrators can grant or remove STAFF through
`PUT /api/v1/admin/users/:userId/role`. Targets must be active, email verified
and neither administrators nor the acting user. Session validation reads the
current role and user state. Role changes lock the relevant users, recheck authority and revoke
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
counters. Use the HTTPS mail relay and Phase 6D worker to enable signup and recovery.
The worker cleans up expired authentication material.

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

**Step 211 advisory scope.** No advisory service was queried at that step.
See the Step 213 registry results below. Production image and OS packages
still need a dated advisory scan and triage.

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

## Step 213 verification and launch decision

Phase 5 remains open. The 2026-12-05 npm registry audit returned 7 critical,
46 high, 62 moderate and 11 low advisory matches across the workspace lockfile.
These are advisory matches, including multiple records for some packages.
Current deployment reachability and OS or image coverage remain unverified.

- Next.js 16.2.12 matched five critical records, including image optimization
  findings. The storefront uses `next/image`. The registry identifies
  Next.js 16.4.1 as patched for the October SVG and cache advisories, and the
  installed Sharp version must be checked in the candidate image as well.
  [SVG advisory](https://github.com/advisories/GHSA-2464-fhr4-w9xw)
  [Cache advisory](https://github.com/advisories/GHSA-673q-mjm6-r5xr)
- Fastify 5.11.2 matched high advisories including request validation.
  The API path and its Fast URI dependencies need remediation and triage.
  [Fastify advisory](https://github.com/advisories/GHSA-667r-xxjv-c9mm)
- The lockfile also matched critical proxy-addr and cross-spawn advisories
  on shadcn tooling paths. Review whether those packages ship in the
  production image and patch the build/tooling environments where they run.
  [Proxy advisory](https://github.com/advisories/GHSA-jqcg-44mw-7w3h)
  [Process tooling advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)

Raw registry evidence was retained at `/tmp/hotlap-213-audit-final.json`.
No dependency was installed or changed. SimpleWebAuthn server and browser
packages were approved for operator MFA. The separate framework and
tooling remediation was outside that approval, so the stop-on-blocker
instruction halted MFA implementation. Keep operator access private until
dependency triage, MFA enforcement and recovery verification are complete.

### Restricted database roles

Run `services/api/prisma/ops/runtime-grants.sql` as the migration/database
owner, using `psql -X -v ON_ERROR_STOP=1 -v runtime_role=<app-role>
-v audit_export_role=<reader-role>` and explicit database identity. Use
separate fresh login roles with no inherited memberships, prior column
grants or object ownership. Keep provisioning and expiry jobs on separately
authorized identities. The script uses psql's connected database name for
database grants. Reverify before using it against any deployment.

The Step 213 private-socket, network-disabled PostgreSQL 18 run verified
the disposable identity, applied all six migrations and applied the grants
as owner. Two integration cases passed using independent runtime and
exporter logins. Runtime denied audit reads, edits, deletion and truncation,
schema/temporary DDL, owner assumption, ADMIN DML and bootstrap execution.
The independent reader could read the audit record and had no write or
user-table access. Runtime still supported synthetic signup, recovery,
refresh, profile updates, cart coupon use and COD replay. The container,
socket and run directory were removed.

The runtime remains a trusted application principal. Its ability to
write STAFF roles, credential hashes and sessions is needed by existing flows.
Direct database writes with stolen runtime credentials can bypass application
authorization and audit, within the granted capabilities. ADMIN transitions are
protected by the owner-only trigger. Separate runtime and owner credentials,
restrict access to the runtime secret and review a dedicated operator-write
boundary before public operator access.

### Independent audit export design

Run a reader outside application infrastructure with the audit-only account
and a separate sink identity. Export consistent snapshots, paginating inside
one read-only repeatable-read transaction and ordering by event ID. Compare
each snapshot against independently retained IDs and row digests before
publishing it. Never advance using timestamp alone because late commits can
arrive out of order. Canonicalize the six audit fields and event ID. Exclude
request bodies, email addresses, credentials and payment data. Opaque actor and
resource IDs remain restricted to investigators.

Write encrypted records and signed manifests to storage with immutable
retention. Each manifest should include snapshot ID, time, counts, content
digest and the previous signed manifest digest. Keep the signing key and
retention controls independent of the application and database owner.
Grant the exporter append-only sink access, separate investigators' read
access and audit custody operations. Alert on missing or changed IDs,
signature failures, gaps in the snapshot schedule and retention exceptions.
Restore and verify a sample as part of acceptance. Agree retention before
launch, with 90 days searchable and 365 days immutable proposed for review.
Snapshot signing detects changes to observed events. It cannot prove existence
of events removed before first observation. If required, use an independently
administered commit-ordered feed and verify lag and retention continuity.
No external sink was configured or contacted.

### MFA and residual requirements

Use WebAuthn with server-verified origin, RP ID and user verification, plus
the operator password. Bind short-lived one-time challenges to user,
session and purpose, and consume them transactionally. First enrollment
requires supervised identity proof and explicit operator authorization.
Require recent MFA for factor replacement and authority changes. Support
a pre-enrolled independent backup authenticator and a supervised, audited
recovery process that revokes sessions and previous factors. Customer email
and support requests cannot bypass operator MFA. Verify wrong-origin,
cross-account, stale-session, replay, concurrency and recovery paths before
enabling operator access.
[SimpleWebAuthn server verification](https://simplewebauthn.dev/docs/packages/server)
[SimpleWebAuthn browser ceremonies](https://simplewebauthn.dev/docs/packages/browser/)

Generic signup avoids exposing existence in the response. Mailbox delivery,
pending signup cleanup, verified production proxy behavior and credential
abuse monitoring remain deployment requirements. Phase 5 closure also
requires framework remediation and follow-up audits, deployed audit export
and recovery drills, as well as the previously deferred acceptance checks.

## Step 213A dependency remediation

Two separate npm registry audits of the workspace lockfile classified production
and full dependency graphs. The raw registry records were deduplicated by GHSA
ID, with the advisory URL used as fallback. A match establishes an affected
locked version. It does not establish that its vulnerable behavior is reachable.

| Graph | Raw matches before / after | Distinct critical | Distinct high | Distinct moderate | Distinct low |
| --- | ---: | ---: | ---: | ---: | ---: |
| Production | 123 / 7 | 7 → 0 | 39 → 4 | 58 → 3 | 9 → 0 |
| Full | 126 / 7 | 7 → 0 | 39 → 4 | 58 → 3 | 9 → 0 |

Selected Next.js and eslint-config-next 16.4.5, Fastify 5.12.8, Fastify JWT
10.2.9 and direct Zod 4.6.7 for both applications. Next.js resolves Sharp
0.35.6. Compatible transitive resolutions include cross-spawn 7.1.2,
proxy-addr 2.0.8, Undici 7.30.3, and fast-uri 3.1.9 and 4.2.4.
Scoped Ajv and minimatch overrides stay inside their declared ranges and
remove otherwise retained vulnerable fast-uri and brace-expansion versions.
The root graph introduces no new major of an existing package. The upgrade
was installed in a temporary workspace with dependency lifecycle scripts
disabled. The working tree's installed modules were left alone.

| Residual advisory IDs | Graph path and reachability | Required follow-up |
| --- | --- | --- |
| GHSA-ggr8-5vv4-36mx (high) | Prisma configuration loads deepmerge-ts 7.1.5. The inspected API uses the PostgreSQL adapter at runtime. | Prisma 7.10.1's config adopts deepmerge-ts 8. An authorized transitive major update and config validation are needed. |
| GHSA-3f6p-5ww8-9rcr (high), GHSA-rgwj-5xj2-c3m3 (moderate) | Prisma CLI pins mysql2 3.15.3, present through the CLI peer even in the production lockfile audit. No MySQL path is configured. | Keep MySQL disabled and use a supported Prisma release that pins a patched driver. |
| GHSA-mrhx-c7xc-m3w5 (high) | Zod 3.25.76 remains under shadcn and its MCP tooling. Application form and API inputs use patched Zod 4. | Avoid shadcn CLI/MCP on untrusted material. The checked shadcn update pulls in wsl-utils 1, outside the existing major. |
| GHSA-7589-6fvf-x4pw (high) | Effect 3.20.0 is pinned by Prisma config and occurs as a resolver peer. Storefront forms import the Zod resolver. | Keep untrusted schemas out of tooling. Adopt a Prisma config release resolving patched Effect, then verify its peer graph. |
| GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 (moderate) | minimatch 10.2.6 remains in shadcn tooling and development lint paths. | Treat glob inputs as trusted. Parent upgrades or minimatch 11 approval are needed. |

All seven IDs appear in the production lockfile because Prisma and shadcn
tooling remain reachable through dependency declarations. Development paths
add copies of some matches. No exploit reproduction was performed. The
targeted tests can run with guarded fixtures and trusted configuration.
Phase 5 closure remains on hold pending residual remediation or an accepted,
verified deployment exclusion. Audit the final image and OS separately.

### Verification and evidence

The matched direct dependencies were Next.js, Fastify and Zod. The other
matches were transitive, including development lint paths. The separately
tracked standalone web lockfile was regenerated from the reviewed workspace
web importer rather than independently selecting newer packages. Frozen
validation with the workspace policy passed. Its audit reported zero critical,
two high and two moderate matches, all also present in the workspace report.

The offline API build and affected API, web and E2E TypeScript and ESLint
checks passed. All eight focused contracts passed. A verified network-disabled
PostgreSQL cluster applied all six existing migrations and passed 17 cases
for restricted runtime grants, admin security, authentication and recovery,
and checkout transactions. The disposable container, socket and directory
were removed. No existing database was connected to.

Chromium passed eight isolated cases covering home, catalogue, product detail,
event detail, registration/recovery, sign-in/cart merge and checkout success
and conflict. The production-mode Webpack build used Next.js 16.4.5 and
verified the original 16 font assets. The isolated font-contract pin and
test metadata were updated. The fixture asset bytes and their 16.2.12
provenance are unchanged. Stage `catalogue-mN1CrK` preserved the observed
services and released both test ports. This run covers the production Webpack
profile. Turbopack was outside the targeted run.

Retained evidence is in `/tmp/hotlap-213a-{prod,full}-{before,after}.json`,
`/tmp/hotlap-213a-standalone-audit.json`,
`/tmp/hotlap-213a-final-db-evidence.json` and
`/tmp/hotlap-213a-storefront-report.json`. Use the workspace-root lockfile
and pnpm policy for normal installation. The checked-out modules were not
reinstalled. No major, MFA dependency, migration or deployment was added.

## Step 213B production dependency gate

Fresh npm registry audits reproduced the seven Step 213A advisory IDs. The web
application imports `shadcn/tailwind.css` at build time. Shadcn 4.16.1 moved to
web development dependencies in the manifest and both lockfile importers. The
package and snapshot resolutions in both lockfiles stayed the same.

| Graph | Distinct IDs before → after | Critical after | High after | Moderate after |
| --- | ---: | ---: | ---: | ---: |
| Workspace full | 7 → 7 | 0 | 4 | 3 |
| Workspace production | 7 → 4 | 0 | 3 | 1 |
| Standalone web full | 4 → 4 | 0 | 2 | 2 |
| Standalone web production | 4 → 1 | 0 | 1 | 0 |

The standalone production count before the change comes from the Step 213A
standalone audit paths, all of which then started at direct production
dependencies. Both standalone after counts came from fresh audits. The
standalone lock passed frozen, offline validation with the workspace pnpm
policy. Use the root lock for workspace installations.

| Advisory IDs | Paths and disposition |
| --- | --- |
| GHSA-ggr8-5vv4-36mx (high) | `services/api > @prisma/client > prisma > @prisma/config > deepmerge-ts@7.1.5`. The full graph also has `services/api > prisma > @prisma/config > deepmerge-ts@7.1.5`. The optional CLI peer keeps this package in the production artifact. Prisma 7.10.1 uses deepmerge-ts 8.0.2, which requires transitive-major approval. |
| GHSA-3f6p-5ww8-9rcr (high), GHSA-rgwj-5xj2-c3m3 (moderate) | `services/api > @prisma/client > prisma > mysql2@3.15.3`; the full graph adds `services/api > prisma > mysql2@3.15.3`. The API configures the PostgreSQL adapter. The MySQL driver is still physically present through the CLI. Prisma 7.10.1 pins patched mysql2 3.24.4 but also introduces the deepmerge-ts major change. |
| GHSA-7589-6fvf-x4pw (high) | `services/api > @prisma/client > prisma > @prisma/config > effect@3.20.0`, `services/api > prisma > @prisma/config > effect@3.20.0` (full only), and `apps/web > @hookform/resolvers > effect@3.20.0` (optional peer). Storefront forms use the Zod entry point. Effect is present in production and Prisma 7.10.1 still pins 3.20.0. Follow up with a verified exclusion or a compatible patched resolution (3.22.1 or later) for both paths. |
| GHSA-mrhx-c7xc-m3w5 (high) | `apps/web > shadcn` reaches `zod@3.25.76` directly and through `zod-to-json-schema`, `@modelcontextprotocol/sdk`, and `@modelcontextprotocol/sdk > zod-to-json-schema`. These paths now apply to build tooling only. Keep CLI/MCP inputs trusted pending a compatible parent update or approval of the required major change. |
| GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 (moderate) | `apps/web > shadcn > ts-morph > @ts-morph/common > minimatch@10.2.6` plus 18 lint paths ending in `@typescript-eslint/typescript-estree > minimatch@10.2.6`. The full audit lists each route through `apps/web > eslint-config-next` and `services/api > typescript-eslint`. All are now development paths. Keep glob inputs trusted pending compatible parent upgrades or approval for minimatch 11. |

A disposable runtime artifact combined a fresh frozen, offline `--prod`
install with the compiled API and production Next.js Webpack output. It
contained Prisma CLI and config, deepmerge-ts 7.1.5, mysql2 3.15.3 and Effect
3.20.0. The physical inventory excluded shadcn, its MCP SDK, Zod 3 and
minimatch 10.2.6. Zod 4.6.7 remained installed. A separate optional-peer
omission experiment left the four workspace production findings unchanged.
The production artifact evidence establishes package presence or exclusion.
Whether the three high findings can be triggered through a production entry
point remains unverified.

The offline API build and production-mode health injection passed. Three
isolated Chromium cases passed for home reflow, registration and password
recovery, and checkout conflict. The runner verified all 16 expected font
assets and released both test ports with zero remaining owned processes.
Step 213A's 17 disposable database cases remain the transaction and security
integration evidence. This step used no database and changed no runtime code.
The three temporary work areas were removed after runner cleanup verification.

The workspace and standalone audit reports are retained under
`/tmp/hotlap-213b-*.json`, along with `hotlap-213b-runtime-inventory.json`
and `hotlap-213b-browser-report.json`. The working tree's installed modules
still require synchronization. From the workspace root, use
`pnpm install --frozen-lockfile` during the planned installation and rebuild
the applications, including Prisma client generation, before relying on these
resolutions. Build with development dependencies and package a separate
production runtime with build tooling excluded.

Gate 1 remains blocked on three high production findings. Gate 2 MFA work
remains pending. Keep Phase 5 open until the high findings are patched or
excluded from the actual launch artifact with verification, and operator MFA
and recovery pass targeted tests. Preserve the deployed audit export and
recovery drills, production image and OS scanning, verified mail and proxy
configuration, credential abuse monitoring, and deferred manual acceptance
requirements.

## Step 213C dependency and operator MFA verification

### Dependency resolution and production packaging

Prisma CLI, Client and the PostgreSQL adapter are on 7.10.1. The published
Prisma CLI pins mysql2 3.24.4 and config now uses deepmerge-ts 8.0.2. Both
versions clear GHSA-3f6p-5ww8-9rcr, GHSA-rgwj-5xj2-c3m3 and
GHSA-ggr8-5vv4-36mx. The pinned Prisma schema engine was checksum-verified
against the engine build shipped with Prisma 7.10.1. The scoped Effect
3.22.6 resolution clears GHSA-7589-6fvf-x4pw for Prisma config and the
resolver's optional peer. Effect is within the resolver's supported range.
Prisma config pins Effect, so the patched version was verified through
configuration loading, schema validation, client generation and all
migrations with Prisma CLI. Re-evaluate the pins when either parent changes.

The CLI lives in `services/api/prisma-tools`. The existing API build and
`db:*` scripts call it there. `prisma.config.ts` keeps `services/api/.env`,
`prisma/schema.prisma` and `prisma/migrations` as its inputs. Build or run
migrations from a full workspace installation. Apply migrations as the
separate migration owner, then reapply `services/api/prisma/ops/runtime-grants.sql`
with the configured runtime and audit-export roles before starting the new
API. Preserve the private secret and origin checks in production.

The workspace lock still records Prisma Client's optional CLI binding. A
scoped optional-peer removal did not eliminate that binding and was dropped.
For the tested API runtime, use a fresh workspace manifest layout and
`pnpm --filter @hotlap/api install --prod --no-optional --frozen-lockfile`,
then copy `services/api/dist` from the build. Retain only the API runtime
inputs. Keep the CLI, config, schema engine, migration source, deepmerge-ts,
mysql2 and Effect out of this runtime artifact. The verified API distribution
uses the PostgreSQL JavaScript adapter and requires none of these packages.
The separate web runtime retains optional native Next dependencies and uses a
frozen `--prod` install, plus the production `.next` output, `public` and the
Next config. It contains patched Effect 3.22.6 and excludes shadcn, MCP tooling,
Zod 3 and vulnerable minimatch. The standalone web lock is the web importer's
transitive projection from the root lock. Frozen validation used the same
workspace pnpm policy for both artifacts. The checked-out local modules still
need `pnpm install --frozen-lockfile` and an application rebuild.

| Graph | Distinct advisories before → after | Critical / high / moderate after |
| --- | ---: | ---: |
| Workspace production | 4 → 0 | 0 / 0 / 0 |
| Standalone web production | 1 → 0 | 0 / 0 / 0 |
| Workspace full | 7 → 3 | 0 / 1 / 2 |
| Standalone web full | 4 → 3 | 0 / 1 / 2 |

Final counts include the approved SimpleWebAuthn packages and use unfiltered
npm registry results. GHSA-mrhx-c7xc-m3w5 remains in development Zod 3 via
shadcn and MCP, and GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 remain through
minimatch in shadcn and lint tooling. Their exact paths are recorded above
and in the audit results. Keep build inputs trusted, restrict CLI/MCP and
lint use to approved material, and plan compatible parent updates. None of
these three findings was detected in the production package inventory. Final
image and OS scanning is still required on the actual release artifact.

### Operator passkeys and supervised recovery

`/account/operator-security` supports ADMIN and STAFF enrollment, verification,
backup passkeys, replacement and supervised recovery. SimpleWebAuthn server
14.1.0 and browser 14.0.0 perform the WebAuthn ceremonies. Use Node 22 in the
verified profile. The exact configured `WEB_ORIGIN` supplies the expected
origin and its hostname is the RP ID. Use a stable HTTPS storefront origin in
production. Changing the origin or RP ID requires a coordinated migration of
operator access and factors. Use localhost for local authenticator exercises.

First enrollment and recovery require an expiring, single-use database grant
and the current password. A separately authenticated database owner verifies
the operator's identity independently, records the approval and issues the
grant in the owner console. Use an operator account UUID and a fresh approved
change or incident correlation UUID in the following call. Use `RECOVER`
instead of `ENROLL` for supervised recovery.

```sql
SELECT public.issue_operator_mfa_grant(
  :'operator_uuid'::uuid, 'ENROLL', :'correlation_uuid'::uuid
);
```

The function records the database login, action, resource, outcome and
correlation ID. Enrollment grants expire after five minutes. Recovery grants
expire after five minutes and immediately retire existing factors, challenges
and sessions. The operator signs in again with the account password, registers
a new passkey and verifies a fresh session. Ordinary email recovery cannot
issue operator grants or change an operator password. An operator who loses
both the password and all factors requires a supervised credential issuance
procedure under the existing owner-controlled identity process. Exercise this
procedure before launch. Enroll an independent backup passkey and keep it
under approved custody so a single device loss does not require recovery.

Each challenge is bound to the active session and purpose, expires in five
minutes, and is atomically consumed before verification. The verifier checks
origin, RP ID, authenticator user verification, credential ownership and
signature counters. Successful verification rotates the session and refresh
cookie before granting fifteen minutes of privileged API access. Admin routes
check current database role and MFA on each request. Backup enrollment and
replacement require recent MFA and the password. Factor changes and role
transitions revoke sessions. Role transitions also clear previous factors,
challenges and recovery grants. Runtime and export identities cannot issue
grants. Audit records contain no passwords, challenges, access tokens or
private credential information.

### Evidence and closure

The isolated dependency pass applied six migrations with Prisma CLI and
passed 17 restricted-role, authorization, authentication and checkout cases.
The MFA pass applied all seven migrations and passed 13 cases covering ordinary
recovery, restricted grants, administrative authorization, owner grant auditing,
concurrent replay, wrong origin, expired and cross-session challenges, user
verification, stale counters, refresh rotation, role invalidation and factor
replacement. The final owner-grant change passed a fresh seven-migration run
and all six affected restricted-runtime and MFA cases. TypeScript, lint,
five targeted production Webpack browser cases and both production runtime
smokes passed. Browser MFA used a synthetic credential response. Signed
WebAuthn assertions and attestations were independently verified in disposable
database integration. All disposable containers, sockets, work areas and
listeners were cleaned up. No existing database was used.

The evidence includes `/tmp/hotlap-213c-final-*.json`,
`/tmp/hotlap-213c-{deps,mfa,closure}-db-evidence.json` and the retained browser
runner reports. Phase 5 implementation is eligible for conditional acceptance.
Launch still requires physical passkey and recovery drills, deployed independent
audit export and retention, image and OS scanning, verified mail and trusted
proxy configuration, credential-abuse monitoring and the previously deferred
manual accessibility and device checks.

## Phase 6A catalogue and inventory

`/admin` calls the existing operator API. ADMIN and STAFF can read the
catalogue and adjust stock. Only ADMIN can create or edit products and
categories or publish and archive products. All requests require an active
session and MFA verified within fifteen minutes. Mutations lock and recheck
the operator and session in the same database transaction as the write.
Catalogue edits use the last observed revision. Manual adjustments also
match the observed quantity so checkout deductions invalidate a stale count.
Each adjustment records the actor, quantity before and after, reason and
correlation ID. The stock change, adjustment and successful administrative
audit event commit together. Reasons should describe the inventory operation
without including personal information or secrets.

Run `20261206143000_admin_catalogue_inventory` as the migration owner and
apply the updated runtime grants before enabling the console. Check for
negative stock before applying the migration. PostgreSQL validates the new
constraint against existing rows and rejects the migration if any violate it.
Schedule the validation for a maintenance window if the products table is
large. The application runtime can read and append adjustments. The audit
export identity has read access to the ledger and should retain it alongside
administrative audit events. The runtime remains trusted with the granted
catalogue writes and shares the stock column with checkout.

New products start as drafts with zero stock. Archive products to withdraw
them while keeping the product IDs and purchase snapshots used by orders.
Move or archive active products before disabling a category. The image
editor references published local files under `/products/` and `/images/`.

## Phase 6B order operations

ADMIN and STAFF with recent MFA can read operator orders, manage fulfilment and
record return receipt and inspection. ADMIN is required to cancel orders,
review customer requests and resolve returns. A current operator and session
are rechecked under lock before mutation. Customers can create requests and
view tracking only for their own order. Customer responses omit operator notes
and COD collection references. Audit events use identifiers and action outcomes
without copying addresses, carrier references, reasons or collection data.

The runtime updates operational order columns and appends stock restoration
records. Existing purchase amounts and order snapshots are read-only after
checkout. Shipment and return grants permit inserts and scoped updates. The
export identity can read the append-only restoration ledger and administrative
audit entries, which share a correlation ID. The shared runtime remains trusted
with its operational writes.

## Phase 6C Cashfree configuration

Deploy additive migration `20261210150000_cashfree_payments` as the
migration owner, regenerate the Prisma client and reapply
`prisma/ops/runtime-grants.sql` before deploying the API. Payment amount and
attempt records are protected from runtime updates. The runtime can append
financial records and update scoped status and retry fields. Audit export can
read financial references, amounts and state, with refund reasons and COD
transfer references restricted to the operator application.

Set `WEB_ORIGIN` to the exact HTTPS storefront origin and
`PAYMENT_WEBHOOK_ORIGIN` to the public HTTPS API origin. Store
`CASHFREE_CLIENT_ID` and `CASHFREE_CLIENT_SECRET` in the API secret store and set
`CASHFREE_MODE=sandbox` for an authorized sandbox rehearsal. Leave
`ONLINE_PAYMENTS_ENABLED=false` until ready to accept checkout. Keep sandbox
and production data and credentials isolated. Cashfree requires the storefront
domain to be allowlisted for hosted checkout. Configure signed payment status
and refund notifications for `/api/v1/webhooks/cashfree`. Use Cashfree PG API
version `2026-01-01` and the webhook versions offered for each event group.
Preserve the raw request bytes at ingress. Validate redirect recovery,
Cashfree callbacks, retry behaviour and any production script policy against
these domains in the authorized sandbox. See [hosted checkout](https://www.cashfree.com/docs/payments/online/web/redirect),
[payment events](https://www.cashfree.com/docs/api-reference/payments/latest/payments/webhooks),
[refund events](https://www.cashfree.com/docs/api-reference/payments/latest/refunds/webhooks)
and [signature verification](https://www.cashfree.com/docs/payments/online/webhooks/signature-verification).

The webhook authenticates the signed timestamp and raw body, then durably
deduplicates receipts by a digest of their signed payload. The timestamp
remains valid for authenticated delayed retries. Financial transitions require
a separate Cashfree API read. Logs exclude provider response bodies, signing
material and session IDs. Monitor delayed inbox processing, overdue
reservations, stuck refunds and the operator review queue using restricted
financial data. Export transactional audits independently. Customer payment
recovery requires order ownership. Refund authorization and manual
reconciliation require an active ADMIN session with recent MFA. Operator
payment reads are available to ADMIN and STAFF under the existing MFA policy.

## Phase 6D worker and delivery

Apply additive migration `20261211150000_background_jobs` as the migration
owner, regenerate Prisma Client, and apply `prisma/ops/runtime-grants.sql`
then `prisma/ops/worker-grants.sql` with a distinct, non-owner worker login.
Configure `WORKER_DATABASE_URL` for the same primary database. Keep separate
application, worker, migration and audit-export identities. Production
requires the worker connection whenever email or Cashfree is configured.
The worker has no administrator, catalogue editing or financial deletion
grants. Its cleanup routine can remove eligible expired authentication rows.
The application can enqueue jobs, read redacted failures, and invoke the
bounded retry routine.

Set `EMAIL_RELAY_URL` and `EMAIL_RELAY_TOKEN` for the general HTTPS provider.
Its JSON contract is `{ recipient, subject, text, kind }`. Retain the
legacy relay configuration for account-link-only delivery. The API and worker
share a generated 32-byte base64url `EMAIL_OUTBOX_KEY` distinct from provider
and authentication secrets. Email and account details never appear in job
views or worker logs. The general relay must have a verified sender, correct
domain authentication and an independently monitored delivery and bounce
pipeline. Both relay contracts must persistently deduplicate and return
success for repeated `Idempotency-Key` values. Verify that behaviour through
the full retry window before production. Local job fencing provides
at-least-once submission; the relay prevents duplicate accepted deliveries
after a response or worker is lost. Messages link to the current order and
may arrive in a different sequence from the underlying changes.

Workers claim with PostgreSQL `SKIP LOCKED` and a 60-second lease. They finish
the active task during shutdown and stop acquiring new work. Automatic
retry starts at five seconds with exponential backoff and caps attempts at
six. Recent-MFA STAFF and ADMIN can see redacted failures. Only ADMIN can
requeue a failed, unexpired job, with at most three manual requeues. The
retry and audit commit together. Expired authentication job ciphertext is
erased. Pending order notifications expire after 30 days. Successful jobs
retain metadata for deduplication. The worker independently removes expired
reset rows, rate budgets, operator challenges and grants. Expired or revoked
sessions are retained for seven days and unused unverified signups for 14
days. Audits, purchases and payment/refund evidence have separate retention.

For disposable verification use the private socket and identity checks in
[order integrity](order-integrity.md), adding synthetic worker role
`hotlap_222_worker` alongside the runtime and export roles. Run
`background-jobs.integration.ts` and the affected payment and recovery
cases with the guarded database variables. Use synthetic transports for
both providers.
