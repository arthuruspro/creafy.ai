import { NextResponse } from "next/server";
import { VOICE_CHANGER_VOICES } from "../../../lib/voice-changer-voices";

/*
  Voice Changer voices — the 41 WaveSpeed elevenlabs/voice-changer presets.
  Static catalog (no upstream call). Same dropdown shape as Talking Photo:
  voice_id, name, gender, preview_audio, plus accent and description.

  GET /api/voice-changer-voices
  { voices: [{ voice_id, name, gender, accent, description, preview_audio }] }

  voice_id is the WaveSpeed voice name (for example "Alicia"), sent back as
  target_voice_id on POST /api/face-swap and POST /api/body-swap.
*/

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "https://app.creafy.ai",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 200, headers: CORS_HEADERS });
}

export async function GET() {
  return NextResponse.json({ voices: VOICE_CHANGER_VOICES }, { headers: CORS_HEADERS });
}
