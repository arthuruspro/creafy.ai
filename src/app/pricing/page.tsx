"use client";

import { useState, useRef, useEffect } from "react";

/* ═══════════════════════════════════════════
   ICONS
   ═══════════════════════════════════════════ */

const SparkleIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z" fill="currentColor" />
  </svg>
);

const CheckIcon = () => (
  <svg width="22" height="22" viewBox="0 0 20 20" fill="none">
    <path d="M5 10.5l4 4 6.5-7" stroke="#1a1a1a" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ChevronDown = ({ className = "" }: { className?: string }) => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none" className={className}>
    <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/* ═══════════════════════════════════════════
   VIDEO CARD (with mute/unmute toggle)
   ═══════════════════════════════════════════ */

let activeVideoId: string | null = null;

function PricingVideoCard({ src, id, priority = false }: { src: string; id: string; priority?: boolean }) {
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
      className="relative rounded-2xl overflow-hidden bg-gray-200 aspect-[9/16] w-[46vw] md:w-[200px] shrink-0 cursor-pointer select-none"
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
        preload={priority ? "auto" : "none"}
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
   SCROLLING VIDEO ROWS
   ═══════════════════════════════════════════ */

function VideoShowcase() {
  const row1Videos = ["/price1.mp4", "/price2.mp4", "/price3.mp4", "/price4.mp4", "/price5.mp4"];
  const row2Videos = ["/price6.mp4", "/price7.mp4", "/price8.mp4", "/price9.mp4", "/price10.mp4"];

  return (
    <section className="py-16 bg-[#F6F6F8] overflow-hidden">
      {/* Row 1 — scrolls left */}
      <div className="mb-4 overflow-hidden">
        <div className="flex gap-4 animate-scroll-left-slow" style={{ width: "max-content" }}>
          {[...row1Videos, ...row1Videos].map((src, i) => (
            <PricingVideoCard key={`r1-${i}`} src={src} id={`r1-${i}`} priority={true} />
          ))}
        </div>
      </div>
      {/* Row 2 — scrolls right */}
      <div className="overflow-hidden">
        <div className="flex gap-4 animate-scroll-right-slow" style={{ width: "max-content" }}>
          {[...row2Videos, ...row2Videos].map((src, i) => (
            <PricingVideoCard key={`r2-${i}`} src={src} id={`r2-${i}`} />
          ))}
        </div>
      </div>
    </section>
  );
}

/* ═══════════════════════════════════════════
   FAQ ACCORDION
   ═══════════════════════════════════════════ */

const faqData = [
  {
    q: "Can I see a demo?",
    a: "Yes! Check out the sample videos on this page. They were all generated by Creafy in under 2 minutes. What you see is what you get.",
  },
  {
    q: "Can I use the videos for commercial purposes?",
    a: "Absolutely. All videos generated with Creafy are fully licensed for commercial use, including paid advertising on any platform.",
  },
  {
    q: "Can I cancel anytime or get a refund?",
    a: "Yes, you can cancel your subscription at any time. If you're not satisfied within the first 7 days, we'll give you a full refund.",
  },
  {
    q: "Can AI hold my product?",
    a: "Yes! Our AI actors can hold and interact with your product. Just upload a photo of your product and the AI will naturally incorporate it into the video.",
  },
];

function FAQItem({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-b border-gray-200 last:border-b-0">
      <button
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between py-5 text-left"
      >
        <span className="text-[16px] md:text-[18px] font-semibold text-[#1a1a1a]">{q}</span>
        <ChevronDown className={`transition-transform duration-200 text-[#888] shrink-0 ml-4 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <p className="pb-5 text-[15px] text-[#666] leading-relaxed">{a}</p>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════
   TOP NAV
   ═══════════════════════════════════════════ */

function TopNav() {
  return (
    <nav className="pt-6 pb-4 bg-[#F6F6F8]">
      <div className="container-main flex items-center justify-between">
        <a href="/" className="flex items-center gap-2 text-[22px] font-extrabold text-[#1a1a1a] tracking-tight no-underline">
          <span className="w-9 h-9 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[20px] font-extrabold">C</span>
          creafy
        </a>
        <a href="https://app.creafy.ai" className="text-[14px] font-medium text-[#555] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">Log in</a>
      </div>
    </nav>
  );
}

/* ═══════════════════════════════════════════
   PRICING PAGE
   ═══════════════════════════════════════════ */

export default function PricingPage() {
  const [checkoutLoading, setCheckoutLoading] = useState(false);

  // Reseta loading quando usuario volta pra pagina (ex: voltou do Stripe)
  useEffect(() => {
    const reset = () => setCheckoutLoading(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  const handleCheckout = async () => {
    const eventId = `ic_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

    // Get fbp and fbc cookies
    const getCookie = (name: string) => {
      const match = document.cookie.match(new RegExp("(^| )" + name + "=([^;]+)"));
      return match ? match[2] : undefined;
    };
    const fbp = getCookie("_fbp");
    const fbc = getCookie("_fbc");

    // 1) Browser pixel — InitiateCheckout with event_id for dedup
    if (typeof window !== "undefined" && (window as any).fbq) {
      (window as any).fbq("track", "InitiateCheckout", {}, { eventID: eventId });
    }

    // 2) Server CAPI — same event_id for dedup
    fetch("/api/initiate-checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event_id: eventId, fbp, fbc }),
      keepalive: true,
    }).catch(() => {});

    // 3) Collect UTM params from sessionStorage
    const utmData: Record<string, string> = {};
    try {
      ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"].forEach((k) => {
        const v = sessionStorage.getItem("creafy_" + k);
        if (v) utmData[k] = v;
      });
    } catch {}

    // 4) Cria Checkout Session e redireciona pro Stripe
    //    Inclui UTMs + fbc/fbp pra atribuição correta no Facebook CAPI Purchase
    setCheckoutLoading(true);
    try {
      const checkoutBody: Record<string, any> = {};
      if (Object.keys(utmData).length > 0) checkoutBody.utm = utmData;
      if (fbc) checkoutBody.fbc = fbc;
      if (fbp) checkoutBody.fbp = fbp;
      // Captura fbclid da URL se disponível
      const fbclid = new URLSearchParams(window.location.search).get("fbclid");
      if (fbclid) checkoutBody.fbclid = fbclid;

      const res = await fetch("/api/create-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(checkoutBody),
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        // Fallback pro Payment Link se API falhar
        window.location.href = "https://buy.stripe.com/fZu3cweZcfkCf2Vdmpes003";
      }
    } catch (e) {
      // Fallback pro Payment Link se API falhar
      window.location.href = "https://buy.stripe.com/fZu3cweZcfkCf2Vdmpes003";
    }
  };

  return (
    <main>
      <TopNav />

      {/* Hero — Simple Pricing */}
      <section className="pt-6 md:pt-4 pb-4 bg-[#F6F6F8]">
        <div className="container-main text-center">
          <h1 className="text-[32px] md:text-[44px] font-extrabold text-[#1a1a1a] leading-[1.1] mb-5 md:mb-3 tracking-tight">
            Creafy Pro
          </h1>

          {/* Pricing Card */}
          <div className="max-w-xs mx-auto bg-white rounded-3xl shadow-lg border border-gray-100 overflow-hidden">
            {/* Price header */}
            <div className="px-8 pt-7 pb-5 md:pt-4 md:pb-3 text-center border-b border-gray-200">
              <div className="flex items-end justify-center gap-1.5">
                <span className="text-[18px] text-[#aaa] line-through mb-1.5">$69</span>
                <span className="text-[40px] md:text-[56px] font-extrabold text-[#1a1a1a] leading-none">$29</span>
                <span className="text-[18px] text-[#999] font-medium mb-1">/mo</span>
              </div>
              <p className="text-[14px] text-[#888] mt-1">billed monthly · cancel anytime</p>
            </div>

            {/* Features list */}
            <div className="px-8 py-6 md:py-4">
              <ul className="space-y-3.5 md:space-y-2.5 text-left">
                {[
                  "20 videos per month",
                  "Delivered in 2 minutes",
                  "1000+ AI actors & voices",
                  "Create your own actor",
                  "Face & body swap",
                  "35+ languages available",
                ].map((feat, i) => (
                  <li key={i} className="flex items-center gap-3">
                    <CheckIcon />
                    <span className="text-[15px] md:text-[16px] text-[#333]">{feat}</span>
                  </li>
                ))}
              </ul>

              {/* CTA */}
              <button onClick={handleCheckout} disabled={checkoutLoading} className="inline-flex items-center gap-2 btn-dark w-full justify-center mt-6 md:mt-4 text-[16px] py-4 md:py-3 cursor-pointer disabled:opacity-60 disabled:cursor-wait">
                {checkoutLoading ? (
                  <>Loading...</>
                ) : (
                  <>
                    <SparkleIcon className="w-4 h-4" />
                    Start for $29/mo
                  </>
                )}
              </button>
              <p className="mt-3 text-[12px] text-[#999] text-center">Extra videos at $1.90 each</p>
            </div>
          </div>
        </div>
      </section>

      {/* Video Showcase */}
      <VideoShowcase />

      {/* Trusted by brands */}
      <section className="py-16 bg-[#F6F6F8]">
        <div className="container-main text-center">
          <h2 className="text-[26px] md:text-[32px] font-bold text-[#1a1a1a] mb-8">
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

      {/* FAQ */}
      <section className="py-16 bg-[#F6F6F8]">
        <div className="container-main">
          <h2 className="text-[28px] md:text-[38px] font-extrabold text-[#1a1a1a] text-center mb-10 tracking-tight">
            Frequently asked questions
          </h2>
          <div className="max-w-2xl mx-auto bg-white rounded-2xl px-6 md:px-8 border border-gray-100 shadow-sm">
            {faqData.map((faq, i) => (
              <FAQItem key={i} q={faq.q} a={faq.a} />
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="py-12 bg-[#F5F5F7]">
        <div className="container-main">
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-10 md:gap-0">
            <div>
              <span className="flex items-center gap-2 text-[20px] font-extrabold text-[#1a1a1a] tracking-tight mb-3">
                <span className="w-8 h-8 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[18px] font-extrabold">C</span>
                creafy
              </span>
              <p className="text-[13px] text-[#888] max-w-[240px] leading-relaxed">
                Create winning video ads with AI actors in under 2 minutes.
              </p>
            </div>
            <div className="flex gap-16">
              <div>
                <h4 className="text-[13px] font-semibold text-[#1a1a1a] mb-3">Product</h4>
                <ul className="space-y-2">
                  {["Features", "Pricing", "Examples", "Languages"].map((item) => (
                    <li key={item}>
                      {item === "Pricing" ? (
                        <a href="/pricing" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">{item}</a>
                      ) : (
                        <span className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer">{item}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h4 className="text-[13px] font-semibold text-[#1a1a1a] mb-3">Company</h4>
                <ul className="space-y-2">
                  {["About", "Blog", "Contact", "Careers"].map((item) => (
                    <li key={item}>
                      <span className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer">{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h4 className="text-[13px] font-semibold text-[#1a1a1a] mb-3">Legal</h4>
                <ul className="space-y-2">
                  {["Privacy", "Terms", "Refund Policy"].map((item) => (
                    <li key={item}>
                      {item === "Privacy" ? (
                        <a href="/privacy-policy" className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer no-underline">{item}</a>
                      ) : (
                        <span className="text-[13px] text-[#888] hover:text-[#1a1a1a] transition-colors cursor-pointer">{item}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
          <div className="mt-10 pt-6 border-t border-[#ddd] flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <p className="text-[12px] text-[#999]">&copy; 2026 Creafy.ai. All rights reserved.</p>
            <div className="flex items-center gap-4">
              <span className="text-[12px] text-[#999] hover:text-[#1a1a1a] transition-colors cursor-pointer">support@creafy.ai</span>
            </div>
          </div>
        </div>
      </footer>
    </main>
  );
}
