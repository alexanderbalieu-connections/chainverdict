import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sign,generateKeyPairSync} from 'node:crypto';
import {compare,transitions,validReview,parseCSV,digest,productionKey} from '../src/supplier.mjs';
import {signedFields} from '../src/lib/supplier-contract.js';

const header='sku,gtin,currency,cost,retail,stock\n';
const line=(sku,id='4006381333931',data='EUR,6,10,9')=>[sku,id,data].join(',')+'\n';
const first=header+line('01')+line('02','036000291452');
const moved=header+line('01','036000291452')+line('02');
test('raw inputs, private SKU, stable exact matching, exact margin boundary',async()=>{
  const a=header+line('"__proto__"')+line('"a,""b"','036000291452');
  const b=header+line('"__proto__"','04006381333931','EUR,8,10,0')+line('"a,""b"','00036000291452');
  const plan=await compare(a,b);
  assert.deepEqual(plan.report[0].flags,['cost_up','margin_down','out_of_stock']);
  assert.equal(plan.report[1].sku,'a,"b');
  assert.equal(plan.report[1].flags.length,0);
  assert.ok(!JSON.stringify(plan.request).includes('__proto__'));
  assert.ok(!JSON.stringify(plan.request).includes('EUR'));
  assert.equal((await compare(first,first)).decision,'no_flags');
  const replay=await compare(a,b,20,plan.salt);
  assert.deepEqual(plan,replay);
  for (const raw of [a.replaceAll('\n','\r\n'),'\ufeff'+a]) {
    const changed=await compare(raw,b,20,plan.salt);
    assert.deepEqual(changed.report,plan.report);
    assert.notEqual(changed.request.supplierReview.commitment,plan.request.supplierReview.commitment);
  }
  assert.notEqual((await compare(a,b)).salt,plan.salt);
});
test('both sides of swaps, duplicate normalized codes, retired SKU, invalid digits and new rows',async()=>{
  const a=await compare(first,moved);
  for (const row of a.report) assert.deepEqual(row.flags,['changed_code','code_on_other_sku']);
  const b=await compare(first,header+line('03')+line('04','04006381333931')+line('05','00000000'));
  assert.equal(b.removed.length,2);
  assert.deepEqual(b.report[0].flags,['duplicate_code','new_sku','code_on_other_sku']);
  assert.ok(b.report[2].flags.includes('invalid_code'));
  const c=await compare(header+line('A','4006381333932'),header+line('A','4006381333932'));
  assert.deepEqual(c.report[0].flags,['invalid_code','invalid_previous']);
  assert.deepEqual(transitions(c.request).invalidPrevious,[0]);
});
test('reject ambiguous identity, cut-off, bad units and lossy CSVs',async()=>{
  for (const rec of [line('A')+line('A'),line(' A'),line('A','1.23E+12'),line('X',''),
    line('X','4006381333931','USD,1.204,10,4'),line('x','96385074','USD,1,0,2'),line('B','96385074','USD,2,4,-3'),
    line('Z','96385074','USD,3,7,2,extra'),line('"open')]) assert.throws(()=>parseCSV(header+rec));
  const many=header+Array.from({length:500},(_,i)=>line('r'+i)).join('');
  const plan=await compare(many,many);
  assert.equal(plan.report.length,500);
  assert.equal(plan.held,500);
  assert.throws(()=>parseCSV(many+line('r501')));
  await assert.rejects(compare(first,moved,NaN));
  const changed=await compare(first,header+line('01','4006381333931','USD,8,9,0'));
  assert.deepEqual(changed.report[0].flags,['currency_changed','out_of_stock','below_margin']);
});
test('cross-links fail closed and blind commitments cover order',async()=>{
  const {request}=await compare(first,moved);
  assert.ok(validReview(request));
  for (const links of [[0,0],[0,2],[0],[false,1],[-1,null],['0',1]]) {
    assert.equal(validReview({...request,supplierReview:{...request.supplierReview,links}}),false);
  }
  assert.equal(validReview({...request,sku:'sensitive'}),false);
  assert.equal(validReview({...request,items:request.items.map(x=>({...x,type:'gtin'}))}),false);
  assert.equal((await signedFields(request)).requestHash,await digest(request));
});
test('isolated issuer fixture verifies exact receipt and rejects wrong key, route, files, dates, policy and missing rows',async()=>{
  const pair=generateKeyPairSync('ed25519');
  const pub=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');
  const src=readFileSync(new URL('../src/supplier.mjs',import.meta.url),'utf8').replace(productionKey,pub);
  const local=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
  const plan=await compare(first,moved);
  const answer=await signedFields(plan.request);
  const signedAt=new Date().toISOString();
  const canonical=v=>JSON.stringify(v,(_k,x)=>x && typeof x==='object' && !Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:1)):x);
  function proof(supplierReview) {
    const body={supplierReview};
    return {body,signedAt,signature:sign(null,Buffer.from(canonical(body)+'|'+signedAt),pair.privateKey).toString('base64')};
  }
  const receipt=proof(answer);
  assert.ok((await local.verifyReview(first,moved,plan,receipt)).verified);
  const real=await import('../src/supplier.mjs');
  await assert.rejects(real.verifyReview(first,moved,plan,receipt));
  for (const args of [[moved,first,plan,receipt],[first,moved,{...plan,floor:21},receipt],
    [first,moved,plan,proof({...answer,rows:[]})],[first,moved,plan,proof({...answer,endpoint:'/other'})],
    [first,moved,plan,receipt,Date.now()+86401000],[first,moved,plan,{...receipt,signedAt:'2000-01-01'}],
    [first,moved,plan,{...receipt,body:{}}]]) await assert.rejects(local.verifyReview(...args));
});
test('working CLI has distinct clear, review and invalid outcomes and makes no network calls',async()=>{
  const {spawnSync}=await import('node:child_process');
  const {mkdtempSync,writeFileSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const folder=mkdtempSync(join(tmpdir(),'cv-supplier-'));
  const run=data=>{
    writeFileSync(join(folder,'a.csv'),first);
    writeFileSync(join(folder,'b.csv'),data);
    return spawnSync(process.execPath,['src/supplier.mjs','compare',join(folder,'a.csv'),join(folder,'b.csv')],{encoding:'utf8'});
  };
  assert.equal(run(first).status,0);
  const review=run(moved);
  assert.equal(review.status,2);
  assert.equal(JSON.parse(review.stdout).held,2);
  assert.equal(run(Buffer.from([0xff])).status,1);
  assert.equal(run(first+line('01')).status,1);
  const ui=readFileSync(new URL('../src/supplier-ui.js',import.meta.url),'utf8');
  assert.doesNotMatch(ui,/innerHTML|fetch\(|sendBeacon|localStorage|XMLHttpRequest/);
});
