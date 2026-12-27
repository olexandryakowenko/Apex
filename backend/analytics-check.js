// Once per installation, check which RO App v2 fields are available.
// Print only protocol field names and type categories, never IDs, amounts or content.
import { API } from './roapp.js';
import { setTimeout as wait } from 'node:timers/promises';
export async function checkFields(pool) {
  const key=process.env.ROAPP_API_KEY?.trim(), branch=process.env.ROAPP_BRANCH_ID;
  if(!key || !branch || !(await pool.query('UPDATE apex_web_state SET inspected=true WHERE singleton AND NOT inspected RETURNING singleton')).rowCount) return;
  const columns=o=>Object.keys(o||{}).filter(k=>/^[a-z][a-z_]{0,45}$/.test(k)).join(',');
  const type=v=>v==null?'null':Array.isArray(v)?'array':typeof v;
  async function get(tag,path) {
    await wait(500);
    const r=await fetch(API+'/'+path,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(9000)});
    if(!r.ok){console.info('RO_FLAGS',tag,r.status);return []}
    const body=await r.json(), data=body?.data??body;
    const rows=Array.isArray(data)?data:Array.isArray(data.items)?data.items:[data];
    if(tag==='status'||tag==='inquiryStatus'){
      const groups=rows.map(r=>[r.group?.type,/^(закрит|успіш|заверш|отримано оплату|видано|виконан|заказ закрыт|закрыт|completed|closed|won)/i.test(r.name)?'done':/скас|отмен|відмов|програ|lost|cancel|не реаліз/i.test(r.name)?'lost':'other']);
      console.info('RO_FLAGS',tag,[...new Set(groups.map(([k,t])=>/^\w{1,30}$/.test(k)?k+'-'+t:'?'))].join(','));
    }
    if(tag==='inquiry') console.info('RO_FLAGS',tag,columns(rows[0]));
    if(tag==='orders') console.info('RO_FLAGS',tag,type(rows[0]?.payed),columns(rows.find(r=>r.payed&&typeof r.payed==='object')?.payed),
      rows.some(r=>typeof r.total==='string'&&/^[0-9]+(\.[0-9]{1,2})?$/.test(r.total)),
      rows.some(r=>typeof r.created_at==='string'&&Number.isFinite(Date.parse(r.created_at))));
    if(tag==='items') console.info('RO_FLAGS',tag,rows.some(r=>r.cost!=null),rows.some(r=>r.is_refunded===true),type(rows[0]?.quantity),rows.some(r=>r.taxes?.length));
    return rows;
  }
  const loc='branch_ids='+encodeURIComponent(branch)+'&sort=-id';
  await get('status','orders/statuses');
  await get('inquiryStatus','inquiries/statuses');
  const list=await get('inquiries','inquiries?'+loc);
  const item=list.find(x=>x.closed_at)||list[0];
  if (/^[1-9]\d*$/.test(item?.id)) await get('inquiry','inquiries/'+item.id);
  const orders=await get('orders','orders?'+loc+'&modified_at='+encodeURIComponent(new Date(Date.now()-7*86400000).toISOString()));
  const example=orders.find(x=>x.closed_at)||orders[0];
  if (/^[1-9]\d*$/.test(example?.id)) await get('items','orders/'+example.id+'/items');
}
