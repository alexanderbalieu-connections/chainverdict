import {test} from 'node:test';
import assert from 'node:assert/strict';
import {barcode,summarize,shelfHandler} from '../src/lib/shelf.js';
const code='3017620422003', now=Date.parse('2027-01-02T10:00:00Z');
const at=age=>new Date(now-86400000*age).toISOString().slice(0,10);
const row=(id,age,price,fields={})=>({type:'PRODUCT',product_code:code,price_is_discounted:false,price_per:null,price,currency:'EUR',date:at(age),location_id:id,location:{id,type:'OSM',osm_address_country_code:'FR'},...fields});
const report=(items,total=items.length)=>summarize({items,total},code,'FR',now);
test('barcode checks and normalization',()=>{
 for(const bad of [null,'','3017620422004','00000000','14006381333931',[]])assert.equal(barcode(bad),null);
 assert.equal(barcode('036000291452'),'0036000291452');
 assert.equal(barcode('03017620422003'),code);
 assert.equal(barcode('96385074'),'96385074');
});
test('latest observations per shop, matching windows and dates',()=>{
 const r=report([row(1,34,11),row(1,0,3),row(2,89,6),row(3,2,4),row(1,90,4),row(2,179,8),row(3,130,4.90),row(2,180,99)]);
 assert.deepEqual([r.median,r.low,r.high,r.latest,r.oldest,r.matchedChange,r.locations,r.observationsLast3Days],[4,3,6,at(0),at(89),-1,3,2]);
 assert.ok(!JSON.stringify(r).includes('location_id'));
});
test('no change inference from a different group of shops',()=>{
 const rows=[row(1,5,4),row(2,9,5),row(3,11,6),row(4,93,13),row(5,94,12),row(6,123,14)];
 assert.equal(report(rows).matchedChange,null);
 const p=report(rows,101);
 assert.equal(p.status,'partial');assert.equal(p.median,null);assert.equal(p.low,null);
});
test('withholds thin estimates and same-day price conflicts',()=>{
 const r=report([row(1,0,9),row(1,0,8),row(2,2,8),row(3,3,7)]);
 assert.equal(r.locations,2);assert.equal(r.conflicts,1);assert.equal(r.median,null);
 assert.equal(report([]).status,'no_comparable_prices');
});
test('rejects incomparable and invalid observations',()=>{
 for(const f of [{currency:'USD'},{price_is_discounted:true},{price_is_discounted:null},{duplicate_of:1},{price_per:'KILOGRAM'},{location_id:42},{location:null},{date:at(-1)},{date:'2026-02-31'},{date:at(180)},{type:'CATEGORY'},{product_code:'other'},{price:-1},{price:0},{price:3.333}])
   assert.equal(report([row(1,0,2,f)]).locations,0);
});
const query={gtin:code,country:'FR'};
async function get(handler,q=query,method='GET'){
 const r={code:200,headers:{},set(k,v){this.headers[k]=v;return this},status(c){this.code=c;return this},json(d){this.data=d},end(){}};
 await handler({method,query:q},r);return r;
}
test('checks query before sending anything, caches only the aggregate',async()=>{
 let calls=0;
 const h=shelfHandler(async url=>{
   calls++;assert.equal(url.origin,'https://prices.openfoodfacts.org');assert.equal(url.searchParams.get('date__gte'),at(364));
   return Response.json({items:[row(1,1,3,{owner:'private'})],total:1});
 },()=>now);
 for(const q of [{...query,country:'toString'},{...query,other:'secret'},{...query,gtin:[code]}])assert.equal((await get(h,q)).code,400);
 assert.equal((await get(h,query,'HEAD')).code,405);assert.equal(calls,0);
 assert.equal((await get(h)).code,200);assert.equal(JSON.stringify((await get(h)).data).includes('private'),false);
 assert.equal(calls,1);assert.equal((await get(h,{...query,country:'BE'})).code,429);
});
test('no estimate on source outage, malformed, oversized or rate-limited data',async()=>{
 for(const fn of [async()=>{throw Error('offline')},async()=>Response.json({}),async()=>Response.json({items:[],total:4}),async()=>Response.json({s:'a'.repeat(1500001)})])
   assert.equal((await get(shelfHandler(fn,()=>now))).code,503);
 const h=shelfHandler(async()=>new Response('',{status:429,headers:{'retry-after':'120'}}),()=>now);
 assert.equal((await get(h)).headers['Retry-After'],'120');assert.equal((await get(h)).code,429);
});
test('year-only context never fills recent values, name and kg price are attributable',()=>{
 const product={code,product_name:'Example',product_quantity:400,product_quantity_unit:'g'};
 const r=report([row(1,270,5,{product}),row(2,364,4),row(3,181,4.5),row(4,365,100)]);
 assert.equal(r.median,null);assert.equal(r.latest,null);assert.equal(r.product.pack,'400 g');
 assert.deepEqual(r.windows.map(w=>w.locations),[0,0,3]);
 assert.deepEqual(r.windows[2].perUnit,{amount:11.25,unit:'kg'});
 assert.equal(r.windows[2].latestAgeDays,181);
});
test('complete recent data survives sorted older tail, partial and unsorted windows stay withheld',()=>{
 const rows=[row(1,0,2),row(2,25,4),row(3,29,6),...Array.from({length:97},(_,i)=>row(4+i,90,7))];
 const d=report(rows,123);
 assert.deepEqual(d.windows.map(w=>w.median),[4,4,null]);
 assert.equal(report(rows.reverse(),123).median,null);
});
test('repeated outlets count once, conflicting pack sizes block unit comparison',()=>{
 const a={code,product_quantity:50,product_quantity_unit:'cl'};
 const rows=[row(1,0,3,{product:a}),row(1,12,4),row(2,1,3),row(3,4,6)];
 assert.deepEqual(report(rows).windows[0].perUnit,{amount:6,unit:'L'});
 const d=report([...rows,row(4,6,6,{product:{...a,product_quantity:100}})]);
 assert.ok(d.product.conflictingSizes);assert.equal(d.windows[0].perUnit,null);
});
test('same-day conflicts do not fall back to an older price',()=>{
 const d=report([row(1,3,7),row(1,3,2),row(1,228,8),row(2,5,4),row(3,4,6)]);
 assert.equal(d.windows[2].median,null);assert.equal(d.windows[2].locations,2);
});
test('round unit prices at the exact half cent without floating point drift',()=>{
 const product={code,product_quantity:400,product_quantity_unit:'g'};
 const r=report([row(1,11,4.39,{product}),row(2,26,4.05),row(3,72,4.45)]);
 assert.deepEqual(r.windows[1].perUnit,{amount:10.98,unit:'kg'});
});
