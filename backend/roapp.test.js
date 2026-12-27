import {test} from "node:test";
import assert from "node:assert/strict";
import {makeInquiry, normalizePhone, pushInquiry} from "./roapp.js";
const config={ROAPP_ENABLED:"true", ROAPP_API_KEY:"example-only",ROAPP_BRANCH_ID:"71",ROAPP_INQUIRY_TYPE_ID:"51"};
const lead={id:123,phone:"(067) 000-00-00", car:"Skoda",message:"Стук",name:"Приклад",page:"private",ua:"browser",internal_note:"staff"};
const fake = (json,status=200)=> async()=>Response.json(json,{status});
test("UA and international phone formats",()=>{
 for (const p of ["0670000000","380670000000","+380670000000"]) assert.equal(normalizePhone(p),"+380670000000");
 assert.equal(normalizePhone("+48123456789"),"+48123456789");
 assert.equal(normalizePhone("123"),null);
});
test("minimal fields and correlation with Telegram lead ID",async()=>{
 let calls=0;
 const r=await pushInquiry(lead,config,async (url,options)=>{
   calls++;assert.equal(url,"https://api.roapp.io/v2/inquiries");
   assert.equal(options.headers.Authorization,"Bearer example-only");
   assert.equal(options.redirect,"error");assert.equal(options.method,"POST");
   assert.deepEqual(JSON.parse(options.body),{type_id:51,branch_id:71,client_name:"Приклад",client_phone:"+380670000000",manager_notes:"[APEX-WEB-123]",comment:"[APEX-WEB-123] Запит на дзвінок з apexautolab.pro\nАвто — Skoda\nЗвернення — Стук"});
   return Response.json({data:{id:92}});
 });
 assert.deepEqual(r,{state:"sent",remoteId:"92"});assert.equal(calls,1);
});
test("no external call when inactive, missing type/location/key or invalid phone",async()=>{
 let calls=0;
 for(const patch of [{ROAPP_ENABLED:"false"},{ROAPP_API_KEY:""},{ROAPP_API_KEY:"123:telegram"},{ROAPP_BRANCH_ID:""},{ROAPP_INQUIRY_TYPE_ID:"-1"},{ROAPP_MANAGER_ID:"1.5"}]){
 const r=await pushInquiry(lead,{...config,...patch},async()=>{calls++});
 assert.equal(r.code,"CONFIG");
 }
 assert.equal((await pushInquiry({...lead,phone:"err"},config,async()=>{calls++})).code,"INVALID_LEAD");
 assert.equal(calls,0);
});
test("two inquiries from one client are separate and optional fields are omitted",()=>{
 const r=makeInquiry({id:124,phone:lead.phone},{...config,ROAPP_MANAGER_ID:'13'}).data;
 assert.match(r.comment,/APEX-WEB-124/);assert.equal(r.manager_id,13);assert.ok(!('client_name' in r));
 assert.notEqual(r.comment,makeInquiry(lead,config).data.comment);
});
test("429 is safe to retry, unknown delivery and errors require review",async()=>{
 assert.deepEqual(await pushInquiry(lead,config,fake({},429)),{state:"retry",code:"RATE_LIMIT"});
 for (const status of [400,401,403,422,500,502,503]) assert.deepEqual(await pushInquiry(lead,config,fake({error:"personal"},status)),{state:"review",code:"HTTP_"+status});
 assert.equal((await pushInquiry(lead,config,async()=>{throw Error("timeout")})).code,"NETWORK_UNKNOWN");
 for (const bad of [fake({error:true}),fake({success:false,id:2}),fake({}),async()=>new Response('html')]) assert.equal((await pushInquiry(lead,config,bad)).code,'BAD_RESPONSE');
});
test("several confirmed response formats",async()=>{
 for (const body of [{id:51},{data:51},{inquiry_id:51},{inquiry:{id:51}},{data:{id:51}},{success:true}]) assert.equal((await pushInquiry(lead,config,fake(body))).state,"sent");
});
