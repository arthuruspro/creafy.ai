import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  // ffmpeg-static resolves its binary from __dirname at runtime. Keep the package
  // external and trace the Linux binary into the video-status function.
  serverExternalPackages: ["ffmpeg-static"],
  outputFileTracingIncludes: {
    "/api/video-status": ["./node_modules/ffmpeg-static/**/*"],
    "/api/video-status/route": ["./node_modules/ffmpeg-static/**/*"],
  },
};

export default nextConfig;
