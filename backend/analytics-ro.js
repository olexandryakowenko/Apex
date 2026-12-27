import { setTimeout as wait } from 'node:timers/promises';
import { API } from './roapp.js';

export function configured(env) {
  return env.ROAPP_ENABLED==='true' && Boolean(env.ROAPP_API_KEY?.trim()) &&
    /^[1-9]\d*$/.test(env.ROAPP_BRANCH_ID||'') && /^[1-9]\d*$/.test(env.ROAPP_INQUIRY_TYPE_ID||'');
}

const validId=v=>/^[1-9]\d{0,15}$/.test(v) && Number.isSafeInteger(+v);
const failure=code=>Object.assign(new Error('Analytics sync'),{reason:code});
const firstLine=/^\[APEX-WEB-([1-9]\d{0,15})\] Запит на дзвінок з apexautolab\.pro(?:\r?\n|$)/;
export function isTest(ref,name,description) {
  return String(ref)==='203085612237729' || [name,description].some(v=>/^(?:тест|test)\s+apex(?:\s|[,!.—-]|$)/i.test(String(v||'').trim()));
}
export function inquiryRef(item,env) {
  if(!validId(item?.id)||String(item.branch_id)!==env.ROAPP_BRANCH_ID||
     String(item.type?.id??item.type_id)!==env.ROAPP_INQUIRY_TYPE_ID) return null;
  const ref=firstLine.exec(item.comment)?.[1];
  if (!ref||!validId(ref)||isTest(ref,item.client_name,item.comment.split('\nЗвернення — ')[1])) return null;
  return ref;
}

// The API does not reliably expose inquiry -> work-order ids. Only an
// explicit reference carried from a website inquiry can associate an order.
// Never guess from a phone number, contact, purchase amount or order date.
export function orderRef(row) {
  const refs=new Set();
  for(const m of String(row.manager_notes||'').matchAll(/\[APEX-WEB-([1-9]\d{0,15})\]/g))refs.add(m[1]);
  for(const field of [row.comment,row.malfunction]){
    const id=firstLine.exec(field)?.[1];
    if(id)refs.add(id);
  }
  const [ref]=refs;
  return refs.size===1 && validId(ref) && !isTest(ref)?ref:null;
}

// Use the built-in status group. User-editable status names such as "Готово"
// are not an indication that the work order was successfully closed.
export function groupState(group) {
  const words=[group?.name,group?.type].map(x=>String(x??'').toLowerCase().replace(/[_-]/g,' ').trim());
  for (const x of words) {
    if(/неуспіш|неуспеш|відмов|отказ|скасован|отмен|unsuccess|cancel|declin|reject|fail|lost|without repair|без ремонт/.test(x))return 'cancelled';
  }
  for (const x of words) {
    if(/успіш|успеш|success|^won$|^closed (paid|won)$/.test(x))return 'closed';
    if(/нов[іыя]|виконанн|в роботі|в работе|отлож|відклад|готов|достав|в процессе|^(new|in progress|pending|ongoing|postponed|work|ready|delivery|in work|in process|delayed)$/.test(x))return 'open';
  }
  return 'unknown';
}

function decimal(v,places) {
  if(typeof v!=='number' && typeof v!=='string')return null;
  const match=/^(\d{1,10})(?:\.(\d{1,10}))?$/.exec(String(v));
  if(!match)return null;
  const fraction=match[2]||'';
  if(/[1-9]/.test(fraction.slice(places)))return null;
  return BigInt(match[1]+fraction.padEnd(places,'0').slice(0,places));
}
function safe(value) {
  return value!==null && Number.isSafeInteger(Number(value))?Number(value):null;
}
export function money(order,items) {
  // RO total is the final document amount. Don't subtract discounts twice.
  // Unit costs can have more than two decimal places. Round once per line.
  const total=decimal(order.total,2);
  const revenue=safe(total);
  const result={revenue,profit:null};
  if(revenue===null || !Array.isArray(items)||!items.length) return result;
  let cost=0n;
  for (const item of items) {
    const unit=decimal(item?.cost,6),qty=decimal(item?.quantity,6);
    if(unit===null || !qty || item.is_refunded!==false || !Array.isArray(item.taxes)||item.taxes.length) return result;
    cost+=(unit*qty+5000000000n)/10000000000n;
  }
  return {revenue,profit:safe(total-cost)};
}

export function makeReader(env,dispatch=globalThis.fetch,pause=wait) {
  const end=Date.now()+105000;
  return async path=>{
    if(Date.now()>end)throw failure('PARTIAL');
    await pause(500);
    let r;
    try {
      r=await dispatch(API+'/'+path,{
        method:'GET',redirect:'error',signal:AbortSignal.timeout(9000),
        headers:{Accept:'application/json',Authorization:'Bearer '+env.ROAPP_API_KEY.trim()}
      });
    }catch {throw failure('CONNECTION')}
    if(!r.ok) {
      try {await r.body?.cancel()}catch{}
      const error=failure(({401:'UNAUTHORIZED',403:'FORBIDDEN',429:'RATE_LIMIT'})[r.status]||'RESPONSE');
      error.http=r.status;
      throw error;
    }
    try {
      const obj=await r.json();
      if(!obj || obj.error || obj.success===false) throw failure('RESPONSE');
      return obj;
    }catch {throw failure('RESPONSE')}
  };
}

function arrayOf(data) {
  const rows=data?.data??data;
  if(!Array.isArray(rows))throw failure('RESPONSE');
  return rows;
}
async function *pages(get,resource,env,field,since,earliest=since) {
  let max=1,previous,filter=true;
  const lowerBound=Date.parse(earliest)-300000;
  for(let page=1;page<=max;page++) {
    if(page>60)throw failure('PARTIAL');
    const params=new URLSearchParams({branch_ids:env.ROAPP_BRANCH_ID,sort:'-id'});
    if(page>1)params.set('page',String(page));
    if(filter)params.set(field,since.replace(/\.\d{3}Z$/,'Z'));
    let body;
    try {body=await get(resource+'?'+params)}
    catch(error) {
      // Some versions reject an ISO filter even though listing by branch works.
      // Fall back to the branch list and stop at the oldest possible website lead.
      if(page!==1||![400,404,422].includes(error.http))throw error;
      params.delete(field);filter=false;
      body=await get(resource+'?'+params);
    }
    const rows=arrayOf(body);
    const paging=body.paging;
    if(!rows.length && paging && Number(paging.count)===0)return;
    if(!Number.isInteger(+paging?.total_pages)||+paging.total_pages<0||
       (page>1 && Number(paging.page)!==page)||
       (rows.length&&previous!==undefined&&previous===rows[0].id))throw failure('PAGING');
    previous=rows[0]?.id;
    max=Number(paging.total_pages);
    if(!rows.length && page<max)throw failure('PAGING');
    for (const row of rows) {
      if(!validId(row?.id))throw failure('DOCUMENT');
      if(String(row.branch_id)!==env.ROAPP_BRANCH_ID)continue;
      if(!filter && Date.parse(row.created_at)<lowerBound)continue;
      yield row;
    }
    if(!filter&&rows.length&&rows.every(row=>Date.parse(row.created_at)<lowerBound))return;
  }
}

// Read changes since the previous completed pass, with overlap for clock skew,
// pagination and late commits. Work orders stay attributed to the original
// website lead even when the repair takes several weeks.
export async function reconcile(pool,env,checkpoint,get=makeReader(env)) {
  const request=get;
  get=async path=>{
    try { return await request(path); }
    catch(error) {
      if(error && typeof error==='object')
        error.operation=path.startsWith('inquiries?')?'inquiries':path.startsWith('orders?')?'orders':path.endsWith('/items')?'items':'groups';
      throw error;
    }
  };
  const since=new Date(Math.max(+new Date(checkpoint.since)-86400000,
    checkpoint.last_success?+new Date(checkpoint.last_success)-3600000:0)).toISOString();
  for await(const row of pages(get,'inquiries',env,'created_at',since)) {
    const ref=inquiryRef(row,env);
    if(!ref||!Number.isFinite(Date.parse(row.created_at)))continue;
    // A pre-existing local handoff is authoritative. Only restore an absent
    // record if tracking was already enabled at the time of submission.
    await pool.query(`INSERT INTO apex_web_leads(ref,created_at,inquiry_id,checked_at)
      SELECT $1::varchar(20),$2::timestamptz,$3::bigint,now()
      WHERE $2::timestamptz>=$4::timestamptz OR EXISTS(SELECT 1 FROM apex_web_leads WHERE ref=$1::varchar(20))
      ON CONFLICT(ref) DO UPDATE SET inquiry_id=coalesce(apex_web_leads.inquiry_id,EXCLUDED.inquiry_id),
        checked_at=now()`,[ref,row.created_at,row.id,checkpoint.since]);
  }
  const {rows}=await pool.query('SELECT ref,created_at FROM apex_web_leads');
  if(!rows.length&&checkpoint.last_success)return;
  const leads=new Map(rows.map(row=>[row.ref,+new Date(row.created_at)]));
  const groups=arrayOf(await get('orders/statuses'));
  const states=new Map(groups.map(s=>[String(s.id),groupState(s.group)]));
  if(![...states.values()].includes('closed'))throw failure('GROUPS');
  const previous=await pool.query('SELECT ref,order_id FROM apex_web_orders');
  const known=new Map(previous.rows.map(r=>[String(r.order_id),r.ref]));
  const results=new Map();
  const earliest=rows.reduce((d,r)=>Math.min(d,+new Date(r.created_at)),+new Date(checkpoint.since));
  for await(const order of pages(get,'orders',env,'modified_at',since,new Date(earliest).toISOString())) {
    const ref=orderRef(order);
    const id=String(order.id);
    if(!leads.has(ref)) {
      // A removed or ambiguous tag must not keep earning attribution.
      if(known.has(id))results.set(id,{id,ref:known.get(id),state:'unknown'});
      continue;
    }
    const created=Date.parse(order.created_at);
    if(!Number.isFinite(created))throw failure('RESPONSE');
    if(created<leads.get(ref)-300000)continue;
    const state=states.get(String(order.status?.id??order.status_id));
    if(!state||state==='unknown')throw failure('GROUPS');
    const record={ref,id,state};
    if(state==='closed') {
      const body=await get('orders/'+id+'/items');
      const items=body?.paging?.total_pages>1?[]:arrayOf(body);
      Object.assign(record,money(order,items));
    }
    results.set(id,record);
  }

  // Apply the entire batch together. A timeout before this point leaves all
  // previous order totals intact. An explicit replacement tag wins over an old one.
  if(results.size)await pool.query(`WITH changes AS (
      SELECT * FROM jsonb_to_recordset($1::jsonb)
      AS x(ref text,id bigint,state text,revenue bigint,profit bigint)
    ), replaced AS (
      UPDATE apex_web_orders o SET state='unknown',revenue=NULL,profit=NULL,net_profit=NULL
      FROM changes c WHERE c.id=o.order_id AND c.ref<>o.ref
    ) INSERT INTO apex_web_orders(ref,order_id,state,revenue,profit)
      SELECT ref,id,state,revenue,profit FROM changes
      ON CONFLICT(ref,order_id) DO UPDATE SET state=EXCLUDED.state,
        revenue=EXCLUDED.revenue,profit=EXCLUDED.profit,net_profit=NULL`,
    [JSON.stringify([...results.values()])]);
}

export async function startSync(pool,env=process.env,boot=false,job=reconcile) {
  if(!configured(env))return 'disabled';
  const lock=await pool.query(`UPDATE apex_web_state SET started=date_trunc('milliseconds',now()),
      state='busy',code=NULL
    WHERE singleton AND (state<>'busy' OR started<now()-interval '3 minutes')
      AND (started IS NULL OR started<now()-((CASE WHEN state='error' THEN 60 ELSE $1::int END) * interval '1 second'))
    RETURNING since,started,last_success`,[boot?300:60]);
  if(!lock.rows.length)return 'cooldown';
  const checkpoint=lock.rows[0];
  async function run() {
    let state='ok', code=null;
    try { await job(pool,env,checkpoint); }
    catch(error) {
      code=error?.reason||'RESPONSE';
      // Operational diagnostics contain no identifiers, URLs, API bodies or amounts.
      console.warn('APEX_SYNC_FAILURE',code,error?.operation||'validation',Number.isInteger(error?.http)?error.http:0,
        /^[A-Z0-9]{5}$/.test(error?.code||'') ? error.code : '-');
      state=code==='PARTIAL'?'partial':'error';
    }
    await pool.query(`UPDATE apex_web_state SET finished=now(),state=$1,code=$2,
      last_success=CASE WHEN $1='ok' THEN started ELSE last_success END
      WHERE singleton AND started=$3`,[state,code,checkpoint.started]);
  }
  void run().catch(()=>console.warn('ANALYTICS_REFRESH_PENDING'));
  return 'busy';
}
