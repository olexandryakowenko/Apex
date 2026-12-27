import test from 'node:test';
import assert from 'node:assert/strict';
import {validRange} from './analytics.js';
import {groupState,orderRef,inquiryRef,isTest,money,makeReader,reconcile,startSync} from './analytics-ro.js';
import {makeInquiry} from './roapp.js';
const env={ROAPP_ENABLED:'true',ROAPP_API_KEY:'example',ROAPP_BRANCH_ID:'5',ROAPP_INQUIRY_TYPE_ID:'8'};
const ref='200000000000001', header='[APEX-WEB-'+ref+']';
const packet=makeInquiry({id:ref,phone:'+380000000000'},env).data;
const inquiry={...packet,id:13,type:{id:8},created_at:'2026-12-27T10:00:00Z'};
const item={quantity:'2.5',cost:'20.03',taxes:[],is_refunded:false};
const order={id:42,total:'107.90',manager_notes:header,created_at:'2026-12-27T10:00:00Z',branch_id:5,status:{id:7}};
const states=[{id:7,name:'demo',group:{name:'Закриті успішно'}},{id:2,group:{name:'В роботі'}},{id:3,group:{name:'Закриті неуспішно'}}];
const page=(data,number=1,total_pages=1)=>({paging:{page:number,total_pages},data});
const checkpoint={since:'2026-12-27T00:00:00Z'};
test('inclusive bounded calendar handles leap days, invalid input and reversed dates',()=>{
  assert(validRange('2024-02-29','2024-02-29'));
  assert(validRange('2026-01-01','2026-03-31'));
  for(const a of [null,1,{},['2026-01-01'],'2025-02-29','2026-04-01','2026-01-00'])
    assert(!validRange(a,'2026-03-31'));
  assert(!validRange('2026-01-01','2026-04-01'));
});
test('recover only trusted markers on APEX inquiries, exclude smoke tests',()=>{
  assert.equal(inquiryRef(inquiry,env),ref);
  for(const patch of [{branch_id:3},{type:{id:11}},{comment:'Test '+header},{client_name:'ТЕСТ APEX, не телефонувати'}])
    assert.equal(inquiryRef({...inquiry,...patch},env),null);
  assert(isTest(ref,null,'test APEX - do not call'));
  assert(!isTest(ref,'','Тест драйв'));
});
test('tag is visible to the manager and one explicit id is required',()=>{
  assert.equal(packet.manager_notes,header);
  assert.equal(orderRef({manager_notes:'Note '+header+' '+header}),ref);
  assert.equal(orderRef({malfunction:packet.comment}),ref);
  for(const record of [{client_phone:packet.client_phone},{manager_notes:header+' [APEX-WEB-3]'},{comment:header},{manager_notes:'APEX-WEB-'+ref}])
    assert.equal(orderRef(record),null);
});
test('only a successful closed group earns, never use a custom display name',()=>{
  assert.deepEqual(states.map(s=>groupState(s.group)),['closed','open','cancelled']);
  assert.equal(groupState({type:'closed_unsuccessfully'}),'cancelled');
  assert.equal(groupState({type:'ready'}),'open');
  assert.equal(groupState({type:100}),'unknown');
});
test('gross profits in kopiykas, fractions, known zero, loss and incomplete cost data',()=>{
  assert.deepEqual(money(order,[item]),{revenue:10790,profit:5782});
  assert.deepEqual(money({total:0},[item]),{revenue:0,profit:-5008});
  assert.equal(money(order,[{...item,cost:'0.00'}]).profit,10790);
  for(const patch of [{cost:null},{cost:''},{quantity:'0'},{is_refunded:true},{taxes:[{}]}])
    assert.equal(money(order,[{...item,...patch}]).profit,null);
  for(const total of [undefined,null,'','1.001','NaN','-3'])
    assert.deepEqual(money({total},[item]),{revenue:null,profit:null});
});
test('read-only transport, strict origin and redacted failures',async()=>{
  const get=makeReader(env,async(url,options)=>{
    assert.equal(url,'https://api.roapp.io/v2/orders/statuses');
    assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization,'Bearer example');
    return Response.json(states);
  },async()=>{});
  assert.deepEqual(await get('orders/statuses'),states);
  for(const [status,reason] of [[401,'UNAUTHORIZED'],[403,'FORBIDDEN'],[429,'RATE_LIMIT'],[500,'RESPONSE']]){
    const read=makeReader(env,async()=>Response.json({error:'private'},{status}),async()=>{});
    await assert.rejects(read('orders'),e=>e.reason===reason&&!JSON.stringify(e).includes('private'));
  }
});
test('paginate, ignore other clients and branches, read costs only for linked successful orders',async()=>{
  const calls=[],writes=[];
  const db={query:async(sql,args)=>{
    if(sql.includes('INSERT'))writes.push(args);
    return {rows:sql.startsWith('SELECT ref,created_at')?[{ref,created_at:inquiry.created_at}]:[]};
  }};
  await reconcile(db,env,checkpoint,async path=>{
    calls.push(path);
    if(path.startsWith('inquiries?'))return page([inquiry,{...inquiry,branch_id:6}]);
    if(path==='orders/statuses')return states;
    if(path.startsWith('orders?')) {
      if(path.includes('page=2'))return page([order,{...order,id:43,status:{id:2}},{...order,id:44,status:{id:3}}],2,2);
      return page([{...order,id:2,branch_id:6},{...order,id:3,manager_notes:''},{...order,id:4,created_at:'2020-12-27'}],1,2);
    }
    if(path==='orders/42/items')return [item];
    throw Error('unexpected path');
  });
  assert.equal(calls.length,5);assert.equal(writes.length,2);
  const saved=JSON.parse(writes[1][0]);
  assert.deepEqual(saved.map(x=>x.state),['closed','open','cancelled']);
  assert.equal(saved[0].profit,5782);assert(!JSON.stringify(writes).includes(packet.client_phone));
});
test('incomplete API pages and unknown status groups cannot silently report zero',async()=>{
  const db={query:async()=>({rows:[]})};
  await assert.rejects(reconcile(db,env,checkpoint,async()=>({data:[]})),{reason:'PAGING'});
  await assert.rejects(reconcile(db,env,checkpoint,async p=>p.startsWith('inquiries?')?page([]):[]),{reason:'GROUPS'});
  assert.equal(await startSync(db,env),'cooldown');
  assert.equal(await startSync(null,{}),'disabled');
});
test('second precision, zero-page results and fallback for rejected optional date filters',async()=>{
  const db={query:async()=>({rows:[]})};
  let fallback=0;
  await reconcile(db,env,{since:'2026-12-27T05:00:00.125Z'},async path=>{
    if(path==='orders/statuses')return states;
    if(path.startsWith('inquiries?')) {
      assert.match(path,/created_at=2026-12-26T05%3A00%3A00Z/);
      return {data:[],paging:{page:0,count:0,total_pages:0}};
    }
    if(path.includes('modified_at'))throw Object.assign(new Error(),{http:422});
    assert.equal(path,'orders?branch_ids=5&sort=-id');
    fallback++;return page([order]);
  });
  assert.equal(fallback,1);
});
