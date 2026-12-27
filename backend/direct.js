// Standalone intake. The website should only confirm receipt after a service
// has acknowledged the request. Never replay an ambiguous POST.
import { randomInt } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { pushInquiry } from "./roapp.js";

export function intakeConfigured(env = process.env) {
  return Boolean(env.ROAPP_ENABLED === "true" && env.ROAPP_API_KEY?.trim() &&
    !/[\s:]/.test(env.ROAPP_API_KEY.trim()) &&
    /^[1-9]\d*$/.test(env.ROAPP_BRANCH_ID || "") &&
    /^[1-9]\d*$/.test(env.ROAPP_INQUIRY_TYPE_ID || "") &&
    (env.TELEGRAM_BOT_TOKEN || env.TG_BOT_TOKEN) &&
    (env.TELEGRAM_CHAT_ID || env.TG_CHAT_ID));
}

export function newReference() {
  // 15 digits, distinct from serial IDs previously generated in Postgres.
  return randomInt(100000000000000, 380000000000000);
}

export async function directIntake(lead, message, notify, {
  save = pushInquiry, log = console.info, wait = sleep, now = Date.now, confirmed = () => {}
} = {}) {
  const start = now();
  let result;
  try {
    result = await save(lead);
    // Retry only an explicit rejection and only within the website's deadline.
    if (result?.state === "retry" && result.code === "RATE_LIMIT" && now() - start < 800) {
      await wait(750);
      result = await save(lead);
    }
  } catch {
    result = {state:"review", code:"NETWORK_UNKNOWN"};
  }
  const inRO = result?.state === "sent";
  if (inRO && result.remoteId) confirmed(result.remoteId);
  const code = String(result?.code || "");
  log(inRO ? "ROAPP_SENT" : "ROAPP_REVIEW", lead.id, inRO ? "OK" :
    (/^(HTTP_[45]\d\d|BAD_RESPONSE|NETWORK_UNKNOWN|RATE_LIMIT|CONFIG|INVALID_LEAD)$/.test(code) ? code : "UNKNOWN"));
  const footer = inRO ? "\nRO App • звернення створено" :
    "\n⚠️ RO App не підтвердив створення. Перевірте мітку [APEX-WEB-" + lead.id + "] перед ручним додаванням.";
  let inGroup = false;
  try { inGroup = (await notify(message + footer)) === true; } catch { /* log below */ }
  log(inGroup ? "TELEGRAM_SENT" : "TELEGRAM_UNCONFIRMED", lead.id);
  return inRO || inGroup;
}
