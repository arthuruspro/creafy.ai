"use client";

import { useState, useEffect, useRef } from "react";
import PricingLink from "../components/PricingLink";

/* ═══════════════════════════════════════════
   ICONS
   ═══════════════════════════════════════════ */

const SparkleIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z" fill="currentColor" />
  </svg>
);

/* ═══════════════════════════════════════════
   VIDEO CARD (with mute/unmute toggle)
   ═══════════════════════════════════════════ */

function VideoCard({ src, id, poster }: { src: string; id: string; poster?: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail !== id && videoRef.current) {
        videoRef.current.muted = true;
        setMuted(true);
      }
    };
    window.addEventListener("creafy-unmute", handler);
    return () => window.removeEventListener("creafy-unmute", handler);
  }, [id]);

  const toggleMute = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (videoRef.current) {
      const newMuted = !muted;
      if (!newMuted) {
        window.dispatchEvent(new CustomEvent("creafy-unmute", { detail: id }));
      }
      videoRef.current.muted = newMuted;
      setMuted(newMuted);
    }
  };

  return (
    <div
      className="relative rounded-2xl overflow-hidden bg-gray-200 aspect-[9/16] w-[41vw] md:w-[220px] shrink-0 cursor-pointer select-none"
      onClick={toggleMute}
      role="button"
      tabIndex={0}
    >
      <video
        ref={videoRef}
        src={src}
        autoPlay
        loop
        muted
        playsInline
        poster={poster}
        className="absolute inset-0 w-full h-full object-cover"
        style={{ pointerEvents: "none" }}
      />
      {/* Mute/Unmute indicator — Apple-style glass */}
      <div
        className="absolute top-3 right-3 w-9 h-9 bg-white/20 backdrop-blur-xl border border-white/30 rounded-full flex items-center justify-center z-10 transition-all shadow-lg pointer-events-none"
      >
        {muted ? (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <path d="M11 5L6 9H2v6h4l5 4V5z" fill="white" fillOpacity="0.85" />
            <path d="M16 9.5L21 14.5" stroke="white" strokeWidth="2" strokeLinecap="round" />
            <path d="M21 9.5L16 14.5" stroke="white" strokeWidth="2" strokeLinecap="round" />
          </svg>
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <path d="M11 5L6 9H2v6h4l5 4V5z" fill="white" fillOpacity="0.85" />
            <path d="M15.54 8.46a5 5 0 010 7.07" stroke="white" strokeWidth="2" strokeLinecap="round" />
            <path d="M19.07 4.93a10 10 0 010 14.14" stroke="white" strokeWidth="2" strokeLinecap="round" />
          </svg>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════
   HERO
   ═══════════════════════════════════════════ */

function Hero() {
  return (
    <section className="pt-8 md:pt-12 pb-6 bg-[#F6F6F8]">
      <div className="container-main text-center">
        {/* Main headline */}
        <h1 className="text-[36px] md:text-[52px] lg:text-[64px] font-extrabold text-[#1a1a1a] leading-[1.1] mb-5 tracking-tight">
          Create winning Ads{" "}
          <span className="gradient-text">with AI</span>
        </h1>

        {/* Subtitle */}
        <p className="text-[15px] md:text-[21px] text-[#444] mb-8">
          Write your script → Pick an actor → Generate video
        </p>

        {/* CTA */}
        <PricingLink className="inline-flex items-center gap-2 btn-dark text-[16px] px-10 py-4 w-full max-w-[340px] md:w-auto md:max-w-none">
          <SparkleIcon className="w-4 h-4" />
          Create your first ad now
        </PricingLink>
      </div>

      {/* Video Carousel (horizontal scroll on mobile, 4 videos) */}
      <div id="examples" className="mt-10 overflow-x-auto scrollbar-hide scroll-mt-8">
        <div className="flex gap-3 px-4 md:justify-center md:px-0 w-max md:w-full md:max-w-3xl md:mx-auto">
          {[
            { src: "/dp1.mp4", poster: "/dp1-poster.jpg" },
            { src: "/dp2.mp4", poster: "/dp2-poster.jpg" },
            { src: "/dp3.mp4", poster: "/dp3-poster.jpg" },
            { src: "/dp4.mp4", poster: "/dp4-poster.jpg" },
          ].map((v, i) => (
            <VideoCard key={i} src={v.src} id={`hero-${i}`} poster={v.poster} />
          ))}
        </div>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════
   BETTER VIDEO ADS (arcads hero section)
   ═══════════════════════════════════════════ */

function BetterVideoAds() {
  return (
    <section id="features" className="py-20 bg-white scroll-mt-8">
      <div className="container-main text-center">
        <h2 className="text-[32px] md:text-[44px] lg:text-[52px] font-extrabold text-[#1a1a1a] leading-[1.1] mb-5 tracking-tight">
          The fastest way to create{" "}
          <span className="gradient-text">video ads</span>
        </h2>
        <p className="text-[16px] md:text-[20px] text-[#888] max-w-3xl mx-auto mb-14 leading-relaxed">
          No tools, no timeline, no production headaches. Just 3 steps from idea to ad.
        </p>

        {/* 3 Feature Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[
            {
              step: "Step 1",
              title: "Write your script",
              img: "/step1a.webp",
            },
            {
              step: "Step 2",
              title: "Choose an actor",
              img: "/step2a.webp",
            },
            {
              step: "Step 3",
              title: "Launch your ad",
              img: "/step3a.webp",
            },
          ].map((card, i) => (
            <div key={i} className="bg-[#f8f8fa] rounded-2xl overflow-hidden text-left hover:shadow-md transition-shadow">
              <div className="aspect-[3/2] md:aspect-[4/3] overflow-hidden">
                <img src={card.img} alt={card.title} loading="lazy" className="w-full h-full object-cover" />
              </div>
              <div className="p-4 md:p-4 bg-[#5C7DEE] rounded-b-2xl">
                <h3 className="text-[18px] md:text-[17px] font-bold text-white flex items-center gap-2 md:whitespace-nowrap">
                  <span className="bg-[#1a1a1a] text-white text-[13px] font-extrabold px-2.5 py-1 rounded-md shrink-0">{card.step}</span>
                  {card.title}
                </h3>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════
   AI ACTORS
   ═══════════════════════════════════════════ */

function AIActors() {
  return (
    <section className="py-20 bg-[#f8f8fa]">
      <div className="container-main text-center">
        <h2 className="text-[28px] md:text-[42px] font-extrabold text-[#1a1a1a] mb-3 tracking-tight">
          The most realistic and captivating{" "}
          <span className="gradient-text">AI Actors</span>
        </h2>
        <p className="text-[16px] md:text-[18px] text-[#888] mb-8">
          The best AI UGC library with 1,000+ AI Actors
        </p>
        <PricingLink className="inline-flex items-center gap-2 btn-dark px-8 py-3.5 mb-14">
          <SparkleIcon className="w-4 h-4" />
          Create your first ad now
        </PricingLink>

        {/* Actors Showcase */}
        <div className="max-w-2xl mx-auto">
          <div className="rounded-2xl overflow-hidden">
            <img src="/ooo4.webp" alt="AI Actors showcase" loading="lazy" className="w-full h-full object-cover" />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════
   PRODUCT IN HAND
   ═══════════════════════════════════════════ */

function ProductInHand() {
  return (
    <section className="py-20 bg-white">
      <div className="container-main">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 items-center">
          {/* Text */}
          <div>
            <p className="text-[13px] text-[#667eea] font-semibold mb-3 uppercase tracking-wider">Avatar holding your product</p>
            <h2 className="text-[28px] md:text-[38px] font-extrabold text-[#1a1a1a] mb-4 tracking-tight leading-[1.15]">
              Create your own <span className="text-[#5C7DEE]">AI Actor</span>
            </h2>
            <p className="text-[16px] md:text-[18px] text-[#888] leading-relaxed mb-8">
              Generate a face and make them hold your product, show your app, and wear your clothes.
            </p>
            <PricingLink className="inline-flex items-center gap-2 btn-dark px-8 py-3.5">
              <SparkleIcon className="w-4 h-4" />
              Create your first ad now
            </PricingLink>
          </div>

          {/* Images */}
          <div className="grid grid-cols-2 gap-3">
            {["/ooo5.webp", "/ooo6.webp"].map((src, i) => (
              <div key={i} className="aspect-[3/4] rounded-2xl overflow-hidden">
                <img src={src} alt={`Product in hand ${i + 1}`} loading="lazy" className="w-full h-full object-cover" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════
   FOOTER
   ═══════════════════════════════════════════ */

function Footer() {
  return (
    <footer className="py-12 bg-[#F5F5F7]">
      <div className="container-main">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-10 md:gap-0">
          {/* Brand */}
          <div>
            <span className="flex items-center gap-2 text-[20px] font-extrabold text-[#1a1a1a] tracking-tight mb-3">
              <span className="w-8 h-8 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[18px] font-extrabold">C</span>
              creafy
            </span>
            <p className="text-[13px] text-[#888] max-w-[240px] leading-relaxed">
              Create winning video ads with AI actors.
            </p>
          </div>

          {/* Links */}
          <div className="flex gap-16">
            <div>
              <h4 className="text-[13px] font-semibold text-[#1a1a1a] mb-3">Product</h4>
              <ul className="space-y-2">
                <li>
                  <a href="#features" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Features</a>
                </li>
                <li>
                  <PricingLink className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Pricing</PricingLink>
                </li>
                <li>
                  <a href="#examples" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Examples</a>
                </li>
                <li>
                  <a href="/demo" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Demo</a>
                </li>
              </ul>
            </div>
            <div>
              <h4 className="text-[13px] font-semibold text-[#1a1a1a] mb-3">Company</h4>
              <ul className="space-y-2">
                <li>
                  <a href="#about" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">About</a>
                </li>
                <li>
                  <a href="mailto:support@creafy.ai" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Contact</a>
                </li>
              </ul>
            </div>
            <div>
              <h4 className="text-[13px] font-semibold text-[#1a1a1a] mb-3">Legal</h4>
              <ul className="space-y-2">
                <li>
                  <a href="/privacy-policy" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Privacy</a>
                </li>
                <li>
                  <a href="/terms" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Terms</a>
                </li>
                <li>
                  <a href="/terms#refunds" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Refund Policy</a>
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Bottom */}
        <div className="mt-10 pt-6 border-t border-[#ddd] flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <p className="text-[12px] text-[#999]">&copy; 2026 Creafy.ai · Mini Ecom Ltda. All rights reserved.</p>
          <div className="flex items-center gap-4">
            <a href="mailto:support@creafy.ai" className="text-[12px] text-[#999] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">support@creafy.ai</a>
          </div>
        </div>
      </div>
    </footer>
  );
}

/* ═══════════════════════════════════════════
   PAGE
   ═══════════════════════════════════════════ */

function TopNav() {
  return (
    <nav className="pt-6 pb-4 bg-[#F6F6F8]">
      <div className="container-main flex items-center justify-between">
        <span className="flex items-center gap-2 text-[22px] font-extrabold text-[#1a1a1a] tracking-tight">
          <span className="w-9 h-9 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[20px] font-extrabold">C</span>
          creafy
        </span>
        <a href="https://app.creafy.ai" className="text-[14px] font-medium text-[#555] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Log in</a>
      </div>
    </nav>
  );
}

export default function Home() {
  return (
    <main>
      <TopNav />
      <Hero />
      <BetterVideoAds />
      <ProductInHand />
      {/* Trusted by brands */}
      <section id="about" className="py-16 bg-white scroll-mt-8">
        <div className="container-main text-center">
          <h2 className="text-[26px] md:text-[36px] font-bold text-[#1a1a1a] mb-8">
            Trusted by 300+ brands making <span className="text-[#5C7DEE]">$100M+</span> in sales
          </h2>
          <img
            src="/empresas.webp"
            alt="Trusted brands"
            loading="lazy"
            className="w-full md:w-3/5 mx-auto h-auto"
          />
        </div>
      </section>

      <AIActors />
      <Footer />
    </main>
  );
}
