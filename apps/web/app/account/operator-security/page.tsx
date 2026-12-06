import type { Metadata } from "next";
import OperatorPasskeys from "@/components/account/OperatorPasskeys";

export const metadata: Metadata = { title: "Operator security", robots: { index: false } };

export default function OperatorSecurityPage() {
  return <OperatorPasskeys />;
}
