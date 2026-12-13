import Link from "next/link";

import type { BusinessDetails } from "@/lib/api/business-settings";
import { BusinessChannels, BusinessHours } from "@/components/shared/BusinessInformation";
import Container from "./Container";

type FooterLink = { href: string; label: string };

const customerLinks = [
  { href: "/contact", label: "Contact & support" },
  { href: "/account/orders", label: "My orders" },
  { href: "/account", label: "My account" },
  { href: "/wishlist", label: "Wishlist" },
];

const companyLinks = [
  { href: "/about", label: "About" },
  { href: "/events", label: "Upcoming and past events" },
];

const policyLinks = [
  { href: "/shipping", label: "Shipping" },
  { href: "/returns", label: "Returns & refunds" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
];

export default function Footer({ categories, settings }: {
  categories: { name: string; slug: string }[];
  settings: BusinessDetails | null;
}) {
  const brand = settings?.brandName ?? "HotLap";
  const shopLinks = [
    { href: "/products", label: "All products" },
    ...categories.slice(0, 3).map(({ name, slug }) => ({
      href: `/products?category=${encodeURIComponent(slug)}`, label: name,
    })),
    { href: "/cart", label: "Cart" },
  ];

  return (
    <footer className="mt-auto border-t border-white/8 bg-[#07090b]">
      <Container>
        <div className="grid grid-cols-1 gap-8 py-12 sm:grid-cols-2 lg:grid-cols-[1.4fr_repeat(4,minmax(0,1fr))]">
          <div className="min-w-0 space-y-3">
            <Link href="/" aria-label={`${brand} home`}
              className="inline-flex min-h-11 items-center rounded-sm font-heading text-2xl font-bold italic wrap-anywhere focus-visible:outline-2">
              {brand}
            </Link>
            <BusinessChannels settings={settings} />
            <BusinessHours settings={settings} />
          </div>
          <nav aria-label="Footer" className="col-span-1 grid grid-cols-2 gap-6 sm:col-span-2 lg:col-span-4 lg:grid-cols-4">
            <FooterColumn title="Shop" links={shopLinks} />
            <FooterColumn title="Customer care" links={customerLinks} />
            <FooterColumn title="Company" links={companyLinks} />
            <FooterColumn title="Store policies" links={policyLinks} />
          </nav>
        </div>
        <p className="border-t border-white/8 py-7 pr-14 text-sm wrap-anywhere text-muted-foreground">
          © {new Date().getFullYear()} {settings?.legalName ?? brand}
        </p>
      </Container>
    </footer>
  );
}

function FooterColumn({ title, links }: { title: string; links: FooterLink[] }) {
  return (
    <div className="min-w-0">
      <h2 className="mb-2 text-sm font-bold text-foreground">{title}</h2>
      <ul>
        {links.map(({ href, label }) => (
          <li key={href}>
            <Link href={href} className="inline-flex min-h-11 items-center rounded-sm text-sm wrap-anywhere text-muted-foreground hover:text-primary focus-visible:outline-2">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
