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
    if(!r.ok){console.info('RO_FIELDS',tag,r.status);return []}
    const body=await r.json(), data=body?.data??body;
    const rows=Array.isArray(data)?data:Array.isArray(data.items)?data.items:[data];
    const first=rows[0]||{};
    console.info('RO_FIELDS',tag,columns(body),columns(body.paging),columns(first));
    const nested={};
    for(const f of Object.keys(first).filter(s=>/^(rel|related|status|document|order|work_order|linked|price|total|discount|amount|closed|tax|cost|group|profit|payment|sum|currency|calculation|balance|created)/.test(s)&&/^[a-z_]+$/.test(s))){
      const value=rows.find(x=>x[f]!=null)?.[f];
      nested[f]=type(value)+(typeof value==='object'?':'+columns(Array.isArray(value)?value[0]:value):'');
    }
    console.info('RO_FIELDS',tag,JSON.stringify(nested));
    if (tag==='inquiries') console.info('RO_FIELDS marker',rows.some(row=>/^\[APEX-WEB-\d+\]/.test(row.comment||'')));
    return rows;
  }
  const loc='branch_ids='+encodeURIComponent(branch)+'&sort=-id';
  await get('inquiries','inquiries?'+loc);
  await get('inquiryStates','inquiries/statuses');
  await get('states','orders/statuses');
  const orders=await get('orders','orders?'+loc);
  const example=orders.find(x=>x.closed_at)||orders[0];
  if (/^[1-9]\d*$/.test(example?.id)) {
    await get('detail','orders/'+example.id);
    await get('items','orders/'+example.id+'/items');
  }
}
