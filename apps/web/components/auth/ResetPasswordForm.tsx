"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { ApiClientError, resetPassword } from "@/lib/api/client";
import { resetPasswordSchema, type ResetPasswordFormValues } from "@/lib/auth-schema";

const fields = [
  { name: "password", label: "New password" },
  { name: "confirmation", label: "Confirm new password" },
] as const;

function subscribeToHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

export default function ResetPasswordForm() {
  const fragment = useSyncExternalStore(subscribeToHash, () => window.location.hash, () => "");
  const token = new URLSearchParams(fragment.slice(1)).get("token");
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } =
    useForm<ResetPasswordFormValues>({ resolver: zodResolver(resetPasswordSchema) });

  if (complete) {
    return <div className="space-y-4">
      <p role="status">Password updated. Sign in with your new password.</p>
      <Link className="underline" href="/login">Return to Login</Link>
    </div>;
  }

  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return <p>This reset link is invalid. <Link className="underline" href="/forgot-password">Request a new link</Link>.</p>;
  }

  return (
    <form className="space-y-5" noValidate onSubmit={handleSubmit(async ({ password }) => {
      setError(null);
      try {
        await resetPassword(token, password);
        window.history.replaceState(null, "", window.location.pathname);
        reset();
        setComplete(true);
      } catch (failure) {
        setError(failure instanceof ApiClientError ? failure.message : "Unable to reset your password. Try again later.");
      }
    })}>
      {fields.map(({ name, label }) => (
        <div key={name}>
          <label className="text-sm font-medium" htmlFor={`reset-${name}`}>{label}</label>
          <input type="password" autoComplete="new-password" id={`reset-${name}`}
            aria-invalid={Boolean(errors[name])}
            aria-describedby={errors[name] ? `reset-${name}-error` : undefined}
            className="mt-2 h-11 w-full rounded-lg border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-primary"
            {...register(name)} />
          {errors[name] && <p id={`reset-${name}-error`} className="mt-1 text-sm text-red-400">{errors[name]?.message}</p>}
        </div>
      ))}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <Button type="submit" disabled={isSubmitting} className="w-full">Update Password</Button>
      <Link className="text-sm underline" href="/forgot-password">Request a new link</Link>
    </form>
  );
}
