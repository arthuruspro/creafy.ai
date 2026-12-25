"use client";

import { useState, useRef, useEffect, DragEvent } from "react";
import { buildPricingUrl } from "../../lib/attribution";

/* ═══════════════════════════════════════════
   ICONS
   ═══════════════════════════════════════════ */

const ProfileIcon = () => (
  <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#9A9AA8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="8" r="4" />
    <path d="M20 21a8 8 0 0 0-16 0" />
  </svg>
);

const PlayIcon = () => (
  <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#9A9AA8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="6,3 20,12 6,21" fill="#9A9AA8" stroke="none" />
  </svg>
);

const CloseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round">
    <path d="M18 6L6 18" />
    <path d="M6 6l12 12" />
  </svg>
);

const BigPlayIcon = () => (
  <svg width="80" height="80" viewBox="0 0 24 24" fill="none">
    <circle cx="12" cy="12" r="11" fill="rgba(0,0,0,0.6)" />
    <polygon points="9.5,7 17.5,12 9.5,17" fill="white" />
  </svg>
);

/* ═══════════════════════════════════════════
   BUTTON PROGRESS — text + percentage inside the button
   ═══════════════════════════════════════════ */

function ButtonProgress({ label, onDone }: { label: string; onDone: () => void }) {
  const [pct, setPct] = useState(0);

  useEffect(() => {
    setPct(0);
    const duration = 2800;
    const interval = 30;
    const totalSteps = duration / interval;
    let current = 0;
    const timer = setInterval(() => {
      current++;
      const val = Math.min(Math.round((current / totalSteps) * 100), 100);
      setPct(val);
      if (current >= totalSteps) {
        clearInterval(timer);
        setTimeout(onDone, 200);
      }
    }, interval);
    return () => clearInterval(timer);
  }, [label]);

  return (
    <span className="flex items-center gap-2 text-[13px] font-medium">
      <span className="animate-spin inline-block">⏳</span>
      {label}... {pct}%
    </span>
  );
}

/* ═══════════════════════════════════════════
   UPLOAD ZONE
   ═══════════════════════════════════════════ */

function UploadZone({
  title,
  label,
  accept,
  icon,
  file,
  preview,
  onFile,
  onClear,
  aspectClass,
}: {
  title: string;
  label: string;
  accept: string;
  icon: React.ReactNode;
  file: File | null;
  preview: string | null;
  onFile: (f: File) => void;
  onClear: () => void;
  aspectClass: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) onFile(f);
  };

  const isVideo = accept.startsWith("video");

  return (
    <div>
      <span className="block mb-2 text-[15px] font-bold text-[#252b37]">{title}</span>
    <div
      className={`relative w-full bg-white rounded-xl overflow-hidden transition-all ${aspectClass} ${
        file ? "border-2 border-[#E8E8EC]" : ""
      }`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      {file && preview ? (
        <>
          {isVideo ? (
            <video
              src={preview}
              className="absolute inset-0 w-full h-full object-cover"
              muted
              loop
              autoPlay
              playsInline
            />
          ) : (
            <img
              src={preview}
              alt="Preview"
              className="absolute inset-0 w-full h-full object-cover"
            />
          )}
          <button
            onClick={(e) => { e.stopPropagation(); onClear(); }}
            className="absolute top-3 right-3 w-8 h-8 bg-black/40 backdrop-blur-sm rounded-full flex items-center justify-center cursor-pointer hover:bg-black/60 transition-colors z-10"
          >
            <CloseIcon />
          </button>
        </>
      ) : (
        <div
          onClick={() => inputRef.current?.click()}
          className={`absolute inset-0 border-2 border-dashed rounded-xl flex flex-col items-center justify-center cursor-pointer transition-colors ${
            dragOver ? "border-[#4f7df3] bg-[#4f7df3]/5" : "border-[#C5C5D0] hover:border-[#9A9AA8]"
          }`}
        >
          {icon}
          <span className="mt-3 text-[18px] font-medium text-[#9A9AA8]">{label}</span>
        </div>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = "";
        }}
      />
    </div>
    </div>
  );
}

/* ═══════════════════════════════════════════
   UTM HELPER
   ═══════════════════════════════════════════ */

function getPricingUrlWithUtms(): string {
  return buildPricingUrl("home");
}

/* ═══════════════════════════════════════════
   RESULT POPUP (unclosable)
   ═══════════════════════════════════════════ */

function ResultPopup({ imagePreview }: { imagePreview: string | null }) {
  const [showWarning, setShowWarning] = useState(false);

  const handlePlay = () => {
    setShowWarning(true);
    setTimeout(() => {
      window.location.href = getPricingUrlWithUtms();
    }, 4000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center px-6">
      {/* Warning overlay — creafy style */}
      {showWarning && (
        <div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center px-6">
          <div className="bg-[#F6F6F8] rounded-3xl px-8 py-10 max-w-[360px] w-full text-center shadow-2xl">
            {/* Lock icon */}
            <div className="w-16 h-16 bg-[#1a1a1a] rounded-2xl flex items-center justify-center mx-auto mb-5">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>

            <h3 className="text-[28px] font-extrabold text-[#1a1a1a] tracking-tight mb-3">
              Your video is ready!
            </h3>
            <p className="text-[17px] text-[#555] font-medium leading-relaxed mb-7">
              Watch it now for just $29/mo.
            </p>

            {/* Loading bar */}
            <div className="w-full h-2.5 bg-[#E8E8EC] rounded-full overflow-hidden">
              <div className="h-full bg-[#1a1a1a] rounded-full animate-loading-bar" />
            </div>

            <p className="text-[14px] text-[#777] font-medium mt-4">
              Redirecting...
            </p>
          </div>
        </div>
      )}

      <div className="relative w-full max-w-[420px] rounded-2xl overflow-hidden">
        {/* Blurred image */}
        <div className="relative aspect-[4/3] w-full">
          {imagePreview ? (
            <img
              src={imagePreview}
              alt="Result"
              className="w-full h-full object-cover"
              style={{ filter: "blur(20px) brightness(0.7)", transform: "scale(1.1)" }}
            />
          ) : (
            <div className="w-full h-full bg-[#333]" />
          )}

          {/* Play button overlay */}
          <button
            onClick={handlePlay}
            className="absolute inset-0 flex flex-col items-center justify-center cursor-pointer group"
          >
            <div className="transform group-hover:scale-110 transition-transform">
              <BigPlayIcon />
            </div>
            <span className="mt-3 text-white/80 text-[15px] font-semibold">
              Tap to play your video
            </span>
          </button>
        </div>

        {/* Bottom bar */}
        <div className="bg-[#1a1a1a] px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 bg-white rounded-md flex items-center justify-center text-[#1a1a1a] text-[13px] font-extrabold">
              C
            </span>
            <span className="text-white/90 text-[14px] font-semibold">Your video is ready</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-2 h-2 bg-green-400 rounded-full animate-pulse" />
            <span className="text-green-400 text-[12px] font-medium">HD</span>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════
   PAGE
   ═══════════════════════════════════════════ */

const STEPS = [
  "Uploading video",
  "Extracting frames",
  "Generating preview",
];

export default function DemoPage() {
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [currentStep, setCurrentStep] = useState(-1);
  const [showPopup, setShowPopup] = useState(false);

  const handleImageFile = (f: File) => {
    setImageFile(f);
    setImagePreview(URL.createObjectURL(f));
  };

  const handleVideoFile = (f: File) => {
    setVideoFile(f);
    setVideoPreview(URL.createObjectURL(f));
  };

  const clearImage = () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImageFile(null);
    setImagePreview(null);
  };

  const clearVideo = () => {
    if (videoPreview) URL.revokeObjectURL(videoPreview);
    setVideoFile(null);
    setVideoPreview(null);
  };

  const advanceStep = () => {
    setCurrentStep((prev) => {
      const next = prev + 1;
      if (next >= STEPS.length) {
        // All steps done → show popup
        setShowPopup(true);
        setLoading(false);
        return -1;
      }
      return next;
    });
  };

  const handleGenerate = () => {
    setLoading(true);
    setCurrentStep(0);
  };

  return (
    <div className="min-h-screen bg-[#F6F6F8] flex flex-col">
      <div className="flex-1 flex flex-col items-center md:justify-center px-14 py-8 md:py-4">
        {/* Logo */}
        <div className="flex items-center gap-2 mb-8 md:mb-4">
          <span className="w-9 h-9 bg-[#1a1a1a] rounded-lg flex items-center justify-center text-white text-[20px] font-extrabold">
            C
          </span>
          <span className="text-[22px] font-extrabold text-[#1a1a1a] tracking-tight">
            creafy<span className="text-[#9A9AA8]">.ai</span>
          </span>
        </div>

        {/* Upload areas */}
        <div className="w-full max-w-[400px] md:max-w-[360px] flex flex-col gap-4 md:gap-3">
          {/* Image upload */}
          <UploadZone
            title="Character Image"
            label="Upload image"
            accept="image/*"
            icon={<ProfileIcon />}
            file={imageFile}
            preview={imagePreview}
            onFile={handleImageFile}
            onClear={clearImage}
            aspectClass="aspect-[4/3] md:aspect-[2/1]"
          />

          {/* Video upload */}
          <UploadZone
            title="Reference Video"
            label="Upload video"
            accept="video/*"
            icon={<PlayIcon />}
            file={videoFile}
            preview={videoPreview}
            onFile={handleVideoFile}
            onClear={clearVideo}
            aspectClass="aspect-[16/9] md:aspect-[3/1]"
          />

          {/* Generate button — progress steps appear INSIDE */}
          <button
            className="btn-dark w-full text-[16px] disabled:opacity-60"
            disabled={loading || !imageFile || !videoFile}
            onClick={handleGenerate}
          >
            {loading && currentStep >= 0 && currentStep < STEPS.length ? (
              <ButtonProgress
                key={currentStep}
                label={STEPS[currentStep]}
                onDone={advanceStep}
              />
            ) : (
              <span className="flex items-center gap-2">
                <span className="text-[18px]">✦</span>
                GENERATE
              </span>
            )}
          </button>
        </div>
      </div>

      <footer className="w-full py-4 px-6">
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[12px] text-[#888]">
          <a
            href="mailto:support@creafy.ai"
            className="hover:text-[#1a1a1a] transition-colors no-underline"
          >
            support@creafy.ai
          </a>
          <a href="/terms" className="hover:text-[#1a1a1a] transition-colors no-underline">
            Terms
          </a>
          <a href="/privacy-policy" className="hover:text-[#1a1a1a] transition-colors no-underline">
            Privacy
          </a>
          <span className="text-[12px] text-[#888]">© 2026 Mini Ecom Ltda</span>
        </div>
      </footer>

      {/* Result popup */}
      {showPopup && <ResultPopup imagePreview={imagePreview} />}
    </div>
  );
}
