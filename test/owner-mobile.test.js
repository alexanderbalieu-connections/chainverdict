import test from 'node:test';
import assert from 'node:assert/strict';
import {guides,routes} from '../src/owner-products.mjs';
import {summary} from '../src/owner-report.mjs';
process.env.CV_NO_LISTEN='1';
process.env.X402_ENABLED='false';
const {app}=await import('../src/index.js');
test('mobile owner assets contain no sales state and agree with public offers',async t=>{
  const srv=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>srv.once('listening',resolve));
  t.after(()=>srv.close());
  const get=path=>fetch('http://127.0.0.1:'+srv.address().port+path);
  for(const path of ['/owner','/owner/','/owner.mjs','/owner.css','/owner-products.mjs','/owner-report.mjs']){
    const res=await get(path);
    assert.equal(res.status,200);
    assert.match(res.headers.get('cache-control'),/no-store/);
    assert.match(res.headers.get('content-security-policy'),/frame-ancestors 'none'/);
    const source=await res.text();
    assert.doesNotMatch(source,/0x[a-f0-9]{64}|localStorage|sessionStorage|Bearer [0-9a-f]{64}|owner-read-token|\.xyz\/owner\?token/i);
    if(path.endsWith('.mjs'))assert.match(res.headers.get('content-type'),/javascript/);
  }
  const {resources}=await (await get('/catalog.json')).json();
  assert.equal(routes.length,resources.length);
  assert.equal(new Set([...guides,...routes].map(p=>p.id)).size,guides.length+routes.length);
  for(const p of routes){
    const hits=resources.filter(e=>e.method===p.method&&e.exampleUrl.startsWith(p.host+p.path.split('{')[0]));
    assert.equal(hits.length,1);assert.equal(Number(hits[0].priceUSDC),Number(p.price));
  }
});
function fixture(){
  const readAt='2026-10-29T11:30:00Z',checkedAt=Date.parse(readAt);
  const a={calls:1,gross:100000,repeat:0,review:0};
  const sales={recent:{...a,start:'2026-10-15',end:'2026-10-28',products:[{...a,name:'chainverdict: POST /v1/batch/validate'}]},
    previous:{...a,start:'2026-10-01',end:'2026-10-14',products:[{...a,name:'chainverdict: POST /mcp'}]}};
  const event={transaction:'tx',service:'chainverdict',route:'POST /v1/batch/validate',product:'reorder_review',network:'eip155:8453',responseFinished:true,httpStatus:200,outcome:'settled_response_finished'};
  const data={schema:'chainverdict.owner-payments.v1',readAt,persistent:true,operations:{persistent:true,total:34,checkedAt,sales,
    catalog:{at:checkedAt,total:34,missing:['GET https://trade.chainverdict.xyz/v1/gs1/decode']}},
    selfAddresses:['self'],sources:{chainverdict:{checkedAt:readAt},traderails:{checkedAt:readAt}},settlements:[event]};
  const ledger={stale:false,truncated:false,rows:[{tx:'tx',from:'private-buyer',ts:checkedAt-86400000,to:'0xae2634e709c454f2720c65a0b2f9ba168e431842',amountAtomic:100000}]};
  return {data,ledger};
}
test('batch evidence is matched once, MCP stays separate, GET and POST distinguished',()=>{
 const {data,ledger}=fixture(),s=summary(data,ledger);
 assert.equal(s.recent.split['Purchase orders'].calls,1);
 assert.equal(s.recent.split['Supplier comparisons'].calls,0);
 assert.equal(s.previous.mcp.calls,1);
 assert.equal(s.listed.filter(v=>!v).length,1);
 assert.equal(s.listed[routes.findIndex(r=>r.id==='get-gs1-decode')],false);
 assert.doesNotMatch(JSON.stringify(s),/private-buyer/);
});
test('ambiguous, stale, aborted or self-funded evidence cannot be assigned to a product',()=>{
 for(const change of [({ledger:l})=>l.rows.push(...l.rows),({ledger:l})=>l.truncated=true,({ledger:l})=>l.stale=true,
   ({data:d})=>d.settlements[0].responseFinished=false,({data:d})=>d.selfAddresses.push('private-buyer'),
   ({data:d})=>d.settlements.push(...d.settlements)]){
   const f=fixture();change(f);assert.equal(summary(f.data,f.ledger).recent.split,null);
 }
});
test('stale or inconsistent owner data shows unavailable instead of zero',()=>{
 for(const change of [d=>d.operations.stale=true,d=>d.operations.sales.recent.calls++,d=>d.journalError='gap',d=>d.operations.sales.recent.end='2026-10-31',d=>d.sources.traderails.dropped=1,d=>d.operations.sales.recent.products[0].name='other']){
  const {data}=fixture();change(data);assert.throws(()=>summary(data));
 }
});
