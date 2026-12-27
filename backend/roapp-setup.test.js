import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { runSetup } from "./roapp-setup.js";

const key = "local-test-key";
const opts = { env: { ROAPP_API_KEY: key }, input: {}, wait: async () => {} };
const type = { id: 11, name: "Заявка з сайту", note: "private" };
const location = { id: "22", title: "Святопетрівське" };
const base = "https://api.roapp.io/v2/";

test("only approved GETs, alternate wrappers, pagination, no secret or unrelated fields", async () => {
  const bodies = [
    { data: [type], page: 1, count: 2 },
    { data: [{ id: 12, name: "Дзвінок" }], page: 2, count: 2 },
    { data: { locations: [location] }, next: "https://example.invalid" },
    { results: [{ id: 23, name: "Інша" }], next: null }
  ];
  const calls = [];
  const result = await runSetup({ ...opts,
    env: { ...opts.env, ROAPP_INQUIRY_TYPE_ID: "11", ROAPP_BRANCH_ID: "999" },
    fetcher: async (url, request) => {
      calls.push(url);
      assert.equal(request.method, "GET");
      assert.equal(request.redirect, "error");
      assert.equal(request.headers.Authorization, "Bearer " + key);
      assert.equal(request.body, undefined);
      return Response.json(bodies.shift());
    }
  });
  assert.deepEqual(calls, ["inquiries/types", "inquiries/types?page=2",
    "company/locations?is_archived=false", "company/locations?is_archived=false&page=2"].map(p => base + p));
  assert.match(result, /11  Заявка з сайту  ✓/);
  assert.match(result, /22  Святопетрівське\n23  Інша/);
  assert.doesNotMatch(result, /private|999|local-test-key/);
});

test("missing non-interactive key, empty input or Telegram token makes no request", async () => {
  let calls = 0;
  for (const token of ["", " ", "123:telegram"]) {
    await assert.rejects(runSetup({ ...opts, env: { ROAPP_API_KEY: token },
      fetcher: async () => { calls++; } }), /ROAPP_API_KEY|API-ключа/);
  }
  assert.equal(calls, 0);
});

test("TTY input has no echo and restores terminal even on cancellation", async () => {
  for (const cancel of [false, true]) {
    const input = new PassThrough(), output = new PassThrough(), modes = [];
    input.isTTY = output.isTTY = true;
    input.setRawMode = enabled => { modes.push(enabled); };
    const task = runSetup({ ...opts, input, output, env: {},
      fetcher: async url => Response.json(url.endsWith("/types") ? [type] : { items: [location] }) });
    input.write(key + (cancel ? "\x03" : "\r"));
    if (cancel) await assert.rejects(task);
    else assert.match(await task, /Святопетрівське/);
    assert.deepEqual(modes, [true, false]);
    assert.ok(!output.read().toString().includes(key));
  }
});

test("invalid data, repeated pages, HTTP and transport errors never print payloads", async () => {
  for (const handler of [
    () => Response.json({ detail: key }, { status: 401 }),
    () => new Response("html " + key),
    () => { throw new Error(key); },
    ...[{ success: false, data: [type] }, { error: key }, {}, [null], [{ id: [], name: "X" }],
      [{ id: 1, name: key }], { items: [type], count: 2 }].map(body => () => Response.json(body))
  ]) {
    await assert.rejects(runSetup({ ...opts, fetcher: handler }), error =>
      !error.message.includes(key) && /RO App/.test(error.message));
  }
});

test("server preflight is read-only and never prints keys or directory entries", async () => {
  const { preflight } = await import("./roapp-setup.js");
  const env = { ...opts.env, ROAPP_BRANCH_NAME: "  СВЯТОПЕТРІВСЬКЕ ", ROAPP_INQUIRY_TYPE_ID: "11" };
  const mock = (rows = [location]) => async (url, params) => {
    assert.equal(params.method, "GET");
    assert.equal(params.redirect, "error");
    return Response.json(url.endsWith("/types") ? [type] : rows);
  };
  assert.equal(await preflight(env, mock(), opts.wait), "OK BRANCH_ID=22");
  assert.equal(await preflight(env, mock([{...location,id:30},location]), opts.wait), "BRANCH_NOT_UNIQUE");
  assert.equal(await preflight({...env, ROAPP_INQUIRY_TYPE_ID:"13"}, mock(), opts.wait), "TYPE_NOT_FOUND");
  assert.equal(await preflight({...env, ROAPP_BRANCH_ID:"19"}, mock(), opts.wait), "BRANCH_ID_MISMATCH");
  assert.equal(await preflight(env, async()=>{throw new Error(key)}, opts.wait), "DIRECTORY_ERROR");
  assert.equal(await preflight(env, async()=>Response.json({ detail:key },{status:403}), opts.wait), "HTTP_403");
});
