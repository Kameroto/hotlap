import type { FastifyRequest } from "fastify";
import type { z } from "zod";
import * as schemas from "./catalogue-schemas.js";
import { audit, authorizeAdmin, verifyMutationAuthority, type Permission } from "./security.js";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { isDatabaseConflict, rawSqlState } from "../utils/database-error.js";
import { ApiError } from "../utils/api-error.js";

export const conflict = (message: string) => new ApiError({ statusCode: 409, code: "CATALOGUE_CONFLICT", message });
export const missing = () => new ApiError({ statusCode: 404, code: "CATALOGUE_NOT_FOUND", message: "Catalogue record not found." });
export const stale = () => conflict("This record changed. Reload it before trying again.");

export function validate<Schema extends z.ZodType>(schema: Schema, input: unknown): z.output<Schema> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new ApiError({ statusCode: 400, code: "VALIDATION_ERROR", message: "Check the highlighted form values.",
    details: result.error.issues.map(({ path, message }) => ({ field: path.join("."), message })) });
}

export async function mutation<Result>(request: FastifyRequest, action: Permission, kind: "product" | "category" | "variant" | "banner",
  work: (tx: Prisma.TransactionClient) => Promise<{ id: string; result: Result; sourceId?: string }>) {
  const params = schemas.resourceId.safeParse(request.params);
  const variantParams = schemas.variantResourceId.safeParse(request.params);
  const resource = variantParams.success ? `variant:${variantParams.data.variantId}`
    : params.success ? `${kind}:${params.data.id}` : kind;
  await authorizeAdmin(request, action, resource);
  try {
    const { result } = await prisma.$transaction(async tx => {
      await verifyMutationAuthority(tx, request, action);
      const done = await work(tx);
      const destination = `${kind}:${done.id}`;
      const auditResource = done.sourceId ? `${destination} source=${kind}:${done.sourceId}` : destination;
      await audit(request, action, auditResource, "SUCCEEDED", tx);
      return done;
    });
    return result;
  } catch (error) {
    let failure = error;
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if ((error.code === "P2002" || rawSqlState(error) === "23505") && action !== "inventory.adjust" && kind !== "banner") {
        failure = conflict(kind === "category" ? "The category slug is already in use." : "The slug or SKU is already in use.");
      }
      if (isDatabaseConflict(error)) failure = stale();
    }
    await audit(request, action, resource, failure instanceof ApiError ? "DENIED" : "FAILED");
    throw failure;
  }
}

export function nextRevision(current: Date) {
  return new Date(Math.max(Date.now(), current.getTime() + 1));
}
