// Run manually with Node 20+. This helper never writes to RO App or local files.
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";

class SetupError extends Error {}
function fail(message = "Не вдалося розпізнати довідник RO App.") {
  throw new SetupError(message);
}

async function hiddenKey(input, output) {
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== "function")
    fail("Задайте ROAPP_API_KEY у середовищі або запустіть у терміналі.");
  // Terminal mode disables echo. Discard all readline redraws, including pasted text.
  const silent = new Writable({ write(_chunk, _enc, done) { done(); } });
  const rl = createInterface({ input, output: silent, terminal: true, historySize: 0 });
  try {
    output.write("Введіть API-ключ RO App і натисніть Enter (ввід приховано) ");
    return await new Promise(resolve => {
      rl.once("line", resolve);
      rl.once("SIGINT", () => resolve(""));
      rl.once("close", () => resolve(""));
    });
  } finally {
    rl.close();
    silent.end();
    output.write("\n");
  }
}

function integer(value) {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(n) || n < 0) fail();
  return n;
}

function unwrap(json, listKey) {
  let records = json, meta = {};
  for (let depth = 0; !Array.isArray(records); depth++) {
    if (depth > 4 || !records || typeof records !== "object" || records.success === false
        || records.ok === false || records.error || (records.errors && Object.keys(records.errors).length)) fail();
    const { data, items, results, [listKey]: named, pagination, meta: extra, ...rest } = records;
    meta = { ...meta, ...rest, ...extra, ...extra?.pagination, ...pagination };
    records = named ?? data ?? items ?? results;
  }
  return { records, meta };
}

async function directory(path, listKey, key, fetcher, wait) {
  const url = new URL("https://api.roapp.io/v2/" + path);
  const rows = new Map();
  for (let page = 1; page <= 100; page++) {
    if (page > 1) url.searchParams.set("page", String(page));
    const response = await fetcher(url.href, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { Authorization: "Bearer " + key, Accept: "application/json" }
    });
    if (!response.ok) {
      await response.body?.cancel();
      fail("RO App повернув HTTP " + integer(response.status) + ". Перевірте ключ, права доступу та ліміт запитів.");
    }
    const { records, meta } = unwrap(await response.json(), listKey);
    for (const item of records) {
      const id = integer(item?.id);
      const label = item.name ?? item.title;
      if (!id || rows.has(id) || typeof label !== "string") fail();
      const name = label.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ").trim();
      if (!name || name.includes(key) || String(id) === key) fail();
      rows.set(id, name);
    }
    const pages = meta.total_pages ?? meta.last_page ?? meta.pages;
    const total = meta.total ?? meta.count;
    const more = pages != null ? integer(pages) > page
      : meta.next || meta.next_page || meta.has_next ||
        (total != null && integer(total) > rows.size);
    if (!more) return rows;
    if (!records.length || page === 100) fail("Не вдалося отримати всі сторінки довідника.");
    // Ignore any supplied next-page URL. Credentials only go to the original host.
    await wait(400);
  }
}

// Opt-in preflight on the server. Expose only the matched ID, never the key,
// employee data, raw errors, or the full company directory in operational logs.
export async function preflight(env = process.env, fetcher = globalThis.fetch, wait = pause) {
  const key = String(env.ROAPP_API_KEY || "").trim();
  const normalize = text => String(text || "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  const name = normalize(env.ROAPP_BRANCH_NAME);
  if (!name || !key || /[^\x21-\x7e]|:/.test(key) || !/^[1-9]\d*$/.test(env.ROAPP_INQUIRY_TYPE_ID || "")) return "CONFIG";
  try {
    const types = await directory("inquiries/types", "types", key, fetcher, wait);
    if (!types.has(Number(env.ROAPP_INQUIRY_TYPE_ID))) return "TYPE_NOT_FOUND";
    await wait(500);
    const branches = await directory("company/locations?is_archived=false", "locations", key, fetcher, wait);
    const found = [...branches].filter(([, label]) => normalize(label) === name);
    if (found.length !== 1) return "BRANCH_NOT_UNIQUE";
    const id = String(found[0][0]);
    if (env.ROAPP_BRANCH_ID && env.ROAPP_BRANCH_ID !== id) return "BRANCH_ID_MISMATCH";
    return "OK BRANCH_ID=" + id;
  } catch (error) {
    const status = error instanceof SetupError && error.message.match(/HTTP ([45]\d\d)/);
    return status ? "HTTP_" + status[1] : "DIRECTORY_ERROR";
  }
}

export async function runSetup({ env = process.env, input = process.stdin, output = process.stderr,
  fetcher = globalThis.fetch, wait = pause } = {}) {
  try {
    const key = (env.ROAPP_API_KEY || await hiddenKey(input, output)).trim();
    if (!key || /[^\x21-\x7e]|:/.test(key)) fail("Перевірте формат API-ключа RO App.");
    const types = await directory("inquiries/types", "types", key, fetcher, wait);
    await wait(400);
    const branches = await directory("company/locations?is_archived=false", "locations", key, fetcher, wait);
    const section = (title, variable, rows) => [
      title + " (" + variable + ")",
      ...Array.from(rows, ([id, name]) =>
        id + "  " + name + (String(id) === env[variable] ? "  ✓" : "")),
      ...(!rows.size ? ["Немає записів."] : [])
    ];
    return [
      ...section("Типи звернень", "ROAPP_INQUIRY_TYPE_ID", types), "",
      ...section("Активні локації", "ROAPP_BRANCH_ID", branches), "",
      "Оберіть ID вручну. Позначка ✓ вказує на збіг із налаштуванням середовища."
    ].join("\n");
  } catch (error) {
    if (error instanceof SetupError) throw error;
    fail("Не вдалося прочитати відповідь RO App. Перевірте підключення та повторіть спробу.");
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { console.log(await runSetup()); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
