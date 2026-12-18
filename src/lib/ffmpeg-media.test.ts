import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { extractAudioMp3, ffmpegBinary, muxVideoWithAudio, runFfmpeg } from "./ffmpeg-media.ts";

test("ffmpeg-static binary runs and can extract plus mux without re-encoding video", async () => {
  const binary = ffmpegBinary();
  const version = execFileSync(binary, ["-version"], { encoding: "utf8" });
  assert.match(version, /ffmpeg version/);

  const dir = await mkdtemp(path.join(tmpdir(), "creafy-ffmpeg-"));
  const source = path.join(dir, "in.mp4");
  const audio = path.join(dir, "voice.mp3");
  const output = path.join(dir, "out.mp4");
  try {
    await runFfmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=64x64:d=1",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono",
      "-shortest",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      source,
    ]);
    await extractAudioMp3(source, audio);
    await muxVideoWithAudio(source, audio, output);
    const probe = spawnSync(binary, ["-i", output, "-hide_banner"], { encoding: "utf8" });
    const info = `${probe.stdout || ""}\n${probe.stderr || ""}`;
    assert.match(info, /Video: h264/);
    assert.match(info, /Audio: aac/);
    assert.ok((await stat(output)).size > 0);

    const silent = path.join(dir, "silent.mp4");
    await runFfmpeg([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=64x64:d=1",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-an",
      silent,
    ]);
    await assert.rejects(() => extractAudioMp3(silent, path.join(dir, "missing.mp3")), /Source video has no audio/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
