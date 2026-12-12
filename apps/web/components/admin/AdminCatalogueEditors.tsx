"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { catalogueError, changeCatalogue, isCatalogueAccessError,
  type AdminCategory, type AdminProduct, type AdminVariant, type ProductDetails } from "@/lib/api/admin-catalogue";

export const fieldClass = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary";
export const panelClass = "min-w-0 space-y-5 rounded-2xl border border-border bg-card p-4 sm:p-6";

type EditorProps = { onSaved: (id?: string) => void; onAccessError: () => void; onReload: () => void };

export function useSave(onAccessError: () => void) {
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(operation: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setError("");
    setBusy(true);
    try { await operation(); }
    catch (failure) {
      if (isCatalogueAccessError(failure)) onAccessError();
      else setError(catalogueError(failure));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return { save, busy, error, setError };
}

export function SaveFeedback({ error, busy, onReload }: { error: string; busy: boolean; onReload: () => void }) {
  return <>
    {error && <div className="space-y-2"><p role="alert" className="break-words text-foreground">{error}</p>
      <Button type="button" variant="outline" className="min-h-11" onClick={onReload}>Reload record</Button></div>}
    {busy && <p role="status">Saving changes…</p>}
  </>;
}

type EditableImage = { key: string; url: string; alt: string };

function ImageFields({ label, images, setImages }: {
  label: string;
  images: EditableImage[];
  setImages: React.Dispatch<React.SetStateAction<EditableImage[]>>;
}) {
  const nextImage = useRef(0);
  function moveImageUp(index: number) {
    setImages(items => {
      const order = [...items];
      [order[index - 1], order[index]] = [order[index]!, order[index - 1]!];
      return order;
    });
  }

  return (
        <fieldset className="min-w-0 space-y-3">
          <legend className="font-semibold">{label}</legend>
          <p className="text-sm text-muted-foreground">Use published paths under /products/ or /images/. The first image is primary.</p>
          {images.map((image, index) => <div key={image.key} className="space-y-2 rounded-lg border p-3">
            <label className="block space-y-1 text-sm">Image {index + 1} path<input className={fieldClass} required maxLength={260} value={image.url}
              onChange={event => setImages(items => items.map(item => item.key === image.key ? { ...item, url: event.target.value } : item))} /></label>
            <label className="block space-y-1 text-sm">Image {index + 1} alt text<input className={fieldClass} required maxLength={160} value={image.alt}
              onChange={event => setImages(items => items.map(item => item.key === image.key ? { ...item, alt: event.target.value } : item))} /></label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-11" disabled={index === 0} aria-label={`Move image ${index + 1} up`} onClick={() => moveImageUp(index)}>Move up</Button>
              <Button type="button" variant="outline" className="min-h-11" aria-label={`Remove image ${index + 1}`} onClick={() => setImages(items => items.filter(item => item.key !== image.key))}>Remove</Button>
            </div>
          </div>)}
          <Button type="button" variant="outline" className="min-h-11" disabled={images.length >= 12} onClick={() => {
            const key = `new-${nextImage.current++}`;
            setImages(items => [...items, { key, url: "", alt: "" }]);
          }}>Add image</Button>
        </fieldset>
  );
}

export function ProductEditor({ product, categories, onSaved, onAccessError, onReload }:
  EditorProps & { product?: AdminProduct; categories: AdminCategory[] }) {
  const [images, setImages] = useState(() => (product?.images ?? []).map(image => ({ key: image.id, url: image.url, alt: image.alt })));
  const { save, busy, error, setError } = useSave(onAccessError);
  const currency = product?.currency ?? "INR";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    let specifications: unknown;
    try { specifications = JSON.parse(String(fields.get("specifications"))); }
    catch { setError('Enter specifications as a JSON object, such as {"Material":"Aluminium"}.'); return; }
    const compareAtPrice = String(fields.get("compareAtPrice")).trim();
    void save(async () => {
      const result = await changeCatalogue<{ id: string }>(product ? `products/${product.id}` : "products", product ? "PUT" : "POST", {
        name: fields.get("name"), slug: fields.get("slug"), sku: fields.get("sku"), brand: fields.get("brand"),
        categoryId: fields.get("categoryId"), shortDescription: fields.get("shortDescription"), description: fields.get("description"),
        price: fields.get("price"), compareAtPrice: compareAtPrice || null,
        lowStockThreshold: Number(fields.get("lowStockThreshold")), isFeatured: fields.has("isFeatured"),
        specifications, images: images.map(({ url, alt }) => ({ url, alt })), ...(product ? { updatedAt: product.updatedAt } : {}),
      });
      onSaved(result.id);
    });
  }

  return (
    <form className={panelClass} onSubmit={submit}>
      <h2 className="break-words text-xl font-semibold">{product ? `Edit ${product.name}` : "Create product"}</h2>
      {product && <p className="text-sm text-muted-foreground">{product.status === "ARCHIVED" ? "Inactive" : product.status === "ACTIVE" ? "Active" : "Draft"}</p>}
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1 text-sm">Product name<input className={fieldClass} required name="name" maxLength={140} defaultValue={product?.name} /></label>
          <label className="space-y-1 text-sm">Product slug<input className={fieldClass} required name="slug" maxLength={120} pattern="[a-z0-9]+(-[a-z0-9]+)*" defaultValue={product?.slug} /></label>
          <label className="space-y-1 text-sm">SKU<input className={fieldClass} required name="sku" maxLength={64} defaultValue={product?.sku} /></label>
          <label className="space-y-1 text-sm">Brand<input className={fieldClass} required name="brand" maxLength={80} defaultValue={product?.brand} /></label>
          <label className="space-y-1 text-sm">Category<select className={fieldClass} required name="categoryId" defaultValue={product?.category.id ?? ""}>
            <option value="" disabled>Choose a category</option>
            {categories.map(category => <option key={category.id} value={category.id}>{category.name}{category.isActive ? "" : " (inactive)"}</option>)}
          </select></label>
          <label className="space-y-1 text-sm">Low-stock threshold<input className={fieldClass} required type="number" name="lowStockThreshold" min={0} max={2_147_483_647} step={1} defaultValue={product?.lowStockThreshold ?? 5} /></label>
          <label className="space-y-1 text-sm">Selling price ({currency})<input className={fieldClass} required name="price" inputMode="decimal" defaultValue={product?.price.toFixed(2)} /></label>
          <label className="space-y-1 text-sm">Compare-at price ({currency})<input className={fieldClass} name="compareAtPrice" inputMode="decimal" defaultValue={product?.compareAtPrice?.toFixed(2)} /></label>
        </div>
        <label className="block space-y-1 text-sm">Short description<textarea className={fieldClass} required rows={2} name="shortDescription" maxLength={320} defaultValue={product?.shortDescription} /></label>
        <label className="block space-y-1 text-sm">Description<textarea className={fieldClass} required rows={4} name="description" maxLength={8000} defaultValue={product?.description} /></label>
        <label className="block space-y-1 text-sm">Specifications (JSON)<textarea className={`${fieldClass} font-mono`} required rows={3} name="specifications" defaultValue={JSON.stringify(product?.specifications ?? {}, null, 2)} /></label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="isFeatured" defaultChecked={product?.isFeatured} />Feature this product</label>
        <ImageFields label="Product images" images={images} setImages={setImages} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="min-h-11" disabled={!categories.length}>{product ? "Save product" : "Create draft"}</Button>
          {product && <Button type="button" variant="outline" className="min-h-11" onClick={() => void save(async () => {
            await changeCatalogue(`products/${product.id}/status`, "PATCH", { active: product.status !== "ACTIVE", updatedAt: product.updatedAt });
            onSaved(product.id);
          })}>{product.status === "ACTIVE" ? "Deactivate product" : "Activate product"}</Button>}
        </div>
        {!categories.length && <p className="text-sm text-muted-foreground">Create a category before adding a product.</p>}
      </fieldset>
      <SaveFeedback error={error} busy={busy} onReload={onReload} />
    </form>
  );
}

export function CategoryEditor({ category, onSaved, onAccessError, onReload }: EditorProps & { category?: AdminCategory }) {
  const { save, busy, error } = useSave(onAccessError);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void save(async () => {
      const result = await changeCatalogue<{ id: string }>(category ? `categories/${category.id}` : "categories", category ? "PUT" : "POST", {
        name: fields.get("name"), slug: fields.get("slug"), description: String(fields.get("description")).trim() || null,
        sortOrder: Number(fields.get("sortOrder")), isActive: fields.has("isActive"), ...(category ? { updatedAt: category.updatedAt } : {}),
      });
      onSaved(result.id);
    });
  }
  return <form className={panelClass} onSubmit={submit}>
    <h2 className="break-words text-xl font-semibold">{category ? `Edit ${category.name}` : "Create category"}</h2>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <label className="block space-y-1 text-sm">Category name<input className={fieldClass} required name="name" maxLength={100} defaultValue={category?.name} /></label>
      <label className="block space-y-1 text-sm">Category slug<input className={fieldClass} required name="slug" maxLength={120} pattern="[a-z0-9]+(-[a-z0-9]+)*" defaultValue={category?.slug} /></label>
      <label className="block space-y-1 text-sm">Category description<textarea className={fieldClass} rows={3} name="description" maxLength={800} defaultValue={category?.description ?? ""} /></label>
      <label className="block space-y-1 text-sm">Display order<input className={fieldClass} required min={0} max={100_000} step={1} type="number" name="sortOrder" defaultValue={category?.sortOrder ?? 0} /></label>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="isActive" defaultChecked={category?.isActive ?? true} />Active category</label>
      <Button type="submit" className="min-h-11">Save category</Button>
    </fieldset>
    <SaveFeedback error={error} busy={busy} onReload={onReload} />
  </form>;
}

export function VariantEditors({ details, ...editor }: EditorProps & { details: ProductDetails }) {
  const { product, variants = [] } = details;
  return (
    <section className={panelClass} aria-label="Product variants">
      <h2 className="text-xl font-semibold">Product variants</h2>
      {variants.map(variant =>
        <details className="rounded-lg border border-border p-3" key={variant.id}>
          <summary className="cursor-pointer break-words font-medium">
            {variant.colourName} · {variant.sku}{variant.isActive ? "" : " (archived)"}
          </summary>
          <VariantEditor key={variant.updatedAt} product={product} variant={variant} {...editor} />
        </details>
      )}
      {(!product.hasVariants && product.stockQuantity > 0)
        ? <p className="text-sm text-muted-foreground">Adjust product stock to zero before adding its first variant.</p>
        : <details className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer font-medium">Add variant</summary>
            <VariantEditor key={product.updatedAt} product={product} {...editor} />
          </details>}
    </section>
  );
}

function VariantEditor({ product, variant, onSaved, onAccessError, onReload }: EditorProps & {
  product: AdminProduct; variant?: AdminVariant;
}) {
  const { save, busy, error } = useSave(onAccessError);
  const [images, setImages] = useState(() =>
    (variant?.images ?? []).map((image, index) => ({ ...image, key: String(index) })));
  const path = `products/${product.id}/variants${variant ? `/${variant.id}` : ""}`;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void save(async () => {
      await changeCatalogue(path, variant ? "PUT" : "POST", {
        sku: fields.get("sku"), colourName: fields.get("colourName"), colourHex: fields.get("colourHex"),
        priceOverride: String(fields.get("priceOverride")).trim() || null,
        images: images.map(({ url, alt }) => ({ url, alt })),
        updatedAt: variant?.updatedAt ?? product.updatedAt,
      });
      onSaved(product.id);
    });
  }

  return <form className="mt-4 space-y-4" onSubmit={submit}>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1 text-sm">Variant SKU<input className={fieldClass} required name="sku" maxLength={64} defaultValue={variant?.sku} /></label>
        <label className="space-y-1 text-sm">Colour name<input className={fieldClass} required name="colourName" maxLength={64} defaultValue={variant?.colourName} /></label>
        <label className="space-y-1 text-sm">Colour hex code<input className={fieldClass} required name="colourHex" maxLength={7} pattern="#[0-9A-Fa-f]{6}" defaultValue={variant?.colourHex} /></label>
        <label className="space-y-1 text-sm">Price override ({product.currency})<input className={fieldClass} name="priceOverride" inputMode="decimal" defaultValue={variant?.priceOverride ?? ""} /></label>
      </div>
      <ImageFields label="Variant images" images={images} setImages={setImages} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11">{variant ? "Save variant" : "Create variant"}</Button>
        {variant && <Button type="button" variant="outline" className="min-h-11" onClick={() => void save(async () => {
          await changeCatalogue(`${path}/status`, "PATCH", { active: !variant.isActive, updatedAt: variant.updatedAt });
          onSaved(product.id);
        })}>{variant.isActive ? "Archive variant" : "Reactivate variant"}</Button>}
      </div>
    </fieldset>
    <SaveFeedback error={error} busy={busy} onReload={onReload} />
  </form>;
}

function StockAdjustment({ path, record, onlyRemove = false, onSaved, onAccessError, onReload }: EditorProps & {
  path: string; record: Pick<AdminProduct, "stockQuantity" | "updatedAt">; onlyRemove?: boolean;
}) {
  const { save, busy, error } = useSave(onAccessError);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void save(async () => {
      await changeCatalogue(`${path}/stock-adjustments`, "POST", {
        delta: Number(fields.get("delta")), reason: fields.get("reason"),
        expectedQuantity: record.stockQuantity, updatedAt: record.updatedAt,
      });
      onSaved();
    });
  }
  return <form className="space-y-4" onSubmit={submit}>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <label className="block space-y-1 text-sm">Stock change<input className={fieldClass} required name="delta" type="number" step={1}
        min={-record.stockQuantity} max={onlyRemove ? -1 : 2_147_483_647 - record.stockQuantity} /></label>
      <label className="block space-y-1 text-sm">Adjustment reason<input className={fieldClass} required name="reason" maxLength={240} /></label>
      <Button type="submit" className="min-h-11">Apply stock change</Button>
    </fieldset>
    <SaveFeedback error={error} busy={busy} onReload={onReload} />
  </form>;
}

export function InventoryEditor({ details, ...editor }: EditorProps & { details: ProductDetails }) {
  const { product, variants = [], adjustments } = details;
  const path = `products/${product.id}`;
  return <section className={panelClass} aria-labelledby="inventory-heading">
    <h2 id="inventory-heading" className="break-words text-xl font-semibold">Stock for {product.name}</h2>
    <p className="text-sm text-muted-foreground">Low-stock threshold {product.lowStockThreshold}</p>
    <p className="text-sm text-muted-foreground">Use a positive quantity to add stock or a negative quantity to remove it.</p>
    {product.hasVariants ? <>
      {variants.map(variant => <details key={variant.id} className="space-y-3 rounded-lg border p-3">
        <summary className="cursor-pointer break-words font-medium">
          {variant.colourName} · {variant.sku} · {variant.stockQuantity} in stock{variant.isActive ? "" : " (archived)"}
        </summary>
        <StockAdjustment key={variant.updatedAt} path={`${path}/variants/${variant.id}`} record={variant} {...editor} />
      </details>)}
      {product.stockQuantity > 0 && <>
        <p className="text-sm text-muted-foreground">{product.stockQuantity} units in legacy stock from earlier orders.</p>
        <StockAdjustment path={path} record={product} onlyRemove {...editor} />
      </>}
    </> : <>
      <p><strong>{product.stockQuantity}</strong> available</p>
      <StockAdjustment path={path} record={product} {...editor} />
    </>}
    <div className="space-y-3 border-t pt-4">
      <h3 className="font-semibold">Recent stock adjustments</h3>
      {adjustments.length ? <ul className="divide-y">
        {adjustments.map(entry => <li key={entry.id} className="space-y-1 break-words py-3 text-sm [overflow-wrap:anywhere]">
          {entry.variantId && <p>{variants.find(variant => variant.id === entry.variantId)?.sku ?? entry.variantId}</p>}
          <p className="font-medium">{entry.previous} → {entry.quantity} ({entry.delta > 0 ? "+" : ""}{entry.delta})</p>
          <p>{entry.reason}</p><time className="text-muted-foreground" dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>
        </li>)}
      </ul> : <p className="text-sm text-muted-foreground">No manual adjustments recorded.</p>}
    </div>
  </section>;
}
