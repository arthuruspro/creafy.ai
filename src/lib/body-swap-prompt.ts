/*
  P-Video-2-Pro Replace keeps source motion, camera, and background.
  With no instruction it only has the reference photo to decide identity.
  On a real job that omitted prompt, the source hair stayed and the face
  barely changed. Name hair in the default so an omitted client prompt
  still asks for the reference person's appearance.
  A caller prompt replaces this entirely.
*/
export const DEFAULT_BODY_SWAP_PROMPT =
  "Replace the person in the source video with the person in the reference image. Match that person's identity, including face, age, skin tone, hair color, hair length, and hairstyle. Preserve the source motion, camera, timing, and background.";

export function bodySwapProviderPrompt(userPrompt?: string): string {
  return userPrompt || DEFAULT_BODY_SWAP_PROMPT;
}
