import { env } from "../config/env.js";
import type { OrderJobKind } from "./outbox.js";

export type EmailMessage = {
  id: string;
  kind: "REGISTER_LINK" | "RESET_LINK" | OrderJobKind;
  recipient: string;
  subject: string;
  text: string;
  resetUrl?: string;
};

export interface EmailProvider {
  orderEmail: boolean;
  send(message: EmailMessage): Promise<void>;
}

export type EmailConfiguration = { provider: EmailProvider; key: Buffer };

export function relayEmailProvider(url: string, token: string, legacy = false, transport: typeof fetch = fetch): EmailProvider {
  return {
    orderEmail: !legacy,
    async send(message) {
      const { id, recipient, subject, text, kind, resetUrl } = message;
      if (legacy && !resetUrl) throw new Error("Unsupported email type.");
      const response = await transport(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "idempotency-key": id },
        body: JSON.stringify(legacy ? { recipient, resetUrl } : { recipient, subject, text, kind }),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error("Email relay rejected delivery.");
    },
  };
}

export function configuredEmail(): EmailConfiguration | undefined {
  const url = env.EMAIL_RELAY_URL ?? env.PASSWORD_RESET_RELAY_URL;
  const token = env.EMAIL_RELAY_URL ? env.EMAIL_RELAY_TOKEN : env.PASSWORD_RESET_RELAY_TOKEN;
  if (!url || !token || !env.EMAIL_OUTBOX_KEY) return;
  return { provider: relayEmailProvider(url, token, !env.EMAIL_RELAY_URL), key: Buffer.from(env.EMAIL_OUTBOX_KEY, "base64url") };
}
