import type {
  Metadata,
} from "next";
import { connection } from "next/server";

import {
  Geist_Mono,
  Rubik,
  Tomorrow,
} from "next/font/google";

import {
  Toaster,
} from "sonner";

import "./globals.css";

import AnnouncementBar from "@/components/layout/AnnouncementBar";
import Footer from "@/components/layout/Footer";
import FloatingWhatsApp from "@/components/layout/FloatingWhatsApp";
import Navbar from "@/components/layout/Navbar";
import StoreHydration from "@/components/providers/StoreHydration";
import { loadBusinessDetails } from "@/lib/business";

import {
  getCategories,
} from "@/lib/api/categories";

const rubik =
  Rubik({
    variable:
      "--font-rubik",

    weight: [
      "400",
      "500",
      "600",
    ],

    subsets: [
      "latin",
    ],
  });

const tomorrow =
  Tomorrow({
    variable:
      "--font-tomorrow",

    weight:
      "700",

    style: [
      "normal",
      "italic",
    ],

    subsets: [
      "latin",
    ],
  });

const geistMono =
  Geist_Mono({
    variable:
      "--font-geist-mono",

    subsets: [
      "latin",
    ],
  });

export const metadata: Metadata = {
  title: {
    default:
      "HotLap",

    template:
      "%s | HotLap",
  },

  description:
    "Premium RC cars, performance parts, 3D printed accessories, merchandise, and RC events.",

  applicationName:
    "HotLap",

  keywords: [
    "RC cars",
    "remote controlled cars",
    "RC parts",
    "RC accessories",
    "RC racing",
    "HotLap",
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children:
    React.ReactNode;
}>) {
  if (process.env.NEXT_PUBLIC_API_URL === "/api/v1") await connection();

  const [navigationCategories, business] = await Promise.all([
    getCategories()
      .then((response) =>
        response.categories.filter(
          (category) =>
            category.productCount >
            0,
        ),
      )
      .catch(() => []),
    loadBusinessDetails(),
  ]);

  return (
    <html
      lang="en"
      className={`dark ${rubik.variable} ${tomorrow.variable} ${geistMono.variable}`}
    >
      <body className="min-h-screen">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-background focus:px-4 focus:py-3 focus:font-semibold focus:text-foreground focus:ring-2 focus:ring-primary"
        >
          Skip to main content
        </a>
        <StoreHydration>
          <div className="flex min-h-screen flex-col">
            <AnnouncementBar />

            <Navbar
              categories={
                navigationCategories
              }
            />

            <div id="main-content" tabIndex={-1} className="flex-1 scroll-mt-24">
              {children}
            </div>

            <Footer categories={navigationCategories} settings={business} />
            <FloatingWhatsApp phone={business?.whatsappPhone} />
          </div>

          <Toaster
            richColors
            closeButton
            position="top-right"
            theme="dark"
          />
        </StoreHydration>
      </body>
    </html>
  );
}
