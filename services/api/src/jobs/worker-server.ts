import Fastify from "fastify";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { configuredCashfree } from "../payments/cashfree.js";
import { configuredEmail } from "./email.js";
import { startBackgroundWork } from "./worker.js";

export function buildWorker() {
  const app = Fastify({ logger: { level: env.LOG_LEVEL }, disableRequestLogging: true });
  startBackgroundWork(app, env.DATABASE_URL, configuredEmail(), configuredCashfree());
  app.get("/health", async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT id FROM public.background_jobs LIMIT 1`;
      return { status: "ok" };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });
  return app;
}
