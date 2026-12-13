import { displaySchedule, zoneCity } from "@/lib/business-hours";
import type { BusinessDetails } from "@/lib/api/business-settings";

export function whatsappHref(phone: string | null | undefined) {
  return phone && /^\+[1-9][0-9]{7,14}$/.test(phone) ? `https://wa.me/${phone.slice(1)}` : null;
}

export function BusinessChannels({ settings, preview = false, showValues = false }: {
  settings: BusinessDetails | null; preview?: boolean; showValues?: boolean;
}) {
  if (!settings) return null;
  const whatsapp = whatsappHref(settings.whatsappPhone);
  const links = [
    { label: "WhatsApp", href: whatsapp, value: settings.whatsappPhone },
    { label: "Call support", href: settings.supportPhone && `tel:${settings.supportPhone}`, value: settings.supportPhone },
    { label: "Email support", href: settings.supportEmail && emailHref(settings.supportEmail), value: settings.supportEmail },
    { label: "Call the business", href: settings.businessPhone && `tel:${settings.businessPhone}`, value: settings.businessPhone },
    { label: "Email the business", href: settings.generalEmail && emailHref(settings.generalEmail), value: settings.generalEmail },
    { label: "Instagram", href: settings.instagramUrl, social: true },
    { label: "Facebook", href: settings.facebookUrl, social: true },
    { label: "YouTube", href: settings.youtubeUrl, social: true },
    { label: "X", href: settings.xUrl, social: true },
  ];
  const visible = links.filter((link, index) => link.href && links.findIndex(item => item.href === link.href) === index);
  if (!visible.length) return null;

  return <ul className="flex flex-wrap gap-x-5 text-sm">
    {visible.map(({ label, href, value, social }) => (
      <li key={label} className="min-w-0 wrap-anywhere">
        {preview ? <span className="block py-2">{label}{value && ` · ${value}`}</span> : (
          <a className="inline-flex min-h-11 items-center rounded-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2"
            href={href!} aria-label={social ? `${settings.brandName} on ${label}` : undefined}>
            <span>{label}{showValues && value && <span className="ml-2 font-normal text-muted-foreground">{value}</span>}</span>
          </a>
        )}
      </li>
    ))}
  </ul>;
}

function emailHref(address: string) {
  return `mailto:${encodeURIComponent(address).replace("%40", "@")}`;
}

function hoursText(settings: BusinessDetails) {
  const hours = settings.weeklySchedule ? displaySchedule(settings.weeklySchedule) : settings.operatingHours;
  return hours && [hours, settings.timezone && zoneCity(settings.timezone)].filter(Boolean).join("\n");
}

export function BusinessHours({ settings }: { settings: BusinessDetails | null }) {
  const hours = settings && hoursText(settings);
  if (!hours) return null;
  return <div className="text-sm">
    <h2 className="font-semibold">Operating hours</h2>
    <p className="mt-1 whitespace-pre-line wrap-anywhere text-muted-foreground">{hours}</p>
  </div>;
}

export function BusinessFacts({ settings }: { settings: BusinessDetails | null }) {
  if (!settings) return null;
  const facts = [
    { label: "Legal name", value: settings.legalName },
    { label: "Business address", value: settings.publicAddress },
    { label: "GSTIN", value: settings.gstin },
    { label: "Operating hours", value: hoursText(settings) },
  ].filter(fact => fact.value);
  if (!facts.length) return null;

  return <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
    {facts.map(({ label, value }) => (
      <div key={label} className="min-w-0">
        <dt className="text-sm font-semibold text-foreground">{label}</dt>
        <dd className="mt-1 text-sm whitespace-pre-line wrap-anywhere text-muted-foreground">{value}</dd>
      </div>
    ))}
  </dl>;
}
