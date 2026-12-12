# Step 232R.12 catalogue refresh

The promotional and category artwork registry is in [promotional-artwork.ts](../apps/web/lib/promotional-artwork.ts). The product identity and media registry is in [themed-catalogue.ts](../services/api/src/products/themed-catalogue.ts). The supplied ten images were encoded to WebP at their source dimensions. Dedicated hero artwork stays separate from product and variant photos. The legacy product files remain available for order history. Older base orders did not store image snapshots, so known refreshed development images are resolved back to their legacy paths for those orders. New cart and direct orders capture the current base or variant image.

The battery placeholder depicts an unbranded hardcase pack in the themed studio. The built-in ImageGen prompt was:

> Create a realistic 4:3 development catalogue photograph of one unbranded rectangular black hardcase RC LiPo battery pack, using the reference for the casing shape and dark ember-lit studio mood. Center the single pack on dark graphite with subtle amber side lighting, soft reflections and ample margins. Show only the battery, with no visible connector or terminals, chargers, loose cables, tools, text, markings, ratings, logos or other accessories. The result is an illustrative placeholder, not a model specification.

## Local operator commands

Set `HOTLAP_CATALOGUE_REFRESH_URL` explicitly to the local PostgreSQL URL for the intended database. Supply its database name in `HOTLAP_LOCAL_CATALOGUE_DB` and your operator identifier in `HOTLAP_CATALOGUE_OPERATOR`. Use a local database owner or maintenance role authorized to lock the relevant tables, update catalogue images, and insert audit entries. The application runtime role has narrower permissions.

For Docker, verify the intended container publishes PostgreSQL on loopback (`127.0.0.1:5432` in this example). Use that loopback endpoint in the refresh URL. Inspect the container independently before running the dry-run and again before applying. The published and internal PostgreSQL ports must match.

```sh
docker port hotlap-postgres 5432/tcp
docker inspect --format '{{range $network, $config := .NetworkSettings.Networks}}{{println $network $config.IPAddress}}{{end}}' hotlap-postgres
export HOTLAP_CATALOGUE_REFRESH_EXPECTED_SERVER_ADDRESS='<IP from the intended Docker network>'
```

Set the variable to the single IP literal reported for the intended Docker network. Use the same verified target for both commands and review the dry-run output before applying. For direct loopback TCP and Unix sockets, unset the variable. For sockets, pass the absolute socket directory as the URL's `host` query parameter.

```sh
pnpm --filter @hotlap/api exec tsx prisma/ops/refresh-themed-catalogue.ts \
  --dry-run --database "$HOTLAP_LOCAL_CATALOGUE_DB"

pnpm --filter @hotlap/api exec tsx prisma/ops/refresh-themed-catalogue.ts \
  --apply --database "$HOTLAP_LOCAL_CATALOGUE_DB" \
  --confirm "$HOTLAP_LOCAL_CATALOGUE_DB" --actor "$HOTLAP_CATALOGUE_OPERATOR"
```

The dry-run uses a read-only transaction. Apply checks the same plan under locks and updates the existing image rows and stock together. It writes inventory adjustments for quantity changes and catalogue audit rows for any changed products. Repeating an identical plan is a no-op. The script refuses catalogue drift, variant-managed products, reserved payment intents, or concurrent writers. Variant-managed products require an explicit per-variant allocation before inventory can be reset. Orders, payment records, and carts are never written by this script.

The original refresh is scoped to the exact four-product development catalogue. Once Step 234 is applied, the original utility refuses the expanded catalogue before making changes.

## Step 234 development expansion

Use the same local target configuration, Docker verification, and operator role described above. Run the dry-run first and review the five RC Cars entries and any skips. Reconfirm the database and, for Docker, the independently inspected server address before applying.

```sh
pnpm --filter @hotlap/api exec tsx prisma/ops/expand-themed-catalogue.ts \
  --dry-run --database "$HOTLAP_LOCAL_CATALOGUE_DB"

pnpm --filter @hotlap/api exec tsx prisma/ops/expand-themed-catalogue.ts \
  --apply --database "$HOTLAP_LOCAL_CATALOGUE_DB" \
  --confirm "$HOTLAP_LOCAL_CATALOGUE_DB" --actor "$HOTLAP_CATALOGUE_OPERATOR"
```

Apply creates the five listings with provisional INR pricing and their primary images. Step 235 installs blue and white development options for the MJX Hyper Go 14304, MJX Hyper Go 16208, WLtoys 144001, and UDI 1601. Each colour starts at five units, inherits the listing price, and uses the parent SKU with a `-BLUE` or `-WHITE` suffix. The four parents start at zero base stock. The FMS FCX24 Power Wagon keeps its single illustrated finish and 10 base units, for 50 new sellable units in total.

The products, variant rows, inventory adjustments, and audit records commit together. Stock-bearing identities have an inventory adjustment paired to their audit record by correlation ID. A subsequent apply skips the complete installation and preserves its stock and operator edits. Conflicting SKUs and partial installations, including a prior base-only expansion, abort the operation.

Built-in ImageGen produced illustrative development artwork for each listing. The product prompts requested centered three-quarter studio views with a charcoal backdrop and amber rim light. The hero prompts requested the same vehicle types on the right of a dusk RC course with orange highlights and room for copy on the left. The subjects were a rally hatchback, off-road truck, open-wheel racing buggy, drift coupe and vintage pickup crawler. Both sets omit logos and text.

The blue and white WebPs are 1448×1086 ImageGen edits of the corresponding studio illustrations. The prompts kept the vehicle shape, pose, black backdrop and amber lighting and requested cobalt-blue or neutral-white bodywork. These colours are provisional development options. Manufacturer availability is unverified.

## Step 236 promotional banners

Apply migration `20261211160000_promotional_banners` and rerun `services/api/prisma/ops/runtime-grants.sql` as the database owner before starting the updated API. Regenerate the Prisma client when working locally. The migration creates the banner table and leaves it empty.

The expansion commands above preview and initialize the nine approved product banners in the same transaction as catalogue creation, using the four original product identities and the five expansion identities. An existing managed banner, including an inactive or archived one, causes initialization to skip all banners. Running the expansion again preserves administrator edits. If you want the nine defaults installed, run expansion before creating the first banner manually.

Open **Admin console → Promotional banners** with an ADMIN account and a recently verified passkey. Lower priority values display first. Ties use banner ID. Times are UTC, with an inclusive start and exclusive end. Product links, price and purchasability come from the linked live product. An empty database uses the previous catalogue promotions. An initialized configuration with zero eligible banners shows the generic hero.

## Step 239B.7–8 promotional lifecycle

The banner list opens on **All**. The **Active**, **Inactive** and **Archived** counts use the saved status. An active banner can display as Scheduled, Ended or Product inactive in the list, depending on its schedule and linked product. Archived banners have a read-only preview and a separate **Restore** action. Confirming restoration keeps the original banner and creation timestamp, changes its status to Inactive, and clears both UTC dates.

**Duplicate** is available for every status. It copies the product association, artwork, text and priority to a new Inactive banner with fresh timestamps and empty scheduling dates. Restored and duplicated banners stay off the storefront until an administrator activates them and their linked product is eligible. The account sidebar uses **Admin Account**, **Staff Account** or **Customer Account** according to the signed-in role.

The ADMIN-only `POST /api/v1/admin/promotions/:id/restore` and `POST /api/v1/admin/promotions/:id/duplicate` endpoints require the source `updatedAt`. Restore also requires `confirmed: true`. The existing origin check, recent MFA and in-transaction authority checks apply to both. Restore records `promotion.restore`. Duplication records `promotion.duplicate` with the destination and source in one audit resource (`banner:<destination-id> source=banner:<source-id>`). Successful writes and their audit entries commit together. The existing grants suffice for both operations and prohibit runtime hard deletion.
