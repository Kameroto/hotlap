"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { BusinessChannels, BusinessFacts } from "@/components/shared/BusinessInformation";
import { Button } from "@/components/ui/button";
import { getBusinessSettings, saveBusinessSettings, type BusinessDetails, type BusinessSettings } from "@/lib/api/business-settings";
import { ApiClientError } from "@/lib/api/client";
import { catalogueError, isCatalogueAccessError } from "@/lib/api/admin-catalogue";
import type { TimezoneOption } from "@/lib/business-hours";
import { BusinessHoursEditor } from "./BusinessHoursEditor";
import { fieldClass, panelClass } from "./AdminCatalogueEditors";

type Field = {
  name: Exclude<keyof BusinessDetails, "weeklySchedule" | "operatingHours" | "timezone">;
  label: string;
  max: number;
  type?: "email" | "tel" | "url";
  multiline?: boolean;
};

const groups: { label: string; fields: Field[] }[] = [
  { label: "Business information", fields: [
    { name: "brandName", label: "Brand name", max: 100 },
    { name: "legalName", label: "Public legal name", max: 160 },
    { name: "description", label: "About description", max: 1200, multiline: true },
    { name: "publicAddress", label: "Public business address", max: 500, multiline: true },
    { name: "gstin", label: "Public GSTIN", max: 15 },
  ] },
  { label: "Contact channels", fields: [
    { name: "businessPhone", label: "Business telephone", max: 16, type: "tel" },
    { name: "supportPhone", label: "Support telephone", max: 16, type: "tel" },
    { name: "whatsappPhone", label: "WhatsApp number", max: 16, type: "tel" },
    { name: "generalEmail", label: "General email", max: 254, type: "email" },
    { name: "supportEmail", label: "Support email", max: 254, type: "email" },
  ] },
  { label: "Social profiles", fields: [
    { name: "instagramUrl", label: "Instagram URL", max: 300, type: "url" },
    { name: "facebookUrl", label: "Facebook URL", max: 300, type: "url" },
    { name: "youtubeUrl", label: "YouTube URL", max: 300, type: "url" },
    { name: "xUrl", label: "X URL", max: 300, type: "url" },
  ] },
];

const fieldNames = groups.flatMap(group => group.fields.map(field => field.name));

export default function AdminBusinessSettings({ onAccessError }: { onAccessError: () => void }) {
  const router = useRouter();
  const [record, setRecord] = useState<BusinessSettings>();
  const [timezones, setTimezones] = useState<TimezoneOption[]>([]);
  const [draft, setDraft] = useState<BusinessDetails>();
  const [load, setLoad] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void getBusinessSettings(controller.signal).then(({ settings, timezones }) => {
      if (!controller.signal.aborted) {
        setTimezones(timezones);
        setRecord(settings);
        setDraft(settings);
      }
    }, failure => {
      if (controller.signal.aborted) return;
      if (isCatalogueAccessError(failure)) onAccessError();
      else setError(catalogueError(failure));
    });
    return () => controller.abort();
  }, [load, onAccessError]);

  function reload() {
    setError("");
    setNotice("");
    setFieldErrors({});
    setRecord(undefined);
    setDraft(undefined);
    setStale(false);
    setLoad(value => value + 1);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || !draft || saving || stale) return;
    setError("");
    setNotice("");
    setFieldErrors({});
    setSaving(true);
    try {
      const fields = Object.fromEntries(fieldNames.map(name => [
        name, draft[name]?.trim() || (name === "brandName" ? "" : null),
      ])) as Omit<BusinessDetails, "operatingHours" | "timezone" | "weeklySchedule">;
      const { settings } = await saveBusinessSettings({ ...fields, timezone: draft.timezone, weeklySchedule: draft.weeklySchedule, revision: record.revision });
      setRecord(settings);
      setDraft(settings);
      setNotice("Business settings published.");
      router.refresh();
    } catch (failure) {
      if (isCatalogueAccessError(failure) && !(failure instanceof ApiClientError && failure.code === "ORIGIN_FORBIDDEN")) {
        onAccessError();
      } else if (failure instanceof ApiClientError && failure.code === "VALIDATION_ERROR" && Array.isArray(failure.details)) {
        setFieldErrors(Object.fromEntries(failure.details.map(({ field, message }) => [field, message])));
        setError("Check the highlighted fields.");
      } else {
        setError(catalogueError(failure));
        setStale(failure instanceof ApiClientError && failure.code === "BUSINESS_SETTINGS_STALE");
      }
    } finally {
      setSaving(false);
    }
  }

  return <section aria-labelledby="business-settings-title" className="min-w-0 space-y-4">
    <h2 id="business-settings-title" className="text-xl font-semibold">Business settings</h2>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {(!draft && error || stale) && (
      <Button variant="outline" className="min-h-11" onClick={reload}>Reload settings</Button>
    )}
    {!draft && !error && <p role="status">Loading business settings…</p>}
    {draft && (
      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <form className={panelClass} onSubmit={save}>
          <p className="text-sm text-muted-foreground">Saving publishes these fields to the storefront. Leave optional channels blank to keep them hidden.</p>
          {groups.map(({ label, fields }) => (
            <fieldset key={label} disabled={saving || stale} className="my-5 min-w-0 border-t border-white/10">
              <legend className="pr-3 font-semibold">{label}</legend>
              {label === "Contact channels" && <p className="mt-2 text-sm text-muted-foreground">Enter phone numbers with +, country code and digits.</p>}
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                {fields.map(({ name, label: fieldLabel, max, multiline, type = "text" }) => {
                  const id = `business-${name}`;
                  const fieldError = fieldErrors[name];
                  const props = {
                    id,
                    name,
                    className: fieldClass,
                    maxLength: max,
                    value: draft[name] ?? "",
                    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                      const value = event.currentTarget.value;
                      setDraft(current => current && { ...current, [name]: value });
                      setFieldErrors(current => ({ ...current, [name]: "" }));
                    },
                    "aria-invalid": !!fieldError,
                    "aria-describedby": fieldError ? `${id}-error` : undefined,
                  };
                  return <div key={name} className={multiline ? "min-w-0 sm:col-span-2" : "min-w-0"}>
                    <label htmlFor={id} className="mb-1 block text-sm font-medium">{fieldLabel}</label>
                    {multiline ? <textarea {...props} rows={3} /> : <input {...props} type={type} required={name === "brandName"} />}
                    {fieldError && <p id={`${id}-error`} className="mt-1 text-sm text-destructive">{fieldError}</p>}
                  </div>;
                })}
              </div>
            </fieldset>
          ))}
          <BusinessHoursEditor timezone={draft.timezone} timezones={timezones} schedule={draft.weeklySchedule}
            legacy={draft.operatingHours} errors={fieldErrors} disabled={saving || stale}
            onZone={timezone => { setDraft({ ...draft, timezone }); setFieldErrors(fields => ({ ...fields, timezone: "" })); }}
            onSchedule={weeklySchedule => { setDraft({ ...draft, weeklySchedule }); setFieldErrors(fields => ({ ...fields, weeklySchedule: "" })); }} />
          <Button type="submit" className="min-h-11" disabled={saving || stale}>{saving ? "Publishing…" : "Publish business settings"}</Button>
          {notice && <p role="status" className="mt-3 text-sm text-primary">{notice}</p>}
        </form>
        <aside aria-labelledby="business-preview-title" className={`${panelClass} self-start space-y-4`}>
          <h3 id="business-preview-title" className="text-lg font-semibold">Public preview</h3>
          <p className="text-xl font-semibold wrap-anywhere">{draft.brandName}</p>
          {draft.description && <p className="text-sm whitespace-pre-line wrap-anywhere text-muted-foreground">{draft.description}</p>}
          <BusinessFacts settings={draft} />
          <BusinessChannels settings={draft} preview />
        </aside>
      </div>
    )}
  </section>;
}
