import { createRequire } from "module";
import * as baileysNS from "@whiskeysockets/baileys";
import { log } from "./logger.js";

const requireCJS = createRequire(import.meta.url);
const { default: crypto } = await import("crypto");
const { default: util }   = await import("util");

const baileys = baileysNS.default ?? baileysNS;

const proto          = baileys.proto          || baileysNS.proto;
const getContentType = baileys.getContentType || baileysNS.getContentType;

const _genFromContent =
  baileys.generateWAMessageFromContent ||
  baileysNS.generateWAMessageFromContent ||
  baileys.Utils?.generateWAMessageFromContent ||
  baileysNS.Utils?.generateWAMessageFromContent;

const _genWA =
  baileys.generateWAMessage ||
  baileysNS.generateWAMessage ||
  baileys.Utils?.generateWAMessage;

const _prepMedia =
  baileys.prepareWAMessageMedia ||
  baileysNS.prepareWAMessageMedia ||
  baileys.Utils?.prepareWAMessageMedia;

const _dlContent =
  baileys.downloadContentFromMessage ||
  baileysNS.downloadContentFromMessage ||
  baileys.Utils?.downloadContentFromMessage;

// Publish to globalThis so bare-identifier calls in user code resolve.
if (typeof _genFromContent === "function") globalThis.generateWAMessageFromContent = _genFromContent;
if (typeof _genWA         === "function") globalThis.generateWAMessage          = _genWA;
if (typeof _prepMedia     === "function") globalThis.prepareWAMessageMedia      = _prepMedia;
if (typeof _dlContent     === "function") globalThis.downloadContentFromMessage = _dlContent;
if (proto)                                globalThis.proto                      = proto;
if (typeof getContentType === "function") globalThis.getContentType             = getContentType;

const RUN_TIMEOUT_MS = 20_000;
const MAX_DOC_BYTES  = 5 * 1024 * 1024;

const REQUIRE_ALLOWLIST = new Set([
  "crypto", "buffer", "util", "events", "stream",
  "path", "url", "querystring", "assert",
]);

const SOCKET_ALIASES = [
  "flixhx", "xrelly", "zacky", "andi",
  "sock", "socket", "conn", "connection", "client", "wa", "bot", "baileys",
  "Conn", "Sock", "Socket", "Client", "Bot", "WA",
  "Ai", "ai", "Aii",
];

const MANUAL_NAMES = new Set([
  "flixhx", "send", "relay",
  "target", "args", "text",
  "normalizeJid", "jidDecode", "delay", "sleep",
  "crypto", "randomBytes",
  "proto", "getContentType",
  "console", "Buffer", "process",
  "setTimeout", "clearTimeout", "setInterval", "clearInterval",
  "setImmediate", "clearImmediate",
  "baileys",
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normalizeJid(input) {
  if (typeof input !== "string") return null;
  const s = input.trim();
  if (!s) return null;

  if (s.endsWith("@newsletter")) return s;
  if (s.endsWith("@g.us")) return s;
  if (s.endsWith("@s.whatsapp.net")) return s;
  if (s === "status@broadcast") return s;
  if (s.endsWith("@broadcast")) return s;
  if (s.endsWith("@bot")) return s;

  if (/^\d+-\d+$/.test(s)) return `${s}@g.us`;
  if (/^\d+$/.test(s)) return `${s}@s.whatsapp.net`;

  const digits = s.replace(/[^0-9]/g, "");
  return digits ? `${digits}@s.whatsapp.net` : null;
}

function jidDecode(jid) {
  if (typeof jid !== "string") return undefined;
  if (!jid.includes("@")) return { user: jid.replace(/\D/g, ""), server: "s.whatsapp.net" };
  const [user, server] = jid.split("@");
  return user ? { user, server } : undefined;
}

export async function extractQuotedCode(ctx) {
  const reply = ctx.message?.reply_to_message;
  if (!reply) return null;

  if (reply.text?.trim()) {
    const code = cleanSource(reply.text);
    return { code, fnName: detectFnName(code), sourceName: "quoted text" };
  }

  if (reply.document) {
    const doc  = reply.document;
    const name = doc.file_name || "document";
    const isCodeDoc =
      /\.(js|mjs|cjs|txt|json)$/i.test(name) ||
      (doc.mime_type || "").startsWith("text/") ||
      doc.mime_type === "application/json";

    if (!isCodeDoc)
      throw new Error(`Unsupported document type: ${doc.mime_type || "unknown"} (${name}). Use .js, .txt, or .json.`);

    if (doc.file_size && doc.file_size > MAX_DOC_BYTES)
      throw new Error(`Document too large: ${doc.file_size} bytes (max ${MAX_DOC_BYTES}).`);

    const file = await ctx.api.getFile(doc.file_id);
    if (!file?.file_path) throw new Error("Could not resolve document path.");

    const url = `https://api.telegram.org/file/bot${ctx.api.token}/${file.file_path}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_DOC_BYTES)
      throw new Error(`Document too large after download: ${buf.length} bytes.`);

    const raw  = buf.toString("utf8").replace(/^\uFEFF/, "");
    const code = cleanSource(raw);
    return { code, fnName: detectFnName(code), sourceName: name };
  }

  if (reply.caption?.trim()) {
    const code = cleanSource(reply.caption);
    return { code, fnName: detectFnName(code), sourceName: "quoted caption" };
  }

  return null;
}

function cleanSource(raw) {
  return String(raw).replace(/\r\n/g, "\n").replace(/^\uFEFF/, "").trim();
}

function detectFnName(code) {
  const a = /async\s+function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(code);
  if (a) return a[1];
  const b = /function\s+([A-Za-z_$][\w$]*)\s*\(/.exec(code);
  return b ? b[1] : null;
}

export async function resolveTestFuncTarget(flixhx, rawArg, ctx) {
  const raw = String(rawArg || "").trim();
  if (!raw)
    throw new Error("No target specified. Usage: /testfunc <target>,<loops>");

  if (/^\d+@newsletter$/.test(raw)) return raw;
  if (raw === "status@broadcast") return raw;

  const chLink = raw.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
  if (chLink) {
    const code = chLink[1];
    if (/^\d+$/.test(code)) return `${code}@newsletter`;
    try {
      const meta = await flixhx.newsletterMetadata?.("invite", code);
      if (meta?.id) return meta.id;
    } catch {}
    return `${code}@newsletter`;
  }

  const grLink = raw.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
  if (grLink) {
    const info = await flixhx.groupGetInviteInfo(grLink[1]);
    if (!info?.id) throw new Error("Could not resolve group id from invite.");
    return info.id;
  }

  const jid = normalizeJid(raw);
  if (!jid) throw new Error(`Could not parse target: ${raw}`);
  return jid;
}

function safeRequire(name) {
  if (typeof name !== "string") throw new Error("require(): invalid name");
  if (name === "@whiskeysockets/baileys") {
    return {
      proto,
      getContentType,
      ...(typeof _genFromContent === "function" ? { generateWAMessageFromContent: _genFromContent } : {}),
      ...(typeof _genWA === "function" ? { generateWAMessage: _genWA } : {}),
      ...(typeof _prepMedia === "function" ? { prepareWAMessageMedia: _prepMedia } : {}),
      ...(typeof _dlContent === "function" ? { downloadContentFromMessage: _dlContent } : {}),
    };
  }
  if (name === "crypto") return crypto;
  if (!REQUIRE_ALLOWLIST.has(name))
    throw new Error(`Blocked require("${name}") — not in allowlist.`);
  return requireCJS(name);
}

function makeSafeflixhx(flixhx) {
  return new Proxy(flixhx, {
    get(target, prop) {
      const val = Reflect.get(target, prop);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
}

function makeSafeSend(flixhx) {
  return async (jid, content, opts = {}) => {
    if (typeof jid !== "string") throw new Error("send(): jid must be a string");
    const n = jid.endsWith("@newsletter") || jid.endsWith("@broadcast")
      ? jid
      : normalizeJid(jid);
    if (!n) throw new Error(`send(): invalid jid "${jid}"`);
    return flixhx.sendMessage(n, content, opts);
  };
}

function makeSafeRelay(flixhx) {
  return async (jid, message, opts = {}) => {
    if (typeof jid !== "string") throw new Error("relay(): jid must be a string");
    const n = jid.endsWith("@newsletter") || jid.endsWith("@broadcast")
      ? jid
      : normalizeJid(jid);
    if (!n) throw new Error(`relay(): invalid jid "${jid}"`);
    if (!message || typeof message !== "object")
      throw new Error("relay(): message must be an object");
    const msg   = message?.message ?? message;
    const keyId = message?.key?.id ?? opts.messageId ?? null;
    return flixhx.relayMessage(n, msg, keyId ? { messageId: keyId } : opts);
  };
}

function buildAliasDestructure() {
  return SOCKET_ALIASES.filter((n) => !MANUAL_NAMES.has(n)).join(", ");
}

function buildAliasGlobals() {
  return SOCKET_ALIASES.map((a) => `globalThis.${a} = G.flixhx;`).join("\n");
}

function detectUsedAliases(code) {
  const used = new Set();
  for (const alias of SOCKET_ALIASES) {
    if (MANUAL_NAMES.has(alias)) continue;
    const re = new RegExp(`(^|[^\\w$.])${alias}\\s*[\\.\\(\\[]`, "m");
    if (re.test(code)) used.add(alias);
  }
  return [...used];
}

function tryJsonRelay(flixhx, target, code) {
  try {
    const obj = JSON.parse(code);
    if (!obj || typeof obj !== "object") return null;
    const message = proto?.Message?.fromObject ? proto.Message.fromObject(obj) : obj;
    return { message };
  } catch {
    return null;
  }
}

export async function runTestFunc(flixhx, target, { code, fnName, sourceName, loop, delayMs }) {
  const safeflixhx   = makeSafeflixhx(flixhx);
  const safeSend  = makeSafeSend(flixhx);
  const safeRelay = makeSafeRelay(flixhx);

  const trimmed = code.trim();

  if (sourceName.endsWith(".json") || trimmed.startsWith("{")) {
    const parsed = tryJsonRelay(flixhx, target, trimmed);
    if (parsed) {
      let ok = 0, fail = 0, lastErr = null;
      for (let i = 0; i < loop; i++) {
        try {
          await safeRelay(target, parsed.message);
          ok++;
        } catch (err) {
          fail++;
          lastErr = err;
          log.warn(`testfunc | json relay | loop ${i + 1}/${loop} | ${err.message}`);
        }
        if (i < loop - 1 && delayMs > 0) await sleep(delayMs);
      }
      if (fail > 0) {
        const detail = lastErr instanceof Error ? lastErr.stack || lastErr.message : util.format(lastErr);
        throw new Error(`Completed: ${ok} ok, ${fail} failed.\nLast error:\n${detail}`);
      }
      return { ok, fail };
    }
  }

  const G = {
    flixhx: safeflixhx,
    send: safeSend,
    relay: safeRelay,
    target,
    args: [target],
    text: "",
    normalizeJid,
    jidDecode,
    delay: sleep,
    sleep,
    require: safeRequire,
    crypto,
    randomBytes: (...a) => crypto.randomBytes(...a),
    proto,
    getContentType,
    console,
    Buffer,
    process,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    setImmediate,
    clearImmediate,
    baileys: {
      proto,
      getContentType,
      ...(typeof _genFromContent === "function" ? { generateWAMessageFromContent: _genFromContent } : {}),
      ...(typeof _genWA === "function" ? { generateWAMessage: _genWA } : {}),
      ...(typeof _prepMedia === "function" ? { prepareWAMessageMedia: _prepMedia } : {}),
      ...(typeof _dlContent === "function" ? { downloadContentFromMessage: _dlContent } : {}),
    },
  };

  for (const alias of SOCKET_ALIASES) if (!(alias in G)) G[alias] = safeflixhx;

  const usedAliases = detectUsedAliases(code);
  const predeclare  = usedAliases.map((a) => `const ${a} = G.flixhx;`).join("\n");

  const aliasDestructure = buildAliasDestructure();
  const aliasGlobals     = buildAliasGlobals();
  const fnRef = fnName ? `(typeof ${fnName} === "function" ? ${fnName} : null)` : "null";

  let runner;
  try {
    runner = new Function(
      "G",
      `"use strict";
const {
    flixhx, send, relay,
    target, args, text,
    normalizeJid, jidDecode, delay, sleep,
    require: __req, crypto, randomBytes,
    proto, getContentType,
    console, Buffer, process,
    setTimeout, clearTimeout, setInterval, clearInterval,
    setImmediate, clearImmediate,
    baileys${aliasDestructure ? ",\n    " + aliasDestructure : ""}
} = G;
const require = __req;
${aliasGlobals}
${predeclare}
${code}
let __fn = ${fnRef};
if (!__fn) {
    __fn = async function __anon(flixhx, target, G) {
        ${code}
    };
}
if (typeof __fn !== "function") {
    throw new Error("No callable function found in source. Declare: async function name(flixhx, target) { ... }");
}
const __argc = __fn.length;
if (__argc === 0) return __fn();
if (__argc === 1) return __fn(target);
if (__argc === 2) return __fn(flixhx, target);
if (__argc === 3) return __fn(flixhx, target, G);
return __fn(flixhx, target, G, args);`,
    );
  } catch (err) {
    throw new Error(`Syntax error: ${err.message}`);
  }

  let ok = 0, fail = 0, lastErr = null;
  for (let i = 0; i < loop; i++) {
    try {
      await Promise.race([
        Promise.resolve(runner(G)),
        new Promise((_, rej) => setTimeout(() => rej(new Error("TESTFUNC TIMEOUT")), RUN_TIMEOUT_MS)),
      ]);
      ok++;
    } catch (err) {
      fail++;
      lastErr = err;
      log.warn(`testfunc | ${sourceName} | loop ${i + 1}/${loop} | ${err.message}`);
    }
    if (i < loop - 1 && delayMs > 0) await sleep(delayMs);
  }

  if (fail > 0) {
    const detail = lastErr instanceof Error ? lastErr.stack || lastErr.message : util.format(lastErr);
    throw new Error(`Completed: ${ok} ok, ${fail} failed.\nLast error:\n${detail}`);
  }
  return { ok, fail };
}