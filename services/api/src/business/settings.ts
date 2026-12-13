import { z } from "zod";

export const businessSettingsId = 1;

const plain = (max: number, multiline = false) => z.string()
  .transform(value => value.replace(/\r\n/g, "\n").trim())
  .pipe(z.string().min(1).max(max).refine(value => (
    !/[<>\p{Cc}\p{Cf}]/u.test(multiline ? value.replaceAll("\n", "") : value)
  ), "Enter plain text."));

const phone = z.string().trim().regex(/^\+[1-9][0-9]{7,14}$/, "Use international format with + and digits.");
const email = z.string().trim().max(254).pipe(z.email());
const profilePath = /^\/[a-z0-9._-]+\/?$/i;

function social(hosts: readonly string[], path: RegExp = profilePath) {
  return z.string().trim().max(300).refine(value => {
    // Check the raw input as well as the parsed URL. URL parsing normalizes ports and slashes.
    const match = /^https:\/\/([a-z0-9.]+)(\/[a-z0-9@._/-]+)$/i.exec(value);
    return !!match && hosts.includes(match[1]!.toLowerCase()) && path.test(match[2]!) &&
      !match[2]!.split("/").some(part => part === "." || part === "..");
  }, "Enter an HTTPS profile URL for this social network.");
}

// Older ICU releases expose some renamed primary zones under their previous identifiers.
const currentNames: Record<string, string> = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Godthab": "America/Nuuk",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

const timezones = [...new Set([
  "UTC",
  ...Intl.supportedValuesOf("timeZone").map(zone => currentNames[zone] ?? zone),
  ...Array.from({ length: 14 }, (_, i) => `Etc/GMT-${i + 1}`),
  ...Array.from({ length: 12 }, (_, i) => `Etc/GMT+${i + 1}`),
])].sort();

export function timezoneOptions(at = new Date()) {
  return timezones.map(id => {
    const parts = id.replaceAll("_", " ").split("/");
    const city = parts.pop();
    const location = parts.length ? `${city}, ${parts.join(" / ")}` : id;
    const offset = new Intl.DateTimeFormat("en", { timeZone: id, timeZoneName: "longOffset" })
      .formatToParts(at).find(part => part.type === "timeZoneName")!.value;
    return { id, label: `${location} (${offset === "GMT" ? "GMT+00:00" : offset})` };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

const canonicalZones = new Map(timezones.map(zone => [zone.toLowerCase(), zone]));
export function canonicalTimezone(value: string): string | undefined {
  if (!/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/i.test(value)) return;
  const primary = canonicalZones.get(value.toLowerCase());
  if (primary) return primary;
  try {
    const resolved = new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
    return canonicalZones.get((currentNames[resolved] ?? resolved).toLowerCase());
  } catch {
    return undefined;
  }
}

const timezone = z.string().trim().max(80).transform((value, context) => {
  const zone = canonicalTimezone(value);
  if (zone) return zone;
  context.addIssue({ code: "custom", message: "Select a supported IANA timezone." });
  return z.NEVER;
});

const weekdays = z.enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]);
const time = z.string().regex(/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/, "Choose a valid time.");
const dailyHours = z.strictObject({ opensAt: time, closesAt: time })
  .refine(day => day.closesAt > day.opensAt, { message: "Closing time must be after opening time." }).nullable();
const weeklySchedule = z.record(weekdays, dailyHours).nullable();

const publicFields = {
  brandName: plain(100),
  legalName: plain(160).nullable(),
  description: plain(1200, true).nullable(),
  publicAddress: plain(500, true).nullable(),
  gstin: z.string().trim().toUpperCase()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, "Enter a 15-character GSTIN.").nullable(),
  businessPhone: phone.nullable(),
  supportPhone: phone.nullable(),
  whatsappPhone: phone.nullable(),
  generalEmail: email.nullable(),
  supportEmail: email.nullable(),
  instagramUrl: social(["instagram.com", "www.instagram.com"]).nullable(),
  facebookUrl: social(["facebook.com", "www.facebook.com"]).nullable(),
  youtubeUrl: social(["youtube.com", "www.youtube.com"],
    /^\/(?:@[a-z0-9._-]+|(?:channel|c|user)\/[a-z0-9._-]+)\/?$/i).nullable(),
  xUrl: social(["x.com", "www.x.com", "twitter.com", "www.twitter.com"]).nullable(),
  operatingHours: plain(300, true).nullable(),
  timezone: timezone.nullable(),
  weeklySchedule,
};

export const updateBusinessSettings = z.strictObject({
  ...publicFields,
  operatingHours: publicFields.operatingHours.optional(),
  weeklySchedule: weeklySchedule.optional(),
  revision: z.int().min(1).max(2_147_483_646),
}).refine(value => !(value.weeklySchedule || value.operatingHours) || value.timezone !== null, {
  path: ["timezone"], message: "Enter the timezone for the published hours.",
});

export const publicBusinessSelect = {
  brandName: true,
  legalName: true,
  description: true,
  publicAddress: true,
  gstin: true,
  businessPhone: true,
  supportPhone: true,
  whatsappPhone: true,
  generalEmail: true,
  supportEmail: true,
  instagramUrl: true,
  facebookUrl: true,
  youtubeUrl: true,
  xUrl: true,
  operatingHours: true,
  timezone: true,
  weeklySchedule: true,
} as const satisfies Record<keyof typeof publicFields, true>;
