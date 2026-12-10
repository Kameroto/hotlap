"use client";

import Link from "next/link";
import { Banknote, PackageCheck, Pause, Play, Truck } from "lucide-react";
import { useState } from "react";

import Container from "@/components/layout/Container";

import styles from "./AnnouncementBar.module.css";

const announcements = [
  { text: "Free Shipping Above ₹5,000", Icon: Truck },
  { text: "COD Available", Icon: Banknote },
  { text: "Dispatch in 24 Hrs", Icon: PackageCheck },
];

export default function AnnouncementBar() {
  const [paused, setPaused] = useState(false);
  const ControlIcon = paused ? Play : Pause;

  return (
    <div role="region" aria-label="Store announcements" className="border-b border-primary/20 bg-[#101316]">
      <Container className="flex items-center gap-2">
        <Link
          href="/shipping"
          data-paused={paused}
          className={`${styles.viewport} flex min-w-0 flex-1 items-center rounded-xs text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary`}
        >
          <span className={styles.track}>
            {[false, true].map((duplicate) => (
              <span
                key={String(duplicate)}
                aria-hidden={duplicate || undefined}
                className={styles.group}
              >
                {announcements.map(({ text, Icon }) => (
                  <span key={text} className={`${styles.message} inline-flex items-center gap-1.5`}>
                    <Icon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                    {text}
                  </span>
                ))}
              </span>
            ))}
          </span>
        </Link>

        <button
          type="button"
          aria-label={paused ? "Resume announcements" : "Pause announcements"}
          onClick={() => setPaused(!paused)}
          className="grid size-8 shrink-0 place-items-center rounded text-primary outline-none hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary motion-reduce:hidden"
        >
          <ControlIcon aria-hidden="true" className="size-4" />
        </button>
      </Container>
    </div>
  );
}
