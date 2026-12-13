import "dotenv/config";

import { isIP } from "node:net";
import { z } from "zod";

const postgresUrl = (value: string) => URL.canParse(value) &&
  /^(postgresql|postgres):\/\//.test(value) && new URL(value).pathname.length > 1;
function postgresLogin(value: string) {
  try { return decodeURIComponent(new URL(value).username); }
  catch { return ""; }
}
const httpsRelay = (value: string) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.search;
};
const independentSecret = (value: string) =>
  /^[A-Za-z0-9_-]{43,}$/.test(value) && new Set(value).size >= 16 &&
  !/change.?me|replace|example|placeholder/i.test(value);

export const environmentSchema = z.object({
  NODE_ENV: z
    .enum([
      "development",
      "test",
      "production",
    ])
    .default("development"),

  HOST: z
    .string()
    .trim()
    .min(1)
    .default("0.0.0.0"),

  PORT: z.coerce
    .number()
    .int()
    .positive()
    .max(65535)
    .default(4000),

  BACKGROUND_WORK_MODE: z.enum(["embedded", "external", "worker"]).default("embedded"),

  WEB_ORIGIN: z
    .string()
    .url()
    .refine(value => URL.canParse(value) && new URL(value).origin === value && /^https?:/.test(value),
      "Configure an exact HTTP(S) origin with no trailing slash.")
    .default("http://localhost:3000"),

  TRUSTED_PROXY_CIDRS: z.string().default("").transform(value =>
    value.trim() ? value.split(",").map(entry => entry.trim()) : []
  ).refine(entries => entries.every(entry => {
    const [address, bits, extra] = entry.split("/");
    const ip = isIP(address ?? "");
    return ip !== 0 && extra === undefined && (bits === undefined ||
      (/^[1-9][0-9]*$/.test(bits) && Number(bits) <= (ip === 4 ? 32 : 128)));
  }), "Specify explicit proxy addresses or CIDRs."),

  LOG_LEVEL: z
    .enum([
      "fatal",
      "error",
      "warn",
      "info",
      "debug",
      "trace",
      "silent",
    ])
    .default("info"),

  DATABASE_URL: z
    .string()
    .trim()
    .min(
      1,
      "DATABASE_URL is required.",
    )
    .refine(
      postgresUrl,
      "DATABASE_URL must be a PostgreSQL connection string.",
    ),

  ACCESS_TOKEN_SECRET: z
    .string()
    .min(
      32,
      "ACCESS_TOKEN_SECRET must contain at least 32 characters.",
    ).optional(),

  ACCESS_TOKEN_EXPIRES_IN: z
    .string()
    .trim()
    .min(1)
    .regex(/^[1-9]\d*(s|m|h)$/, "Use a positive duration in seconds, minutes or hours.")
    .default("15m"),

  REFRESH_TOKEN_EXPIRES_DAYS: z.coerce
    .number()
    .int()
    .positive()
    .max(365)
    .default(30),

  PASSWORD_RESET_RELAY_URL: z.url().refine(httpsRelay, "Use an HTTPS relay URL with no credentials, query or fragment.").optional(),
  PASSWORD_RESET_RELAY_TOKEN: z.string().min(32).optional(),
  EMAIL_RELAY_URL: z.url().refine(httpsRelay, "Use an HTTPS relay URL with no credentials, query or fragment.").optional(),
  EMAIL_RELAY_TOKEN: z.string().min(32).optional(),
  EMAIL_OUTBOX_KEY: z.string().refine(value =>
    /^[A-Za-z0-9_-]{43}$/.test(value) && Buffer.from(value, "base64url").toString("base64url") === value &&
    independentSecret(value), "Use a generated 32-byte base64url key.").optional(),
  WORKER_DATABASE_URL: z.string().refine(postgresUrl, "Use a PostgreSQL connection string.").optional(),

  ONLINE_PAYMENTS_ENABLED: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  CASHFREE_MODE: z.enum(["sandbox", "production"]).optional(),
  CASHFREE_CLIENT_ID: z.string().regex(/^[!-~]+$/).optional(),
  CASHFREE_CLIENT_SECRET: z.string().regex(/^[!-~]+$/).min(16).optional(),
  PAYMENT_WEBHOOK_ORIGIN: z.url().refine(value => URL.canParse(value) &&
    value.startsWith("https://") && new URL(value).origin === value, "Configure an exact HTTPS API origin.").optional(),

  REFRESH_COOKIE_NAME: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]+$/)
    .default("hotlap_refresh_token"),
}).refine(
  value => {
    const settings = [value.CASHFREE_MODE, value.CASHFREE_CLIENT_ID,
      value.CASHFREE_CLIENT_SECRET, value.PAYMENT_WEBHOOK_ORIGIN];
    return settings.every(Boolean)
      ? value.WEB_ORIGIN.startsWith("https://")
      : !value.ONLINE_PAYMENTS_ENABLED && settings.every(setting => setting === undefined);
  },
  { path: ["ONLINE_PAYMENTS_ENABLED"], message: "Configure all Cashfree settings and an HTTPS storefront together." },
).refine(
  value => Boolean(value.PASSWORD_RESET_RELAY_URL) === Boolean(value.PASSWORD_RESET_RELAY_TOKEN),
  { path: ["PASSWORD_RESET_RELAY_URL"], message: "Configure both password reset relay settings or neither." },
).refine(
  value => Boolean(value.EMAIL_RELAY_URL) === Boolean(value.EMAIL_RELAY_TOKEN),
  { path: ["EMAIL_RELAY_URL"], message: "Configure both email relay settings or neither." },
).refine(
  value => !value.WORKER_DATABASE_URL || (value.BACKGROUND_WORK_MODE === "embedded" &&
    postgresUrl(value.DATABASE_URL) && postgresUrl(value.WORKER_DATABASE_URL) &&
    !!postgresLogin(value.WORKER_DATABASE_URL) &&
    postgresLogin(value.WORKER_DATABASE_URL) !== postgresLogin(value.DATABASE_URL)),
  { path: ["WORKER_DATABASE_URL"], message: "Use a separate restricted PostgreSQL worker principal." },
).refine(
  value => !(value.EMAIL_RELAY_URL || value.PASSWORD_RESET_RELAY_URL) || !!value.EMAIL_OUTBOX_KEY,
  { path: ["EMAIL_OUTBOX_KEY"], message: "Mail delivery requires an outbox encryption key." },
).refine(
  value => !value.EMAIL_OUTBOX_KEY || ![value.ACCESS_TOKEN_SECRET, value.EMAIL_RELAY_TOKEN,
    value.PASSWORD_RESET_RELAY_TOKEN, value.CASHFREE_CLIENT_SECRET].includes(value.EMAIL_OUTBOX_KEY),
  { path: ["EMAIL_OUTBOX_KEY"], message: "Use an encryption key distinct from authentication and provider secrets." },
).refine(
  value => value.NODE_ENV !== "production" || !(value.EMAIL_RELAY_URL || value.PASSWORD_RESET_RELAY_URL ||
    value.CASHFREE_MODE) || value.BACKGROUND_WORK_MODE !== "embedded" || !!value.WORKER_DATABASE_URL,
  { path: ["WORKER_DATABASE_URL"], message: "Production mail and Cashfree require a dedicated worker connection." },
).refine(
  value => !value.EMAIL_RELAY_TOKEN || value.NODE_ENV !== "production" ||
    (independentSecret(value.EMAIL_RELAY_TOKEN) && value.EMAIL_RELAY_TOKEN !== value.ACCESS_TOKEN_SECRET),
  { path: ["EMAIL_RELAY_TOKEN"], message: "Use a distinct generated base64url secret for the production relay." },
).refine(
  value => value.NODE_ENV !== "production" || value.WEB_ORIGIN.startsWith("https://"),
  { path: ["WEB_ORIGIN"], message: "Production requires an HTTPS storefront origin." },
).refine(
  value => value.BACKGROUND_WORK_MODE === "worker" ? value.ACCESS_TOKEN_SECRET === undefined :
    !!value.ACCESS_TOKEN_SECRET && (value.NODE_ENV !== "production" ||
      (independentSecret(value.ACCESS_TOKEN_SECRET) && value.ACCESS_TOKEN_SECRET !== value.PASSWORD_RESET_RELAY_TOKEN)),
  { path: ["ACCESS_TOKEN_SECRET"], message: "Production requires a distinct generated base64url signing secret." },
).refine(
  value => value.NODE_ENV !== "production" ||
    Number.parseInt(value.ACCESS_TOKEN_EXPIRES_IN, 10) *
      (value.ACCESS_TOKEN_EXPIRES_IN.endsWith("h") ? 3600 : value.ACCESS_TOKEN_EXPIRES_IN.endsWith("m") ? 60 : 1) <= 3600,
  { path: ["ACCESS_TOKEN_EXPIRES_IN"], message: "Production access tokens cannot exceed one hour." },
).refine(
  value => !value.PASSWORD_RESET_RELAY_TOKEN || value.NODE_ENV !== "production" ||
    (/^[A-Za-z0-9_-]{43,}$/.test(value.PASSWORD_RESET_RELAY_TOKEN) &&
      new Set(value.PASSWORD_RESET_RELAY_TOKEN).size >= 16 &&
      !/change.?me|replace|example|placeholder/i.test(value.PASSWORD_RESET_RELAY_TOKEN)),
  { path: ["PASSWORD_RESET_RELAY_TOKEN"], message: "Use a generated base64url secret for the production relay." },
);

const parsedEnvironment =
  environmentSchema.safeParse(process.env);

if (!parsedEnvironment.success) {
  console.error(
    "Invalid API environment configuration:",
    parsedEnvironment.error.flatten().fieldErrors,
  );

  throw new Error(
    "The HotLap API environment configuration is invalid.",
  );
}

export const env = parsedEnvironment.data;

export function accessTokenSecret(): string {
  if (!env.ACCESS_TOKEN_SECRET) throw new Error("Access token signing is unavailable in the worker.");
  return env.ACCESS_TOKEN_SECRET;
}

export type Environment = typeof env;
