"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import AdminJobs from "./AdminJobs";
import AdminPromotions from "./AdminPromotions";
import AdminOrders from "./AdminOrders";
import AdminBusinessSettings from "./AdminBusinessSettings";
import { Button } from "@/components/ui/button";
import { CategoryEditor, fieldClass, InventoryEditor, panelClass, ProductEditor, VariantEditors } from "./AdminCatalogueEditors";
import { catalogueError, getAdminCatalogue, getAdminProduct, isCatalogueAccessError,
  type CataloguePage, type ProductDetails } from "@/lib/api/admin-catalogue";
import { useAuthStore } from "@/store/auth-store";

type Selection = { kind: "product" | "inventory" | "category"; id?: string };
const initialQuery = { search: "", categoryId: "", status: "", stock: "", page: 1 };
const statusLabel = { DRAFT: "Draft", ACTIVE: "Active", ARCHIVED: "Inactive" };
const buttonClass = "min-h-11";

export default function AdminCatalogue() {
  const user = useAuthStore(state => state.user);
  return <div className="min-w-0 space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Admin console</h1>
      {(user?.role === "ADMIN" || user?.role === "STAFF") && <Link href="/account/operator-security" className="flex min-h-11 items-center rounded-lg px-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2">Operator security</Link>}
    </header>
    {user && (user.role === "ADMIN" || user.role === "STAFF") ? <Catalogue key={user.id} /> : <p>Operator access is required.</p>}
  </div>;
}

function Catalogue() {
  const section = useSearchParams().get("section");
  const isAdmin = useAuthStore(state => state.user?.role === "ADMIN");
  const [tab, setTab] = useState<"products" | "categories" | "orders" | "jobs" | "promotions" | "business">(
    section === "orders" || section === "jobs" || (isAdmin && (section === "promotions" || section === "business")) ? section : "products",
  );
  const [query, setQuery] = useState(initialQuery);
  const [selection, setSelection] = useState<Selection>();
  const [list, setList] = useState<CataloguePage>();
  const [details, setDetails] = useState<ProductDetails>();
  const [revision, setRevision] = useState(0);
  const [denied, setDenied] = useState(false);
  const accessDenied = useCallback(() => setDenied(true), []);
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [notice, setNotice] = useState("");
  const record = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const detailId = selection?.kind === "product" || selection?.kind === "inventory" ? selection.id : undefined;

  useEffect(() => {
    if (selection) record.current?.focus();
  }, [selection]);

  useEffect(() => {
    if (denied || (tab !== "products" && tab !== "categories")) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(query.page) });
    for (const [key, value] of Object.entries(query)) if (typeof value === "string" && value) params.set(key, value);
    void getAdminCatalogue(params.toString(), controller.signal).then(
      result => { if (!controller.signal.aborted) { setList(result); setListError(""); } },
      error => {
        if (controller.signal.aborted) return;
        if (isCatalogueAccessError(error)) setDenied(true);
        else setListError(catalogueError(error));
      },
    );
    return () => controller.abort();
  }, [query, revision, denied, tab]);

  useEffect(() => {
    if (!detailId || denied) return;
    const controller = new AbortController();
    void getAdminProduct(detailId, controller.signal).then(
      result => { if (!controller.signal.aborted) { setDetails(result); setDetailError(""); } },
      error => {
        if (controller.signal.aborted) return;
        if (isCatalogueAccessError(error)) setDenied(true);
        else setDetailError(catalogueError(error));
      },
    );
    return () => controller.abort();
  }, [detailId, revision, denied]);

  function select(item?: Selection, source?: HTMLButtonElement) {
    opener.current = source ?? null;
    setSelection(item);
    setNotice("");
    setDetailError("");
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setListError("");
    setQuery({ page: 1, search: String(values.get("search")).trim(), categoryId: String(values.get("categoryId")),
      status: String(values.get("status")), stock: String(values.get("stock")) });
  }

  function reload() { setRevision(value => value + 1); }

  function saved(id?: string) {
    if (id) setSelection(current => current && current === selection && current.id !== id ? { ...current, id } : current);
    setNotice("Changes saved.");
    reload();
  }

  if (denied) return <div className={panelClass}><p role="alert">Verify your passkey or sign in again to use operator tools.</p>
    <Link href="/account/operator-security" className="inline-flex min-h-11 items-center font-semibold text-primary underline">Open operator security</Link></div>;

  const categories = list?.categories ?? [];
  const page = list?.pagination;
  const product = details?.product.id === detailId ? details?.product : undefined;
  const category = categories.find(item => selection?.kind === "category" && item.id === selection.id);
  const editor = { onSaved: saved, onReload: reload, onAccessError: () => setDenied(true) };

  return <div className="space-y-5">
    <nav aria-label="Admin sections" className="flex flex-wrap gap-2">
      <Button type="button" className={buttonClass} variant={tab === "products" ? "default" : "outline"} aria-pressed={tab === "products"}
        onClick={() => { setTab("products"); select(); }}>Products and stock</Button>
      <Button type="button" className={buttonClass} variant={tab === "categories" ? "default" : "outline"} aria-pressed={tab === "categories"}
        onClick={() => { setTab("categories"); select(); }}>Categories</Button>
      <Button type="button" className={buttonClass} variant={tab === "orders" ? "default" : "outline"} aria-pressed={tab === "orders"}
        onClick={() => { setTab("orders"); select(); }}>Orders</Button>
      <Button type="button" className={buttonClass} variant={tab === "jobs" ? "default" : "outline"} aria-pressed={tab === "jobs"}
        onClick={() => { setTab("jobs"); select(); }}>Failed jobs</Button>
      {isAdmin && <Button type="button" className={buttonClass} variant={tab === "promotions" ? "default" : "outline"}
        aria-pressed={tab === "promotions"} onClick={() => { setTab("promotions"); select(); }}>Promotional banners</Button>}
      {isAdmin && <Button type="button" className={buttonClass} variant={tab === "business" ? "default" : "outline"}
        aria-pressed={tab === "business"} onClick={() => { setTab("business"); select(); }}>Business settings</Button>}
    </nav>
    {tab === "orders" ? <AdminOrders onAccessError={accessDenied} /> : tab === "jobs" ?
      <AdminJobs onAccessError={accessDenied} /> : tab === "promotions" ?
      <AdminPromotions onAccessError={accessDenied} /> : tab === "business" ?
      <AdminBusinessSettings onAccessError={accessDenied} /> : <>
    {listError && <p role="alert">{listError} <button type="button" className="min-h-11 underline" onClick={reload}>Reload catalogue</button></p>}
    {!list && !listError && <p role="status">Loading catalogue…</p>}
    {notice && <p role="status">{notice}</p>}
    {list && <div className={`grid min-w-0 items-start gap-5 ${selection ? "xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : ""}`}>
      {tab === "products" ? <section className={panelClass} aria-labelledby="products-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="products-heading" className="text-xl font-semibold">Products</h2>
          {list.canManageCatalogue && <Button type="button" className={buttonClass} onClick={event => select({ kind: "product" }, event.currentTarget)}>New product</Button>}
        </div>
        <form className="space-y-3" onSubmit={search}>
          <label className="block space-y-1 text-sm">Search products<input className={fieldClass} name="search" maxLength={120} type="search" defaultValue={query.search} placeholder="Name, SKU, brand or slug" /></label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-sm">Filter by category<select className={fieldClass} name="categoryId" defaultValue={query.categoryId}><option value="">All categories</option>
              {categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <label className="space-y-1 text-sm">Product status<select className={fieldClass} name="status" defaultValue={query.status}><option value="">Any status</option>
              {Object.entries(statusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label className="space-y-1 text-sm">Stock status<select className={fieldClass} name="stock" defaultValue={query.stock}><option value="">Any stock level</option>
              <option value="available">In stock</option><option value="low">Low stock</option><option value="out">Out of stock</option>
            </select></label>
          </div>
          <Button type="submit" variant="outline" className={buttonClass}>Apply filters</Button>
        </form>
        <p className="text-sm text-muted-foreground" role="status">{page?.totalItems ?? 0} products</p>
        {list.products.length ? <ul className="divide-y border-y">
          {list.products.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 break-words [overflow-wrap:anywhere]">
              <p className="font-semibold">{item.name}</p>
              <p className="text-sm text-muted-foreground">{item.sku} · {item.category.name} · {statusLabel[item.status]} · {item.currency} {Number(item.price).toFixed(2)}</p>
              <p className="text-sm">{item.stockQuantity ? `${item.stockQuantity} available${(item.isLowStock ?? item.stockQuantity <= item.lowStockThreshold) ? " · Low stock" : ""}` : "Out of stock"}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {list.canManageCatalogue && <Button type="button" variant="outline" className={buttonClass} aria-label={`Edit ${item.name}`} onClick={event => select({ kind: "product", id: item.id }, event.currentTarget)}>Edit</Button>}
              <Button type="button" variant="outline" className={buttonClass} aria-label={`Stock for ${item.name}`} onClick={event => select({ kind: "inventory", id: item.id }, event.currentTarget)}>Stock</Button>
            </div>
          </li>)}
        </ul> : <p>No products match these filters.</p>}
        {page && (page.totalPages > 1 || page.page > 1) && <div className="flex flex-wrap items-center gap-2" aria-label="Product pages">
          <Button type="button" variant="outline" className={buttonClass} disabled={page.page <= 1} onClick={() => setQuery({ ...query, page: page.page - 1 })}>Previous</Button>
          <span className="text-sm">Page {page.page} of {Math.max(1, page.totalPages)}</span>
          <Button type="button" variant="outline" className={buttonClass} disabled={page.page >= page.totalPages} onClick={() => setQuery({ ...query, page: page.page + 1 })}>Next</Button>
        </div>}
      </section> : <section className={panelClass} aria-labelledby="categories-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="categories-heading" className="text-xl font-semibold">Categories</h2>
          {list.canManageCatalogue && <Button type="button" className={buttonClass} onClick={event => select({ kind: "category" }, event.currentTarget)}>New category</Button>}
        </div>
        {categories.length ? <ul className="divide-y border-y">{categories.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 break-words [overflow-wrap:anywhere]"><p className="font-semibold">{item.name}</p><p className="text-sm text-muted-foreground">{item.slug} · {item.isActive ? "Active" : "Inactive"}</p></div>
          {list.canManageCatalogue && <Button type="button" variant="outline" className={buttonClass} aria-label={`Edit category ${item.name}`}
            onClick={event => select({ kind: "category", id: item.id }, event.currentTarget)}>Edit</Button>}
        </li>)}</ul> : <p>No categories yet.</p>}
      </section>}
      {selection && <div ref={record} role="region" tabIndex={-1} className="min-w-0 scroll-mt-24 space-y-3" aria-label="Selected record">
        <Button type="button" variant="outline" className={buttonClass} onClick={() => {
          opener.current?.focus();
          select();
        }}>Close record</Button>
        {detailError && <p role="alert">{detailError} <button type="button" className="min-h-11 underline" onClick={reload}>Reload product</button></p>}
        {detailId && !product && !detailError && <p role="status">Loading product…</p>}
        {selection.kind === "product" && (!selection.id || product) && list.canManageCatalogue &&
          <ProductEditor key={`${product?.id ?? "new"}/${product?.updatedAt ?? ""}`} categories={categories} {...(product ? { product } : {})} {...editor} />}
        {selection.kind === "product" && details && list.canManageCatalogue && <VariantEditors details={details} {...editor} />}
        {selection.kind === "category" && (!selection.id || category) && list.canManageCatalogue &&
          <CategoryEditor key={`${category?.id ?? "new"}/${category?.updatedAt ?? ""}`} {...(category ? { category } : {})} {...editor} />}
        {selection.kind === "inventory" && product && details &&
          <InventoryEditor key={`${product.id}/${product.updatedAt}`} details={details} {...editor} />}
      </div>}
    </div>}
    </>}
  </div>;
}
