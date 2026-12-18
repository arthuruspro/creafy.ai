"use client";

import { useLayoutEffect, useRef } from "react";
import { buildPricingUrl } from "../lib/attribution";

export default function PricingLink({
  className,
  children,
  refTag = "old",
}: {
  className?: string;
  children: React.ReactNode;
  refTag?: string;
}) {
  const anchorRef = useRef<HTMLAnchorElement>(null);

  const sync = () => {
    const href = buildPricingUrl(refTag, "/pricing");
    if (anchorRef.current) anchorRef.current.href = href;
    return href;
  };

  useLayoutEffect(() => {
    if (anchorRef.current) {
      anchorRef.current.href = buildPricingUrl(refTag, "/pricing");
    }
  }, [refTag]);

  return (
    <a
      ref={anchorRef}
      href="/pricing"
      className={className}
      onPointerDown={sync}
      onFocus={sync}
      onClick={(event) => {
        const href = sync();
        const plainClick =
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey;
        if (plainClick && event.currentTarget.getAttribute("href") !== href) {
          event.preventDefault();
          window.location.href = href;
        }
      }}
    >
      {children}
    </a>
  );
}
