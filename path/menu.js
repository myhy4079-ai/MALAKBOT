import { InlineKeyboard } from "grammy";
import {
  isAdmin,
  getPremiumEntry,
  getMode,
  getPairsForUser,
  formatDuration,
} from "../database.js";
import fs from "fs";
import path from "path";
const readDB = (name, fallback) => {
  try {
    const file = path.join(process.cwd(), "database", name);
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    console.error("DB read error:", name, e.message);
    return fallback;
  }
};
const fancy = s => s.replace(/[A-Za-z]/g, c =>
  String.fromCodePoint(c <= "Z"
    ? 0x1D468 + c.charCodeAt(0) - 65
    : 0x1D482 + c.charCodeAt(0) - 97));

const btn = (text, callback_data, style = "primary") =>
  ({ text: fancy(text), callback_data, style });

const buttons = (...list) => ({ type: "buttons", buttons: list });

const cell = (text, is_header = false) =>
  ({ text: fancy(text), is_header, align: "left", valign: "middle" });
// ══════════════════════════════════════════════════════════════════
//  ◈  INTERFACE ENGINE  ·  XinvasionX
//
//  Layout mirrors SyncboT's pattern exactly:
//    • Video → Heading → Divider → Content → inline keyboard
//    • Channel URL button appears in EVERY menu (full width, last row)
//    • Owner Panel is a separate full-width button — non-owners see
//      "Access Denied / not authorized" with the video above it
//    • No tables or accordion in the four main menu views
// ══════════════════════════════════════════════════════════════════

export function createMenuModule(bot, deps) {
  const {
    isSubBot,
    OWNER_USERNAME,
    MENU_VIDEO_URL,
    BRANDING,
    FORCE_JOIN_CHANNELS,
    checkOwner,
  } = deps;

  // ──────────────────────────────────────────────────────────────
  //  CHANNEL URL HELPER
  //  Builds the "Channel ↗" URL button row that appears at the
  //  bottom of every menu's inline keyboard.
  //  Returns an empty array if OWNER_USERNAME is not configured
  //  so the keyboard never shows a broken button.
  // ──────────────────────────────────────────────────────────────
function getAccount(userId) {
  const id = String(userId);
  const premium = readDB("premium.json", { premium: [] }).premium
    .some(u => String(u.id) === id && (!u.expiresAt || u.expiresAt > Date.now()));
  const numbers = readDB("pairs.json", {})[id] || [];
  const mode = readDB("mode.json", {}).mode || "unknown";
  return { premium, numbers, mode };
}

  function channelRow() {
    if (!OWNER_USERNAME) return [];
    return [
      [
        {
          text: "Channel ↗",
          url: `https://t.me/${OWNER_USERNAME}`,
        },
      ],
    ];
  }

  // ──────────────────────────────────────────────────────────────
  //  STREAM HELPER
  // ──────────────────────────────────────────────────────────────

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function streamBlocks(ctx, blocks, options = {}) {
    const { reply_markup } = options;
    const isPrivate = ctx.chat?.type === "private";

    if (isPrivate && blocks.length > 1) {
      const draftId = Date.now();
      await bot.api.raw
        .sendRichMessageDraft({
          chat_id: ctx.chat.id,
          draft_id: draftId,
          rich_message: {
            blocks: [{ type: "paragraph", text: "Loading..." }],
          },
        })
        .catch(() => {});
      await sleep(300);

      const half = Math.ceil(blocks.length / 2);
      await bot.api.raw
        .sendRichMessageDraft({
          chat_id: ctx.chat.id,
          draft_id: draftId,
          rich_message: { blocks: blocks.slice(0, half) },
        })
        .catch(() => {});
      await sleep(500);
    }

    return bot.api.raw.sendRichMessage({
      chat_id: ctx.chat.id,
      rich_message: { blocks },
      ...(reply_markup ? { reply_markup } : {}),
    });
  }

  // ──────────────────────────────────────────────────────────────
  //  CONTENT BUILDERS
  // ──────────────────────────────────────────────────────────────

  // "• /cmd — description\n"
  function bullet(cmd, desc) {
    return ["• ", { type: "code", text: cmd }, ` — ${desc}\n`];
  }

  // "**Label:** value\n"
  function labelRow(label, value) {
    return [{ type: "bold", text: `${label}: ` }, `${value}\n`];
  }

  // "**Section title**\n"
  function sectionHeader(text) {
    return [{ type: "bold", text: `${text}\n` }];
  }

  // ──────────────────────────────────────────────────────────────
  //  TABLE HELPERS
  //  Used only by utility helpers (botReply, botList, sendSXTable)
  //  for data-heavy command responses like /stats, /listpair.
  //  NOT used in the main four menu views.
  // ──────────────────────────────────────────────────────────────

  function rowsToCells(rows) {
    return [
      [
        { text: "Field", is_header: true, align: "center", valign: "middle" },
        { text: "Value", is_header: true, align: "center", valign: "middle" },
      ],
      ...rows.map(([l, v]) => [
        { text: String(l), align: "left", valign: "middle" },
        { text: String(v), align: "left", valign: "middle" },
      ]),
    ];
  }

  async function sendTableMessage(ctx, title, cells, options = {}) {
    const blocks = [
      { type: "heading", text: title, size: 1 },
      { type: "table",   cells, is_bordered: true, is_striped: true },
    ];
    return bot.api.raw.sendRichMessage({
      chat_id: ctx.chat.id,
      rich_message: { blocks },
      ...(options.keyboard ? { reply_markup: options.keyboard } : {}),
    });
  }

  // ──────────────────────────────────────────────────────────────
  //  REPLY HELPERS  (used by handlers.js for command responses)
  // ──────────────────────────────────────────────────────────────

  function botReply(ctx, title, rows, keyboard = null) {
    return sendTableMessage(ctx, title, rowsToCells(rows), { keyboard });
  }

  // Access Denied in SyncboT style:
  // video → "Access Denied" heading → divider → reason paragraph → Back
  async function botError(ctx, reason, title = "Access Denied") {
    return bot.api.raw.sendRichMessage({
      chat_id: ctx.chat.id,
      rich_message: {
        blocks: [
          {
            type:  "video",
            video: { type: "video", media: MENU_VIDEO_URL },
          },
          { type: "heading",   text: title, size: 1 },
          { type: "divider" },
          { type: "paragraph", text: reason },
        ],
      },
      reply_markup: {
        inline_keyboard: [
          ...channelRow(),
          [{ text: "Back", callback_data: "back_menu" }],
        ],
      },
    });
  }

  // Success: same clean pattern, no table.
  async function botSucces(ctx, detail, title = "Done ✅") {
    return bot.api.raw.sendRichMessage({
      chat_id: ctx.chat.id,
      rich_message: {
        blocks: [
          { type: "heading",   text: title, size: 1 },
          { type: "divider" },
          { type: "paragraph", text: detail },
        ],
      },
    });
  }

  function botList(ctx, title, items, emptyText = "None") {
    if (!items.length) return botReply(ctx, title, [["Total", emptyText]]);
    return botReply(ctx, title, items.map((item, i) => [`#${i + 1}`, item]));
  }

  async function sendTextResult(ctx, data) {
    if (data.type === "single") {
      return botReply(ctx, "⚡ Payload Dispatched\n", [
        ["Status",  "✅ Delivered"],
        ["Session", data.session],
        ["Target",  data.target],
      ]);
    }
    if (data.type === "all") {
      const rows = data.results.map((item) => {
        const split = item.split(" — ");
        return [split[0], split[1] || "-"];
      });
      return botReply(ctx, "⚡ Transmission Report", rows);
    }
  }

  async function sendSXTable(ctx, title, cells) {
    return sendTableMessage(ctx, title, cells, {});
  }

  // ──────────────────────────────────────────────────────────────
  //  FORCE JOIN
  // ──────────────────────────────────────────────────────────────

  async function isUserJoinedChannel(uid) {
    if (!FORCE_JOIN_CHANNELS?.length) return true;
    for (const ch of FORCE_JOIN_CHANNELS) {
      try {
        const m = await bot.api.getChatMember(ch, uid);
        if (!["member", "administrator", "creator"].includes(m.status))
          return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  function joinChannelKeyboard() {
  const rows = FORCE_JOIN_CHANNELS.map(ch => [{
    text: `Join ${ch}`,
    url: `https://t.me/${String(ch).replace("@", "")}`,
    style: "primary",
  }]);

  rows.push([{ text: "✅ I Have Joined", callback_data: "recheck_join", style: "success" }]);

  return { inline_keyboard: rows };
}

  // ══════════════════════════════════════════════════════════════
  //  MENU · START
  //
  //  Keyboard layout (mirrors SyncboT exactly):
  //    [📋 Commands]  [⚡ Payloads]   ← row 1
  //    [👤 My Profile]                ← row 2 (full width)
  //    [🔒 Owner Panel]               ← row 3 (full width)
  //    [Channel ↗]                    ← row 4 (full width URL)
  // ══════════════════════════════════════════════════════════════

async function sendStartMenu(ctx) {
  const account = getAccount(ctx.from.id);
  const mode = account.mode.charAt(0).toUpperCase() + account.mode.slice(1);

  const blocks = [
    { type: "video", video: { type: "video", media: MENU_VIDEO_URL } },
    { type: "heading", size: 3, text: `${BRANDING.emoji} Welcome, ${ctx.from.first_name}` },
    { type: "divider" },
    {
      type: "table",
      is_striped: true,
      cells: [
        [cell("Service", true), cell("Status", true)],
        [cell("Access mode"), cell(mode)],
        [cell("Premium"), cell(account.premium ? "Active" : "Inactive")],
        [cell("WhatsApp"), cell(account.numbers.length
          ? `Paired (${account.numbers.length})`
          : "Not paired")],
      ],
    },
    {
      type: "blockquote",
      blocks: [{ type: "paragraph", text: fancy("Pairing is available in this private chat.") }],
    },
    buttons(btn("Commands", "all_menu", "success"), btn("menu", "action_menu")),
    buttons(btn("My Profile", "my_info_menu"), btn("Admin Panel", "admin_menu")),
    buttons(btn("Owner Panel", "owner_menu")),
    ...channelRow().map(row =>
      buttons(...row.map(b => ({ ...b, style: "primary" })))),
    { type: "divider" },
    {
      type: "footer",
      text: `© ${BRANDING.name} — ${BRANDING.tagline}\nCreated by ${BRANDING.creator} · v${BRANDING.version}`
        + (isSubBot ? "\nRunning as a sub-node" : ""),
    },
  ];

  const payload = { chat_id: ctx.chat.id, rich_message: { blocks } };

  if (ctx.telegram) await ctx.telegram.callApi("sendRichMessage", payload);
  else await ctx.api.raw.sendRichMessage(payload);
}

  // ══════════════════════════════════════════════════════════════
  //  MENU · COMMANDS  (user + session + premium — no owner cmds)
  //
  //    [Channel ↗]
  //    [Back]
  // ══════════════════════════════════════════════════════════════

 async function sendAllMenu(ctx) {
  const commandTable = (title, rows) => [
    { type: "heading", size: 4, text: fancy(title) },
    {
      type: "table",
      is_striped: true,
      cells: [
        [cell("Command", true), cell("Description", true)],
        ...rows.map(([command, description]) => [
          { text: command, align: "left", valign: "middle" },
          cell(description),
        ]),
      ],
    },
  ];

  const blocks = [
    { type: "video", video: { type: "video", media: MENU_VIDEO_URL } },
    { type: "heading", size: 3, text: fancy("◆ Available Commands") },
    { type: "divider" },
    ...commandTable("⚙️ General", [
      ["/start", "Launch the control panel"],
      ["/menu", "View all commands"],
      ["/myinfo", "Your operator profile"],
      ["/ping", "Check bot latency & uptime"],
    ]),
    ...commandTable("🔗 Session", [
      ["/pair", "Link a WhatsApp number"],
      ["/delpair", "Remove a linked number"],
      ["/listpair", "View your linked numbers"],
    ]),
    ...commandTable("💎 Premium", [
      ["/xfc", "crash Android"],
      ["/xdelay", "delay Android"],
      ["/inviios", "ios crash"],
      ["/crashgb", "crash group"],
      ["/bangb", "ban group"],
      ["/freezegb", "freeze group"],
      ["/channel", "Channel overload"],
    ]),
    ...channelRow().map(row =>
      buttons(...row.map(b => ({ ...b, style: "primary" })))),
    buttons(btn("Back", "back_menu", "danger")),
  ];

  const payload = { chat_id: ctx.chat.id, rich_message: { blocks } };
  const msg = ctx.callbackQuery?.message;

  if (msg) {
    try {
      await ctx.api.raw.editMessageText({ ...payload, message_id: msg.message_id });
      return;
    } catch (e) {
      console.error("Edit failed:", e.message);
    }
  }
  await ctx.api.raw.sendRichMessage(payload);
}

  // ══════════════════════════════════════════════════════════════
  //  MENU · STRIKE  (payload panel)
  //
  //    [Channel ↗]
  //    [Back]
  // ══════════════════════════════════════════════════════════════

async function sendActionMenu(ctx) {
  const blocks = [
    { type: "video", video: { type: "video", media: MENU_VIDEO_URL } },
    { type: "heading", size: 3, text: fancy("◆ Channel") },
    { type: "divider" },
    {
      type: "table",
      is_striped: true,
      cells: [
        [cell("Command", true), cell("Description", true)],
        [{ text: "/xfc", align: "left", valign: "middle" }, cell("crash Android")],
        [{ text: "/xdelay", align: "left", valign: "middle" }, cell("delay Android")],
        [{ text: "/inviios", align: "left", valign: "middle" }, cell("crash ios")],
        [{ text: "/crashgb", align: "left", valign: "middle" }, cell("crashgroup")],
        [{ text: "/bangb", align: "left", valign: "middle" }, cell("ban group")],
        [{ text: "/freezegb", align: "left", valign: "middle" }, cell("freeze group")],
        [{ text: "/channel", align: "left", valign: "middle" }, cell("crash channel")],
      ],
    },
    ...channelRow().map(row =>
      buttons(...row.map(b => ({ ...b, style: "primary" })))),
    buttons(btn("Back", "back_menu", "danger")),
  ];

  const payload = { chat_id: ctx.chat.id, rich_message: { blocks } };
  const msg = ctx.callbackQuery?.message;

  if (msg) {
    try {
      await ctx.api.raw.editMessageText({ ...payload, message_id: msg.message_id });
      return;
    } catch (e) {
      console.error("Edit failed:", e.message);
    }
  }
  await ctx.api.raw.sendRichMessage(payload);
}
  // ══════════════════════════════════════════════════════════════
  //  MENU · ADMIN PANEL
  //
  //  Gate: only admins AND the owner can enter.
  //  Regular users/premium → "Access Denied / not authorized as admin"
  //  Shows commands admins are allowed to run.
  //
  //    [Channel ↗]
  //    [Back]
  // ══════════════════════════════════════════════════════════════

  async function sendAdminMenu(ctx) {
  const uid = String(ctx.from.id);

  const show = async (content) => {
    const blocks = [
      { type: "video", video: { type: "video", media: MENU_VIDEO_URL } },
      ...content,
      ...channelRow().map(row =>
        buttons(...row.map(b => ({ ...b, style: "primary" })))),
      buttons(btn("Back", "back_menu", "danger")),
    ];
    const payload = { chat_id: ctx.chat.id, rich_message: { blocks } };
    const msg = ctx.callbackQuery?.message;

    if (msg) {
      try {
        await ctx.api.raw.editMessageText({ ...payload, message_id: msg.message_id });
        return;
      } catch (e) {
        console.error("Edit failed:", e.message);
      }
    }
    await ctx.api.raw.sendRichMessage(payload);
  };

  // التحقق من الصلاحية
  if (!(checkOwner(uid) || isAdmin(uid))) {
    await show([
      { type: "heading", size: 3, text: fancy("◆ Access Denied") },
      { type: "divider" },
      {
        type: "blockquote",
        blocks: [{ type: "paragraph", text: fancy("You are not authorized as an admin.") }],
      },
    ]);
    return;
  }

  const commandTable = (title, rows) => [
    { type: "heading", size: 4, text: fancy(title) },
    {
      type: "table",
      is_striped: true,
      cells: [
        [cell("Command", true), cell("Description", true)],
        ...rows.map(([command, description]) => [
          // الأمر بالخط العادي عشان يفضل شغال
          { text: command, align: "left", valign: "middle" },
          cell(description),
        ]),
      ],
    },
  ];

  await show([
    { type: "heading", size: 3, text: fancy("◆ Admin Panel") },
    { type: "divider" },
    ...commandTable("💎 Premium", [
      ["/addprem", "Grant premium (id, duration)"],
      ["/delprem", "Revoke premium"],
      ["/listprem", "View premium list"],
    ]),
    ...commandTable("🚫 User Control", [
      ["/kick", "Block a user from the bot"],
      ["/unkick", "Unblock a user"],
    ]),
    ...commandTable("📣 Broadcast", [
      ["/bc", "Broadcast a message to all users"],
      ["/announce", "Send a styled rich announcement"],
    ]),
  ]);
}

  // ══════════════════════════════════════════════════════════════
  //  MENU · OWNER PANEL
  //
  //  Gate: non-owners see the SyncboT-style Access Denied screen
  //  (video → "Access Denied" heading → divider → message → Back)
  //  exactly as shown in Image 1 of the reference screenshots.
  //
  //  Owners see the full owner command list.
  //    [Channel ↗]
  //    [Back]
  // ══════════════════════════════════════════════════════════════

async function sendOwnerMenu(ctx) {
  const uid = String(ctx.from.id);

  const show = async (content) => {
    const blocks = [
      { type: "video", video: { type: "video", media: MENU_VIDEO_URL } },
      ...content,
      ...channelRow().map(row =>
        buttons(...row.map(b => ({ ...b, style: "primary" })))),
      buttons(btn("Back", "back_menu", "danger")),
    ];
    const payload = { chat_id: ctx.chat.id, rich_message: { blocks } };
    const msg = ctx.callbackQuery?.message;

    if (msg) {
      try {
        await ctx.api.raw.editMessageText({ ...payload, message_id: msg.message_id });
        return;
      } catch (e) {
        console.error("Edit failed:", e.message);
      }
    }
    await ctx.api.raw.sendRichMessage(payload);
  };

  // التحقق من الصلاحية
  if (!checkOwner(uid)) {
    await show([
      { type: "heading", size: 3, text: fancy("◆ Access Denied") },
      { type: "divider" },
      {
        type: "blockquote",
        blocks: [{ type: "paragraph", text: fancy("This panel is restricted to the bot owner only.") }],
      },
    ]);
    return;
  }

  const commandTable = (title, rows) => [
    { type: "heading", size: 4, text: fancy(title) },
    {
      type: "table",
      is_striped: true,
      cells: [
        [cell("Command", true), cell("Description", true)],
        ...rows.map(([command, description]) => [
          { text: command, align: "left", valign: "middle" },
          cell(description),
        ]),
      ],
    },
  ];

  await show([
    { type: "heading", size: 3, text: fancy("◆ Owner Panel") },
    { type: "divider" },
    ...commandTable("⚙️ System", [
      ["/mode", "Toggle public / private mode"],
      ["/stats", "Full system dashboard"],
      ["/setlimit", "Set daily payload cap per user"],
      ["/setcooldown", "Set payload cooldown in seconds"],
      ["/clearpair", "Wipe ALL sessions for all users"],
    ]),
    ...commandTable("🛡️ Admin", [
      ["/addadmin", "Promote a user to admin"],
      ["/deladmin", "Demote an admin"],
      ["/listadmin", "View admin list"],
      ["/kick", "Block a user from the bot"],
      ["/unkick", "Unblock a user"],
    ]),
    ...commandTable("💎 Premium", [
      ["/addprem", "Grant premium (id, duration)"],
      ["/delprem", "Revoke premium"],
      ["/listprem", "View premium list"],
    ]),
    ...commandTable("📣 Broadcast", [
      ["/bc", "Broadcast a message to all users"],
      ["/announce", "Send a styled announcement"],
    ]),
    ...(!isSubBot
      ? commandTable("🚀 Deploy", [
          ["/addbot", "Spawn a sub-node (token, owner_id)"],
          ["/delbot", "Destroy a sub-node"],
          ["/listbot", "View your sub-nodes"],
          ["/assender", "Borrow another user's sender"],
        ])
      : []),
  ]);
}

  // ══════════════════════════════════════════════════════════════
  //  MENU · MY PROFILE
  //
  //    [Channel ↗]
  //    [Back]
  // ══════════════════════════════════════════════════════════════

 async function sendMyInfoMenu(ctx) {
  const uid = String(ctx.from.id);
  const owner = checkOwner(uid);
  const admin = !owner && isAdmin(uid);
  const premiumEntry = getPremiumEntry(uid);

  let role = "Free";
  if (owner) role = "System Owner";
  else if (admin) role = "Administrator";
  else if (premiumEntry) role = "Premium";

  let expires = "—";
  if (premiumEntry) {
    expires = premiumEntry.expiresAt
      ? formatDuration(premiumEntry.expiresAt - Date.now())
      : "Permanent";
  }

  const fullName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ");

  const infoTable = (title, rows) => [
    { type: "heading", size: 4, text: fancy(title) },
    {
      type: "table",
      is_striped: true,
      cells: rows.map(([label, value]) => [
        cell(label),
        { text: String(value), align: "left", valign: "middle" },
      ]),
    },
  ];

  const blocks = [
    { type: "video", video: { type: "video", media: MENU_VIDEO_URL } },
    { type: "heading", size: 3, text: fancy("◆ Operator Profile") },
    { type: "divider" },
    ...infoTable("🪪 Identity", [
      ["Name", fullName],
      ["Username", ctx.from.username ? `@${ctx.from.username}` : "No username"],
      ["ID", uid],
      ["TG Premium", ctx.from.is_premium ? "Active" : "Inactive"],
    ]),
    ...infoTable("⚡ Access", [
      ["Role", role],
      ["Premium", premiumEntry ? "Active" : "Inactive"],
      ["Expires", expires],
    ]),
    ...(!isSubBot
      ? infoTable("📊 Node", [
          ["Sessions", getPairsForUser(uid).length],
          ["Mode", getMode() === "public" ? "Public" : "Private"],
        ])
      : []),
    ...channelRow().map(row =>
      buttons(...row.map(b => ({ ...b, style: "primary" })))),
    buttons(btn("Back", "back_menu", "danger")),
  ];

  const payload = { chat_id: ctx.chat.id, rich_message: { blocks } };
  const msg = ctx.callbackQuery?.message;

  if (msg) {
    try {
      await ctx.api.raw.editMessageText({ ...payload, message_id: msg.message_id });
      return;
    } catch (e) {
      console.error("Edit failed:", e.message);
    }
  }
  await ctx.api.raw.sendRichMessage(payload);
}

  // ══════════════════════════════════════════════════════════════
  //  CALLBACK ROUTER
  // ══════════════════════════════════════════════════════════════

  async function handleMenuCallback(ctx, data) {
  if (data === "recheck_join") {
    const joined = await isUserJoinedChannel(String(ctx.from.id));
    if (joined) {
      await ctx.editMessageText("✅ Access granted. Send /start to continue.");
    } else {
      await botError(
        ctx,
        "You have not joined all required channels yet. Please join and try again.",
      );
    }
    return true;
  }

  if (data === "all_menu") {
    await ctx.deleteMessage().catch(() => {});
    await sendAllMenu(ctx);
    return true;
  }

  if (data === "action_menu") {
    await ctx.deleteMessage().catch(() => {});
    await sendActionMenu(ctx);
    return true;
  }

  // دول بيعدّلوا نفس الرسالة، فمن غير مسح
  if (data === "admin_menu") {
    await sendAdminMenu(ctx);
    return true;
  }

  if (data === "owner_menu") {
    await sendOwnerMenu(ctx);
    return true;
  }

  if (data === "my_info_menu") {
    await sendMyInfoMenu(ctx);
    return true;
  }

  if (data === "back_menu") {
    await ctx.deleteMessage().catch(() => {});
    await sendStartMenu(ctx);
    return true;
  }

  return false;
}
  // ── Public API ────────────────────────────────────────────────
  return {
    isUserJoinedChannel,
    joinChannelKeyboard,
    sendSXTable,
    sendStartMenu,
    sendActionMenu,
    sendAllMenu,
    sendAdminMenu,
    sendOwnerMenu,
    sendMyInfoMenu,
    handleMenuCallback,
    botReply,
    botError,
    botSucces,
    botList,
    sendTextResult,
    streamBlocks,
  };
}
