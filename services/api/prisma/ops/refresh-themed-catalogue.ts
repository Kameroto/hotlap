import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { Client } from "pg";
import { themedCatalogue } from "../../src/products/themed-catalogue.js";
import { assertRefreshIdentity, refreshTarget } from "./refresh-target.js";

const targetStock = 10;

async function main() {
  const { values } = parseArgs({ options: {
    database: { type: "string" }, "dry-run": { type: "boolean" }, apply: { type: "boolean" },
    confirm: { type: "string" }, actor: { type: "string" },
  } });
  const database = values.database;
  const apply = values.apply === true;
  if (!database || !/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(database) || apply === (values["dry-run"] === true)) {
    throw new Error("Pass --database and exactly one of --dry-run or --apply.");
  }
  const actor = values.actor;
  if (apply ? values.confirm !== database || !actor || !/^[a-zA-Z0-9@._-]{1,100}$/.test(actor) : values.confirm || actor) {
    throw new Error("Apply requires --confirm matching --database and an explicit operator --actor.");
  }
  const target = refreshTarget(database, process.env.HOTLAP_CATALOGUE_REFRESH_URL,
    process.env.HOTLAP_CATALOGUE_REFRESH_EXPECTED_SERVER_ADDRESS);

  const migrations = (await readdir(new URL("../migrations/", import.meta.url), { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^\d{14}_/.test(entry.name)).map(entry => entry.name).sort();
  for (const { url: image } of themedCatalogue) {
    const file = await readFile(new URL(`../../../../apps/web/public${image}`, import.meta.url));
    if (file.toString("ascii", 0, 4) !== "RIFF" || file.toString("ascii", 8, 12) !== "WEBP") {
      throw new Error(`Invalid local WebP at ${image}.`);
    }
  }
  const { host, port, user, password } = target;
  const client = new Client({ host, port, database, user, password, ssl: false, connectionTimeoutMillis: 3000,
    application_name: "hotlap-themed-catalogue-refresh", options: "-c search_path=pg_catalog" });
  try {
    await client.connect();
    await client.query(apply ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout = '5s'");
    const { rows: [identity] } = await client.query(`
      SELECT current_database() AS name, session_user AS role,
        host(inet_server_addr()) AS address, inet_server_port() AS port
    `);
    assertRefreshIdentity(target, identity);

    const { rows: applied } = await client.query(`
      SELECT migration_name, finished_at FROM public._prisma_migrations
      WHERE rolled_back_at IS NULL ORDER BY migration_name
    `);
    if (!migrations.length || applied.length !== migrations.length ||
        applied.some((row, index) => !row.finished_at || row.migration_name !== migrations[index])) {
      throw new Error("Database migration history does not match this checkout.");
    }

    if (apply) {
      // Conflicts fail immediately. Freeze the inventory and every table that
      // can add, attach or release reservations before reviewing the write set.
      await client.query(`
        LOCK TABLE public.categories, public.products, public.product_variants, public.product_images,
          public.order_items, public.payment_intents IN SHARE ROW EXCLUSIVE MODE NOWAIT
      `);
    }

    const { rows: products } = await client.query(`
      SELECT p.id, p.slug, p.sku, p.name, p.status, p."hasVariants", p."stockQuantity",
        c.slug AS category, c."isActive" AS "activeCategory",
        EXISTS (SELECT 1 FROM public.product_variants v WHERE v."productId" = p.id) AS "variantRows"
      FROM public.products p JOIN public.categories c ON c.id = p."categoryId" ORDER BY p.slug
    `);
    if (products.length !== themedCatalogue.length) throw new Error("Unexpected catalogue size.");
    const { rows: images } = await client.query(`
      SELECT id, "productId", url, alt, "isPrimary", "sortOrder" FROM public.product_images
    `);

    const plan = themedCatalogue.map(expected => {
      const product = products.find(row => row.slug === expected.slug);
      if (!product || product.sku !== expected.sku || product.name !== expected.name ||
          product.category !== expected.category || !product.activeCategory || product.status !== "ACTIVE") {
        throw new Error(`Unexpected catalogue identity for ${expected.slug}.`);
      }
      if (product.hasVariants || product.variantRows) {
        throw new Error(`Variant inventory requires an explicit per-SKU allocation for ${expected.slug}.`);
      }
      const matches = images.filter(row => row.productId === product.id);
      const image = matches[0];
      if (matches.length !== 1 || !image?.isPrimary || image.sortOrder !== 0 ||
          ![expected.legacyUrl, expected.url].includes(image.url)) {
        throw new Error(`Unexpected primary image set for ${expected.slug}.`);
      }
      return {
        expected, product, image,
        stockChanged: product.stockQuantity !== targetStock,
        imageChanged: image.url !== expected.url || image.alt !== expected.alt,
      };
    });

    const reservations = await client.query(`
      SELECT 1 FROM public.payment_intents p JOIN public.order_items i ON i."orderId" = p."orderId"
      WHERE p.status = 'RESERVED' AND (i."productId" = ANY($1::text[]) OR i.sku = ANY($2::text[])
        OR i."productSlug" = ANY($3::text[]))
      LIMIT 1
    `, [plan.map(entry => entry.product.id), themedCatalogue.map(entry => entry.sku), themedCatalogue.map(entry => entry.slug)]);
    if (reservations.rowCount) throw new Error("Conflicting Cashfree reservations exist. Wait for normal settlement or expiry.");

    const runId = randomUUID();
    if (apply) {
      for (const { expected, product, image, stockChanged, imageChanged } of plan) {
        if (!stockChanged && !imageChanged) continue;
        const correlationId = `${runId}:${expected.slug}`;
        await client.query(`
          UPDATE public.products SET "stockQuantity" = $2,
            "updatedAt" = GREATEST(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', "updatedAt" + interval '1 millisecond')
          WHERE id = $1
        `, [product.id, targetStock]);
        if (imageChanged) await client.query(`
          UPDATE public.product_images SET url = $2, alt = $3,
            "updatedAt" = GREATEST(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', "updatedAt" + interval '1 millisecond')
          WHERE id = $1
        `, [image.id, expected.url, expected.alt]);
        if (stockChanged) await client.query(`
          INSERT INTO public.inventory_adjustments
            (id, "productId", actor, delta, previous, quantity, reason, "correlationId")
          VALUES ($1, $2, $3, $4, $5, $6, 'Step 232R.12 themed catalogue refresh', $7)
        `, [randomUUID(), product.id, actor, targetStock - product.stockQuantity, product.stockQuantity, targetStock, correlationId]);
        await client.query(`
          INSERT INTO public.admin_audit (id, actor, action, resource, outcome, "correlationId")
          VALUES ($1, $2, 'catalogue.refresh.themed', $3, 'SUCCEEDED', $4)
        `, [randomUUID(), actor, `product:${product.id}`, correlationId]);
      }
    }

    await client.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", database, ...(apply ? { runId } : {}),
      products: plan.map(({ expected, product, image, stockChanged, imageChanged }) => ({
        sku: expected.sku, stockBefore: product.stockQuantity, stockAfter: targetStock, imageBefore: image.url,
        imageAfter: expected.url, changed: stockChanged || imageChanged,
      })),
    }, null, 2));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : "Catalogue refresh failed.");
  process.exitCode = 1;
});
