"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { catalogueError, isCatalogueAccessError } from "@/lib/api/admin-catalogue";
import { apiRequest } from "@/lib/api/client";
import { formatOrderDate } from "@/lib/orders";
import { panelClass } from "./AdminCatalogueEditors";

type JobsPage = {
  jobs: { id: string; kind: string; orderId: string | null; attempts: number;
    failedAt: string; failureCode: string; canRetry: boolean }[];
  page: number;
  hasMore: boolean;
  canRetry: boolean;
};

const failures: Record<string, string> = {
  DELIVERY_FAILED: "Email delivery failed",
  PROCESSING_FAILED: "Job processing failed",
  LEASE_EXHAUSTED: "Worker did not finish the final attempt",
};

function jobLabel(kind: string) {
  // Job types are fixed server codes and carry no customer data.
  const labels: Record<string, string> = {
    REGISTER_REQUEST: "Registration request",
    RESET_REQUEST: "Password recovery request",
    REGISTER_LINK: "Registration link",
    RESET_LINK: "Password reset link",
    RESERVATION_EXPIRED: "Reservation expiry email",
    LATE_PAYMENT: "Late payment email",
  };
  const words = kind.toLowerCase().replaceAll("_", " ");
  return labels[kind] ?? (words.charAt(0).toUpperCase() + words.slice(1)) + " email";
}

export default function AdminJobs({ onAccessError }: { onAccessError: () => void }) {
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<JobsPage>();
  const [busy, setBusy] = useState<string>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const retryInFlight = useRef(false);

  function reload() { setVersion(value => value + 1); }

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<JobsPage>(`/admin/jobs/failed?page=${page}`, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setResult(data); },
      failure => {
        if (controller.signal.aborted) return;
        if (isCatalogueAccessError(failure)) onAccessError();
        else setError(catalogueError(failure));
      },
    );
    return () => controller.abort();
  }, [page, version, onAccessError]);

  async function retry(id: string) {
    if (retryInFlight.current) return;
    retryInFlight.current = true;
    setBusy(id);
    setError("");
    setNotice("");
    try {
      await apiRequest(`/admin/jobs/${encodeURIComponent(id)}/retry`, { method: "POST" }, { retryAfterRefresh: false });
      setNotice("Job queued for retry.");
      reload();
    } catch (failure) {
      if (isCatalogueAccessError(failure)) onAccessError();
      else setError(catalogueError(failure));
    } finally {
      setBusy(undefined);
      retryInFlight.current = false;
    }
  }

  const jobs = result?.page === page ? result.jobs : undefined;
  return <section className={panelClass} aria-labelledby="failed-jobs-title">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="failed-jobs-title" className="text-xl font-semibold">Failed jobs</h2>
      <Button type="button" variant="outline" onClick={() => { setError(""); reload(); }}>Refresh jobs</Button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {!jobs && !error && <p role="status">Loading failed jobs…</p>}
    {jobs?.length === 0 && <p>No failed jobs on this page.</p>}
    {!!jobs?.length && <ul aria-label="Failed job list" className="divide-y border-y">
      {jobs.map(job => <li key={job.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-semibold">{jobLabel(job.kind)}</p>
          <p className="text-sm">{failures[job.failureCode] ?? "Job failed"} · {job.attempts} attempts · {formatOrderDate(job.failedAt)}</p>
          <p className="text-sm text-muted-foreground">Job {job.id}{job.orderId && ` · Order ${job.orderId}`}</p>
        </div>
        {result?.canRetry && job.canRetry && <Button type="button" variant="outline" disabled={!!busy}
          onClick={() => void retry(job.id)} aria-label={`Retry ${jobLabel(job.kind)} ${job.id}`}>
          {busy === job.id ? "Queuing…" : "Retry job"}
        </Button>}
      </li>)}
    </ul>}
    {(page > 1 || result?.hasMore) && <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</Button>
      <span className="text-sm">Page {page}</span>
      <Button type="button" variant="outline" disabled={!jobs || !result?.hasMore} onClick={() => setPage(value => value + 1)}>Next</Button>
    </div>}
  </section>;
}
