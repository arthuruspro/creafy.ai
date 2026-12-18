export type VoiceChangerVoice = {
  voice_id: string;
  name: string;
  gender: "female" | "male" | "neutral";
  accent: string;
  description: string;
  preview_audio: string;
};

// WaveSpeed elevenlabs/voice-changer preset names (41). voice_id is the value
// sent as voice_id. Preview URLs are the WaveSpeed docs audio links.
export const VOICE_CHANGER_VOICES: VoiceChangerVoice[] = [
  {
    "voice_id": "Adam",
    "name": "Adam",
    "gender": "male",
    "accent": "American",
    "description": "A bright tenor pitch that immediately cuts through. The delivery is brash and openly confident, speaking with unwavering certainty and a slightly aggressive self-assurance.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/pNInz6obpgDQGcFmaJgB/d6905d7a-dd26-4187-bfff-1bd3a5ea7cac.mp3"
  },
  {
    "voice_id": "Alice",
    "name": "Alice",
    "gender": "female",
    "accent": "British",
    "description": "Clear and engaging, friendly woman with a British accent suitable for e-learning.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/Xb7hH8MSUJpSbSDYk0k2/d10f7534-11f6-41fe-a012-2de1e482d336.mp3"
  },
  {
    "voice_id": "Alicia",
    "name": "Alicia",
    "gender": "female",
    "accent": "British",
    "description": "Polished Global Anchor.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/DNYvvkdiu5NYK2rSLwDL/58662aa8-3484-459c-9e79-31fe579b2045.mp3"
  },
  {
    "voice_id": "Aria",
    "name": "Aria",
    "gender": "female",
    "accent": "African-American",
    "description": "A middle-aged female with an African-American accent. Calm with a hint of rasp.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/9BWtsMINqrJLrRacOk9x/405766b8-1f4e-4d3c-aba1-6f25333823ec.mp3"
  },
  {
    "voice_id": "Baxter",
    "name": "Baxter",
    "gender": "male",
    "accent": "Australian",
    "description": "Medium low male tone with an Australian/New Zealand accent. Grounded and steady for documentary style narration.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/jSuBIjxMKhqIfb0wCK1F/b303c261-17fd-43e3-bd67-96365b33c6fb.mp3"
  },
  {
    "voice_id": "Bella",
    "name": "Bella",
    "gender": "female",
    "accent": "American",
    "description": "This voice is warm, bright, and professional, characterized by a Standard American accent and a polished, narrative quality. It features a medium-high pitch with crisp diction and a deliberate, rhythmic pace that makes it highly intelligible and engaging for long-form listening.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/hpp4J3VqNfWAUOO0d1Us/dab0f5ba-3aa4-48a8-9fad-f138fea1126d.mp3"
  },
  {
    "voice_id": "Bill",
    "name": "Bill",
    "gender": "male",
    "accent": "American",
    "description": "Friendly and comforting voice ready to narrate your stories.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/pqHfZKP75CvOlQylNhV4/d782b3ff-84ba-4029-848c-acf01285524d.mp3"
  },
  {
    "voice_id": "Brian",
    "name": "Brian",
    "gender": "male",
    "accent": "American",
    "description": "Middle-aged man with a resonant and comforting tone. Great for narrations and advertisements.",
    "preview_audio": "https://api.us.elevenlabs.io/v1/voices/nPczCjzI2devNBz1zQrb/previews/audio?payload=eyJ2b2ljZV9zb3VyY2UiOiJwcmVtYWRlIiwiZmlsZW5hbWUiOiIyZGQzZTcyYy00ZmQzLTQyZjEtOTNlYS1hYmM1ZDRlNWFhMWQubXAzIiwidGltZXN0YW1wIjoxNzg5OTIwMDAwMDAwMDAwfQ%3D%3D"
  },
  {
    "voice_id": "Caleb",
    "name": "Caleb",
    "gender": "male",
    "accent": "American",
    "description": "Down-to-earth with a slight smile in the tone. It’s a grounded, mid-range voice that works perfectly for “slice of life” stories or relatable brand messaging.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/AaOhDHYJ1XLZk74lXhdE/09516965-289e-4f78-9e36-569a22477d09.mp3"
  },
  {
    "voice_id": "Callum",
    "name": "Callum",
    "gender": "male",
    "accent": "American",
    "description": "Deceptively gravelly, yet unsettling edge.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/N2lVS1w4EtoT3dr4eOWO/ac833bd8-ffda-4938-9ebc-b0f99ca25481.mp3"
  },
  {
    "voice_id": "Charlie",
    "name": "Charlie",
    "gender": "male",
    "accent": "Australian",
    "description": "A young Australian male with a confident and energetic voice.",
    "preview_audio": "https://api.us.elevenlabs.io/v1/voices/IKne3meq5aSn9XLyUdCD/previews/audio?payload=eyJ2b2ljZV9zb3VyY2UiOiJwcmVtYWRlIiwiZmlsZW5hbWUiOiIxMDJkZTZmMi0yMmVkLTQzZTAtYTFmMS0xMTFmYTc1YzU0ODEubXAzIiwidGltZXN0YW1wIjoxNzg5OTIwMDAwMDAwMDAwfQ%3D%3D"
  },
  {
    "voice_id": "Charlotte",
    "name": "Charlotte",
    "gender": "female",
    "accent": "Swedish",
    "description": "Sensual and raspy, she’s ready to voice your temptress in video games.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/XB0fDUnXU5powFXDhCwa/942356dc-f10d-4d89-bda5-4f8505ee038b.mp3"
  },
  {
    "voice_id": "Chris",
    "name": "Chris",
    "gender": "male",
    "accent": "American",
    "description": "Natural and real, this down-to-earth voice is great across many use-cases.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/iP95p4xoKVk53GoZ742B/3f4bde72-cc48-40dd-829f-57fbf906f4d7.mp3"
  },
  {
    "voice_id": "Daniel",
    "name": "Daniel",
    "gender": "male",
    "accent": "British",
    "description": "A strong voice perfect for delivering a professional broadcast or news story.",
    "preview_audio": "https://api.us.elevenlabs.io/v1/voices/onwK4e9ZLuTAKqWW03F9/previews/audio?payload=eyJ2b2ljZV9zb3VyY2UiOiJwcmVtYWRlIiwiZmlsZW5hbWUiOiI3ZWVlMDIzNi0xYTcyLTRiODYtYjMwMy01ZGNhZGMwMDdiYTkubXAzIiwidGltZXN0YW1wIjoxNzg5OTIwMDAwMDAwMDAwfQ%3D%3D"
  },
  {
    "voice_id": "Darian",
    "name": "Darian",
    "gender": "male",
    "accent": "American",
    "description": "Warm, grounded male baritone. Natural and confident for storytelling and brand reads.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/gOupLcAkjEnguROwi4oS/AyYfK0CnNPq37Rzj9jA3.mp3"
  },
  {
    "voice_id": "Eddie",
    "name": "Eddie",
    "gender": "male",
    "accent": "American",
    "description": "Clear, melodic male tenor. Patient and exceptionally polite, designed for instructional IVR systems and supportive customer-facing tutorials.",
    "preview_audio": "https://api.us.elevenlabs.io/v1/voices/l7kNoIfnJKPg7779LI2t/previews/audio?payload=eyJ2b2ljZV9zb3VyY2UiOiJjdXN0b20iLCJ3b3Jrc3BhY2VfaWQiOiIxZGEwNmVhNjc5YTU0OTc1YWQ5NmEyMjIxZmU2NTMwZCIsImZpbGVuYW1lIjoiWmZseHllQVJEOGlMOEhuTXdQN3QubXAzIiwidGltZXN0YW1wIjoxNzg5OTIzNjAwMDAwMDAwfQ%3D%3D"
  },
  {
    "voice_id": "Elara",
    "name": "Elara",
    "gender": "female",
    "accent": "American",
    "description": "Clean, bright female tone. Polished and clear for professional narration and product demos.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/WQP7cQUF5aAS6Axh5yaa/bG5JpSVsfxR6bgeyRnzk.mp3"
  },
  {
    "voice_id": "Eldrin",
    "name": "Eldrin",
    "gender": "male",
    "accent": "British",
    "description": "Gritty mid range baritone with a modern British accent. Clear, controlled, and trustworthy for narration and explainers.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/6WwXjDDEMyNmFG95zycZ/RT3f2jFU3dCgQQwtz3dC.mp3"
  },
  {
    "voice_id": "Elowen",
    "name": "Elowen",
    "gender": "female",
    "accent": "American",
    "description": "Bright, smooth female tone. Young and lively, with clear diction for modern narration and promos.",
    "preview_audio": "https://api.us.elevenlabs.io/v1/voices/dvbL7qkNGZY1IqPGZAjM/previews/audio?payload=eyJ2b2ljZV9zb3VyY2UiOiJjdXN0b20iLCJ3b3Jrc3BhY2VfaWQiOiIxZGEwNmVhNjc5YTU0OTc1YWQ5NmEyMjIxZmU2NTMwZCIsImZpbGVuYW1lIjoibHdiVTFRZ0x1R1U3NWhvRG5WZFkubXAzIiwidGltZXN0YW1wIjoxNzg5OTIzNjAwMDAwMDAwfQ%3D%3D"
  },
  {
    "voice_id": "Eric",
    "name": "Eric",
    "gender": "male",
    "accent": "American",
    "description": "A smooth tenor pitch from a man in his 40s - perfect for agentic use cases.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/cjVigY5qzO86Huf0OWal/d098fda0-6456-4030-b3d8-63aa048c9070.mp3"
  },
  {
    "voice_id": "Finley",
    "name": "Finley",
    "gender": "male",
    "accent": "British",
    "description": "Crisp, clear, and unflappable. This rhythmic British voice provides a sense of authority and flow for complex explainers.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/uxut3IsZzAX3ycGl84pJ/58652fb7-82bb-4523-8620-5f7325b27d01.mp3"
  },
  {
    "voice_id": "Florence",
    "name": "Florence",
    "gender": "female",
    "accent": "British",
    "description": "Sophisticated and lyrical, this voice flows like a steady stream. Perfect for immersive audiobooks or historical documentaries where the tone needs to be both grand and intimate.",
    "preview_audio": "https://api.us.elevenlabs.io/v1/voices/22N9cF8z0o7y23njdyaY/previews/audio?payload=eyJ2b2ljZV9zb3VyY2UiOiJjdXN0b20iLCJ3b3Jrc3BhY2VfaWQiOiIxZGEwNmVhNjc5YTU0OTc1YWQ5NmEyMjIxZmU2NTMwZCIsImZpbGVuYW1lIjoiRjNzaE92TnhxaWRCOHBrZUdUWUsubXAzIiwidGltZXN0YW1wIjoxNzg5OTIzNjAwMDAwMDAwfQ%3D%3D"
  },
  {
    "voice_id": "George",
    "name": "George",
    "gender": "male",
    "accent": "British",
    "description": "Warm resonance that instantly captivates listeners.",
    "preview_audio": "https://api.us.elevenlabs.io/v1/voices/JBFqnCBsd6RMkjVDRZzb/previews/audio?payload=eyJ2b2ljZV9zb3VyY2UiOiJwcmVtYWRlIiwiZmlsZW5hbWUiOiJlNjIwNmQxYS0wNzIxLTQ3ODctYWFmYi0wNmE2ZTcwNWNhYzUubXAzIiwidGltZXN0YW1wIjoxNzg5OTIwMDAwMDAwMDAwfQ%3D%3D"
  },
  {
    "voice_id": "Harry",
    "name": "Harry",
    "gender": "male",
    "accent": "American",
    "description": "An animated warrior ready to charge forward.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/SOYHLrjzK2X1ezoPC6cr/86d178f6-f4b6-4e0e-85be-3de19f490794.mp3"
  },
  {
    "voice_id": "Jade",
    "name": "Jade",
    "gender": "female",
    "accent": "American",
    "description": "High-energy, unpredictable female voice. Features rapid-fire delivery and a playful, erratic cadence for “Gen-Z” marketing and avant-garde media.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/g7LVvkPWALzPxOQbF6OE/ZglHE6CY6Su9USd2h7sU.mp3"
  },
  {
    "voice_id": "Jessica",
    "name": "Jessica",
    "gender": "female",
    "accent": "American",
    "description": "Young and popular, this playful American female voice is perfect for trendy content.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/cgSgspJ2msm6clMCkdW9/56a97bf8-b69b-448f-846c-c3a11683d45a.mp3"
  },
  {
    "voice_id": "Kaelen",
    "name": "Kaelen",
    "gender": "male",
    "accent": "American",
    "description": "Rugged, gravelly male bass-baritone. Intense and textured, perfect for cinematic trailers or hardened character monologues.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/10NkTYmU7tSz3Kkl3Lex/Izw3uUEUt4DKcvYtVF5B.mp3"
  },
  {
    "voice_id": "Laura",
    "name": "Laura",
    "gender": "female",
    "accent": "American",
    "description": "This young adult female voice delivers sunny enthusiasm with a quirky attitude.",
    "preview_audio": "https://api.us.elevenlabs.io/v1/voices/FGY2WhTYpPnrIDTdsKH5/previews/audio?payload=eyJ2b2ljZV9zb3VyY2UiOiJwcmVtYWRlIiwiZmlsZW5hbWUiOiI2NzM0MTc1OS1hZDA4LTQxYTUtYmU2ZS1kZTEyZmU0NDg2MTgubXAzIiwidGltZXN0YW1wIjoxNzg5OTIwMDAwMDAwMDAwfQ%3D%3D"
  },
  {
    "voice_id": "Lawrence",
    "name": "Lawrence",
    "gender": "male",
    "accent": "American",
    "description": "Crisp, energetic male with a resonant tone. Articulate and engaging for educational content and high-energy commercial voiceovers.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/ktkP7Nsj67dw2zcplQYt/HLqkY4HmHjsgYkZUS8Fj.mp3"
  },
  {
    "voice_id": "Liam",
    "name": "Liam",
    "gender": "male",
    "accent": "American",
    "description": "A young adult with energy and warmth - suitable for reels and shorts.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/TX3LPaxmHKxFdv7VOQHJ/63148076-6363-42db-aea8-31424308b92c.mp3"
  },
  {
    "voice_id": "Lily",
    "name": "Lily",
    "gender": "female",
    "accent": "British",
    "description": "Velvety British female voice delivers news and narrations with warmth and clarity.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/pFZP5JQG7iQjIQuC4Bku/89b68b35-b3dd-4348-a84a-a3c13a3c2b30.mp3"
  },
  {
    "voice_id": "Maisie",
    "name": "Maisie",
    "gender": "female",
    "accent": "American",
    "description": "Warm, approachable female alto. Bright and unpretentious for “girl-next-door” commercials and relatable social media content.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/QtY3JBOUKEB5xzrRfOKc/sxNrxFKYQqJM2twaupIl.mp3"
  },
  {
    "voice_id": "Matilda",
    "name": "Matilda",
    "gender": "female",
    "accent": "American",
    "description": "A professional woman with a pleasing alto pitch. Suitable for many use cases.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/XrExE9yKIg1WjnnlVkGX/b930e18d-6b4d-466e-bab2-0ae97c6d8535.mp3"
  },
  {
    "voice_id": "River",
    "name": "River",
    "gender": "neutral",
    "accent": "American",
    "description": "A relaxed, neutral voice ready for narrations or conversational projects.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/SAz9YHcvj6GT2YYXdXww/e6c95f0b-2227-491a-b3d7-2249240decb7.mp3"
  },
  {
    "voice_id": "Roger",
    "name": "Roger",
    "gender": "male",
    "accent": "American",
    "description": "Easy going and perfect for casual conversations.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/CwhRBWXzGAHq8TQ4Fs17/58ee3ff5-f6f2-4628-93b8-e38eb31806b0.mp3"
  },
  {
    "voice_id": "Sarah",
    "name": "Sarah",
    "gender": "female",
    "accent": "American",
    "description": "Young adult woman with a confident and warm, mature quality and a reassuring, professional tone.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/EXAVITQu4vr4xnSDxMaL/01a3e33c-6e99-4ee7-8543-ff2216a32186.mp3"
  },
  {
    "voice_id": "Sawyer",
    "name": "Sawyer",
    "gender": "male",
    "accent": "American",
    "description": "A rich, gravelly baritone with a steady pulse. Perfect for cinematic trailers, noir narrations, or premium luxury advertisements.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/8dEUmyPMdDdK91vboYih/YYGMnAuSXy7aGwkcMzM0.mp3"
  },
  {
    "voice_id": "Talia",
    "name": "Talia",
    "gender": "female",
    "accent": "American",
    "description": "Warm female tone. Soft, caring, and relaxed for calm narration and supportive messages.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/OZ0L6eISlOejga3XjDFt/feNpPK3UmI71iHFkml8g.mp3"
  },
  {
    "voice_id": "Warren",
    "name": "Warren",
    "gender": "male",
    "accent": "American",
    "description": "Smooth, laid-back male baritone. Relaxed pacing and a modern, conversational flow for lifestyle brands and authentic storytelling.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/7QN34D2r3hCNwbOYIeK0/63ac2ee7-8046-4b2f-bb6f-7c65437b7d9d.mp3"
  },
  {
    "voice_id": "Will",
    "name": "Will",
    "gender": "male",
    "accent": "American",
    "description": "Conversational and laid back.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/premade/voices/bIHbv24MWmeRgasZH58o/8caf8f3d-ad29-4980-af41-53f20c72d7a4.mp3"
  },
  {
    "voice_id": "Wyatt",
    "name": "Wyatt",
    "gender": "male",
    "accent": "American",
    "description": "Measured and thoughtful, this voice carries the weight of experience. Ideal for long-form documentaries or insightful educational content.",
    "preview_audio": "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/FrS6cKLB1wg4WYgPa9GW/401782f2-fb6e-46fb-b69b-e9c9530608ab.mp3"
  }
];

const VOICE_IDS = new Set(VOICE_CHANGER_VOICES.map((voice) => voice.voice_id));

export function isVoiceChangerVoiceId(voiceId: string): boolean {
  return VOICE_IDS.has(voiceId);
}

