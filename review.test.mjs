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
