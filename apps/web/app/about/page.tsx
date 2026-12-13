import type { Metadata } from "next";
import Link from "next/link";

import Container from "@/components/layout/Container";
import Section from "@/components/layout/Section";
import { BusinessFacts } from "@/components/shared/BusinessInformation";
import { buttonVariants } from "@/components/ui/button";
import { loadBusinessDetails } from "@/lib/business";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await loadBusinessDetails();
  return { title: `About ${settings?.brandName ?? "HotLap"}`, description: settings?.description ?? undefined };
}

export default async function AboutPage() {
  const settings = await loadBusinessDetails();
  return (
    <main className="overflow-x-clip bg-[#080a0c]">
      <Section className="border-b border-white/8">
        <Container>
          <div className="max-w-3xl space-y-6">
            <h1 className="hotlap-heading text-4xl wrap-anywhere sm:text-5xl">About {settings?.brandName ?? "HotLap"}</h1>
            {settings?.description && <p className="leading-8 whitespace-pre-line wrap-anywhere text-muted-foreground">{settings.description}</p>}
            <BusinessFacts settings={settings} />
            <div className="flex flex-wrap gap-3">
              <Link href="/products" className={buttonVariants({ size: "lg" })}>Shop RC products</Link>
              <Link href="/events" className={buttonVariants({ size: "lg", variant: "outline" })}>Browse events</Link>
              <Link href="/contact" className={buttonVariants({ size: "lg", variant: "outline" })}>Contact & support</Link>
            </div>
          </div>
        </Container>
      </Section>
    </main>
  );
}
