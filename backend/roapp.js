// RO App v2. This adapter does not know any Telegram credentials or chat IDs.
export const API = "https://api.roapp.io/v2";
const fail = code => ({ state: "review", code });
function numberId(value) {
  const s = String(value ?? "").trim();
  return /^[1-9]\d*$/.test(s) && Number.isSafeInteger(+s) ? +s : null;
}
function clean(s) {
  return String(s ?? "").replace(/[\x00-\x09\x0B-\x1F\x7F]/g, " ").trim();
}
export function normalizePhone(input) {
  const s = String(input ?? "").replace(/[\s()-]/g, "");
  if (/^0\d{9}$/.test(s)) return "+38" + s;
  if (/^380\d{9}$/.test(s)) return "+" + s;
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}
export function makeInquiry(lead, env = process.env) {
  const type_id = numberId(env.ROAPP_INQUIRY_TYPE_ID);
  const branch_id = numberId(env.ROAPP_BRANCH_ID);
  const manager_id = numberId(env.ROAPP_MANAGER_ID);
  if (!type_id || !branch_id || (env.ROAPP_MANAGER_ID && !manager_id)) return fail("CONFIG");
  const id = numberId(lead?.id), client_phone = normalizePhone(lead?.phone);
  if (!id || !client_phone) return fail("INVALID_LEAD");
  const car = clean(lead.car), message = clean(lead.message), name = clean(lead.name);
  const data = {
    type_id, branch_id, client_phone,
    ...(manager_id && { manager_id }),
    ...(name && {client_name: name}),
    manager_notes: "[APEX-WEB-" + id + "]",
    comment: [
      "[APEX-WEB-" + id + "] Запит на дзвінок з apexautolab.pro",
      car && "Авто — " + car,
      message && "Звернення — " + message
    ].filter(Boolean).join("\n")
  };
  return { data };
}

export async function pushInquiry(lead, env = process.env, dispatch = globalThis.fetch) {
  const key = String(env.ROAPP_API_KEY || "").trim();
  if (env.ROAPP_ENABLED !== "true" || !key || /[\s:]/.test(key)) return fail("CONFIG");
  const packet = makeInquiry(lead, env);
  if (!packet.data) return packet;
  let res;
  try {
    res = await dispatch(API + "/inquiries", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(packet.data)
    });
  } catch {
    // A timeout may occur AFTER the remote commit. Never re-post blindly.
    return fail("NETWORK_UNKNOWN");
  }
  if (!res.ok) {
    try { await res.body?.cancel(); } catch {}
    if (res.status === 429) return { state: "retry", code: "RATE_LIMIT" };
    return fail("HTTP_" + res.status);
  }
  let result;
  try { result = await res.json(); } catch { return fail("BAD_RESPONSE"); }
  if (!result || result.success === false || result.ok === false || result.error ||
      (result.errors && Object.keys(result.errors).length)) return fail("BAD_RESPONSE");
  const id = numberId(result.id) || numberId(result.data?.id) ||
    numberId(result.inquiry?.id) || numberId(result.inquiry_id) || numberId(result.data?.inquiry_id) ||
    numberId(result.data?.inquiry?.id) || numberId(result.data) || numberId(result);
  if (id) return { state: "sent", remoteId: String(id) };
  if (result.success === true || result.ok === true) return { state: "sent" };
  return fail("BAD_RESPONSE");
}
