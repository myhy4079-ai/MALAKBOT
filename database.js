import fs from "fs";
import path from "path";
import { OWNER_ID } from "./setting/config.js";

const DB_DIR = "./database";

// Empty/undefined scope -> the MAIN bot database (./database/*.json, unchanged, backward-compatible).
// A filled scope (e.g. "sub_<botId>") -> a DEDICATED database for that deployed bot, kept at
// ./database/bots/<scope>/*.json, so admin/premium/mode never collide between bots.
function scopeDir(scope) {
    return scope ? path.join(DB_DIR, "bots", scope) : DB_DIR;
}

function dbPath(name, scope) {
    return path.join(scopeDir(scope), `${name}.json`);
}

function readJson(name, fallback, scope) {
    try {
        const dir = scopeDir(scope);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

        const file = dbPath(name, scope);
        if (!fs.existsSync(file)) {
            fs.writeFileSync(file, JSON.stringify(fallback, null, 2));
            return fallback;
        }
        return JSON.parse(fs.readFileSync(file, "utf-8"));
    } catch {
        return fallback;
    }
}

function writeJson(name, data, scope) {
    const dir = scopeDir(scope);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dbPath(name, scope), JSON.stringify(data, null, 2));
}

/* ================= ADMIN (duration support) ================= */
/* A filled scope -> the admin list DEDICATED to one deployed bot, separate from the main bot.
   New entry format: { id, expiresAt, addedAt }
   - expiresAt === null -> permanent (never expires)
   - expiresAt = ms timestamp -> admin role expires automatically once it has passed
   Legacy entries (just an id string) are automatically normalised as permanent,
   for full backward compatibility with existing admin.json files. */

function normalizeAdminEntry(entry) {
    if (typeof entry === "string") {
        return { id: entry, expiresAt: null, addedAt: null };
    }
    return {
        id: String(entry.id),
        expiresAt: entry.expiresAt ?? null,
        addedAt:   entry.addedAt   ?? null,
    };
}

// Read admin.json (in the matching scope), drop expired entries, write back if anything changed.
export function getAdmins(scope) {
    const raw = readJson("admin", { admins: [] }, scope);
    const now = Date.now();

    const normalized = raw.admins.map(normalizeAdminEntry);
    const active     = normalized.filter((e) => !(e.expiresAt && e.expiresAt <= now));

    if (
        active.length !== raw.admins.length ||
        JSON.stringify(active) !== JSON.stringify(raw.admins)
    ) {
        writeJson("admin", { admins: active }, scope);
    }

    return active;
}

export function getAdminEntry(id, scope) {
    return getAdmins(scope).find((e) => e.id === String(id)) || null;
}

// durationMs: null = permanent, number = ms from now, undefined/omit = permanent too.
// Returns the saved entry object so handlers.js can read expiresAt for the success message.
export function addAdmin(id, durationMs = null, scope) {
    const data       = readJson("admin", { admins: [] }, scope);
    const normalized = data.admins.map(normalizeAdminEntry);
    const now        = Date.now();
    const expiresAt  = typeof durationMs === "number" ? now + durationMs : null;

    const entry = { id: String(id), expiresAt, addedAt: now };
    const idx   = normalized.findIndex((e) => e.id === String(id));

    if (idx >= 0) normalized[idx] = entry; // update existing (re-grant / extend)
    else          normalized.push(entry);

    writeJson("admin", { admins: normalized }, scope);
    return entry;
}

export function removeAdmin(id, scope) {
    const data     = readJson("admin", { admins: [] }, scope);
    const filtered = data.admins
        .map(normalizeAdminEntry)
        .filter((e) => e.id !== String(id));
    writeJson("admin", { admins: filtered }, scope);
}

/* ================= PREMIUM (duration support) ================= */
/* New entry format: { id, expiresAt, addedAt }
   - expiresAt === null -> permanent (never expires)
   - expiresAt = ms timestamp -> premium expires automatically once it has passed
   Legacy entries (just an id string) are automatically treated as permanent, for backward compatibility. */

const DURATION_UNITS = {
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
    mo: 30 * 24 * 60 * 60 * 1000,
    y: 365 * 24 * 60 * 60 * 1000
};

// Parse a duration string like "1d", "12h", "30m", "2w", "1mo", "1y".
// Return: null -> permanent (for input "0"/"permanent"/"lifetime"/"forever")
// undefined -> invalid format
// number -> duration in ms
export function parseDuration(input) {
    if (!input) return undefined;
    const str = String(input).trim().toLowerCase();

    if (
    ["0", "permanent", "perm", "permanently", "lifetime", "forever", "unlimited"].includes(
      str,
    )
  ) {
        return null;
    }

    const match = str.match(/^(\d+)(mo|[mhdwy])$/);
    if (!match) return undefined;

    const amount = parseInt(match[1], 10);
    const unit = match[2];
    const ms = amount * DURATION_UNITS[unit];

    return ms > 0 ? ms : undefined;
}

// Turn remaining ms into text like "2d 5h 30m"
export function formatDuration(ms) {
    if (ms === null || ms === undefined) return "Permanent";
    if (ms <= 0) return "Expired";

    const parts = [];
    let remaining = ms;

    const steps = [
        ["y", DURATION_UNITS.y],
        ["mo", DURATION_UNITS.mo],
        ["d", DURATION_UNITS.d],
        ["h", DURATION_UNITS.h],
        ["m", DURATION_UNITS.m]
    ];

    for (const [label, unitMs] of steps) {
        const value = Math.floor(remaining / unitMs);
        if (value > 0) {
            parts.push(`${value}${label}`);
            remaining -= value * unitMs;
        }
        if (parts.length >= 2) break;
    }

    if (!parts.length) return "< 1m";
    return parts.join(" ");
}

function normalizePremiumEntry(entry) {
    if (typeof entry === "string") {
        return { id: entry, expiresAt: null, addedAt: null };
    }
    return {
        id: String(entry.id),
        expiresAt: entry.expiresAt ?? null,
        addedAt: entry.addedAt ?? null
    };
}

// Read premium.json (in the matching scope), drop expired entries, write back if anything changed.
export function getPremiums(scope) {
    const raw = readJson("premium", { premium: [] }, scope);
    const now = Date.now();

    const normalized = raw.premium.map(normalizePremiumEntry);
    const active = normalized.filter((e) => !(e.expiresAt && e.expiresAt <= now));

    if (active.length !== raw.premium.length || JSON.stringify(active) !== JSON.stringify(raw.premium)) {
        writeJson("premium", { premium: active }, scope);
    }

    return active;
}

export function getPremiumEntry(id, scope) {
    return getPremiums(scope).find((e) => e.id === String(id)) || null;
}

// durationMs: null = permanent, number = ms from now, undefined/omit = permanent too
// scope: empty = main-bot premium, filled = premium for one specific deployed bot
export function addPremium(id, durationMs = null, scope) {
    const data = readJson("premium", { premium: [] }, scope);
    const normalized = data.premium.map(normalizePremiumEntry);
    const now = Date.now();
    const expiresAt = typeof durationMs === "number" ? now + durationMs : null;

    const entry = { id: String(id), expiresAt, addedAt: now };
    const idx = normalized.findIndex((e) => e.id === String(id));

    if (idx >= 0) normalized[idx] = entry;
    else normalized.push(entry);

    writeJson("premium", { premium: normalized }, scope);
    return entry;
}

export function removePremium(id, scope) {
    const data = readJson("premium", { premium: [] }, scope);
    const normalized = data.premium.map(normalizePremiumEntry);
    const filtered = normalized.filter((e) => e.id !== String(id));
    writeJson("premium", { premium: filtered }, scope);
}

/* ================= MODE ================= */
/* A filled scope -> the mode (public/private) of ONE deployed bot, not shared with the main bot / other deploys. */
export function getMode(scope) {
    return readJson("mode", { mode: "private" }, scope).mode;
}
export function setMode(mode, scope) {
    writeJson("mode", { mode }, scope);
}

/* ================= USERS (for broadcast) ================= */
/* Deliberately NOT scoped: /bc is only available on the main bot (checked in handlers.js),
   so this list genuinely belongs to the main bot only. */
export function getUsers() {
    return readJson("users", { users: [] }).users;
}
export function addUser(id) {
    const data = readJson("users", { users: [] });
    if (!data.users.includes(String(id))) {
        data.users.push(String(id));
        writeJson("users", data);
    }
}
export function removeUser(id) {
    const data = readJson("users", { users: [] });
    data.users = data.users.filter((x) => x !== String(id));
    writeJson("users", data);
}

/* ================= PAIRS ================= */
export function getAllPairs() {
    return readJson("pairs", {});
}
export function getPairsForUser(uid) {
    const data = getAllPairs();
    return data[uid] || [];
}
export function addPairNumber(uid, number) {
    const data = getAllPairs();
    if (!data[uid]) data[uid] = [];
    if (!data[uid].includes(number)) data[uid].push(number);
    writeJson("pairs", data);
}
export function removePairNumber(uid, number) {
    const data = getAllPairs();
    if (data[uid]) {
        data[uid] = data[uid].filter((n) => n !== number);
        if (data[uid].length === 0) delete data[uid];
    }
    writeJson("pairs", data);
}
export function clearAllPairs() {
    writeJson("pairs", {});
    
}

/* ================= DEPLOYED BOTS (per user, kept separate) ================= */
/* This is the "who deployed which token" registry — it stays GLOBAL/unscoped, because
   it is not one bot's internal data, but the ownership list of the bots themselves. */
export function getAllBotsRaw() {
    return readJson("bots", {});
}
export function getBotsForUser(uid) {
    return getAllBotsRaw()[String(uid)] || [];
}
export function addBotEntry(uid, token, ownerId) {
    const data = getAllBotsRaw();
    const key = String(uid);
    if (!data[key]) data[key] = [];

    if (data[key].some((b) => b.token === token)) return false;

    data[key].push({ token, ownerId: String(ownerId), addedAt: Date.now() });
    writeJson("bots", data);
    return true;
}
export function removeBotEntry(uid, token) {
    const data = getAllBotsRaw();
    const key = String(uid);
    if (data[key]) {
        data[key] = data[key].filter((b) => b.token !== token);
        if (!data[key].length) delete data[key];
    }
    writeJson("bots", data);
}
export function findBotOwnerUid(token) {
    const data = getAllBotsRaw();
    for (const uid of Object.keys(data)) {
        if (data[uid].some((b) => b.token === token)) return uid;
    }
    return null;
}

/* ================= ACCESS HELPERS ================= */
/* IMPORTANT NOTE about owners:
   - isOwner() only matches the MAIN bot's OWNER_ID (from .env).
   - Bots created via /addbot have their OWN "owner" (whoever deployed it), checked via
     checkOwner() in handlers.js, NOT through isOwner() here.
   - Therefore isAdmin/isPremium/hasAccess/canUseBot below DELIBERATELY do not
     automatically treat the global OWNER_ID as admin/premium — to avoid confusion
     with a deployed bot's owner. The owner bypass (in any context) is combined
     manually in handlers.js: `checkOwner(id) || isAdmin(id, scope)`, etc. */
export function isOwner(id) {
    return String(id) === String(OWNER_ID);
}
export function isAdmin(id, scope) {
    return getAdmins(scope).some((e) => e.id === String(id));
}
export function isPremium(id, scope) {
    return getPremiums(scope).some((e) => e.id === String(id));
}
export function hasAccess(id, scope) {
    return isAdmin(id, scope) || isPremium(id, scope);
}
export function canUseBot(id, scope) {
    if (getMode(scope) === "public") return true;
    return hasAccess(id, scope);
}