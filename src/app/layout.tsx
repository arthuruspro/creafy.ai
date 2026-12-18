import type { Metadata } from "next";
import { Rubik } from "next/font/google";
import Script from "next/script";
import AttributionCapture from "../components/AttributionCapture";
import "./globals.css";

const rubik = Rubik({
  subsets: ["latin"],
  variable: "--font-rubik",
  weight: ["300", "400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "Creafy",
  description:
    "Turn any script into a high-converting video ad with 300+ realistic AI actors. No filming, no editing, no hassle. Ready in 2 minutes. Trusted by 300+ brands.",
  icons: {
    icon: "/favicon.png",
  },
  metadataBase: new URL("https://creafy.ai"),
  openGraph: {
    title: "Creafy — Create Winning Video Ads with AI",
    description:
      "Write your script, pick an AI actor, and get a professional video ad in under 2 minutes. No camera, no crew, no editing. Start today.",
    url: "https://creafy.ai",
    siteName: "Creafy",
    type: "website",
    locale: "en_US",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Creafy — AI Video Ads in 2 Minutes",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Creafy — Create Winning Video Ads with AI",
    description:
      "Write your script, pick an AI actor, get a professional video ad in 2 minutes. Trusted by 300+ brands.",
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
  },
  keywords: [
    "AI video ads",
    "AI UGC",
    "AI actors",
    "video ad creator",
    "UGC ads",
    "AI ad generator",
    "video marketing",
    "AI advertising",
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <Script id="meta-pixel" strategy="afterInteractive">{`
          !function(f,b,e,v,n,t,s)
          {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
          n.callMethod.apply(n,arguments):n.queue.push(arguments)};
          if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
          n.queue=[];t=b.createElement(e);t.async=!0;
          t.src=v;s=b.getElementsByTagName(e)[0];
          s.parentNode.insertBefore(t,s)}(window, document,'script',
          'https://connect.facebook.net/en_US/fbevents.js');
          fbq('init', '2661842887675035');
          fbq('track', 'PageView');
        `}</Script>
        <noscript>
          <img
            height="1"
            width="1"
            style={{ display: "none" }}
            src="https://www.facebook.com/tr?id=2661842887675035&ev=PageView&noscript=1"
            alt=""
          />
        </noscript>
      </head>
      <body className={`${rubik.variable} antialiased`}>
        <AttributionCapture />
        {children}
      </body>
    </html>
  );
}
