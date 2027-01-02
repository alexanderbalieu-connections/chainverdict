import {routes} from './owner-products.mjs';

const day = 86400000;
const utc = ms => new Date(ms).toISOString().slice(0,10);
const batch = 'chainverdict: POST /v1/batch/validate';
const tags = new Map([
  ['reorder_review','Purchase orders'],['supplier_review','Supplier comparisons'],
  ['barcode_import','Barcode included'],['vessel_import','Vessels only'],['mixed_import','Vessels plus other types'],
]);
const zero = () => ({calls:0,gross:0,repeat:0});
function counts(raw) {
  const {calls,gross,repeat}=raw;
  if (![calls,gross,repeat].every(n=>Number.isSafeInteger(n)&&n>=0) || repeat*2>calls || !!calls!==!!gross) throw Error('Totals unavailable');
  return {calls,gross,repeat};
}
const fresh=(at,now,ttl)=>Number.isFinite(at)&&Math.abs(now-at)<ttl;
const reconciles=(rows,total)=>['calls','gross'].every(k=>rows.reduce((n,r)=>n+r[k],0)===total[k]);
function windowReport(p,end) {
  if (p.end!==utc(end-1)||p.start!==utc(end-14*day)||!Array.isArray(p.products)) throw Error('Dates unavailable');
  const aggregate=counts(p), byName=new Map();
  for(const item of p.products){
    if(typeof item.name!=='string'||byName.has(item.name))throw Error('Ambiguous product');
    byName.set(item.name,counts(item));
  }
  if(!reconciles([...byName.values()],aggregate))throw Error('Partial sales');
  const items=routes.map(r=>byName.get(r.match)||zero());
  const mcp=byName.get('chainverdict: POST /mcp')||zero();
  const unmatched=aggregate.calls-mcp.calls-items.reduce((n,x)=>n+x.calls,0);
  // A new/renamed settlement path must not silently become zero demand.
  if(unmatched!==0)throw Error('Check route mapping');
  if(!Number.isSafeInteger(p.review)||p.review<0)throw Error('Missing review count');
  return {start:p.start,end:p.end,...aggregate,review:p.review,items,mcp,batch:byName.get(batch)||zero()};
}
function split(w,d,ledger) {
  const result=Object.fromEntries([...tags.values(),'Other'].map(key=>[key,{...zero(),dates:new Map()}]));
  if(w.batch.calls){
    if(!ledger||ledger.stale!==false||ledger.truncated!==false||!d.selfAddresses?.length||!Array.isArray(d.settlements)||d.settlements.length>=2000)return null;
    const self=new Set(d.selfAddresses.map(x=>x.toLowerCase()));
    const events=new Map(),seen=new Set();
    for(const e of d.settlements){
      if(e.network!=='eip155:8453')continue;
      const key=e.transaction.toLowerCase();
      events.set(key,events.has(key)?null:e);
    }
    for(const r of ledger.rows){
      const key=r.tx.toLowerCase(),wallet=r.from.toLowerCase(),date=utc(r.ts);
      if(seen.has(key)&&events.get(key)?.route==='POST /v1/batch/validate')return null;
      seen.add(key);
      if(date<w.start||date>w.end||self.has(wallet)||r.to.toLowerCase()!=='0xae2634e709c454f2720c65a0b2f9ba168e431842'||(r.transferCount??1)!==1)continue;
      const e=events.get(key);
      if(e?.service!=='chainverdict'||e.route!=='POST /v1/batch/validate'||e.outcome!=='settled_response_finished'||e.responseFinished!==true||e.httpStatus!==200)continue;
      const gross=Number(r.amountAtomic);
      if(!Number.isSafeInteger(gross)||gross<=0)return null;
      const group=result[tags.get(e.product)||'Other'];
      group.calls++;group.gross+=gross;
      if(!group.dates.has(wallet))group.dates.set(wallet,new Set());
      group.dates.get(wallet).add(date);
    }
  }
  if(!reconciles(Object.values(result),w.batch))return null;
  for(const row of Object.values(result)){
    row.repeat=[...row.dates.values()].filter(s=>s.size>1).length;
    delete row.dates;
  }
  return result;
}
export function summary(data,ledger){
  const o=data.operations, now=Date.parse(data.readAt);
  if(data.schema!=='chainverdict.owner-payments.v1'||!data.persistent||data.journalError||!o?.persistent||o.stale||o.total!==routes.length||!fresh(o.checkedAt,now,900000))throw Error('Check monitor');
  for(const name of ['chainverdict','traderails']){
    const s=data.sources?.[name];
    if(!s||s.error||s.invalidRecords||s.dropped||!fresh(Date.parse(s.checkedAt),now,900000))throw Error('Check source');
  }
  const end=Date.parse(utc(now)),recent=windowReport(o.sales.recent,end),previous=windowReport(o.sales.previous,end-14*day);
  for(const w of [recent,previous]){
    try{w.split=split(w,data,ledger);}catch{w.split=null;}
  }
  const c=o.catalog,q=o.quotes;
  const listed=!c?.unknown&&c?.total===routes.length&&fresh(c.at,now,5400000)&&Array.isArray(c.missing)&&c.missing.every(k=>routes.some(r=>r.listing===k))
    ?routes.map(r=>!c.missing.includes(r.listing)):null;
  const offers=fresh(q?.at,now,1800000)&&Array.isArray(q.failed)&&q.failed.length<=routes.length?routes.length-q.failed.length:null;
  return {recent,previous,at:o.checkedAt,listed,offers};
}
