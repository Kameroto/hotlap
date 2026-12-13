"use client";

import { MessageCircle } from "lucide-react";
import { usePathname } from "next/navigation";
import { whatsappHref } from "@/components/shared/BusinessInformation";

export default function FloatingWhatsApp({ phone }: { phone?: string | null }) {
  const pathname = usePathname();
  const href = whatsappHref(phone);
  // Keep the control off account and purchase flows, including the mobile product purchase bar.
  const publicPage = /^(?:\/|\/(?:products|about|contact|shipping|returns|terms|privacy)|\/events(?:\/[^/]+)?)$/.test(pathname);
  if (!href || !publicPage) return null;
  return (
    <a aria-label="Chat with us on WhatsApp" href={href}
      className="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 inline-flex size-12 items-center justify-center rounded-full bg-[#b8f3ca] text-[#10291a] shadow-lg hover:bg-[#ddfae7] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">
      <MessageCircle aria-hidden="true" className="size-6" />
    </a>
  );
}
