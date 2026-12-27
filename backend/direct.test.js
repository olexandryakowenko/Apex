import test from "node:test";
import assert from "node:assert/strict";
import { intakeConfigured, directIntake, newReference } from "./direct.js";

const env = {ROAPP_ENABLED:"true", ROAPP_API_KEY:"example-only", ROAPP_BRANCH_ID:"11",
  ROAPP_INQUIRY_TYPE_ID:"8", TG_BOT_TOKEN:"mock", TG_CHAT_ID:"-42"};
test("direct mode needs complete RO and group configuration, no database required", () => {
  assert.ok(intakeConfigured(env));
  for (const key of Object.keys(env)) assert.equal(intakeConfigured({...env,[key]:""}), false);
  assert.equal(intakeConfigured({...env,ROAPP_ENABLED:"check"}),false);
  assert.equal(intakeConfigured({...env,ROAPP_API_KEY:"123:tg"}),false);
});
test("direct references are safe integers outside the serial range",()=>{
  const refs = Array.from({length:100},newReference);
  assert.ok(refs.every(id=>Number.isSafeInteger(id)&&String(id).length===15));
  assert.equal(new Set(refs).size,refs.length);
});
async function run(results,tg=true) {
  const logs=[], texts=[], leads=[];
  const ok = await directIntake({id:123,phone:"private"}, "private", async message=>{
    texts.push(message);
    if(tg instanceof Error) throw tg;
    return tg;
  },{
    log:(...args)=>logs.push(args), wait:async()=>{}, now:()=>1000,
    save:async lead=>{leads.push(lead);const r=results.shift(); if(r instanceof Error)throw r; return r;}
  });
  assert.equal(texts.length,1);
  assert.doesNotMatch(JSON.stringify(logs),/private/);
  return {ok, logs, texts, leads};
}
const success={state:"sent",remoteId:"999"};
const rate={state:"retry", code:"RATE_LIMIT"};
test("direct mode accepts the request when RO confirms even if Telegram fails", async()=>{
  for(const arg of [true,false, new Error("private")]) {
    const r=await run([success],arg);
    assert.equal(r.ok,true);assert.equal(r.leads.length,1);
    assert.match(r.texts[0],/звернення створено/);
    assert.equal(r.logs[1][0],arg===true?"TELEGRAM_SENT":"TELEGRAM_UNCONFIRMED");
  }
});
test("ambiguous delivery never replays, fallback tells staff to check the reference", async()=>{
  for(const bad of [new Error("private"),{state:"review",code:"HTTP_403"},{state:"review",code:"private"}]) {
    const r=await run([bad]);
    assert.equal(r.ok,true);assert.equal(r.leads.length,1);
    assert.match(r.texts[0],/APEX-WEB-123/);
    assert.equal((await run([bad],false)).ok,false);
  }
});
test("one rate-limit retry can recover, without generating a second group copy",async()=>{
  const r=await run([rate,success]);
  assert.equal(r.ok,true);assert.equal(r.leads.length,2);assert.equal(r.leads[0].id,r.leads[1].id);
  assert.match(r.texts[0],/звернення створено/);
  const failed=await run([rate,rate],false);
  assert.equal(failed.ok,false);assert.equal(failed.leads.length,2);
});
