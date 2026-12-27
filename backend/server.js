import "dotenv/config";
import express from "express";
import cors from "cors";
import { createSiteStore } from "./site-store.js";
import { installAnalytics } from "./analytics.js";
import { startSync, isTest } from "./analytics-ro.js";
import { installVisits, recordLead } from "./analytics-events.js";
import { installAdmin } from "./site-admin.js";
import pg from "pg";
import { createOutbox, initOutbox, leadInsertSql } from "./outbox.js";
import { intakeConfigured, directIntake, newReference } from "./direct.js";
import { pushInquiry } from "./roapp.js";

const { Pool } = pg;
const roappEnabled = process.env.ROAPP_ENABLED === "true";
const direct = process.env.ROAPP_DIRECT === "true" && roappEnabled;
if (direct) console.info(intakeConfigured() ? "ROAPP_DIRECT_READY" : "ROAPP_DIRECT_MISSING_CONFIG");
if (process.env.ROAPP_ENABLED === "check") {
  import("./roapp-setup.js").then(({ preflight }) => preflight())
    .then(status => console.info("ROAPP_CHECK", status))
    .catch(() => console.error("ROAPP_CHECK FAILED"));
}

// -------------------- Postgres pool (Render) --------------------
if (!direct && !process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing. Add it in Render Environment.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 4500,
  statement_timeout: 5500,
  ssl: process.env.DATABASE_URL?.includes("render.com")
    ? { rejectUnauthorized: false }
    : undefined,
});

// -------------------- DB init (one table) --------------------
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS leads (
      id SERIAL PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      name TEXT,
      phone TEXT NOT NULL,
      car TEXT,
      message TEXT,
      page TEXT,
      ua TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      internal_note TEXT
    );
  `);
}
function reportError(where, error) {
  // Never write customer data, connection strings or bot URLs to the log.
  const code = String(error?.code || "unavailable");
  console.error(where, /^[A-Z0-9_]{1,36}$/.test(code) ? code : "unavailable");
}
pool.on("error", err => reportError("DB connection", err));
let creating;
function ensureTable() {
  if (!creating) creating = initDb().catch(err => {
    creating = null;
    throw err;
  });
  return creating;
}
let preparingQueue;
function ensureQueue() {
  if (!preparingQueue) preparingQueue = ensureTable().then(() => initOutbox(pool)).then(() => {
    console.info("ROAPP_QUEUE_READY");
  }).catch(err => {
    preparingQueue = null;
    throw err;
  });
  return preparingQueue;
}
const outbox = roappEnabled && !direct ? createOutbox({ pool, pushInquiry, ensureTable: ensureQueue }) : null;
if (outbox) {
  // Poll even after startup failures or when a process exits just after INSERT.
  void outbox.kick();
  setInterval(outbox.kick, 15_000).unref();
} else if (!direct) {
  ensureTable().catch(err => reportError("DB init", err));
}

// -------------------- Telegram --------------------
async function sendTelegram(htmlText) {
  const token = process.env.TELEGRAM_BOT_TOKEN || process.env.TG_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID || process.env.TG_CHAT_ID;

  if (!token || !chatId) return false; // Telegram optional

  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const body = {
    chat_id: chatId,
    text: htmlText,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };

  const r = await fetch(url, {
    method: "POST",
    redirect: "error",
    ...(direct ? { signal: AbortSignal.timeout(4500) } : {}),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.ok === false) {
    throw new Error("Notification failed");
  }
  return data?.ok === true;
}

// -------------------- CORS --------------------
function allowedOrigins() {
  const list = ["https://apexautolab.pro", "https://www.apexautolab.pro"];
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("CORS_ORIGIN_") && v) list.push(v);
  }
  return list;
}

const origins = allowedOrigins();

// -------------------- App --------------------
const app = express();

app.use(
  cors({
    origin: function (origin, cb) {
      if (!origin) return cb(null, true); // server-to-server / no-origin
      if (origins.includes("*")) return cb(null, true);
      if (origins.includes(origin)) return cb(null, true);
      return cb(new Error("CORS blocked"), false);
    },
    credentials: false,
  })
);

app.use(express.json({ limit: "256kb" }));

app.get("/api/health", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (direct) {
    const ok = intakeConfigured();
    return res.status(ok ? 200 : 503).json({ ok, time: new Date().toISOString() });
  }
  try {
    await ensureTable();
    await pool.query("SELECT id, name, phone, car, message, page, ua, status FROM leads LIMIT 0");
    res.json({ ok: true, time: new Date().toISOString() });
  } catch (err) {
    reportError("DB readiness", err);
    res.status(503).json({ ok: false });
  }
});

// -------------------- Public lead endpoint --------------------
app.post("/api/lead", async (req, res) => {
  try {
    const name = (req.body?.name || "").toString().trim().slice(0, 120);
    const phone = (req.body?.phone || "").toString().replace(/[\s()\-]/g, "");
    const car = (req.body?.car || "").toString().trim().slice(0, 120);
    const msg = (req.body?.msg || req.body?.message || "")
      .toString()
      .trim()
      .slice(0, 2000);

    const page = (req.body?.page || "").toString().trim().slice(0, 500);
    const ua = (req.body?.ua || "").toString().trim().slice(0, 400);

    if (!/^(0\d{9}|\+?380\d{9}|\+[1-9]\d{7,14})$/.test(phone)) {
      return res.status(400).json({ error: "Invalid phone" });
    }

    const created=Date.now();
    let id;
    if (direct) {
      if (!intakeConfigured()) return res.status(503).json({ ok: false });
      id = newReference();
    } else {
      await ensureTable();
      // A failed schema migration must not prevent existing website and
      // Telegram intake. Never retry an INSERT with an uncertain outcome.
      let enqueue = roappEnabled;
      if (enqueue) {
        try { await ensureQueue(); }
        catch (err) { enqueue = false; reportError("ROAPP_SCHEMA", err); }
      }
      const { rows } = await pool.query(
        leadInsertSql(enqueue),
        [name || null, phone, car || null, msg || null, page || null, ua || null]
      );

      id = rows[0].id;
      if (enqueue) void outbox.kick();
      else if (roappEnabled) console.error("ROAPP_NOT_QUEUED", id);
    }

    // Telegram message (optional)
    const safe = (s) =>
      (s || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    const text =
      `<b>Apex Autolab • Нова заявка</b>\n` +
      `<b>ID:</b> ${id}\n` +
      `<b>Імʼя:</b> ${safe(name) || "-"}\n` +
      `<b>Телефон:</b> ${safe(phone)}\n` +
      `<b>Авто:</b> ${safe(car) || "-"}\n` +
      `<b>Повідомлення:</b> ${safe(msg) || "-"}\n` +
      (page ? `<b>Сторінка:</b> ${safe(page)}\n` : "");

    if (direct) {
      let inquiryId=null;
      const accepted = await directIntake({ id, name, phone, car, message: msg }, text, sendTelegram, {
        confirmed: value=>{inquiryId=value}
      });
      if (!accepted) return res.status(503).json({ ok: false });
      if (!isTest(id,name,msg)) void recordLead(sitePool,id,inquiryId,req.body?.webVisitor,created);
      return res.json({ ok: true, id });
    }

    try {
      const sent = await sendTelegram(text);
      console.info(sent ? "TELEGRAM_SENT" : "TELEGRAM_UNCONFIRMED", id);
    } catch (e) {
      // don't fail request if Telegram failed
      reportError("Telegram", e);
    }

    if (!isTest(id,name,msg)) void recordLead(sitePool,id,null,req.body?.webVisitor,created);
    return res.json({ ok: true, id });
  } catch (e) {
    reportError("Database query", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- Admin API --------------------
// Exactly one trusted edge hop on Render. Leave local requests unproxied.
if (process.env.RENDER === "true") app.set("trust proxy", 1);
const sitePool = process.env.SITE_DATABASE_URL ? new Pool({
  connectionString: process.env.SITE_DATABASE_URL,
  max: 3, connectionTimeoutMillis: 6500, statement_timeout: 5500,
  idleTimeoutMillis: 30000
}) : null;
sitePool?.on("error", () => console.error("SITE_DATABASE_UNAVAILABLE"));
const requireAdmin = installAdmin(app, createSiteStore(sitePool));
installVisits(app,sitePool,origins);
installAnalytics(app,sitePool,requireAdmin);
if (direct && sitePool) {
  void startSync(sitePool,process.env,true).catch(()=>console.warn('ANALYTICS_SYNC_DEFERRED'));
}

// The legacy lead archive stays owner-only.
app.get("/api/admin/leads", requireAdmin, async (req, res) => {
  try {
    const status = (req.query.status || "").toString().trim();
    const q = (req.query.q || "").toString().trim();
    const limit = Math.min(parseInt(req.query.limit || "200", 10) || 200, 500);

    const where = [];
    const params = [];
    let i = 1;

    if (status) {
      where.push(`status = $${i++}`);
      params.push(status);
    }

    if (q) {
      where.push(
        `(phone ILIKE $${i} OR name ILIKE $${i} OR car ILIKE $${i} OR message ILIKE $${i})`
      );
      params.push(`%${q}%`);
      i++;
    }

    params.push(limit);

    const sql = `
      SELECT id, created_at, phone, status
      FROM leads
      ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY id DESC
      LIMIT $${i}
    `;

    const { rows } = await pool.query(sql, params);
    return res.json({ rows });
  } catch (e) {
    reportError("Database query", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.get("/api/admin/leads/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { rows } = await pool.query("SELECT * FROM leads WHERE id = $1", [id]);
    if (!rows[0]) return res.status(404).json({ error: "Not found" });
    return res.json({ row: rows[0] });
  } catch (e) {
    reportError("Database query", e);
    return res.status(500).json({ error: "Server error" });
  }
});

app.patch("/api/admin/leads/:id", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);

    const { rows: curRows } = await pool.query(
      "SELECT * FROM leads WHERE id = $1",
      [id]
    );
    const cur = curRows[0];
    if (!cur) return res.status(404).json({ error: "Not found" });

    const status = (req.body?.status ?? cur.status)
      .toString()
      .trim()
      .slice(0, 30) || "new";

    const internal_note = (req.body?.internal_note ?? cur.internal_note ?? "")
      .toString()
      .slice(0, 4000) || null;

    await pool.query(
      "UPDATE leads SET status = $1, internal_note = $2 WHERE id = $3",
      [status, internal_note, id]
    );

    const { rows } = await pool.query("SELECT * FROM leads WHERE id = $1", [id]);
    return res.json({ row: rows[0] });
  } catch (e) {
    reportError("Database query", e);
    return res.status(500).json({ error: "Server error" });
  }
});

// -------------------- Error handler --------------------
app.use((err, req, res, next) => {
  if (err?.message === "CORS blocked") {
    return res.status(403).json({ error: "CORS blocked" });
  }
  reportError("Request", err);
  return res.status(500).json({ error: "Server error" });
});

// -------------------- Listen --------------------
const port = parseInt(process.env.PORT || "8080", 10);
app.listen(port, () => console.log("Apex backend listening on", port));
