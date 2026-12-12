"use client";

import Image from "next/image";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { catalogueError, changeCatalogue, getAdminCatalogue, isCatalogueAccessError } from "@/lib/api/admin-catalogue";
import { getAdminPromotions, type AdminBanner, type BannerStatus } from "@/lib/api/promotions";
import { fieldClass, panelClass, SaveFeedback, useSave } from "./AdminCatalogueEditors";

type BannerFilter = "ALL" | BannerStatus;
const filters: { value: BannerFilter; label: string }[] = [
  { value: "ALL", label: "All" },
  { value: "ACTIVE", label: "Active" },
  { value: "INACTIVE", label: "Inactive" },
  { value: "ARCHIVED", label: "Archived" },
];

function statusLabel(banner: AdminBanner, asOf: string) {
  if (banner.status === "ARCHIVED") return "Archived";
  if (banner.status === "INACTIVE") return "Inactive";
  const now = Date.parse(asOf);
  if (banner.startsAt && Date.parse(banner.startsAt) > now) return "Scheduled";
  if (banner.endsAt && Date.parse(banner.endsAt) <= now) return "Ended";
  return banner.product.status === "ACTIVE" ? "Active" : "Product inactive";
}

export default function AdminPromotions({ onAccessError }: { onAccessError: () => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getAdminPromotions>>>();
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<BannerFilter>("ALL");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { save, busy, error: actionError, setError: setActionError } = useSave(onAccessError);
  const reload = () => setRevision(value => value + 1);
  useEffect(() => {
    const controller = new AbortController();
    void getAdminPromotions(controller.signal).then(result => {
      if (!controller.signal.aborted) { setData(result); setError(""); }
    }, failure => {
      if (controller.signal.aborted) return;
      if (isCatalogueAccessError(failure)) onAccessError();
      else setError(catalogueError(failure));
    });
    return () => controller.abort();
  }, [revision, onAccessError]);

  const banner = data?.banners.find(item => item.id === selected);
  const counts = { ALL: data?.banners.length ?? 0, ACTIVE: 0, INACTIVE: 0, ARCHIVED: 0 };
  for (const item of data?.banners ?? []) counts[item.status]++;
  const visibleBanners = data?.banners.filter(item => filter === "ALL" || item.status === filter);

  function applyAction(item: AdminBanner, action: "restore" | "duplicate") {
    if (action === "restore" && !window.confirm(`Restore “${item.heading}” as inactive? Its scheduling dates will be cleared.`)) return;
    setNotice("");
    void save(async () => {
      await changeCatalogue(`promotions/${item.id}/${action}`, "POST", {
        updatedAt: item.updatedAt, ...(action === "restore" && { confirmed: true }),
      });
      if (action === "restore") setSelected(current => current === item.id ? null : current);
      setNotice(action === "restore" ? "Banner restored as inactive." : "Banner duplicated as inactive.");
      reload();
    });
  }

  return <div className="grid min-w-0 items-start gap-5 xl:grid-cols-2">
    <section className={panelClass} aria-labelledby="promotion-list-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="promotion-list-heading" className="text-xl font-semibold">Promotional banners</h2>
        <Button type="button" disabled={!data} onClick={() => { setSelected("new"); setNotice(""); }}>New banner</Button>
      </div>
      {error && <p role="alert">{error} <button type="button" className="underline" onClick={reload}>Reload banners</button></p>}
      {!data && !error && <p role="status">Loading banners…</p>}
      {notice && <p role="status">{notice}</p>}
      <SaveFeedback error={actionError} busy={busy} onReload={() => { setActionError(""); reload(); }} />
      {data && <div role="group" aria-label="Filter banners by status" className="flex flex-wrap gap-2">
        {filters.map(({ value, label }) => <Button key={value} type="button" variant={filter === value ? "default" : "outline"}
          aria-pressed={filter === value} onClick={() => setFilter(value)}>{label} ({counts[value]})</Button>)}
      </div>}
      {data && (visibleBanners?.length ? <ul aria-label="Banners" className="divide-y border-y">
        {visibleBanners.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 break-words">
            <p className="font-semibold">{item.heading}</p>
            <p className="text-sm text-muted-foreground">{item.product.name} · {statusLabel(item, data.asOf)} · Priority {item.priority}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" aria-label={`${item.status === "ARCHIVED" ? "Preview" : "Edit"} ${item.heading}`}
              onClick={() => { setSelected(item.id); setNotice(""); }}>{item.status === "ARCHIVED" ? "Preview" : "Edit"}</Button>
            {item.status === "ARCHIVED" && <Button type="button" variant="outline" disabled={busy}
              aria-label={`Restore ${item.heading}`} onClick={() => applyAction(item, "restore")}>Restore</Button>}
            <Button type="button" variant="outline" disabled={busy} aria-label={`Duplicate ${item.heading}`}
              onClick={() => applyAction(item, "duplicate")}>Duplicate</Button>
          </div>
        </li>)}
      </ul> : <p>{filter === "ALL" ? "Default promotions are in use. Creating a banner initializes managed promotions."
        : `No ${filter.toLowerCase()} banners.`}</p>)}
    </section>
    {data && selected && (banner || selected === "new") &&
      <BannerEditor key={`${selected}/${revision}/${banner?.updatedAt ?? ""}`} banner={banner} imageUrls={data.imageUrls}
        onAccessError={onAccessError} onReload={reload} onClose={() => setSelected(null)} onSaved={() => {
          setSelected(null); setNotice("Banner saved."); reload();
        }} />}
  </div>;
}

function BannerEditor({ banner, imageUrls, onAccessError, onSaved, onReload, onClose }: {
  banner: AdminBanner | undefined; imageUrls: string[]; onAccessError: () => void;
  onSaved: () => void; onReload: () => void; onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [products, setProducts] = useState<AdminBanner["product"][]>([]);
  const [selectedProduct, setSelectedProduct] = useState(banner?.product);
  const [productError, setProductError] = useState("");
  const [imageUrl, setImageUrl] = useState(banner?.imageUrl ?? imageUrls[0] ?? "");
  const [heading, setHeading] = useState(banner?.heading ?? "");
  const [description, setDescription] = useState(banner?.description ?? "");
  const [ctaLabel, setCtaLabel] = useState(banner?.ctaLabel ?? "Shop Now");
  const { save, busy, error, setError } = useSave(onAccessError);
  const archived = banner?.status === "ARCHIVED";

  useEffect(() => {
    if (archived) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ search: search.trim(), pageSize: "20" });
      void getAdminCatalogue(params.toString(), controller.signal).then(result => {
        if (!controller.signal.aborted) { setProducts(result.products); setProductError(""); }
      }, failure => {
        if (controller.signal.aborted) return;
        if (isCatalogueAccessError(failure)) onAccessError();
        else setProductError(catalogueError(failure));
      });
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, onAccessError, archived]);

  const options = selectedProduct && !products.some(product => product.id === selectedProduct.id)
    ? [selectedProduct, ...products] : products;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProduct) return;
    const form = new FormData(event.currentTarget);
    const utc = (name: string) => {
      const value = String(form.get(name) ?? "");
      return value ? new Date(`${value}Z`).toISOString() : null;
    };
    const startsAt = utc("startsAt");
    const endsAt = utc("endsAt");
    if (startsAt && endsAt && startsAt >= endsAt) { setError("End must be after start."); return; }
    void save(async () => {
      await changeCatalogue(banner ? `promotions/${banner.id}` : "promotions", banner ? "PUT" : "POST", {
        productId: selectedProduct.id, imageUrl, heading, description, ctaLabel, startsAt, endsAt,
        status: form.get("status"), priority: Number(form.get("priority")), ...(banner && { updatedAt: banner.updatedAt }),
      });
      onSaved();
    });
  }

  return <section className={panelClass} aria-labelledby="promotion-editor-heading">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="promotion-editor-heading" className="text-xl font-semibold">{archived ? "Archived banner" : banner ? "Edit banner" : "New banner"}</h2>
      <Button type="button" variant="outline" onClick={onClose}>Close banner</Button>
    </div>
    {imageUrls.includes(imageUrl) && <figure aria-label="Banner preview" className="relative isolate aspect-[12/5] min-h-40 overflow-hidden rounded-lg bg-black text-white">
      <Image src={imageUrl} alt="" fill sizes="(min-width: 1280px) 40vw, 90vw" className="-z-10 object-cover object-right" />
      <figcaption className="h-full space-y-1 overflow-auto break-words bg-gradient-to-r from-black via-black/70 to-transparent p-4 pr-[25%]">
        <p className="font-semibold">{heading}</p>
        {description && <p className="text-sm">{description}</p>}
        <p className="text-sm font-medium">{ctaLabel}</p>
      </figcaption>
    </figure>}
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy || archived} className="grid min-w-0 gap-3">
        {!archived && <label className="text-sm">Find a product<input className={fieldClass} type="search" maxLength={120}
          value={search} onChange={event => setSearch(event.target.value)} /></label>}
        {productError && <p role="alert">{productError}</p>}
        <label className="text-sm">Product<select className={fieldClass} required value={selectedProduct?.id ?? ""}
          onChange={event => setSelectedProduct(options.find(product => product.id === event.target.value))}>
          <option value="">Choose a product</option>
          {options.map(product => <option key={product.id} value={product.id}>{product.name} · {product.sku} · {product.status}</option>)}
        </select></label>
        <label className="text-sm">Approved artwork<select className={fieldClass} required value={imageUrl} onChange={event => setImageUrl(event.target.value)}>
          {imageUrls.map(url => <option key={url} value={url}>{url.split("/").at(-1)?.replace(".webp", "")}</option>)}
        </select></label>
        <label className="text-sm">Heading<input className={fieldClass} value={heading} maxLength={80} required onChange={event => setHeading(event.target.value)} /></label>
        <label className="text-sm">Description<input className={fieldClass} value={description} maxLength={160} onChange={event => setDescription(event.target.value)} /></label>
        <label className="text-sm">CTA label<input className={fieldClass} value={ctaLabel} maxLength={30} required onChange={event => setCtaLabel(event.target.value)} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Priority (lowest first)<input className={fieldClass} name="priority" type="number" min={0} max={9999} required defaultValue={banner?.priority ?? 0} /></label>
          <label className="text-sm">Status<select className={fieldClass} name="status" defaultValue={banner?.status ?? "INACTIVE"}>
            <option value="INACTIVE">Inactive</option><option value="ACTIVE">Active</option>
            {banner && <option value="ARCHIVED">Archived (read-only)</option>}
          </select></label>
          <label className="text-sm">Start (UTC)<input className={fieldClass} name="startsAt" type="datetime-local" step="0.001" defaultValue={banner?.startsAt?.slice(0, -1)} /></label>
          <label className="text-sm">End (UTC)<input className={fieldClass} name="endsAt" type="datetime-local" step="0.001" defaultValue={banner?.endsAt?.slice(0, -1)} /></label>
        </div>
      </fieldset>
      {!archived && <Button type="submit" disabled={busy || !selectedProduct}>Save banner</Button>}
      <SaveFeedback error={error} busy={busy} onReload={onReload} />
    </form>
  </section>;
}
