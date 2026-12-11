import { Prisma } from "../generated/prisma/client.js";

export function rawSqlState(error: unknown): string | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2010") return undefined;
  const adapter = error.meta?.driverAdapterError;
  const cause: unknown = adapter instanceof Error ? adapter.cause : null;
  if (cause && typeof cause === "object" && "originalCode" in cause && typeof cause.originalCode === "string") {
    return cause.originalCode;
  }
  return typeof error.meta?.code === "string" ? error.meta.code : undefined;
}

export function isDatabaseConflict(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === "P2034" || ["40001", "40P01"].includes(rawSqlState(error) ?? ""));
}
