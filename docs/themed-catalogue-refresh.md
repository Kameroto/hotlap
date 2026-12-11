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
