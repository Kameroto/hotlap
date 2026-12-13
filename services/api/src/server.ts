import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";

const worker = env.BACKGROUND_WORK_MODE === "worker";
const app = worker ? await (await import("./jobs/worker-server.js")).buildWorker() :
  await (await import("./app.js")).buildApp();

async function stopServer(
  signal: NodeJS.Signals,
): Promise<void> {
  app.log.info(
    {
      signal,
    },
    "Shutdown signal received",
  );

  try {
    await app.close();
    await prisma.$disconnect();

    app.log.info(
      "HotLap process stopped successfully",
    );

    process.exit(0);
  } catch (error) {
    app.log.error(
      {
        error,
      },
      "Failed to stop HotLap API cleanly",
    );

    process.exit(1);
  }
}

process.once("SIGINT", () => {
  void stopServer("SIGINT");
});

process.once("SIGTERM", () => {
  void stopServer("SIGTERM");
});

try {
  await app.listen({
    host: worker ? "127.0.0.1" : env.HOST,
    port: env.PORT,
  });

  app.log.info(
    {
      url: `http://localhost:${env.PORT}`,
      environment: env.NODE_ENV,
      process: worker ? "worker" : "api",
      webOrigin: env.WEB_ORIGIN,
    },
    "HotLap process started",
  );
} catch (error) {
  app.log.fatal(
    {
      error,
    },
    "HotLap API failed to start",
  );

  await prisma.$disconnect();

  process.exit(1);
}
