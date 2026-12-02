# Phase 4C.3 order transaction integrity

## Request and migration contract

Authenticated `POST /api/v1/orders` requires a UUID `Idempotency-Key` header
and cash on delivery. Generate one key per intended order and reuse it
with the same validated details after an uncertain response. The same key
and normalized payload return HTTP 201 with the original order identity.
A completed key reused with different validated details returns HTTP 409
with `ORDER_IDEMPOTENCY_CONFLICT`. Order details reflect the current view of
the original order, including any later status changes.

A unique user and key pair is claimed before checkout reads mutable cart,
stock or coupon state. The claim, order, inventory writes, coupon redemption
and cart changes commit or roll back together. Both paths use serializable
isolation. A failed competing transaction checks for a committed match before
returning a replay, a payload conflict or `CHECKOUT_RETRY_REQUIRED`. A
rejected transaction leaves no persistent reservation. Separate keys express
separate intents. A prior order placed by a different client or a session
that lost its key is outside the replay guarantee.

The browser retains the request key and a fingerprint in tab-scoped storage,
with an in-memory fallback. It retries only after a user submits again and
refreshes cart state on checkout conflicts. If the cart is empty after a
reload or the original fields are unavailable, check Order History for the
outcome before starting another order. Browser key generation and hashing
require a secure context.

The additive migration `20261202160000_add_order_requests` creates
`order_requests` with a composite primary key and a unique order link.
It leaves existing orders intact and assigns them no replay keys. The API
requires this migration and a regenerated Prisma client. Coordinate adoption
of the required header by API callers before activating the strict endpoint.
Keep claim rows for as long as the corresponding order must be replayable.
The order foreign key restricts hard deletion while a claim exists. Existing
payment enums and historical order reads remain supported.

## Deferred disposable PostgreSQL verification

Only execute this plan in a separately authorized integration run.

1. Generate an unpredictable 24-character lowercase hex run ID. Create an
   owned, mode-0700 root at `/tmp/hotlap-4c3-<run-id>` with a private
   `socket` subdirectory and a fresh cluster in `data`. Use a dedicated
   high port to name its Unix socket, disable TCP with
   `listen_addresses = ''`, and reject host auth. Local trust, if used,
   must be confined to this inaccessible socket directory. Record the
   cluster's PID, start identity and canonical data directory.
2. Use a distinct bootstrap role to create a non-superuser login
   `hotlap_4c3_owner` and database `hotlap_4c3_<run-id>` owned by that
   role. Grant only the extra `pg_read_all_settings` role for the identity
   check and set the database comment to `hotlap-4c3:<run-id>`. Explicitly
   target the private Unix socket, high port, role and database for every
   connection. Verify the database identity and data directory before
   applying repository SQL migrations, in order, with stop-on-error.
   Apply them only to this fresh cluster. Use the tests' synthetic fixtures.
3. Start no HTTP listener. With `DATABASE_URL` and inherited `PG*`
   variables unset, run the guarded suite from the repository root with
   the supplied identity and high port in `order_test_run_id` and
   `order_test_port`:

   ```sh
   NODE_ENV=test HOTLAP_ORDER_TEST_RUN="$order_test_run_id" HOTLAP_ORDER_TEST_PORT="$order_test_port" \
     TSX_DISABLE_CACHE=1 node --import ./services/api/node_modules/tsx/dist/loader.mjs services/api/tests/order-integrity.integration.ts
   ```

   The guard checks directory ownership and mode, the Unix socket,
   database, role, marker, migration table, disabled TCP and data directory
   before importing the application. The suite uses Fastify injection and
   synthetic fixtures. It checks authentication, address and order
   ownership, unsupported payment, rollback, stock and coupon contention,
   concurrent identical requests and lost responses on both checkout paths.
4. Close application and Prisma connections. Stop only the verified
   postmaster using the exact owned data directory and recorded identity.
   Confirm that the socket and process are gone and preserve synthetic
   failure evidence. Remove only the verified run directory after shutdown.
   Any mismatch or unexpected listener stops the run.

No database was provisioned, connected to or migrated during Step 205.

## Step 206 integration evidence

The PostgreSQL 18 run used the locally cached image in a network-disabled
container with no published ports. The cluster used the private Unix socket
under `/tmp/hotlap-4c3-5775a901c80b9b4fe3708236` and the synthetic database
`hotlap_4c3_5775a901c80b9b4fe3708236`. Before migrations, both bootstrap and
application connections verified the canonical data directory, expected
database and role, Unix transport and disabled TCP. The application role
also verified the run marker and non-superuser status. All four repository
migrations applied in order to that database. The integration test guard
rechecked identity and the new table before importing the application.

All eight integration tests passed. Cart and direct-purchase replays returned
the original order after the first response was discarded. The cart replay
succeeded after clearing, with a single stock deduction and coupon redemption.
Concurrent identical requests also shared one order on both paths. Separate
tests passed for account scoping, unsupported payment, changed-payload
rejection, forced rollback, inventory contention and coupon contention.
The container was stopped and removed by verified identity. The Unix
socket and run directory were removed. Existing databases were untouched.

Both storefront purchase modes use the same checkout submit handler and API
helper. The helper sends `Idempotency-Key`, and the API CORS policy allows it.
No other storefront order-creation caller was found. Any external client
still needs the header before cutover. An interrupted response on an empty
cart still directs the customer to Order History. The replay guarantee
depends on retaining the original key, and distinct keys can place distinct
orders.

The targeted production-mode Chromium run `catalogue-hol59N` passed
four cases. A successful synthetic submission displayed the confirmation.
An interrupted response retained the UUID in session storage and an
explicit retry reused it. A conflict refreshed the cart and displayed
the reconciled total with only one order attempt. Invalid checkout issued
zero order requests. The first browser run exposed a missing required
confirmation checkbox in the test setup, which was corrected. No
application defect required a source change in Step 206.

Checkout POST interception is enabled only for the three explicit
production acceptance cases with the synthetic account and exact
loopback endpoint. The guard allowed four intercepted order attempts and
recorded zero forwarded order POSTs or unexpected requests. Both browser
stages released ports 3100 and 4100 and reported no owned processes or
cleanup errors. E2E TypeScript, targeted ESLint, whitespace, and the
focused fixture-authorization contract passed. No existing environment was
migrated or deployed.
