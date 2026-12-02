# UI.7 storefront acceptance

This is a working acceptance matrix assembled from the implemented routes and
the checked-in tests. The historical Phase 4C.3 requirements were unavailable
in the local roadmap and Git history.

| Surface | Functional evidence | Responsive, keyboard and accessibility scenarios | Production laboratory route |
| --- | --- | --- | --- |
| Homepage | Original homepage link and gesture cases | 320–1440 px across profiles, skip navigation, text enlargement and axe | / |
| Catalogue and search | Default and pagination profiles cover filters, URL, focus continuity and navigation | Original keyboard search overlay, mobile pagination and 1920 px scan | /products |
| Product detail | Product-detail profile covers media, quantity, availability, loading, errors and mocked addition | 320–1440 px across profiles, both lightbox openers and keyboard return | Synthetic detail |
| Cart drawer and cart page | Cart profile covers hydration, clear, mutations, stock, overlap and checkout handoff | Drawer focus and dismissal, six widths, empty cart scan | /cart |
| Login and registration | Validation and password visibility, with synthetic session-expiration and authentication handoff coverage | Narrow viewport labels, error descriptions, focus and axe | — |
| Forgot password | Form or recovery information as currently implemented | 320 px and axe, no reset delivery | — |
| Checkout | Signed-out gate and authenticated read-only summary | Narrow address form and axe, no order submission or address writes | /checkout |
| Account overview, addresses and profile | Redirect checks and synthetic authenticated read-only presentation | 390 px and axe, no mutations | — |
| Order history and detail | Redirect checks and exact synthetic authenticated reads | 390 px and axe, no order actions | — |
| Account preferences | Implemented settings page | Source inventory, interactive settings pending | — |
| Wishlist | Guest presentation and existing overlay entry controls | 390 px and axe, writes outside this run | — |
| Events list and detail | Synthetic public fixture | 768/1024 px and axe | — |
| About, contact, shipping, returns, privacy, terms | Implemented informational pages | Representative narrow and landscape coverage and axe | — |
| Not found, loading and errors | Accepted fixture profiles cover known errors and loading | Narrow missing-product screen and axe | — |

## Execution boundaries

```sh
pnpm exec playwright test --config tests/e2e/catalogue/playwright.original-isolated.config.ts --workers=1
pnpm exec playwright test --config tests/e2e/catalogue/playwright.ui-acceptance.config.ts --workers=1
pnpm --filter @hotlap/api exec tsx --test ../../tests/e2e/fixtures/ui-acceptance.contract.ts
```

The original isolated configuration selects the same five original files. The
65 query cases, Chromium smoke and overflow-detector contract are self-contained.
The 13 navigation cases and six homepage gesture cases receive a signed-out
session and synthetic loopback reads. The original root configuration still
starts and probes development services and should not be used for this review.

The production profile stages source without environment files. Its runner
executes the installed Next CLI with `next build <staged-web> --webpack`,
then `next start` on port 3100. It substitutes the standard Google-font
stylesheet fetch with a generated mapping to hash-checked local WOFF2 files.
It directs prerender and SSR reads to the owned fixture on 4100, verifies
emitted font hashes, and retains build logs, fixture requests, browser
attachments and teardown evidence. This is an isolated production-mode
build with substituted data and font transport. It cannot certify the exact
deployment build.

The production samples use unthrottled Chromium at 1440 × 900 and record
one fresh context plus two repeated navigations per route. Playwright routing
disables the browser HTTP cache, so repetition tests warmed server paths.
LCP and CLS cover the sampled navigation window. Long tasks help characterize
local main-thread responsiveness. These measurements do not provide field
Core Web Vitals or INP.

Automated axe findings supplement keyboard and layout checks. Manual
assistive technology, browser-level zoom, operating-system text settings,
complex focus order, real touch devices and dynamic contrast still require
review. This is an assessment against WCAG 2.2 AA, with no compliance claim.

## Phase 4C.3 scope recovered in Step 204

Commit `0c577de` establishes checkout transaction hardening across cart,
checkout, coupon evaluation and order creation. The tracked roadmap is empty,
including at its introduction. Git and the available project docs do not
establish the full historical milestone or any payment-provider commitment.

Authenticated routes validate requests and scope address and order access to
the user. Orders use server-calculated prices and guarded inventory decrements.
Cart checkout revalidates coupons, guards redemption, creates the order and
clears the cart in a serializable transaction. Serialization conflicts return
a review-and-retry response. Direct purchase creates the order and decrements
stock in one transaction. The storefront submits cash on delivery and orders
start with pending payment.

The client blocks invalid input and duplicate submissions while pending.
Durable replay protection is absent, direct purchase has no equivalent
conflict mapping, and checkout does not refresh the cart for
`CHECKOUT_RETRY_REQUIRED`. The API accepts non-COD methods without provider
confirmation in the inspected path. Existing isolated tests cover handoff,
stock and coupon UI, invalid checkout and blocked order POSTs. No transaction
integration suite was found in the inspected repository.

Proposed minimum after scope confirmation and approval to resume. Add a
user-scoped idempotency key and replay contract for both paths, reconcile cart
conflicts in checkout, and align the payment-method boundary with the approved
scope. Verify authorization, atomic rollback, inventory and coupon contention,
concurrent duplicates and lost-response retries against a disposable synthetic
database. Exercise success and recovery with mocked browser responses. Keep
provider integration out of this package unless separately confirmed.
Phase 4C.3 remains paused.

## Observed results

The final production-mode profile passed 34 of 34 cases. It built 21 static
pages and verified all 16 emitted font hashes. Checkout and both detail route
types remained dynamic. The runner recorded 65 canceled speculative Flight
reads. Each was an exact permitted main-frame GET with HTTP 200 Flight headers
before Chromium reported `net::ERR_ABORTED`. There were zero unexplained
browser errors in this profile.

The 320 px homepage now passes both ordinary layout and a combined 200% root
text enlargement check with reduced motion emulated. The change lets header
actions and the hero label wrap while preserving their accessible controls.
The scan found no critical violations across 23 sampled states. Event detail
and checkout still each report two serious rule violations for description-list
structure. Automated scans also called for manual contrast review across the
sampled states and manual ARIA review on one state. The earlier targeted fixes
addressed skip navigation, the catalogue H1, field error descriptions, rating
semantics, event card markup, detail FAQ contrast and carousel target sizing.

| Lab route | Initial LCP ms | Final LCP ms | Final CLS | Final response start ms | Requests | Image bytes | JS bytes | Long tasks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Homepage | 2116 | 340 | 0 | 38.2 | 47 | 40365 | 217145 | 1 |
| Catalogue | — | 374 | 0 | 80.5 | 50 | 13533 | 221904 | 0 |
| Product detail | 1400 | 464 | 0 | 62.2 | 54 | 24511 | 243114 | 1 |
| Cart | 940 | 536 | 0.001 | 18.2 | 52 | 6114 | 220901 | 0 |
| Checkout | 932 | 632 | 0 | 19.7 | 56 | 1214 | 259132 | 0 |

The table compares medians of observed lab samples. The initial catalogue
probe stopped at the missing H1. One final catalogue sample delivered no LCP
entry, leaving two observations for that median. Host load varied, so these
differences do not establish an optimization effect. The lab review introduced
no performance-specific code change.

Full browser sign-in, coupon mutation, checkout validation on submission,
account preferences interactions, manual AT and browser zoom remain outside
the verified scenarios. The accepted cart contracts cover the guest-to-account
merge transport. The original suite retains its exact assertions and the
root config is unchanged. An exact development-only Next version response is
substituted locally so joining the dev overlay cannot reach the npm registry.

## Step 203 file inventory

- Modified `apps/web/app/events/[slug]/page.tsx`
- Modified `apps/web/app/layout.tsx`
- Modified `apps/web/app/page.tsx`
- Modified `apps/web/app/products/page.tsx`
- Modified `apps/web/components/auth/LoginForm.tsx`
- Modified `apps/web/components/auth/RegisterForm.tsx`
- Modified `apps/web/components/checkout/CheckoutOrderSummary.tsx`
- Modified `apps/web/components/events/EventCard.tsx`
- Modified `apps/web/components/home/BeginnerGuideCarousel.tsx`
- Modified `apps/web/components/home/HeroContent.tsx`
- Modified `apps/web/components/layout/Footer.tsx`
- Modified `apps/web/components/layout/Navbar.tsx`
- Modified `apps/web/components/products/ProductFaq.tsx`
- Modified `apps/web/components/products/ProductRating.tsx`
- Modified `apps/web/components/shared/CTAButtons.tsx`
- Modified `apps/web/components/ui/SectionHeading.tsx`
- Modified `tests/e2e/README.md`
- Modified `tests/e2e/catalogue/catalogue-test.ts`
- Modified `tests/e2e/catalogue/global-setup.ts`
- Modified `tests/e2e/fixtures/catalogue-api.ts`
- Modified `tests/e2e/fixtures/detail-cart-mock.ts`
- Modified `tests/e2e/helpers/catalogue-process-guard.cjs`
- Modified `tests/e2e/helpers/catalogue-runner.ts`
- Modified `tests/e2e/helpers/signed-out-test.ts`
- New `docs/ui-7-acceptance.md`
- New `tests/e2e/catalogue/playwright.original-isolated.config.ts`
- New `tests/e2e/catalogue/playwright.ui-acceptance.config.ts`
- New `tests/e2e/catalogue/ui-acceptance.acceptance.ts`
- New `tests/e2e/fixtures/acceptance-account.ts`
- New `tests/e2e/fixtures/production-prefetch.ts`
- New `tests/e2e/fixtures/ui-acceptance.contract.ts`

## Step 203B scope and verification

Event detail and checkout pair each `dt` and `dd` inside a single grouping
element. The production accessibility scan fails on either `definition-list`
or `dlitem`. The Step 203 lab table above remains the historical baseline.

| Surface | Added automated evidence |
| --- | --- |
| Event detail and checkout | Production DOM scans assert both description-list rules are clear |
| Login and cart | Exact synthetic login and merge payloads, rejected credentials, pending submission, cart continuity and redirect |
| Cart and checkout | Invalid and expired coupon rejection, confirmed totals, pending controls, drawer and checkout propagation, removal |
| Checkout | Invalid contact and address fields, associated feedback, retained valid input and zero order POST requests |
| Account settings | Narrow reflow, keyboard focus order and navigation to the existing profile with synthetic account data |

The account settings route is a hub linking Profile, Addresses and Orders. It
has no standalone preference inputs, save operation or preferences payload.

Sign-in and coupon writes require explicit per-test opt-in in the production
acceptance profile, exact loopback origin, endpoint, method, validated synthetic
payload and the expected credential state. They are fulfilled by Playwright.
The fixture server remains read-only. Order creation is never authorized.
The cart profile supplies prior evidence for empty-cart and unavailable-item
checkout protection and session-expiration handoff.

The Flight candidate must be a scoped, allowed request tracked by Playwright
request identity, with exact main-frame fetch, RSC and speculative headers,
HTTP 200 Flight response and `net::ERR_ABORTED`. Credentials, malformed URLs,
ambiguous or empty Flight query evidence, document navigation and unrelated
failures cannot qualify. Retained Step 203 entries recorded only path, status
and failure, so confirmation of the other predicates relies on the original
selection code. New reports retain the additional sanitized fields.

## Manual acceptance checklist

Use the isolated synthetic environment and record Pass, Fail or Pending for
each row, together with browser and OS versions, viewport or zoom, and the
actual focus, announcement or clipping observed. See Step 203E for the
reported catalogue keyboard and zoom evidence and deferred launch checks.

| Check and route | Procedure | Pass criterion |
| --- | --- | --- |
| Windows 11 Narrator, `/login` and `/register` | In a native Windows browser, start Narrator with Win+Ctrl+Enter. Tab through both forms, toggle password visibility and submit empty forms. | Labels, password toggle state and field-specific errors are announced in a logical sequence. |
| Narrator, populated `/products` | Navigate through the category buttons, select a category, then open the native sort control and change the option. | Narrator announces the Product categories group, pressed state, Sort by name and current option. |
| Keyboard, `/`, `/products` and populated `/cart` | Activate the skip link. Check search and catalogue focus order. Open the header cart drawer, cycle Tab and Shift+Tab, then press Escape. | Focus reaches main content, remains visible and follows the interaction. The drawer contains focus and returns it to the opener. |
| Checkout announcements, authenticated `/checkout` with a synthetic cart and no saved address | Enter a valid first name, leave last name empty and enter invalid phone and PIN values. Submit twice using the keyboard with Narrator active. | Errors identify each field when it receives focus. Record whether each submission announces the errors, where focus goes and whether valid input remains. The safety attachment must show zero order POST attempts. |
| Browser zoom, `/`, `/products`, `/cart` and `/checkout` | Use the browser zoom menu at 200%. Also check a narrow viewport near 320 CSS px, and reach each primary action using the keyboard. | Text, errors and actions remain legible and reachable without unintended horizontal document scrolling or obscured focus. |
| Dynamic contrast, `/login`, `/products`, `/cart` and `/checkout` | Check rendered errors, hover states, keyboard focus indicators and backgrounds that change with viewport or interaction. | Record the lowest actual foreground/background ratio and applicable AA threshold for each sample. |
| Real-device touch, populated `/cart` and `/checkout` | Rotate, open and dismiss the drawer, use quantity controls and scroll through checkout with the virtual keyboard open. | Targets are operable, summaries readable and fixed controls leave focused inputs and actions accessible. |

Use synthetic identities and invalid checkout details throughout. Record
failures with synthetic-only screenshots or accessibility observations.
Account preferences interactions remain pending from the original matrix.

### Isolated manual browser workflow

Use an installed headed Chromium in Linux/WSL with the existing Playwright
fixture context. Run one session at a time from the repository root.

```sh
pnpm exec playwright test --config tests/e2e/catalogue/playwright.ui-acceptance.config.ts --debug --grep 'keyboard can skip|catalogue reflows|login and registration errors|invalid checkout'
pnpm exec playwright test --config tests/e2e/catalogue/playwright.cart.config.ts --debug --grep 'drawer traps'
```

Step through Playwright Inspector until the needed route or drawer is visible,
then interact while paused. A manual interaction can change fixture state and
invalidate later scripted assertions. End a session with one Ctrl+C in the
launching terminal, wait for teardown, then check listeners with `ss -ltn`.
Ports 3100 and 4100 must be free before starting the next session. Inspect the
run's retained report and process identities if teardown is interrupted.

Windows Narrator needs a native Windows browser in the guarded fixture
context. A phone or tablet needs the same request interception on that device.
The Linux/WSL launcher and its Playwright-scoped mocks do not supply either
session. A browser opened independently at the loopback URL bypasses these
mocks. Keep the fixture loopback-only and leave those rows pending.

## Step 203B commit preparation

Keep the two semantic fixes with the existing application accessibility and
reflow changes. Keep mock authorization, the production acceptance cases and
deterministic contracts with the E2E infrastructure changes. Commit this record
and the E2E README together with the final verified evidence.

### Regression impact

- Production UI acceptance exercises the two semantic fixes and the new
  browser interactions. Its scope includes the stricter Flight classifier.
- Cart and product detail share the synthetic cart infrastructure and require
  regression verification. Cart also renders the corrected checkout summary.
- Original, default catalogue and pagination retain their passing reports.
  They do not use the interactive mock or production-only Flight branch and
  do not exercise either changed application surface. The canonical redirect
  classifier is unchanged.
- The fixture HTTP server is unchanged in Step 203B. The affected contract
  run covers the three new tests, Flight negatives and the existing cart,
  product-detail and canonical redirect contracts.
- The fresh production full run passed 38/38 with no retries or skips,
  generated 21 static pages, and verified 16 emitted local font hashes.
  All 24 axe scans reported zero violations. Color contrast still needs
  manual review on 24 states and ARIA review on the catalogue scan. The
  retained ARIA result identifies the rule and page. Source review identified
  a named generic category wrapper as a candidate to inspect manually.
  The report recorded 96 recognized Flight cancellations and zero unresolved
  errors. The later targeted check covers the expanded drawer assertion and
  the final guest-cart merge fixture state.
- The fresh lab medians were 292 ms for home, 388 ms for catalogue, 744 ms
  for detail, 504 ms for cart and 948 ms for checkout. CLS was zero except
  0.001 on cart. The lab comparison supports no causal performance claim.

### Step 203B source fingerprints

The following SHA-256 values cover the seven code paths changed since the
Step 203A checkpoint. The other 22 code paths match the prior manifest.

```text
bde7e3e65b52a6f451f4cf9c69696d82da2d481992f2663961f118da280e1fd4  apps/web/app/events/[slug]/page.tsx
a437be78a1ff9e4353a5227d6d12ed5ae6beab686b9c850285e66d08aa04fa9a  apps/web/components/checkout/CheckoutOrderSummary.tsx
a2fa039f9444104d997dba324044c695020539b76c969134721d7491c9eb673d  tests/e2e/catalogue/catalogue-test.ts
70e802e21836f5b0f336d4a9cc0b1ac50de2c87f8c412afe2b0877dec95ac9c9  tests/e2e/catalogue/ui-acceptance.acceptance.ts
203f22fc511eaa98bb9ea921baa959218b58224a055cac6b538d44836adedc9a  tests/e2e/fixtures/detail-cart-mock.ts
e0f38d9a3222c830c8547624bd49c6d068a6454a409bf0fafead36622f82c797  tests/e2e/fixtures/production-prefetch.ts
26a0e8e8d3b20b54346abfbf1f00b02f8064a800de06a6c9de23c23f9c0c8119  tests/e2e/fixtures/ui-acceptance.contract.ts
```

### Final verification record

Automated acceptance completed. Manual checklist status is pending.

| Evidence | Result |
| --- | --- |
| Isolated original, default and pagination | Retained 86/86, 26/26 and 8/8 |
| Cart and product detail | Fresh 18/18 each |
| Production UI acceptance | Fresh 38/38, with the final sign-in and coupon assertions reverified 2/2 |
| Deterministic contracts | Fresh 71/71 and retained 84/84 fixture HTTP contracts |
| Distinct total | 194 Playwright cases and 155 Node contracts, 349 definitions |
| Static checks | Application and E2E TypeScript, affected application and full E2E ESLint, discovery and Git whitespace passed |

The first interaction pass caught an incorrect synthetic-price expectation
and a prefilled last name. The corrected tests assert the fixture’s ₹600
subtotal, a ₹100 discount and an explicitly empty required field. The final
targeted run verified the expanded drawer checks and cart merge.

The final production stages are `catalogue-c1EDrt` and
`catalogue-NbCu37`. Both builds exited successfully with 21 static pages and
16 verified fonts. Cart `catalogue-LAmGHy` and product detail
`catalogue-fSZ6pW` also passed cleanup audits. All four final runs recorded
zero prohibited requests, unresolved browser errors and forwarded mock
writes. Final ports 3100 and 4100 were free. The development Next.js and
Fastify identities matched before and after. PostgreSQL listener state was
visible, with process identity unavailable.

## Step 203C verification

The starting point was HEAD `142e389` with 31 unstaged or untracked paths.
All 29 code fingerprints matched the Step 203B hashes and the retained
Step 203A manifest for the other paths. The prior 349 passing test definitions
remain the baseline. This step scoped execution to the 24 flagged scans and
the routes requiring follow-up.

### Catalogue semantics

Axe identified `aria-prohibited-attr` on the category strip's generic
`div`. Before the fix, the Chromium accessibility snapshot exposed the
buttons and their pressed state without a named parent. With `role="group"`,
Chromium exposes **Product categories** containing **All Items** (pressed)
and both synthetic categories. The native select exposes the combobox name
**Sort by** through its associated label and **Featured** as the selected
option. The catalogue axe rescan cleared the ARIA finding. The acceptance
case now checks the group, pressed button and selected sort value. Narrator
speech and opening the native option picker remain in the manual checklist.

### Contrast method and thresholds

The existing isolated Chromium axe tooling supplied rendered selectors and
flag reasons. Across 24 states, it flagged 458 text nodes for review
because of gradients, overlaps, short text or partial occlusion. Paired
Chromium screenshots with flagged text visible and transparent identified
background pixels under glyphs. The audit compared computed foregrounds
with those pixels using WCAG relative luminance, including foreground
alpha. This yielded 526 measurable text spans. The remaining product
category span uses RGB 148/153/158 on its opaque `#101316` panel, yielding
6.49:1 by color calculation and by resampling after scrolling it into view.

WCAG 2.2 AA requires 4.5:1 for normal text, 3:1 for large text (at least
24 CSS px regular or about 18.67 CSS px bold), and 3:1 against adjacent
colors for required control/state indicators and meaningful graphics where
applicable. The text audit covers the sampled static states. Dynamic
focus, hover and error presentation remain in the manual checklist.
[W3C text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
[W3C non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

### Contrast results

| Flagged text | Before | After | AA minimum |
| --- | ---: | ---: | ---: |
| Login, Welcome back | 4.190:1 | 6.920:1 | 4.5:1 |
| Registration, Join HotLap | 4.195:1 | 6.928:1 | 4.5:1 |
| Password recovery, Account recovery | 4.173:1 | 6.891:1 | 4.5:1 |
| Missing product, Error 404 | 4.190:1 | 6.920:1 | 4.5:1 |

The correction changes the AuthShell and 404 labels from red-600 to
red-400. Other static samples reached at least 4.864:1 for normal text
and 3.428:1 for large text. No sampled text remained below its applicable
threshold after the correction.

The baseline and post-ARIA diagnostic runs each passed 24/24 with zero axe
violations. The contrast correction and product category follow-up passed
5/5. Each isolated production build generated 21 static pages, verified 16
font hashes and released ports 3100 and 4100 with no cleanup errors.
The browser guards recorded no unresolved errors or prohibited requests.
Reports with per-node and per-span details are in the ignored
`.hotlap-e2e-runtime/step-203c-evidence/` directory. Its temporary
diagnostic spec and config are retained with the reports.

### Commit boundaries

Keep the Step 203C category semantics and its regression assertion together.
Keep the shared auth and 404 eyebrow contrast correction together. Keep the
acceptance record and README together. The Step 203B boundaries above still
apply to its existing work. Phase 4C.3 remains paused.

## Step 203E final acceptance

The operator reported that catalogue keyboard activation, visible focus and
focus retention passed. The operator also reported that Chrome's header
adapted at 200% browser zoom. Product-card clipping at that zoom was
inconclusive.

The latest retained isolated sessions and the Step 203C correction run
confirmed that ports 3100 and 4100 were released, owned processes exited,
and source inputs were preserved. Both ports were free before the
Step 203E check. The retained cart drawer focus trap and return, invalid
checkout validation and zero order POSTs, catalogue accessibility
relationships and corrected static contrast remain the supporting evidence.

### Targeted catalogue reflow

The isolated Chromium check used six synthetic cards and stepped through
1440 × 900, 720 × 450 and 320 × 450 CSS-pixel viewports. The narrower widths
approximate reduced layout space. Separately, the check enlarged the
root font from 16 to 32 CSS px at 720 and 320 px. Browser zoom and
visual viewport scale stayed at 100% throughout the automated check.

At normal root text size, the six purchase actions started below the
viewport fold and became visible by scrolling. Bounding rectangles and
text ranges stayed within the cards. At 320 CSS px with doubled root text,
the stock badge extended 66 CSS px beyond the card edge and a long
title word extended 2 CSS px. The shared ProductCard now wraps the
price/stock row and allows the title to wrap within the card.

The one corrective cycle cleared the card boundary findings across all
five settings. Search, sort, cart, the tested product link and the enabled
purchase action accepted focus and could be reached by scrolling below
the sticky header. The follow-up assertion failed because the final
category button did not meet the full focus and hit-area check at 320 CSS
px with doubled root text. The sort control also extended the document
by 3 CSS px at 720 CSS px with doubled root text, although it remained
reachable. Neither finding occurred at normal root text size. Resolve or
reproduce both residuals in the guarded browser before launch sign-off.
The intentional description excerpt was clamped at 320 CSS px with
doubled text. Full product information is linked from the card.

The first diagnostic attempt stopped at its card selector and completed
cleanup. The selector retry collected the baseline and the single
corrective run collected the follow-up. Application TypeScript, targeted
ESLint and Git whitespace checks passed. The isolated runner released
3100 and 4100 with no owned processes remaining or cleanup errors.
Measurement artifacts are in the ignored
`.hotlap-e2e-runtime/step-203e-evidence/` directory.

### Deferred pre-launch checks

- Run Windows 11 Narrator in a guarded native browser. Cover form errors and
  password state, category and sort announcements, and checkout error
  announcements on repeated submission.
- Run real-device touch on cart and checkout. Cover rotation, drawer,
  quantity controls and the virtual keyboard.
- Complete actual browser zoom at 200%, including catalogue card content and
  controls and the remaining checklist routes. Record browser, OS, effective
  viewport width and the observed clipping or focus behavior.
- Complete the remaining human keyboard and dynamic contrast checks, and
  review account preferences interactions from the original matrix.

Keep the fixtures loopback-only. These checks remain deferred requirements
for launch sign-off. Phase 4C.3 stays paused.

### Closure and commit boundaries

Record UI.7 as conditionally accepted for the verified scope. Keep final
launch acceptance open for the pre-launch checks and both enlarged-text
residuals. Group the ProductCard fix as one application change, retain the
Step 203C boundaries for earlier work, and keep this acceptance record with
the documentation. The temporary browser diagnostic is retained evidence.

## Step 203F conditional acceptance

The starting point was HEAD `142e389` with 35 modified or untracked paths.
Category buttons now wrap within the filter group, with long labels able to
wrap and button height able to grow. The sort wrapper and select can shrink
within the catalogue toolbar while retaining the preferred desktop width.
The Step 203E ProductCard correction is included in the targeted verification.

### Targeted verification

The isolated Webpack production build exited successfully, generated 21
static pages and verified 16 local font hashes. The production catalogue
acceptance case passed its reflow and accessibility assertions with zero axe
violations. The six-card diagnostic initially stopped at its fixture-count
assertion because that production profile rendered five cards. It was
then run under its original isolated catalogue profile. Application
TypeScript, affected ESLint and Git whitespace checks passed.

The six-card check passed at all five settings. The 720 CSS px viewport
with 32 px root text measured exactly 720 px document width. At 320 CSS px
with 32 px root text, all category buttons accepted focus and passed a
center-point hit test after scrolling. Two tall buttons needed extra
scrolling to clear the sticky header. The diagnostic aligns their centers
in the visible area and checks horizontal bounds, focus and the hit target.
The six cards had no title, price, stock or purchase-action clipping in the
sampled settings. Reduced viewport and doubled root text were simulated
with browser zoom at 100%.

All runners released ports 3100 and 4100 and reported no owned processes,
unverified process identities or cleanup errors. The temporary diagnostic
and measurements are retained in the ignored
`.hotlap-e2e-runtime/step-203f-evidence/` directory.

UI.7 is conditionally accepted for this verified scope. Keep the Step 203F
category and sort reflow changes together, the Step 203E ProductCard fix
separate, and the acceptance record and fingerprints with documentation.
Earlier commit boundaries still apply.

### Deferred pre-launch requirements

Complete actual Chrome zoom at 200% on the catalogue and the other checklist
routes. Complete Windows 11 Narrator, including category and sort states and
checkout error announcements, real-device touch, and the remaining human
keyboard, dynamic contrast and account preferences checks from Step 203E.
Use guarded synthetic sessions and record the actual browser, device and
assistive technology observations. Phase 4C.3 remains paused.

### Source fingerprints

These SHA-256 values supersede earlier entries for these paths and supplement
the previous manifests. The other source fingerprints are unchanged.

```text
a20728cbbde1ad0b5e4c95da497116635e2df0edf1e79849043a12d63ea80688  apps/web/app/not-found.tsx
82ff3cf32df4e64ca5ca1245ae3799bd245ef52578204da08de63c60d45170b0  apps/web/components/auth/AuthShell.tsx
76bbc3e79435e9e630c7d0d73dd84ed396d4f9fe4190e3fde0fc906933a62f6e  apps/web/components/products/ProductCard.tsx
5cfc618d0bb8bf0a0b5bdbe97ec36ebc8fc5a97fdb41df851a51573dd49aac22  apps/web/components/products/ProductCatalog.tsx
1d9345726eb2e38f9268a0a6e5a417c75f6dee3fc212e7ef24c28d6dfc31df1f  apps/web/components/products/ProductCategoryFilter.tsx
e3229bc47de1c0349f99c1bf5fe9ca27b4c2a1dd786eb0b1e0c98a33e6e75cce  apps/web/components/products/ProductSort.tsx
66624cd78e507bac88fd7ce6f371d93d9ebce25038cfbd8a4d8b92c75f968398  tests/e2e/catalogue/ui-acceptance.acceptance.ts
```

## Step 204 closure

UI.7 is closed conditionally for the verified scope. All 37 tracked or new
paths were reconciled to the application, isolated testing and documentation
commits. All 35 source fingerprints matched the retained manifests. Review
reused the 349 passing definitions and subsequent targeted reports, including
the five Step 203F reflow settings and isolated teardown. No regressions were
rerun. The Step 203F pre-launch requirements remain open, including actual
200% zoom, Windows 11 Narrator and checkout announcements, real-device touch
and outstanding human keyboard, dynamic contrast and account preferences
checks.
