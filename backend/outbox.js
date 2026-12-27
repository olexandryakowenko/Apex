import { setTimeout as delay } from "node:timers/promises";

// NULL means the lead was collected before activation or while forwarding was off.
// No column defaults or data backfill: only the enabled INSERT enqueues work.
export async function initOutbox(pool) {
  await pool.query(`
    ALTER TABLE leads
      ADD COLUMN IF NOT EXISTS roapp_state TEXT,
      ADD COLUMN IF NOT EXISTS roapp_attempts INTEGER,
      ADD COLUMN IF NOT EXISTS roapp_next_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS roapp_updated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS roapp_remote_id TEXT,
      ADD COLUMN IF NOT EXISTS roapp_code TEXT;
    CREATE INDEX IF NOT EXISTS leads_roapp_ready ON leads (id)
      WHERE roapp_state IN ('pending', 'retry');
    CREATE UNIQUE INDEX IF NOT EXISTS leads_roapp_one_sender ON leads ((1))
      WHERE roapp_state = 'sending';
    CREATE INDEX IF NOT EXISTS leads_roapp_finished ON leads (roapp_updated_at)
      WHERE roapp_state IN ('sent', 'retry', 'review');
  `);
}

export function leadInsertSql(enabled) {
  return `INSERT INTO leads (name, phone, car, message, page, ua, status${enabled
    ? ", roapp_state, roapp_attempts, roapp_next_at, roapp_updated_at" : ""})
    VALUES ($1, $2, $3, $4, $5, $6, 'new'${enabled ? ", 'pending', 0, NOW(), NOW()" : ""})
    RETURNING id`;
}

// A crash could happen on either side of a remote commit. Never re-POST blindly.
const RECOVER = `
  UPDATE leads SET roapp_state = 'review', roapp_code = 'STALE_SEND',
    roapp_next_at = NULL, roapp_updated_at = NOW()
  WHERE roapp_state = 'sending' AND roapp_updated_at < NOW() - INTERVAL '2 minutes'
  RETURNING id`;

// One atomic claim in autocommit mode. No DB connection or lock is held during HTTP.
// The partial unique index also excludes another sender on a different instance.
const CLAIM = `
  UPDATE leads SET roapp_state = 'sending', roapp_attempts = COALESCE(roapp_attempts, 0) + 1,
    roapp_updated_at = NOW(), roapp_next_at = NULL, roapp_code = NULL
  WHERE id = (
    SELECT id FROM leads
    WHERE roapp_state IN ('pending', 'retry') AND roapp_next_at <= NOW()
    ORDER BY id LIMIT 1
  )
  AND roapp_state IN ('pending', 'retry') AND roapp_next_at <= NOW()
  AND NOT EXISTS (SELECT 1 FROM leads WHERE roapp_state = 'sending')
  AND NOT EXISTS (
    SELECT 1 FROM leads WHERE roapp_state IN ('sent', 'retry', 'review')
      AND roapp_updated_at > NOW() - INTERVAL '500 milliseconds'
  )
  RETURNING id, created_at, name, phone, car, message, page, ua, status, roapp_attempts`;

const FINISH = `
  UPDATE leads SET roapp_state = $3, roapp_code = $4, roapp_remote_id = $5,
    roapp_updated_at = NOW(), roapp_next_at = NOW() + $6::integer * INTERVAL '1 minute'
  WHERE id = $1 AND roapp_state = 'sending' AND roapp_attempts = $2
  RETURNING id`;

const BACKOFF_MINUTES = [1, 5, 30, 120];
const SAFE_CODE = /^(CONFIG|INVALID_LEAD|NETWORK_UNKNOWN|RATE_LIMIT|BAD_RESPONSE|HTTP_[1-5][0-9]{2})$/;

function delivery(result, attempt) {
  if (result?.state === "sent") {
    const id = result.remoteId;
    const remoteId = typeof id === "string" && /^[\w-]{1,128}$/.test(id) ? id : null;
    return ["sent", null, remoteId, null];
  }
  const code = typeof result?.code === "string" && SAFE_CODE.test(result.code)
    ? result.code : "BAD_RESPONSE";
  const minutes = BACKOFF_MINUTES[attempt - 1];
  if (result?.state === "retry" && minutes) return ["retry", code, null, minutes];
  return ["review", code, null, null];
}

export function createOutbox({
  pool, pushInquiry, ensureTable, log = console.info, sleep = delay, timeoutMs = 45_000,
}) {
  let running, requested;

  async function deliverOne({ roapp_attempts: attempt, ...lead }) {
    const id = lead.id;
    let timer, result;
    try {
      result = await Promise.race([
        pushInquiry(lead),
        new Promise(resolve => {
          timer = setTimeout(() => resolve({ state: "review", code: "NETWORK_UNKNOWN" }), timeoutMs);
        }),
      ]);
    } catch {
      result = { state: "review", code: "NETWORK_UNKNOWN" };
    } finally {
      clearTimeout(timer);
    }
    const outcome = delivery(result, attempt);
    const saved = await pool.query(FINISH, [id, attempt, ...outcome]);
    if (!saved.rows.length) {
      log("ROAPP_CLAIM_LOST", id);
      return;
    }
    const [state, code] = outcome;
    log("ROAPP_" + state.toUpperCase(), id, code || "OK");
    await sleep(550);
  }

  async function drain() {
    try {
      await ensureTable();
      do {
        requested = false;
        const stale = await pool.query(RECOVER);
        for (const row of stale.rows) log("ROAPP_REVIEW", row.id, "STALE_SEND");
        while (true) {
          const { rows } = await pool.query(CLAIM);
          if (!rows.length) break;
          await deliverOne(rows[0]);
        }
      } while (requested);
    } catch {
      // DB errors, including a lost acknowledgment after FINISH, never trigger a resend.
      // A future poll resumes pending work and quarantines any stale claim.
      log("ROAPP_DB_ERROR");
    } finally {
      running = null;
    }
  }

  function kick() {
    requested = true;
    if (!running) running = Promise.resolve().then(drain);
    return running;
  }
  return { kick };
}
