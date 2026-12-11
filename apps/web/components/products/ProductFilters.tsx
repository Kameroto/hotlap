"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { SlidersHorizontal } from "lucide-react";
import SiteOverlay from "@/components/layout/SiteOverlay";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/format-currency";
import { parseCataloguePrice } from "@/lib/product-catalog-query";
import type { ProductCatalogueQuery } from "@/types/product-catalog";
import type { ProductListResponse } from "@/types/product";

type Filters = Pick<ProductCatalogueQuery, "minimumPrice" | "maximumPrice" | "inStock">;
type Props = { query: ProductCatalogueQuery; facets: NonNullable<ProductListResponse["facets"]>; onApply: (filters: Filters) => void };

const thumbClass = "pointer-events-none absolute inset-x-0 top-0 h-9 w-full appearance-none bg-transparent focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:cursor-ew-resize [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-background [&::-webkit-slider-thumb]:bg-primary [&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:cursor-ew-resize [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-background [&::-moz-range-thumb]:bg-primary";

function FilterForm({ query, facets, onApply }: Props) {
  const [minText, setMinText] = useState(query.minimumPrice?.toString() ?? "");
  const [maxText, setMaxText] = useState(query.maximumPrice?.toString() ?? "");
  const [availability, setAvailability] = useState(query.inStock?.toString() ?? "");
  const [error, setError] = useState("");
  const id = useId();

  const floor = Math.floor(facets.minimumPrice ?? 0);
  const ceiling = Math.max(floor, Math.min(9_999_999_999.99, Math.ceil(facets.maximumPrice ?? floor)));
  const cap = (value: number) => Math.min(ceiling, Math.max(floor, value));
  const high = cap(parseCataloguePrice(maxText) ?? ceiling);
  const low = Math.min(high, cap(parseCataloguePrice(minText) ?? floor));
  const sliderMin = ((low - floor) / (ceiling - floor)) * 100;
  const sliderMax = ((high - floor) / (ceiling - floor)) * 100;
  const hasFilters = query.minimumPrice !== undefined || query.maximumPrice !== undefined || query.inStock !== undefined;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const minimumPrice = parseCataloguePrice(minText);
    const maximumPrice = parseCataloguePrice(maxText);
    if ((minText.trim() && minimumPrice === undefined) || (maxText.trim() && maximumPrice === undefined)) {
      setError("Enter prices in rupees with up to two decimal places.");
      return;
    }
    if (minimumPrice !== undefined && maximumPrice !== undefined && minimumPrice > maximumPrice) {
      setError("The maximum price must be at least the minimum price.");
      return;
    }
    setError("");
    onApply({ minimumPrice, maximumPrice, inStock: availability ? availability === "true" : undefined });
  }

  return (
    <form className="space-y-5" onSubmit={submit}>
      <fieldset className="min-w-0">
        <legend className="text-sm font-semibold">Price range</legend>
        {ceiling > floor && (
          <div className="relative mt-2 h-9">
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-2 top-4 h-1 rounded-full bg-white/20">
              <div className="absolute h-full rounded-full bg-primary" style={{ left: `${sliderMin}%`, right: `${100 - sliderMax}%` }} />
            </div>
            <input aria-label="Minimum price slider" aria-valuetext={formatCurrency(low)} type="range" className={thumbClass}
              min={floor} max={ceiling} step="any" value={low}
              onChange={event => setMinText(String(Math.min(high, Math.round(event.currentTarget.valueAsNumber * 100) / 100)))} />
            <input aria-label="Maximum price slider" aria-valuetext={formatCurrency(high)} type="range" className={thumbClass}
              min={floor} max={ceiling} step="any" value={high}
              onChange={event => setMaxText(String(Math.max(low, Math.round(event.currentTarget.valueAsNumber * 100) / 100)))} />
          </div>
        )}
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="min-w-0 text-sm">Min (₹)
            <input type="text" inputMode="decimal" maxLength={13} value={minText} placeholder={facets.minimumPrice?.toString()}
              onChange={event => setMinText(event.target.value)}
              aria-describedby={error ? `${id}-error` : undefined}
              className="mt-1 min-h-11 w-full min-w-0 rounded-md border border-border bg-background px-2" />
          </label>
          <label className="min-w-0 text-sm">Max (₹)
            <input type="text" inputMode="decimal" maxLength={13} value={maxText} placeholder={facets.maximumPrice?.toString()}
              onChange={event => setMaxText(event.target.value)}
              aria-describedby={error ? `${id}-error` : undefined}
              className="mt-1 min-h-11 w-full min-w-0 rounded-md border border-border bg-background px-2" />
          </label>
        </div>
        {error && <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
      </fieldset>
      <fieldset className="min-w-0">
        <legend className="text-sm font-semibold">Availability</legend>
        {[
          { value: "", label: "Any availability" },
          { value: "true", label: `In stock (${facets.inStock})` },
          { value: "false", label: `Out of stock (${facets.outOfStock})` },
        ].map(option => (
          <label key={option.value} className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
            <input type="radio" name="availability" value={option.value}
              checked={availability === option.value} onChange={() => setAvailability(option.value)} />
            {option.label}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11">Apply filters</Button>
        {hasFilters && <Button type="button" variant="outline" className="min-h-11" onClick={() => onApply({})}>Reset</Button>}
      </div>
    </form>
  );
}

export default function ProductFilters(props: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = () => setOpen(false);
  const { query } = props;
  const formKey = JSON.stringify([query.category, query.search, query.minimumPrice, query.maximumPrice, query.inStock]);

  return (
    <>
      <aside aria-label="Catalogue filters" className="hidden self-start rounded-2xl border border-white/10 bg-[#101316] p-4 lg:block">
        <FilterForm key={formKey} {...props} />
      </aside>
      <div className="lg:hidden">
        <Button ref={trigger} type="button" variant="outline" aria-haspopup="dialog" aria-expanded={open}
          aria-controls={`${id}-drawer`} onClick={() => setOpen(true)}>
          <SlidersHorizontal aria-hidden="true" className="size-4" /> Filters
        </Button>
        <SiteOverlay id={`${id}-drawer`} open={open} onClose={close} triggerRef={trigger} labelledBy={`${id}-heading`}>
          <div className="space-y-5 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id={`${id}-heading`} className="text-lg font-semibold">Filters</h2>
              <Button type="button" variant="ghost" onClick={close}>Close filters</Button>
            </div>
            {open && <FilterForm key={formKey} {...props} onApply={filters => { props.onApply(filters); close(); }} />}
          </div>
        </SiteOverlay>
      </div>
    </>
  );
}
