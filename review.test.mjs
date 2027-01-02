import {readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import {review, examples, utcDay} from './reorder.mjs';
const schema=JSON.parse(readFileSync(new URL('./.actor/input.json',import.meta.url))).properties;
const demo={order:schema.order.prefill,prices:schema.prices.prefill};
const real={inputsConfirmed:true,order:demo.order.replace('MUG','TEST1'),prices:demo.prices.replace('DEMO',utcDay())};
function run(input,valid){
  const home=mkdtempSync(join(tmpdir(),'order-check-'));
  const storage=join(home,'storage');
  const dir=join(storage,'key_value_stores','default');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'INPUT.json'),JSON.stringify(input));
  const child=spawnSync(process.execPath,[new URL('./main.mjs',import.meta.url).pathname],{
    cwd:home,env:{PATH:process.env.PATH,HOME:home,APIFY_LOCAL_STORAGE_DIR:storage,CRAWLEE_STORAGE_DIR:storage},timeout:20000,encoding:'utf8'});
  assert.ifError(child.error);
  const dataset=join(storage,'datasets','default');
  const rows=existsSync(dataset)?readdirSync(dataset).filter(x=>/^\d+\.json$/.test(x)):[];
  assert.equal(child.status===0,valid);
  assert.equal(rows.length,valid?1:0);
  if(!valid)return;
  const item=JSON.parse(readFileSync(join(dataset,rows[0])));
  assert.ok(item.humanReviewRequired && item.orderAuthorized===false);
  return item;
}
test('ceiling always meets target and next cent would miss',()=>{
 const [head,row]=examples().combined.split('\n');
 for(const margin of [0,1,25,33,50,99]) for(let price=1;price<=10000;price+=13){
    const text=head+'\n'+row.split(',').with(8,(price/100).toFixed(2)).join(',');
    const entry=review(text,margin).rows[0];
    const meets=cost=>100*(price-cost-150)>=margin*price;
    if(!meets(1))assert.equal(entry.action,'hold');
    else {
      const cent=Math.round(Number(entry.maxQuote)*100);
      assert.ok(meets(cent)&&!meets(cent+1));
      assert.equal(entry.action,meets(850)?'within':'negotiate');
    }
 }
});
test('mixed demo, invalid quantities and invalid margin never produce dataset items',()=>{
 for(const data of [{...real,prices:demo.prices},{...real,order:demo.order},{...real,margin:null},{...real,margn:90},
 {...real,order:real.order.replace('100,8.50','0,6.00')}])run(data,false);
});
test('live-shaped, sample and mixed quality reports are distinguishable',()=>{
 const r=run(real,true);
 assert.equal(r.sample,false); assert.equal(r.partial,false);assert.equal(r.gapByCurrency.EUR,'100.00');
 assert.equal(run(demo,true).sample,true);
 const {order,market}=examples();
 const partial=run({order,prices:market,inputsConfirmed:true},true);
 assert.equal(partial.partial,true); assert.equal(partial.held,1);
 assert.doesNotMatch(partial.requestedPrices,/TEA|BAG/);
});
test('full-size batch joins by barcode, handles currency and rejects an extra order',()=>{
  const keys=['EUR','GBP','USD'];
  const orders=[real.order.split('\n')[0]],prices=[real.prices.split('\n')[0]];
  for(let i=0;i<500;i++){
    const prefix=String(390000000000+i);
    const sum=[...prefix].reduce((n,c,j)=>n+Number(c)*(j%2?3:1),0);
    const gtin=prefix+((10-sum%10)%10);
    const cc=keys[i%3];
    orders.push(['SKU'+i,gtin,'1','2','8.00','0.50',cc].join(','));
    prices.splice(1,0,['0'+gtin,'1','12','1',cc,utcDay()].join(','));
  }
  const input={inputsConfirmed:true,order:orders.join('\r\n'),prices:prices.join('\r\n')};
  const item=run(input,true);
  assert.equal(item.rows.length,500);
  assert.equal(item.negotiate,500);
  assert.deepEqual(item.gapByCurrency,{EUR:'167.00',GBP:'167.00',USD:'166.00'});
  assert.equal(item.requestedPrices.trim().split('\r\n').length,501);
  run({...input,order:input.order+'\r\n'+orders[1]},false);
});
test('requires a checked input basis and blocks a store code in either representation',()=>{
  run({...real,inputsConfirmed:false},false);
  run({...real,inputsConfirmed:'true'},false);
  for(const code of ['2000000000015','02000000000015']){
    run({...real,order:real.order.replace('4006381333931',code),
       prices:real.prices.replace('4006381333931',code)},false);
  }
  run({...real,order:real.order.replace('100,8.50','=1+1,7.00')},false);
});
test('bad and restricted order identifiers stay out of an otherwise useful report',()=>{
 const rows=['','N/A','1234567','3.6E+10','2000000000015'];
 const order=[real.order,...rows.map((gtin,i)=>'BAD'+i+','+gtin+',1,1,1,0,EUR')].join('\n');
 const out=run({...real,order},true);
 assert.equal(out.held,5);
 assert.equal(out.partial,true);
 assert.match(out.rows.at(-1).reason,/store-only/);
 assert.equal(out.negotiate,1);
 assert.equal(out.gapByCurrency.EUR,'100.00');
 assert.doesNotMatch(out.requestedPrices,/BAD/);
});
test('UTC boundary, invalid dates and missing reference details',async()=>{
 const {joinQuotes}=await import('./reorder.mjs');
 const day='2026-12-30';
 const inspect=value=>review(joinQuotes(real.order,real.prices.replace(utcDay(),value)),25,day).rows[0];
 for(const d of ['2026-12-31T00:15:00+02:00','2026-12-28T00:00:00Z','2026-12-29'])assert.equal(inspect(d).action,'negotiate');
 assert.match(inspect('2026-12-31').reason,/after 2026-12-30 UTC/);
 assert.match(inspect('2026-12-28T00:01:00+02:00').reason,/Stale/);
 for(const d of ['2026-11-31T00:15:00Z','2026-12-30T00:15:00','2026-12-30T00:15:00-00:00','2026-12-30T00:15:00+14:30','2026-12-30T24:00:00Z'])assert.equal(inspect(d).action,'hold');
 assert.throws(()=>joinQuotes(real.order,real.prices+'\n123,1,8,1,EUR,'+day),/Reference line 3/);
 assert.throws(()=>joinQuotes(real.order.replaceAll(',',';'),real.prices),/comma-separated/);
 const item=review(joinQuotes(real.order.replace('4006381333931','2000000000015'),real.prices.replace('4006381333931','2000000000015')),25);
 assert.equal(item.held,1);
});
