import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import express from 'express';
import { installVisits, recordLead, visitorKey } from './analytics-events.js';
import { directIntake } from './direct.js';
import { pushInquiry } from './roapp.js';

const origin = 'https://service.example.test';
const visitor = randomBytes(16).toString('hex');
const hashed = createHash('sha256').update('apex-views/v1/' + visitor).digest('hex');
const created = Date.parse('2026-07-01T21:15:00Z');
const contact = {name:'Example Customer', phone:'+380501234567', email:'visitor@example.test',
  car:'Test vehicle', message:'Private test request'};

function mockPool(failures=0) {
  const writes = [];
  return {
    writes,
    async query(sql, params) {
      writes.push({sql:sql.replace(/\s+/g,' ').trim(), params});
      if (writes.length <= failures) throw new Error(contact.email);
      return {rows:[]};
    }
  };
}

// Bind only to loopback. The production server, its environment and its services are not used.
async function visitClient(t, pool) {
  const app = express();
  app.set('trust proxy',1);
  app.use(express.json());
  installVisits(app,pool,[origin, 'https://www.service.example.test']);
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/visit';
  return async (status, body={visitor}, headers={}) => {
    const fields = {Origin:origin,'Content-Type':'application/json','User-Agent':'Test browser',...headers};
    if (fields.Origin === null) delete fields.Origin;
    const res = await fetch(url,{method:'POST',headers:fields,body:JSON.stringify(body),redirect:'error'});
    const text = await res.text();
    assert.equal(res.status,status);
    assert.equal(res.headers.get('cache-control'),'no-store');
    assert.doesNotMatch(text,/example\.test/);
    if (status === 204) assert.equal(text,'');
  };
}

test('visit IDs are deterministic, domain-separated hashes of exactly 32 lowercase hex digits', () => {
  assert.equal(visitorKey(visitor),hashed);
  assert.notEqual(visitorKey(randomBytes(16).toString('hex')),hashed);
  for (const value of [null,undefined,123,[visitor],{},'',visitor.slice(1),visitor+'0','F'.repeat(32),
    'g'.repeat(32),' '+visitor,visitor+'\n',contact.phone,contact.email]) {
    assert.equal(visitorKey(value),null);
  }
});

test('visits require an exact allowed origin and a JSON body', async t => {
  const pool = mockPool(), visit = await visitClient(t,pool);
  for (const value of [null,'null',origin+'.invalid','http://service.example.test',origin+':8443']) {
    await visit(403,{visitor},{Origin:value});
  }
  await visit(403,{visitor},{'Content-Type':'text/plain'});
  assert.equal(pool.writes.length,0);
  await visit(204,{visitor},{Origin:'https://www.service.example.test','Content-Type':'application/json; charset=utf-8'});
  assert.equal(pool.writes.length,1);
});

test('requests with missing, malformed or non-string visitor IDs never reach the store', async t => {
  const pool = mockPool(), visit = await visitClient(t,pool);
  for (const body of [{},[],{visitor:null},{visitor:[visitor]},{visitor:contact.email},{visitor:'x'.repeat(32)}]) {
    await visit(400,body);
  }
  assert.equal(pool.writes.length,0);
});

test('previews, crawlers and automated browsers get an empty response without counting a visit', async t => {
  const pool = mockPool(), visit = await visitClient(t,pool);
  for (const agent of ['Googlebot/2.1','Crawler','Spider','TelegramBot (link preview)',
    'PreviewAgent','HeadlessChrome/120','Chrome-Lighthouse','Prerender']) {
    await visit(204,{visitor},{'User-Agent':agent});
  }
  assert.equal(pool.writes.length,0);
  await visit(204);
  assert.equal(pool.writes.length,1);
});

test('repeat views use one Kyiv day/visitor key and store no raw IDs, IP addresses or contact data', async t => {
  const pool = mockPool(), visit = await visitClient(t,pool);
  const ip = '192.0.2.10';
  await visit(204,{visitor,...contact,day:'2000-01-01',views:999},{'X-Forwarded-For':ip,'User-Agent':contact.email});
  await visit(204);
  assert.equal(pool.writes.length,2);
  for (const {sql,params} of pool.writes) {
    assert.deepEqual(params,[hashed]);
    assert.match(sql,/INSERT INTO apex_web_visits\(day,visitor\)/i);
    assert.match(sql,/CURRENT_TIMESTAMP AT TIME ZONE 'Europe\/Kyiv'/);
    assert.match(sql,/ON CONFLICT\(day,visitor\) DO UPDATE SET views=apex_web_visits.views\+1/i);
    for (const raw of [visitor,ip,...Object.values(contact)]) assert.ok(!sql.includes(raw));
  }
});

test('the per-IP visit limit excludes bots, isolates clients and resets after one minute', async t => {
  let now = created;
  t.mock.method(Date,'now',() => now);
  const pool = mockPool(), visit = await visitClient(t,pool);
  await visit(204,{visitor},{'User-Agent':'Crawler'});
  for (let i=0;i<240;i++) await visit(204);
  now += 59999;
  await visit(429,{visitor:randomBytes(16).toString('hex')});
  await visit(204,{visitor},{'X-Forwarded-For':'192.0.2.20'});
  assert.equal(pool.writes.length,241);
  now++;
  await visit(204);
  assert.equal(pool.writes.length,242);
});

test('unavailable analytics storage returns a generic 503 and the next visit can recover', async t => {
  const offline = await visitClient(t,null);
  await offline(503);
  const pool = mockPool(1), visit = await visitClient(t,pool);
  await visit(503);
  await visit(204);
  assert.equal(pool.writes.length,2);
});

test('lead metrics accept missing tracking IDs and preserve prior attribution on repeated references', async () => {
  const pool = mockPool();
  await recordLead(pool,123,null,contact.phone,created);
  await recordLead(pool,123,'456',visitor,created);
  assert.deepEqual(pool.writes.map(w=>w.params),[
    ['123',null,null,new Date(created)], ['123','456',hashed,new Date(created)]
  ]);
  const {sql} = pool.writes[0];
  assert.match(sql,/ON CONFLICT\(ref\) DO UPDATE/i);
  for (const field of ['inquiry_id','visitor']) {
    assert.ok(sql.includes(field+'=COALESCE(apex_web_leads.'+field+',EXCLUDED.'+field+')'));
  }
});

test('metric retries preserve the original timestamp and never expose underlying errors or reject a lead', async t => {
  const warnings = t.mock.method(console,'warn',()=>{});
  await recordLead(null,123,'456',visitor,created);
  const transient = mockPool(1);
  await recordLead(transient,123,'456',visitor,created);
  assert.equal(transient.writes.length,2);
  assert.deepEqual(transient.writes[0],transient.writes[1]);
  assert.equal(warnings.mock.callCount(),0);
  const unavailable = mockPool(Infinity);
  await recordLead(unavailable,123,'456',visitor,created);
  assert.equal(unavailable.writes.length,2);
  assert.deepEqual(warnings.mock.calls.map(c=>c.arguments),[['APEX_WEB_DELIVERY_METRIC_PENDING']]);
});

// Exercise the actual response parser with synthetic RO App responses. No HTTP call leaves the process.
async function handoff(replies, telegram=true) {
  const pool = mockPool(), confirmations = [], notifications = [], logs = [], waits = [];
  const env = {ROAPP_ENABLED:'true', ROAPP_API_KEY:randomBytes(16).toString('hex'),
    ROAPP_BRANCH_ID:'71', ROAPP_INQUIRY_TYPE_ID:'51'};
  let requests = 0;
  const dispatch = async () => {
    const reply = replies[requests++];
    if (reply instanceof Error) throw reply;
    return Response.json(reply,{status:reply?.status || 200});
  };
  const accepted = await directIntake({id:123,...contact},contact.message,async text => {
    notifications.push(text);
    if (telegram instanceof Error) throw telegram;
    return telegram;
  },{
    save:lead=>pushInquiry(lead,env,dispatch), confirmed:id=>confirmations.push(id),
    log:(...args)=>logs.push(args), now:()=>created, wait:async ms=>{waits.push(ms);}
  });
  if (accepted) await recordLead(pool,123,confirmations[0],visitor,created);
  assert.equal(notifications.length,1);
  assert.equal(requests,replies.length);
  for (const raw of [visitor,env.ROAPP_API_KEY,...Object.values(contact)]) {
    assert.ok(!JSON.stringify([pool.writes,logs]).includes(raw));
  }
  return {accepted, confirmations, waits, message:notifications[0], records:pool.writes.map(w=>w.params)};
}

test('a confirmed RO App ID is captured exactly once with or without Telegram delivery', async () => {
  for (const telegram of [true,false,new Error(contact.email)]) {
    const result = await handoff([{data:{id:456}}],telegram);
    assert.equal(result.accepted,true);
    assert.deepEqual(result.confirmations,['456']);
    assert.deepEqual(result.records,[['123','456',hashed,new Date(created)]]);
  }
});

test('an ambiguous RO result is never replayed and only a successful Telegram fallback counts', async () => {
  for (const reply of [new Error(contact.email),{ok:false,id:456},{status:503},{}]) {
    const result = await handoff([reply]);
    assert.deepEqual(result.confirmations,[]);
    assert.match(result.message,/\[APEX-WEB-123\]/);
    assert.deepEqual(result.records,[['123',null,hashed,new Date(created)]]);
    const failed = await handoff([reply],false);
    assert.equal(failed.accepted,false);
    assert.deepEqual(failed.confirmations,[]);
    assert.deepEqual(failed.records,[]);
  }
});

test('an explicit RO success without an ID counts once without inventing a link', async () => {
  const result = await handoff([{success:true}],false);
  assert.equal(result.accepted,true);
  assert.deepEqual(result.confirmations,[]);
  assert.deepEqual(result.records,[['123',null,hashed,new Date(created)]]);
});

test('a rate-limit retry records only the confirmed result and sends a single group copy', async () => {
  const result = await handoff([{status:429},{inquiry_id:456}]);
  assert.deepEqual(result.waits,[750]);
  assert.deepEqual(result.confirmations,['456']);
  assert.deepEqual(result.records,[['123','456',hashed,new Date(created)]]);
  const failed = await handoff([{status:429},{status:429}],false);
  assert.deepEqual(failed.confirmations,[]);
  assert.deepEqual(failed.records,[]);
});
