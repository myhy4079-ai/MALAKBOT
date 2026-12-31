import { Bot } from "grammy";
import { run } from "@grammyjs/runner";
import { BOT_TOKEN, OWNER_ID } from "./setting/config.js";
import { log } from "./path/logger.js";
import { registerBotHandlers } from "./path/handlers.js";
import { restoreDeployedBots } from "./path/deploy.js";
import {
  loadAllWhatsappSessions,
  shutdownWhatsappSessions,
} from "./path/whatsapp.js";
import { getUsers } from "./database.js";

const bot = new Bot(BOT_TOKEN);

function isNoisyBaileysTimerError(err) {
  const message = err?.message || "";
  const stack = err?.stack || "";
  const statusCode = err?.output?.statusCode ?? err?.data?.output?.statusCode;

  const isConnectionClosed =
    message === "Connection Closed" || statusCode === 428;
  const isFromInternalTimer =
    /baileys/i.test(stack) &&
    /(newsletter|Timeout\._onTimeout|listOnTimeout)/i.test(stack);

  return isConnectionClosed && isFromInternalTimer;
}

let lastSuppressedLogAt = 0;

async function notifyOwnerCrash(label, err) {
  if (isNoisyBaileysTimerError(err)) {
    const now = Date.now();
    if (now - lastSuppressedLogAt > 60000) {
      log.warning(
        "Ignored Baileys timer error: the socket was already closed.",
      );
      lastSuppressedLogAt = now;
    }
    return;
  }

  const detail = err?.stack || err?.message || String(err);
  log.error(`${label}: ${detail}`);

  if (!OWNER_ID) return;
  try {
    await bot.api.sendMessage(
      OWNER_ID,
      `🚨 *${label}*\n\n\`\`\`\n${detail.slice(0, 3000)}\n\`\`\``,
      { parse_mode: "Markdown" },
    );
  } catch {}
}

process.on("unhandledRejection", (reason) => {
  notifyOwnerCrash("UNHANDLED REJECTION", reason);
});

process.on("uncaughtException", (err) => {
  notifyOwnerCrash("UNCAUGHT EXCEPTION", err);
});

function loadUsersOnStartup() {
  const users = getUsers();
  log.success(`${users.length} users loaded from the database`);
  return users;
}

registerBotHandlers(bot, { isSubBot: false });

const runner = run(bot);

function isTelegramConflict(err) {
  return (
    err?.error_code === 409 ||
    /409:\s*Conflict|other getUpdates request/i.test(err?.message || "")
  );
}

runner.task()?.catch(async (err) => {
  if (isTelegramConflict(err)) {
    log.error(
      "Main bot stopped: this token is being used by another instance (Telegram 409). Stop the duplicate process and restart.",
    );
  } else {
    await notifyOwnerCrash("TELEGRAM RUNNER FAILED", err);
  }

  await shutdownWhatsappSessions();
  process.exitCode = 1;
  process.exit();
});

log.success("FLIX main runner started (concurrent mode)");

(async () => {
  try {
    await loadAllWhatsappSessions(bot);
    await loadUsersOnStartup();
    await restoreDeployedBots();
  } catch (err) {
    log.error(err);
  }
})();

log.whatsapp("𓆩♡ 𝑴𝒂𝒍𝒂𝒌 ♡𓆪 is ready 🚀");

// ----------- ( graceful shutdown, so the runner stops cleanly ) ------------ //

let isStopping = false;

const stopRunner = async () => {
  if (isStopping) return;
  isStopping = true;
  log.warning("Stopping the main bot...");

  if (runner.isRunning()) {
    await runner.stop();
  }

  await shutdownWhatsappSessions();
  process.exit(0);
};

process.once("SIGINT", stopRunner);
process.once("SIGTERM", stopRunner);
