import { Bot } from "grammy";
import { run } from "@grammyjs/runner";
import { log } from "./logger.js";
import { getAllBotsRaw, removeBotEntry } from "../database.js";
import { registerBotHandlers } from "./handlers.js";
import {
  sharedSessionKeyFromToken,
  restoreSessionsForKey,
} from "./whatsapp.js";

export const deployedBots = new Map();

export function describeDeployError(err) {
  const statusCode =
    err?.error_code ?? err?.response?.error_code ?? err?.output?.statusCode;
  const message = String(
    err?.description || err?.message || err || "Unknown error",
  );

  if (
    statusCode === 401 ||
    /unauthorized|invalid token|token is invalid/i.test(message)
  ) {
    return "The bot token is invalid or has been revoked. Check the token in BotFather.";
  }
  if (statusCode === 409 || /conflict|getupdates|webhook/i.test(message)) {
    return "The bot is already used by another process or still has an active webhook.";
  }
  if (/timeout|timed out|etimedout|network|fetch failed/i.test(message)) {
    return "Telegram could not be reached. Check the server connection and try again.";
  }

  return message.slice(0, 500);
}
export async function startDeployedBot(token, ownerId, deployerUid) {
  if (deployedBots.has(token)) {
    return deployedBots.get(token).bot;
  }

  const subBot = new Bot(token);
  registerBotHandlers(subBot, {
    isSubBot: true,
    subBotOwnerId: String(ownerId),
    subBotToken: token,
  });

  subBot.catch((err) => {
    log.error(
      `Sub-bot error (...${token.slice(-6)}): ${describeDeployError(err)}`,
    );
  });

  try {
    await subBot.init();
  } catch (err) {
    try {
      await subBot.stop();
    } catch {}
    throw new Error(`Bot initialization failed: ${describeDeployError(err)}`);
  }

  const handle = run(subBot);
  deployedBots.set(token, { bot: subBot, handle });
  log.success(
    `Sub-bot active (concurrent mode) | Owner: ${ownerId} | Deployer: ${deployerUid}`,
  );

  const sessionKey = sharedSessionKeyFromToken(token);
  try {
    await restoreSessionsForKey(subBot, sessionKey, ownerId);
  } catch (err) {
    await stopDeployedBot(token);
    throw new Error(`Bot session restore failed: ${describeDeployError(err)}`);
  }

  return subBot;
}

export async function stopDeployedBot(token) {
  const entry = deployedBots.get(token);
  if (!entry) return false;

  try {
    if (entry.handle?.isRunning?.()) {
      await entry.handle.stop();
    }
  } catch {}

  deployedBots.delete(token);
  log.warning(`Sub-bot stopped (...${token.slice(-6)})`);
  return true;
}

export async function restoreDeployedBots() {
  const all = getAllBotsRaw();
  const entries = Object.entries(all);

  if (!entries.length) {
    log.warning("No deployed bots found; skipping restore.");
    return;
  }

  let success = 0;
  let failed = 0;

  for (const [deployerUid, bots] of entries) {
    for (const b of bots) {
      try {
        await startDeployedBot(b.token, b.ownerId, deployerUid);
        success++;
      } catch (err) {
        failed++;
        log.error(
          `Sub-bot restore failed (...${b.token.slice(-6)}): ${describeDeployError(err)}`,
        );

        if (
          err.message?.includes("404") ||
          err.message?.includes("Not Found")
        ) {
          removeBotEntry(deployerUid, b.token);
          log.warning(
            `Invalid token removed automatically (...${b.token.slice(-6)})`,
          );
        }
      }
    }
  }

  log.success(
    `Sub-bot restore complete — 🟢 ${success} successful, 🔴 ${failed} failed`,
  );
}
