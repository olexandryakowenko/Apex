import test from "node:test";
import assert from "node:assert/strict";
import { createOutbox, initOutbox, leadInsertSql } from "./outbox.js";

test("only enabled inserts atomically enqueue leads, no migration backfill", async () => {
  assert.doesNotMatch(leadInsertSql(false), /roapp_/i);
  assert.match(leadInsertSql(true), /INSERT INTO leads .*roapp_state[\s\S]*'pending', 0, NOW\(\), NOW\(\)/);
  let migration;
  await initOutbox({ query(sql) { migration = sql; } });
  assert.match(migration, /ADD COLUMN IF NOT EXISTS roapp_state TEXT/);
  assert.doesNotMatch(migration, /\b(DEFAULT|UPDATE|DELETE|DROP)\b/i);
  assert.match(migration, /UNIQUE INDEX[^;]*WHERE roapp_state = 'sending'/);
});

// Scripted pool verifies the worker contract, not the PostgreSQL query planner.
function setup(ids, pushInquiry, options = {}) {
  const logs = [], saved = [], waits = [], claims = [];
  const pending = ids.slice();
  const pool = {
    async query(sql, params) {
      if (sql.includes("STALE_SEND")) {
        assert.match(sql, /'review'[\s\S]*'sending'.*INTERVAL '2 minutes'/);
        return { rows: options.stale || [] };
      }
      if (sql.includes("ORDER BY id")) {
        assert.match(sql, /'pending', 'retry'.*roapp_next_at <= NOW\(\)/);
        assert.match(sql, /NOT EXISTS .*roapp_state = 'sending'/);
        assert.match(sql, /INTERVAL '500 milliseconds'/);
        const id = pending.shift();
        if (!id) return { rows: [] };
        claims.push(id);
        return { rows: [{ id, phone: "PRIVATE_PHONE", roapp_attempts: options.attempt || 1 }] };
      }
      assert.match(sql, /WHERE id = \$1 AND roapp_state = 'sending' AND roapp_attempts = \$2/);
      if (options.failFinish) throw Error("PRIVATE_DATABASE_URL");
      saved.push(params);
      return { rows: options.lost ? [] : [{ id: params[0] }] };
    },
  };
  const worker = createOutbox({
    pool, pushInquiry, ensureTable: options.ensureTable || (async () => {}),
    log: (...args) => logs.push(args), sleep: async ms => waits.push(ms),
    timeoutMs: options.timeoutMs || 1000,
  });
  return { ...worker, logs, saved, waits, claims, pending };
}

test("coalesces overlapping kicks and delivers sequentially without logging PII", async () => {
  let active = 0;
  const worker = setup([1, 2], async lead => {
    assert.deepEqual(lead, { id: lead.id, phone: "PRIVATE_PHONE" });
    assert.equal(++active, 1);
    await Promise.resolve();
    active--;
    return { state: "sent", remoteId: "external-" + lead.id };
  });
  const first = worker.kick();
  assert.equal(first, worker.kick());
  await first;
  assert.deepEqual(worker.claims, [1, 2]);
  assert.deepEqual(worker.saved, [
    [1, 1, "sent", null, "external-1", null],
    [2, 1, "sent", null, "external-2", null],
  ]);
  assert.deepEqual(worker.logs, [["ROAPP_SENT", 1, "OK"], ["ROAPP_SENT", 2, "OK"]]);
  assert.deepEqual(worker.waits, [550, 550]);
});

test("only explicit retry schedules backoff, with a hard attempt ceiling", async () => {
  for (const [i, pause] of [1, 5, 30, 120, null, null].entries()) {
    const worker = setup([42], async () => ({ state: "retry", code: "RATE_LIMIT" }), { attempt: i+1 });
    await worker.kick();
    assert.deepEqual(worker.saved, [[42, i+1, pause ? "retry" : "review", "RATE_LIMIT", null, pause]]);
  }
});

test("unknown delivery, bad response, unsafe code, throws and timeouts go to review", async () => {
  for (const [fn, code] of [
    [async () => ({ state: "review", code: "HTTP_503" }), "HTTP_503"],
    [async () => ({ state: "review", code: "PRIVATE_TOKEN" }), "BAD_RESPONSE"],
    [async () => null, "BAD_RESPONSE"],
    [async () => { throw Error("PRIVATE_PHONE"); }, "NETWORK_UNKNOWN"],
    [() => new Promise(() => {}), "NETWORK_UNKNOWN"],
  ]) {
    const worker = setup([7], fn, { timeoutMs: 5 });
    await worker.kick();
    assert.deepEqual(worker.saved, [[7, 1, "review", code, null, null]]);
    assert.deepEqual(worker.logs, [["ROAPP_REVIEW", 7, code]]);
  }
});

test("startup quarantines stale claims without resending", async () => {
  const worker = setup([], async () => assert.fail("stale resend"), { stale: [{ id: 8 }] });
  await worker.kick();
  assert.deepEqual(worker.claims, []);
  assert.deepEqual(worker.logs, [["ROAPP_REVIEW", 8, "STALE_SEND"]]);
});

test("poll can recover after setup failure and a second lead arriving while active", async () => {
  let starts = 0;
  const worker = setup([9], async ({ id }) => {
    if (id === 9) {
      worker.pending.push(10);
      void worker.kick();
    }
    return { state: "sent" };
  }, { ensureTable: async () => { if (!starts++) throw Error("PRIVATE_TOKEN"); } });
  await worker.kick();
  assert.deepEqual(worker.logs, [["ROAPP_DB_ERROR"]]);
  assert.deepEqual(worker.claims, []);
  await worker.kick();
  assert.deepEqual(worker.claims, [9, 10]);
});

test("lost claim or failed persistence never triggers an immediate duplicate POST", async () => {
  for (const options of [{ failFinish: true }, { lost: true }]) {
    let sends = 0;
    const worker = setup([33], async () => { sends++; return { state: "sent" }; }, options);
    await worker.kick();
    assert.equal(sends, 1);
    assert.deepEqual(worker.logs, options.lost ? [["ROAPP_CLAIM_LOST", 33]] : [["ROAPP_DB_ERROR"]]);
  }
});
