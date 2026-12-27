import {createHash} from 'node:crypto';

export function visitorKey(raw) {
  if (typeof raw!=='string' || !/^[0-9a-f]{32}$/.test(raw)) return null;
  return createHash('sha256').update('apex-views/v1/'+raw).digest('hex');
}

export function installVisits(app,pool,origins) {
  const limits=new Map();
  let nextSweep=0;
  app.post('/api/visit',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const origin=req.get('Origin');
    if(!origin || !origins.includes(origin) || !req.is('application/json')) return res.sendStatus(403);
    const visitor=visitorKey(req.body?.visitor);
    if(!visitor) return res.sendStatus(400);
    if(/bot\b|crawler|spider|preview|headless|lighthouse|prerender/i.test(req.get('User-Agent')||'')) return res.sendStatus(204);
    const now=Date.now();
    if(now>=nextSweep){limits.clear();nextSweep=now+60000}
    const hits=limits.get(req.ip)||0;
    if(hits>=240 || limits.size>=10000) return res.sendStatus(429);
    limits.set(req.ip,hits+1);
    try {
      await pool.query(`INSERT INTO apex_web_visits(day,visitor)
        VALUES((CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Kyiv')::date,$1)
        ON CONFLICT(day,visitor) DO UPDATE SET views=apex_web_visits.views+1`,[visitor]);
      res.sendStatus(204);
    } catch { res.sendStatus(503); }
  });
}

// Record one successful handoff even if both channels delivered the callback.
// This work must never make a visitor retry an already accepted inquiry.
export async function recordLead(pool,ref,inquiry,visitor,created) {
  if(!pool) return;
  const key=visitorKey(visitor);
  const stamp=new Date(created);
  const params=[String(ref),inquiry||null,key,stamp];
  for (let attempt=0;attempt<2;attempt++) {
    try {
      await pool.query(`INSERT INTO apex_web_leads(ref,inquiry_id,visitor,created_at)
        VALUES($1,$2,$3,$4) ON CONFLICT(ref) DO UPDATE SET
        inquiry_id=COALESCE(apex_web_leads.inquiry_id,EXCLUDED.inquiry_id),
        visitor=COALESCE(apex_web_leads.visitor,EXCLUDED.visitor)`,params);
      return;
    } catch {
      if (!attempt) await new Promise(resolve=>setTimeout(resolve,650));
    }
  }
  console.warn('APEX_WEB_DELIVERY_METRIC_PENDING');
}
