import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import ffmpegStatic from "ffmpeg-static";

export function ffmpegBinary(): string {
  if (!ffmpegStatic) throw new Error("ffmpeg-static binary is missing");
  return ffmpegStatic;
}

export async function runFfmpeg(args: string[]): Promise<void> {
  const binary = ffmpegBinary();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `ffmpeg exited ${code}`));
    });
  });
}

// Speech-to-speech needs the original audio. Re-encode to mp3; the video is untouched.
export async function extractAudioMp3(sourceUrl: string, destPath: string): Promise<void> {
  await runFfmpeg([
    "-y",
    "-nostdin",
    "-i",
    sourceUrl,
    "-vn",
    "-acodec",
    "libmp3lame",
    "-ar",
    "44100",
    "-ac",
    "2",
    destPath,
  ]);
}

// Copy the video stream. Only the new voice is encoded.
export async function muxVideoWithAudio(videoPath: string, audioPath: string, outPath: string): Promise<void> {
  await runFfmpeg([
    "-y",
    "-nostdin",
    "-i",
    videoPath,
    "-i",
    audioPath,
    "-c:v",
    "copy",
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-c:a",
    "aac",
    "-shortest",
    "-movflags",
    "+faststart",
    outPath,
  ]);
}

export async function downloadToFile(url: string, destPath: string): Promise<void> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
  await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), createWriteStream(destPath));
}
