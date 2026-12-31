import "dotenv/config";

export const BOT_TOKEN = process.env.BOT_TOKEN;
export const OWNER_ID = String(process.env.OWNER_ID || "7265562347");
export const OWNER_USERNAME = process.env.OWNER_USERNAME || "m_al_aky";
export const MENU_PHOTO_URL = process.env.MENU_PHOTO_URL || "https://files.catbox.moe/epdw1h.jpg";
export const MENU_VIDEO_URL = process.env.MENU_VIDEO_URL || "https://videotourl.com/videos/1798636350567-ce4c6eba-e6ac-477c-a966-24eb482ce91b.mp4";

export const BRANDING = {
  name: "𓆩♡ 𝑴𝒂𝒍𝒂𝒌 ♡𓆪",
  shortName: "𓆩♡ 𝑴𝒂𝒍𝒂𝒌 ♡𓆪 & (◠‿◕)",
  tagline: "BOT Freeeee",
  version: "1.0",
  creator: "@m_al_aky",
  emoji: "🫆",
};

// One or more channels can be provided as a comma-separated list.
// Example: FORCE_JOIN_CHANNEL=@channel1,@channel2,-1001234567890
export const FORCE_JOIN_CHANNEL = process.env.FORCE_JOIN_CHANNEL || "@malaky42";
export const FORCE_JOIN_CHANNELS = FORCE_JOIN_CHANNEL.split(",")
  .map((c) => c.trim())
  .filter(Boolean);

export const MAX_PAIR_PER_USER = 5;
export const SESSION_ROOT = "./sessions";

if (!BOT_TOKEN) {
  console.error("❌ BOT_TOKEN is missing from .env");
  process.exit(1);
}
if (!OWNER_ID) {
  console.error("❌ OWNER_ID is missing from .env");
  process.exit(1);
}
