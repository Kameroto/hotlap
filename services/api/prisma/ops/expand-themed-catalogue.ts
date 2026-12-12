import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { Client } from "pg";
import { themedCatalogue } from "../../src/products/themed-catalogue.js";
import { approvedBannerImages } from "../../src/promotions/artwork.js";
import { assertRefreshIdentity, refreshTarget } from "./refresh-target.js";

const category = "rc-cars";
const initialStock = 10;
const auditAction = "catalogue.expand.themed";
const variantAuditAction = "catalogue.expand.themed.variant";
const colours = [
  { suffix: "BLUE", name: "Blue", hex: "#2456C2" },
  { suffix: "WHITE", name: "White", hex: "#F5F5F5" },
] as const;

const entries = [
  { sku: "HL-MJX-14304", slug: "mjx-hyper-go-14304", name: "MJX Hyper Go 14304", brand: "MJX", price: 15499, hasVariants: true },
  { sku: "HL-MJX-16208", slug: "mjx-hyper-go-16208", name: "MJX Hyper Go 16208", brand: "MJX", price: 9999, hasVariants: true },
  { sku: "HL-WLT-144001", slug: "wltoys-144001", name: "WLtoys 144001", brand: "WLtoys", price: 11999, hasVariants: true },
  { sku: "HL-UDI-1601", slug: "udi-1601", name: "UDI 1601", brand: "UDI", price: 6499, hasVariants: true },
  { sku: "HL-FMS-FCX24-PW", slug: "fms-fcx24-power-wagon", name: "FMS FCX24 Power Wagon", brand: "FMS", price: 14999, hasVariants: false },
].map(entry => ({
  ...entry,
  image: `/products/themed/${entry.slug}.webp`,
  hero: `/images/hero/${entry.slug}.webp`,
  alt: `AI-generated development illustration of ${entry.name}`,
  baseStock: entry.hasVariants ? 0 : initialStock,
  variants: (entry.hasVariants ? colours : []).map(colour => ({
    sku: `${entry.sku}-${colour.suffix}`,
    colourName: colour.name,
    colourHex: colour.hex,
    stock: initialStock / colours.length,
    image: {
      url: `/products/themed/${entry.slug}-${colour.name.toLowerCase()}.webp`,
      alt: `AI-generated development illustration of ${entry.name} in ${colour.name.toLowerCase()}`,
    },
  })),
}));

async function recordInstallation(client: Client, actor: string, productId: string,
  correlationId: string, stock: number, variantId: string | null = null) {
  if (stock > 0) {
    await client.query(`
      INSERT INTO public.inventory_adjustments
        (id, "productId", "variantId", actor, delta, previous, quantity, reason, "correlationId")
      VALUES ($1, $2, $3, $4, $5, 0, $5, 'Step 235 initial development stock', $6)
    `, [randomUUID(), productId, variantId, actor, stock, correlationId]);
  }
  await client.query(`
    INSERT INTO public.admin_audit (id, actor, action, resource, outcome, "correlationId")
    VALUES ($1, $2, $3, $4, 'SUCCEEDED', $5)
  `, [randomUUID(), actor, variantId ? variantAuditAction : auditAction,
    variantId ? `variant:${variantId}` : `product:${productId}`, correlationId]);
}

async function main() {
  const { values } = parseArgs({ options: {
    database: { type: "string" }, "dry-run": { type: "boolean" }, apply: { type: "boolean" },
    confirm: { type: "string" }, actor: { type: "string" },
  } });
  const { database, actor, confirm } = values;
  const apply = values.apply === true;
  if (!database || !/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(database) || apply === (values["dry-run"] === true)) {
    throw new Error("Pass --database and exactly one of --dry-run or --apply.");
  }
  if (apply ? confirm !== database || !actor || !/^[a-zA-Z0-9@._-]{1,100}$/.test(actor) : confirm || actor) {
    throw new Error("Apply requires --confirm matching --database and an explicit operator --actor.");
  }

  const target = refreshTarget(database, process.env.HOTLAP_CATALOGUE_REFRESH_URL,
    process.env.HOTLAP_CATALOGUE_REFRESH_EXPECTED_SERVER_ADDRESS);
  const migrations = (await readdir(new URL("../migrations/", import.meta.url), { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^\d{14}_/.test(entry.name)).map(entry => entry.name).sort();

  const skus = entries.flatMap(entry => [entry.sku, ...entry.variants.map(variant => variant.sku)]);
  if (new Set(skus).size !== skus.length) throw new Error("Duplicate planned catalogue SKU.");
  const initialBanners = [...themedCatalogue, ...entries].map(({ slug, sku, name }, index) => ({
    slug, sku, name, priority: index * 10, imageUrl: `/images/hero/${slug}.webp`,
  }));
  if (initialBanners.some(banner => !approvedBannerImages.includes(banner.imageUrl))) {
    throw new Error("Unapproved initial banner artwork.");
  }
  for (const path of [...initialBanners.map(banner => banner.imageUrl),
    ...entries.flatMap(entry => [entry.image, ...entry.variants.map(variant => variant.image.url)])]) {
    const file = await readFile(new URL(`../../../../apps/web/public${path}`, import.meta.url));
    if (file.toString("ascii", 0, 4) !== "RIFF" || file.toString("ascii", 8, 12) !== "WEBP") {
      throw new Error(`Invalid local WebP at ${path}.`);
    }
  }

  const { host, port, user, password } = target;
  const client = new Client({ host, port, database, user, password, ssl: false, connectionTimeoutMillis: 3000,
    application_name: "hotlap-themed-catalogue-expansion", options: "-c search_path=pg_catalog" });

  try {
    await client.connect();
    await client.query(apply ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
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
      await client.query(`
        LOCK TABLE public.categories, public.products, public.product_variants, public.catalogue_skus, public.promotional_banners
        IN SHARE ROW EXCLUSIVE MODE NOWAIT
      `);
    }
    const { rows: [rcCars] } = await client.query(`
      SELECT id FROM public.categories WHERE slug = $1 AND "isActive"
    `, [category]);
    if (!rcCars) throw new Error("The active RC Cars category is required.");

    const { rows: products } = await client.query(`
      SELECT p.id, p.slug, p.sku, p."categoryId", p."hasVariants", p."stockQuantity",
        EXISTS (SELECT 1 FROM public.admin_audit a
          WHERE a.action = $3 AND a.resource = 'product:' || p.id AND a.outcome = 'SUCCEEDED') AS installed
      FROM public.products p
      WHERE p.slug = ANY($1::text[]) OR p.sku = ANY($2::text[])
    `, [entries.map(entry => entry.slug), entries.map(entry => entry.sku), auditAction]);
    const { rows: variants } = await client.query(`
      SELECT v.sku, v."productId",
        EXISTS (SELECT 1 FROM public.admin_audit a
          WHERE a.action = $2 AND a.resource = 'variant:' || v.id AND a.outcome = 'SUCCEEDED') AS installed
      FROM public.product_variants v WHERE v."productId" = ANY($1::text[])
    `, [products.map(product => product.id), variantAuditAction]);
    const { rows: claimedSkus } = await client.query(`
      SELECT sku FROM public.catalogue_skus WHERE sku = ANY($1::text[])
    `, [skus]);
    const claimed = new Set(claimedSkus.map(row => row.sku));

    const plan = entries.map(entry => {
      const matches = products.filter(product => product.sku === entry.sku || product.slug === entry.slug);
      const [product] = matches;
      const entrySkus = [entry.sku, ...entry.variants.map(variant => variant.sku)];
      if (!matches.length && entrySkus.every(sku => !claimed.has(sku))) {
        return { entry, create: true };
      }
      if (matches.length === 1 && product.installed && product.sku === entry.sku && product.slug === entry.slug &&
          product.categoryId === rcCars.id && product.hasVariants === entry.hasVariants &&
          entrySkus.every(sku => claimed.has(sku))) {
        const ownedVariants = variants.filter(variant => variant.productId === product.id);
        const complete = entry.hasVariants
          ? product.stockQuantity === 0 && entry.variants.every(expected =>
            ownedVariants.some(actual => actual.installed && actual.sku === expected.sku))
          : ownedVariants.length === 0;
        if (complete) return { entry, create: false };
      }
      throw new Error(`Conflicting or partially installed catalogue identity for ${entry.sku} (${entry.slug}).`);
    });
    if (plan.some(item => item.create) && plan.some(item => !item.create)) {
      throw new Error("The catalogue expansion is partially installed.");
    }
    const configured = (await client.query("SELECT 1 FROM public.promotional_banners LIMIT 1")).rows.length > 0;
    const bannerProducts = new Map<string, string>();
    if (!configured) {
      const { rows: originals } = await client.query(
        "SELECT id, slug, sku FROM public.products WHERE slug = ANY($1::text[])",
        [themedCatalogue.map(entry => entry.slug)],
      );
      for (const entry of themedCatalogue) {
        const found = originals.find(row => row.slug === entry.slug && row.sku === entry.sku);
        if (!found) throw new Error(`Missing original banner product ${entry.sku}.`);
        bannerProducts.set(entry.slug, found.id);
      }
      for (const product of products) bannerProducts.set(product.slug, product.id);
    }

    const runId = randomUUID();
    if (apply && actor) {
      for (const { entry, create } of plan) {
        if (!create) continue;
        const id = randomUUID();
        bannerProducts.set(entry.slug, id);
        const correlationId = `${runId}:${entry.slug}`;
        const description = `${entry.name} RC car. Development listing with illustrative artwork and provisional pricing.` +
          (entry.hasVariants ? " Blue and white are provisional development colour options." : "");
        await client.query(`
          INSERT INTO public.products (id, "categoryId", name, slug, sku, brand, "shortDescription",
            description, price, "stockQuantity", "hasVariants", status, "updatedAt")
          VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10, 'ACTIVE', CURRENT_TIMESTAMP)
        `, [id, rcCars.id, entry.name, entry.slug, entry.sku, entry.brand, description, entry.price, entry.baseStock,
          entry.hasVariants]);
        await client.query(`
          INSERT INTO public.product_images (id, "productId", url, alt, "isPrimary", "updatedAt")
          VALUES ($1, $2, $3, $4, TRUE, CURRENT_TIMESTAMP)
        `, [randomUUID(), id, entry.image, entry.alt]);
        await recordInstallation(client, actor, id, correlationId, entry.baseStock);
        for (const variant of entry.variants) {
          const variantId = randomUUID();
          await client.query(`
            INSERT INTO public.product_variants
              (id, "productId", sku, "colourName", "colourHex", "stockQuantity", images, "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, CURRENT_TIMESTAMP)
          `, [variantId, id, variant.sku, variant.colourName, variant.colourHex, variant.stock,
            JSON.stringify([variant.image])]);
          await recordInstallation(client, actor, id, `${runId}:${variant.sku}`, variant.stock, variantId);
        }
      }
      if (!configured) {
        for (const banner of initialBanners) {
          const id = randomUUID();
          await client.query(`
            INSERT INTO public.promotional_banners
              (id, "productId", "imageUrl", heading, description, "ctaLabel", priority, status, "updatedAt")
            VALUES ($1, $2, $3, $4, '', 'Shop Now', $5, 'ACTIVE', CURRENT_TIMESTAMP)
          `, [id, bannerProducts.get(banner.slug), banner.imageUrl, banner.name, banner.priority]);
          await client.query(`
            INSERT INTO public.admin_audit (id, actor, action, resource, outcome, "correlationId")
            VALUES ($1, $2, 'promotion.initialize', $3, 'SUCCEEDED', $4)
          `, [randomUUID(), actor, `banner:${id}`, `${runId}:banner:${banner.slug}`]);
        }
      }
    }

    await client.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", database, ...(apply ? { runId } : {}),
      banners: configured ? { action: "skip" } : { action: "initialize", entries: initialBanners },
      products: plan.map(({ entry: { baseStock, variants, ...entry }, create }) => ({
        ...entry, category, ...(create ? { baseStock, variants } : {}), action: create ? "create" : "skip",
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
  console.error(error instanceof Error ? error.message : "Catalogue expansion failed.");
  process.exitCode = 1;
});
