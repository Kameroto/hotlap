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

## Direct checkout quantities

Buy Now starts a separate checkout at one unit. Authenticated
`POST /api/v1/orders/direct-quote` reads available product stock and returns
server-priced totals for both shipping methods. Direct checkout accepts its
own coupon code and leaves the shopping cart and its coupon intact. A quote
does not reserve inventory or redeem a coupon.

The order transaction checks the requested quantity, re-evaluates the coupon,
and compares the quote token before deducting stock or claiming coupon usage.
A stale quote rolls back with the order request. A direct online order holds
the selected quantities and coupon usage through the existing Cashfree
reservation and expiry flow. A retry after an interrupted response reuses the
original quantity, quote token, and idempotency key. A committed replay returns
the existing order even if its reservation used the remaining stock.
Existing one-unit requests without a quote token retain their replay identity.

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

## Phase 6B order operations

Checkout still creates a confirmed COD order and deducts stock in the checkout
transaction. Operators can confirm a legacy pending order, start processing,
pack, record dispatch, optionally mark out for delivery, and record delivery.
Dispatch creates one shipment with a carrier name and tracking reference.
Operators may correct those details in transit or add them to a legacy shipped
order. Customer order details show the reference and current fulfilment status.
Delivery requires a collection reference and a collected amount equal to the
purchase total. The operator verifies the reference against the carrier record
before entering it. Recording delivery and COD collection sets the payment to
paid in the same transaction. Operators enter carrier and collection details manually.

An owner can submit one cancellation request for an unpaid COD order before
dispatch. While awaiting review it pauses fulfilment. An administrator can
reject it to resume fulfilment, approve it to cancel the order, or cancel an
eligible order directly when no request is awaiting review. Cancellation leaves
purchase totals and the original coupon redemption intact. The customer sees
that payment is no longer due. A shipped or paid order cannot be cancelled here.

An owner can submit one return request for a delivered COD order within 14 days
of its recorded delivery. The request can include multiple purchased lines up
to their original quantities. A rejection closes the request. Approval permits
staff to record receipt and inspection. Each line records quantities accepted
and eligible to restock. An administrator resolves the inspection, including
inspections with zero accepted or restockable units. Accepted items on a paid
order are shown as pending refund review. Resolution preserves the original
payment state. Refund execution belongs to Phase 6C.

All actions use the observed order revision under a row lock. A stale client
must reload the order. Cancellation and return resolution restore only eligible
linked product quantities. Archived products retain their stock records. Restoration requires a retained
product link. A unique append-only restoration row
per affected order line prevents repeated restoration. The inventory changes,
restoration rows, order/request state, and successful audit event commit together.

Apply additive migration `20261208150000_order_operations`, update runtime grants
and regenerate Prisma Client before enabling the feature. Historical orders keep
their status, payment state, amounts and purchase snapshots. Legacy shipment, delivery and COD evidence fields retain their recorded values
or stay empty.

## Phase 6C online payment integrity

Cashfree hosted checkout is off by default. The same authenticated checkout
and idempotency contract applies to COD and online purchases. Online checkout
returns an unpaid order for recovery from Order History. Cart checkout consumes
the cart in the reservation transaction. If the hold expires, the customer can
add the purchase lines back from the order page at current prices and stock.

Online checkout computes INR amounts in integer paise. A 30-minute inventory
and coupon hold, pending order, purchase snapshot, request key and audit commit
together. Available stock and coupon usage include outstanding holds. Matching
capture converts the hold into a purchase. Expiry returns stock and frees the
coupon in one transaction. Cashfree order creation uses the order ID and a
persisted idempotency key. Reopening checkout recovers the same session and
allows a new attempt on that Cashfree order. The application saves no session
tokens or card data.

The API compares the stored IDs, currency, amount, expiry and captured payment
against Cashfree. A browser return only starts verification. Verified success
within the window can confirm an order while its reservation is still held.
A capture after the reservation is released keeps the order cancelled and
appears in the operator payment review queue with the verified amount available
to refund. Multiple captured attempts and mismatches pause automated
fulfilment and refund initiation for operator review. Review compares Cashfree
records and supporting settlement evidence. Cashfree’s create-refund endpoint
targets the order, so a capture discrepancy must be resolved through the
Cashfree dashboard and support workflow before release.

Refund authorization locks the order. Pending and successful amounts count
towards the original captured balance. Verified success changes payment
status to partially or fully refunded. A full refund before dispatch lets an
administrator cancel the order and restock it through the existing audited
cancellation action. Returns after delivery use the existing inspection and
restocking workflow. A COD refund records an already verified external
transfer against a delivered order with COD collection evidence. Refund
execution changes payment records. Cancellation and return resolution change
physical inventory.

The API worker claims small batches from PostgreSQL with retry timestamps.
It polls recent intents for 30 days and continues processing outstanding
refunds and signed notifications beyond that window. Administrators can
queue older orders for verification. Cashfree may automatically refund extra
attempts. The refundable balance is tied to the original verified capture.
Verify dashboard and settlement discrepancies before initiating an external
refund. Keep the worker running and Cashfree configured while draining
existing payment work after closing online checkout to new purchases.

For mocked verification, use the disposable database guard above. Apply all
migrations and the runtime and worker grants with synthetic roles
`hotlap_213_runtime`, `hotlap_213_audit_export` and `hotlap_222_worker`.
Run `services/api/tests/cashfree-payments.integration.ts` with the same
Node and TSX invocation as the order integrity suite. It injects a mock
transport into the Cashfree adapter and uses Fastify injection for the API.

## Phase 6D notifications and reconciliation

The order transaction queues a notification for confirmation, dispatch,
delivery, cancellation and return decisions. Recording online capture queues
a combined order and payment confirmation. Expiry or late capture sends its
own update. Refund request and reconciled state notifications are deduplicated
by refund and status. COD delivery includes collection in the existing order
transaction. The notification points to the authenticated order page for
tracking and current details. Email delivery retries never re-run checkout,
fulfilment, capture or refund mutations.

The worker records no new financial intent. A customer resume request saves a
creation marker before making a provider call. The worker can recover an
uncertain creation by looking up the existing Cashfree order ID and retrying
with the same provider key while inventory is still reserved. The expiry
sweep runs independently of Cashfree availability and releases stock/coupon
holds within the local locking rules. A payment verified after release
continues to require late-payment handling. Pending refunds remain allocated
while provider outcomes are uncertain and use the original stable key.
The existing operator payment review and reconcile actions remain available.
