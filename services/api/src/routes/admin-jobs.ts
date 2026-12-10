import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { audit, authorizeAdmin, verifyMutationAuthority } from "../admin/security.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/api-error.js";

const pageSchema = z.strictObject({ page: z.coerce.number().int().min(1).max(1000).default(1) });
const targetSchema = z.strictObject({ jobId: z.uuid() });
type FailedJob = {
  id: string; kind: string; orderId: string | null; attempts: number;
  failedAt: Date; failureCode: string; canRetry: boolean;
};

export const adminJobRoutes: FastifyPluginAsync = async app => {
  app.get("/jobs/failed", async request => {
    await authorizeAdmin(request, "jobs.read", "jobs");
    const parsed = pageSchema.safeParse(request.query);
    if (!parsed.success) throw new ApiError({ statusCode: 400, code: "INVALID_JOB_PAGE", message: "Invalid job page." });
    const pageSize = 20;
    const page = parsed.data.page;
    return prisma.$transaction(async tx => {
      await verifyMutationAuthority(tx, request, "jobs.read");
      const jobs = await tx.$queryRaw<FailedJob[]>`
        SELECT * FROM public.failed_background_jobs ORDER BY "failedAt" DESC, id
        LIMIT ${pageSize + 1} OFFSET ${(page - 1) * pageSize}
      `;
      await audit(request, "jobs.read", "jobs", "SUCCEEDED", tx);
      return { jobs: jobs.slice(0, pageSize), page, hasMore: jobs.length > pageSize, canRetry: request.user.role === "ADMIN" };
    });
  });

  app.post("/jobs/:jobId/retry", async request => {
    await authorizeAdmin(request, "jobs.retry", "jobs");
    const target = targetSchema.safeParse(request.params);
    if (!target.success) throw new ApiError({ statusCode: 400, code: "INVALID_JOB_ID", message: "Invalid job ID." });
    const { jobId } = target.data;
    const resource = `job:${jobId}`;
    try {
      await prisma.$transaction(async tx => {
        await verifyMutationAuthority(tx, request, "jobs.retry");
        const [result] = await tx.$queryRaw<{ retried: boolean }[]>`
          SELECT public.retry_background_job(${jobId}::uuid) AS retried
        `;
        if (!result?.retried) throw new ApiError({ statusCode: 409, code: "JOB_RETRY_UNAVAILABLE", message: "This job is no longer available for retry." });
        await audit(request, "jobs.retry", resource, "SUCCEEDED", tx);
      });
      return { id: jobId };
    } catch (error) {
      await audit(request, "jobs.retry", resource, error instanceof ApiError ? "DENIED" : "FAILED");
      throw error;
    }
  });
};
