import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Creafy Grow",
  robots: { index: false, follow: false },
};

export default function GrowLayout({ children }: { children: React.ReactNode }) {
  return children;
}
