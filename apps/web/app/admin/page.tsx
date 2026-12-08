import type { Metadata } from "next";
import { Suspense } from "react";
import AdminCatalogue from "@/components/admin/AdminCatalogue";
import AccountGuard from "@/components/auth/AccountGuard";
import Container from "@/components/layout/Container";
import Section from "@/components/layout/Section";

export const metadata: Metadata = { title: "Admin console", robots: { index: false, follow: false } };

export default function AdminPage() {
  return (
    <Suspense>
      <AccountGuard>
        <main className="min-w-0">
          <Section><Container><AdminCatalogue /></Container></Section>
        </main>
      </AccountGuard>
    </Suspense>
  );
}
