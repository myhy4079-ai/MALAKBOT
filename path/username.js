import { getActiveflixhx } from "./whatsapp.js";
import { log } from "./logger.js";

const USERNAME_RE = /^[a-zA-Z0-9._]{3,30}$/;

export function isValidUsername(name) {
  return typeof name === "string" && USERNAME_RE.test(name);
}

// دالة البحث المباشر اللي بترجع الـ JID (سواء @lid أو @s.whatsapp.net)
export async function resolveUsernameDirect(flixhx, username) {
  if (typeof flixhx.findUserByUsername !== "function") return null;
  try {
    const found = await flixhx.findUserByUsername(username);
    if (!found) return null;
    
    // بنرجع الـ JID زي ما هو من غير أي تعديل
    return { 
        jid: found.jid || found.id, 
        contact: found.contact 
    };
  } catch (err) {
    log.error(`resolveUsernameDirect error: ${err.message}`);
    return null;
  }
}

export async function resolveUsername(uid, number, username, pin = undefined) {
  if (!isValidUsername(username)) return { ok: false, error: "invalid_username" };
  const access = getActiveflixhx(uid, number);
  if (!access.ok) return { ok: false, error: access.error, status: access.status };
  const { flixhx } = access;

  try {
    const check = typeof flixhx.checkUsername === "function"
      ? await flixhx.checkUsername(username).catch((e) => ({ error: e.message }))
      : null;

    const found = await flixhx.findUserByUsername(username, pin);
    const jid = found?.jid || found?.id || null;
    const contact = found?.contact || null;

    let names = null;
    if (jid && typeof flixhx.fetchContactUsernames === "function") {
      names = await flixhx.fetchContactUsernames(jid).catch(() => null);
    }

    return { ok: true, check, found: { jid, contact, raw: found }, names };
  } catch (err) {
    return { ok: false, error: "query_failed", detail: err.message };
  }
}

export async function checkUsernameAvailability(uid, number, username) {
  if (!isValidUsername(username)) return { ok: false, error: "invalid_username" };
  const access = getActiveflixhx(uid, number);
  if (!access.ok) return { ok: false, error: access.error, status: access.status };
  if (typeof access.flixhx.checkUsername !== "function") return { ok: false, error: "api_missing" };

  try {
    const result = await access.flixhx.checkUsername(username);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: "query_failed", detail: err.message };
  }
}

export async function setSessionUsername(uid, number, username, options = undefined) {
  if (!isValidUsername(username)) return { ok: false, error: "invalid_username" };
  const access = getActiveflixhx(uid, number);
  if (!access.ok) return { ok: false, error: access.error, status: access.status };
  if (typeof access.flixhx.setUsername !== "function") return { ok: false, error: "api_missing" };

  try {
    const result = await access.flixhx.setUsername(username, options);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: "query_failed", detail: err.message };
  }
}

export async function setSessionUsernamePin(uid, number, pin) {
  if (!/^\d{4,8}$/.test(String(pin))) return { ok: false, error: "invalid_pin" };
  const access = getActiveflixhx(uid, number);
  if (!access.ok) return { ok: false, error: access.error, status: access.status };
  if (typeof access.flixhx.setUsernamePin !== "function") return { ok: false, error: "api_missing" };

  try {
    const result = await access.flixhx.setUsernamePin(pin);
    return { ok: true, result };
  } catch (err) {
    return { ok: false, error: "query_failed", detail: err.message };
  }
}