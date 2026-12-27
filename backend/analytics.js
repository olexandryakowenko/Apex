import { startSync, configured } from './analytics-ro.js';

const dayMs=86400000;
function validDay(x) {
  if (typeof x!=='string'||!/^20\d{2}-\d\d-\d\d$/.test(x)) return false;
  const d=new Date(x+'T00:00:00Z');
  return Number.isFinite(+d) && d.toISOString().slice(0,10)===x;
}
export function validRange(from,to) {
  return validDay(from) && validDay(to) && from<=to && (Date.parse(to)-Date.parse(from))<90*dayMs;
}

// One snapshot across traffic, attribution, finances and sync status. A total
// is a distinct count over the selected days, never a sum of daily uniques.
const query=`
WITH visits AS (
  SELECT * FROM apex_web_visits WHERE day BETWEEN $1::date AND $2::date
), traffic AS (
  SELECT day, count(DISTINCT visitor) AS visitors, sum(views) AS views
  FROM visits GROUP BY GROUPING SETS ((day),())
), attributed AS (
  SELECT DISTINCT ON (o.order_id) o.* FROM apex_web_orders o JOIN apex_web_leads l USING(ref)
  WHERE o.state IN ('open','closed')
  ORDER BY o.order_id,l.created_at,l.ref
), leads AS (
  SELECT (created_at AT TIME ZONE 'Europe/Kyiv')::date AS day, ref, visitor, inquiry_id
  FROM apex_web_leads
  WHERE created_at>=($1::date::timestamp AT TIME ZONE 'Europe/Kyiv')
    AND created_at<(($2::date+1)::timestamp AT TIME ZONE 'Europe/Kyiv')
), business AS (
  SELECT day, count(DISTINCT ref) AS leads,
    count(DISTINCT ref) FILTER(WHERE inquiry_id IS NULL) AS unlinked,
    count(DISTINCT visitor) FILTER(WHERE visitor IN (SELECT visitor FROM visits)) AS applicants,
    count(DISTINCT ref) FILTER(WHERE order_id IS NOT NULL) AS converted,
    count(order_id) AS orders,
    count(*) FILTER(WHERE state='closed') AS closed,
    sum(revenue) FILTER(WHERE state='closed') AS revenue,
    sum(profit) FILTER(WHERE state='closed') AS profit,
    sum(net_profit) FILTER(WHERE state='closed') AS "netProfit",
    count(*) FILTER(WHERE state='closed' AND revenue IS NULL) AS "unknownRevenue",
    count(*) FILTER(WHERE state='closed' AND profit IS NULL) AS "unknownProfit",
    count(*) FILTER(WHERE state='closed' AND net_profit IS NULL) AS "unknownNet"
  FROM leads LEFT JOIN attributed USING(ref)
  GROUP BY GROUPING SETS ((day),())
), calendar AS (
  SELECT $1::date+i AS day FROM generate_series(0,$2::date-$1::date) i
  UNION ALL SELECT NULL::date
)
SELECT to_char(c.day,'YYYY-MM-DD') AS date, t.visitors,t.views,
  b.leads,b.applicants,b.unlinked,b.converted,b.orders,b.closed,b.revenue,b.profit,b."netProfit",
  b."unknownRevenue",b."unknownProfit",b."unknownNet",
  to_char(s.since AT TIME ZONE 'Europe/Kyiv','YYYY-MM-DD') AS since,
  s.state,s.last_success,s.code, (s.state='busy' AND s.started<now()-interval '3 minutes') AS stale
FROM calendar c
LEFT JOIN traffic t ON c.day IS NOT DISTINCT FROM t.day
LEFT JOIN business b ON c.day IS NOT DISTINCT FROM b.day
CROSS JOIN apex_web_state s
ORDER BY c.day NULLS FIRST`;

function counts(row) {
  const entry={};
  for(const k of ['visitors','views','leads','applicants','unlinked','converted','orders','closed','unknownRevenue','unknownProfit','unknownNet'])
    entry[k]=Number(row[k]||0);
  for(const k of ['revenue','profit','netProfit']) {
    entry[k]=row[k]==null?(entry.closed||k==='netProfit'?null:0):Number(row[k])/100;
  }
  return entry;
}
export async function report(pool,from,to,enabled) {
  const {rows:[all,...days]}=await pool.query(query,[from,to]);
  const state=!enabled?'disabled':all.stale?'error':all.state;
  return {from,to,trackingSince:all.since,totals:counts(all),
    daily:days.map(row=>{
      const {applicants,unlinked,netProfit,unknownNet,...daily}=counts(row);
      return {date:row.date,...daily};
    }),
    sync:{state,lastSuccess:all.last_success,code:!enabled?'CONFIG':all.stale?'CONNECTION':all.code}};
}
export function installAnalytics(app,pool,requireOwner,env=process.env) {
  app.get('/api/admin/analytics',requireOwner,async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    const {from,to}=req.query;
    if(!validRange(from,to)) return res.status(400).json({error:'RANGE'});
    try {res.json(await report(pool,from,to,configured(env)))}
    catch {res.status(503).json({error:'UNAVAILABLE'})}
  });
  app.post('/api/admin/analytics/sync',requireOwner,async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    try {res.json({state:await startSync(pool,env)})}
    catch {res.status(503).json({error:'UNAVAILABLE'})}
  });
}
