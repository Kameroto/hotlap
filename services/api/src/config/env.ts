import "dotenv/config";

import { isIP } from "node:net";
import { z } from "zod";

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
      (value) =>
        URL.canParse(value) && /^(postgresql|postgres):\/\//.test(value) &&
        new URL(value).pathname.length > 1,
      "DATABASE_URL must be a PostgreSQL connection string.",
    ),

  ACCESS_TOKEN_SECRET: z
    .string()
    .min(
      32,
      "ACCESS_TOKEN_SECRET must contain at least 32 characters.",
    ),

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

  PASSWORD_RESET_RELAY_URL: z.url().refine(value => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.search;
  }, "Use an HTTPS relay URL with no credentials, query or fragment.").optional(),
  PASSWORD_RESET_RELAY_TOKEN: z.string().min(32).optional(),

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
  value => value.NODE_ENV !== "production" || value.WEB_ORIGIN.startsWith("https://"),
  { path: ["WEB_ORIGIN"], message: "Production requires an HTTPS storefront origin." },
).refine(
  value => value.NODE_ENV !== "production" || (
    /^[A-Za-z0-9_-]{43,}$/.test(value.ACCESS_TOKEN_SECRET) &&
    new Set(value.ACCESS_TOKEN_SECRET).size >= 16 &&
    !/change.?me|replace|example|placeholder/i.test(value.ACCESS_TOKEN_SECRET) &&
    value.ACCESS_TOKEN_SECRET !== value.PASSWORD_RESET_RELAY_TOKEN
  ),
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

export type Environment = typeof env;