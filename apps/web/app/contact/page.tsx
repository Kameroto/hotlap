import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, MapPin, Package, RotateCcw, UserRound } from "lucide-react";

import Container from "@/components/layout/Container";
import Section from "@/components/layout/Section";
import { BusinessChannels, BusinessFacts } from "@/components/shared/BusinessInformation";
import { loadBusinessDetails } from "@/lib/business";

export const metadata: Metadata = {
  title: "Contact & support",
  description: "Find contact details, order assistance and store policies.",
};

const supportPaths = [
  {
    icon: Package, title: "Orders", href: "/account/orders", label: "View your orders",
    description: "Sign in to track shipments, check payment status or request an eligible cancellation or return.",
  },
  {
    icon: UserRound, title: "Account & addresses", href: "/account", label: "Open your account",
    description: "Manage your profile and saved delivery addresses.",
  },
  {
    icon: MapPin, title: "Shipping", href: "/shipping", label: "Read the shipping policy",
    description: "Check available shipping methods and charges before you order.",
  },
  {
    icon: RotateCcw, title: "Returns & refunds", href: "/returns", label: "Read the returns policy",
    description: "Find information about cancellations, returns and refunds.",
  },
];

export default async function ContactPage() {
  const settings = await loadBusinessDetails();
  return (
    <main className="overflow-x-clip bg-[#080a0c]">
      <Section className="border-b border-white/8">
        <Container>
          <header className="max-w-3xl space-y-5">
            <h1 className="hotlap-heading text-4xl sm:text-5xl">Contact & support</h1>
            <BusinessChannels settings={settings} showValues />
            <BusinessFacts settings={settings} />
          </header>
        </Container>
      </Section>
      <Section>
        <Container>
          <section aria-labelledby="support-options-heading">
            <h2 id="support-options-heading" className="mb-6 text-2xl font-semibold">Order and account help</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {supportPaths.map(({ icon: Icon, title, description, href, label }) => (
                <article key={href} className="flex min-w-0 flex-col rounded-2xl border border-white/10 bg-[#101316] p-5">
                  <Icon aria-hidden="true" className="size-6 text-primary" />
                  <h3 className="mt-4 text-lg font-bold">{title}</h3>
                  <p className="mt-2 flex-1 text-sm leading-6 text-muted-foreground">{description}</p>
                  <Link href={href} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold text-primary hover:underline focus-visible:outline-2">
                    {label}<ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                  </Link>
                </article>
              ))}
            </div>
          </section>
        </Container>
      </Section>
    </main>
  );
}
