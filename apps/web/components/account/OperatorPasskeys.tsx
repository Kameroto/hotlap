"use client";

import { useEffect, useState } from "react";
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/api/client";
import { useAuthStore } from "@/store/auth-store";

type Passkeys = {
  credentials: { id: string; createdAt: string }[];
  verified: boolean;
  grant: "ENROLL" | "RECOVER" | null;
};
type Registration = { purpose: "ENROLL" | "RECOVER" } | { purpose: "REPLACE"; credentialId: string };
const base = "/admin/mfa";
const post = (body: object) => ({ method: "POST", body: JSON.stringify(body) });

export default function OperatorPasskeys() {
  const role = useAuthStore(state => state.user?.role);
  const operator = role === "ADMIN" || role === "STAFF";
  const [passkeys, setPasskeys] = useState<Passkeys>();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!operator) return;
    let current = true;
    void apiRequest<Passkeys>(base).then(
      result => { if (current) setPasskeys(result); },
      () => { if (current) setError("Could not load operator security. Sign in again and retry."); },
    );
    return () => { current = false; };
  }, [operator]);

  async function start(registration?: Registration) {
    if (!browserSupportsWebAuthn()) {
      setError("This browser does not support passkeys.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (registration) {
        const { challengeId, options } = await apiRequest<{
          challengeId: string; options: PublicKeyCredentialCreationOptionsJSON;
        }>(`${base}/options`, post({ ...registration, password }));
        setPassword("");
        const credential = await startRegistration({ optionsJSON: options });
        await apiRequest(`${base}/finish`, post({ challengeId, credential }), { retryAfterRefresh: false });
        window.location.replace("/login");
      } else {
        const { challengeId, options } = await apiRequest<{
          challengeId: string; options: PublicKeyCredentialRequestOptionsJSON;
        }>(`${base}/options`, post({ purpose: "VERIFY" }));
        const credential = await startAuthentication({ optionsJSON: options });
        await apiRequest(`${base}/finish`, post({ challengeId, credential }), { retryAfterRefresh: false });
        window.location.reload();
      }
    } catch {
      setPassword("");
      setError("The passkey request could not be completed. If your session changed, sign in again.");
      setBusy(false);
    }
  }

  const canEnroll = passkeys && (passkeys.credentials.length === 0
    ? passkeys.grant === "ENROLL"
    : passkeys.verified && passkeys.credentials.length < 5);
  return (
    <section className="min-w-0 space-y-5 rounded-2xl border bg-card p-5 sm:p-7" aria-labelledby="operator-passkeys">
      <h1 id="operator-passkeys" className="break-words text-3xl font-semibold">Operator security</h1>
      {role && !operator && <p>Operator access is required.</p>}
      {operator && !passkeys && !error && <p role="status">Loading operator security</p>}
      {error && <p role="alert">{error}</p>}
      {passkeys && operator && (
        <div className="space-y-4">
          <p role="status">{passkeys.verified ? "This session is verified for operator access." : "Verify with a passkey before using operator tools."}</p>
          {passkeys.credentials.length > 0 && !passkeys.verified && (
            <Button type="button" disabled={busy} onClick={() => void start()}>Verify with a passkey</Button>
          )}
          {passkeys.credentials.length === 0 && !passkeys.grant && (
            <p>Ask the authorized database operator to approve first enrollment or recovery.</p>
          )}
          {(canEnroll || passkeys.verified || passkeys.grant === "RECOVER") && (
            <div className="max-w-sm space-y-2">
              <label htmlFor="operator-password">Current password</label>
              <input id="operator-password" type="password" autoComplete="current-password" maxLength={128}
                className="h-11 w-full rounded-lg border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-primary"
                disabled={busy} value={password} onChange={event => setPassword(event.target.value)} />
            </div>
          )}
          {canEnroll && <Button type="button" disabled={busy || !password}
            onClick={() => void start({ purpose: "ENROLL" })}>Add a passkey</Button>}
          {passkeys.grant === "RECOVER" && (
            <div className="space-y-2">
              <p>Recovery replaces all existing passkeys and signs out all sessions.</p>
              <Button type="button" disabled={busy || !password}
                onClick={() => void start({ purpose: "RECOVER" })}>Recover operator access</Button>
            </div>
          )}
          {passkeys.verified && passkeys.credentials.length > 0 && (
            <ul className="space-y-2" aria-label="Enrolled passkeys">
              {passkeys.credentials.map((credential, index) => (
                <li className="flex flex-wrap items-center gap-3" key={credential.id}>
                  <span>Passkey {index + 1} ({new Date(credential.createdAt).toLocaleDateString()})</span>
                  <Button type="button" variant="outline" disabled={busy || !password}
                    aria-label={`Replace passkey ${index + 1}`}
                    onClick={() => void start({ purpose: "REPLACE", credentialId: credential.id })}>Replace</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
