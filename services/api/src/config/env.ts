import "dotenv/config";

import { z } from "zod";

const environmentSchema = z.object({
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
    .default("http://localhost:3000"),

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
        value.startsWith("postgresql://") ||
        value.startsWith("postgres://"),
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

  REFRESH_COOKIE_NAME: z
    .string()
    .trim()
    .min(1)
    .default("hotlap_refresh_token"),
}).refine(
  value => Boolean(value.PASSWORD_RESET_RELAY_URL) === Boolean(value.PASSWORD_RESET_RELAY_TOKEN),
  { path: ["PASSWORD_RESET_RELAY_URL"], message: "Configure both password reset relay settings or neither." },
).refine(
  value => !value.PASSWORD_RESET_RELAY_URL || value.NODE_ENV !== "production" ||
    value.WEB_ORIGIN.startsWith("https://"),
  { path: ["WEB_ORIGIN"], message: "Password recovery requires an HTTPS storefront origin in production." },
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