import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {examples,review,requests,joinQuotes,normalize,utcDay} from '../src/reorder.mjs';
import {planFor,calculate} from '../src/reorder-proof.mjs';

const day='2027-01-02';
const {combined,market,order}=examples(day);
const [header,line]=combined.split('\n');
const check=(s,m=25)=>review(header+'\n'+s,m,day);
const change=(i,value)=>line.split(',').with(i,value).join(',');
test('exact cost ceiling, money and conservative rounding',()=>{
  assert.deepEqual(check(line).gapByCurrency,{EUR:'100.00'});
  assert.equal(check(line).rows[0].maxQuote,'7.50');
  assert.equal(check(change(4,'7.50')).decision,'within_limits');
  assert.equal(check(change(4,'7.51')).rows[0].gap,'1.00');
  assert.equal(check(change(8,'12.01')).rows[0].maxQuote,'7.50');
  assert.equal(check(change(3,'999999').replace('8.50','99999999.99')).rows[0].gap,'99999892490007.51');
  assert.equal(check(change(9,'8.50')).held,1);
});
test('refuse incompatible orders, ambiguous dates, unsafe SKU exports and invalid units',()=>{
  for (const [k,v] of [[0,'=formula'],[1,'00000000'],[1,'96385074'],[6,'4006381333932'],[2,'6'],[3,'0'],[4,'0'],[4,'9.999'],[5,''],[7,'-1'],[8,'0'],[9,'22'],[10,'GBP'],[11,'GBP'],[12,'2027-01-03'],[12,'2026-12-30'],[12,'2026-02-29']])assert.equal(check(change(k,v)).held,1);
  assert.equal(check(change(12,'2026-12-31')).held,0);
  assert.equal(check(change(6,'04006381333931')).held,0);
  assert.equal(check(line+'\n'+change(0,'CUP')).held,2);
  const usd=line.replaceAll('EUR','USD').replaceAll('4006381333931','036000291452');
  assert.equal(check(line+'\n'+usd).held,2);
  assert.deepEqual(check(line+'\n'+usd.replace('MUG','CUP')).gapByCurrency,{EUR:'100.00',USD:'100.00'});
  assert.throws(()=>check(line,100));assert.throws(()=>check(line,NaN));
  assert.throws(()=>check(Array(501).fill(line).join('\n')));
  assert.equal(check(Array(500).fill(line).join('\r\n')).held,500);
});
test('joins by code, holds ambiguous references, safe export contains no costs or retail',()=>{
  const result=review(combined,25,day);
  assert.deepEqual(result.rows.map(r=>r.action),['negotiate','within','hold']);
  assert.equal(requests(result),'sku,packs,currency,quoted_per_pack,requested_per_pack\r\nMUG,100,EUR,8.50,7.50\r\n');
  assert.equal(normalize('\uFEFF'+combined.replace('MUG','"MUG"').replaceAll('\n','\r\n')+'\n'),combined);
  assert.equal(review(joinQuotes(order,market+'\n'+market.split('\n')[1]),25,day).held,2);
  assert.equal(review(joinQuotes(order,market.replace('036000291452','4006381333931')),25,day).held,3);
  assert.throws(()=>joinQuotes(order,'bad'));
  assert.throws(()=>normalize(combined.replace('MUG','"M,UG"')));
});
test('proof requires all rows comparable, fresh, bounded, and omits SKU',async()=>{
  await assert.rejects(planFor(combined,25,undefined,day));
  const {request}=await planFor(header+'\n'+line,25,undefined,day);
  assert.ok(!JSON.stringify(request).includes('MUG'));
  assert.throws(()=>calculate(request,'2027-01-03'));
  const r=calculate(request,day);
  assert.equal(r.rows[0].gap,'100.00');
  for(const delta of [{pack:'2'},{quoted:'4,7'},{product:'name'},{quoted:3},{observed:'2026-10-10'}]){
    const bad=structuredClone(request);
    Object.assign(bad.reorderReview.terms[0],delta);
    assert.throws(()=>calculate(bad,day));
  }
});
test('CLI for order plus reference, no network in UI',()=>{
  const dir=mkdtempSync(join(tmpdir(),'reorder-'));
  const run=(...a)=>spawnSync(process.execPath,['src/reorder.mjs',...a],{encoding:'utf8'});
  const data=examples(utcDay());
  for(const [key,text] of Object.entries(data))writeFileSync(join(dir,key),text);
  const pair=run(join(dir,'order'),'25',join(dir,'market'));
  assert.equal(pair.status,2);assert.equal(pair.stdout,run(join(dir,'combined')).stdout);
  assert.equal(run(join(dir,'market')).status,1);
  writeFileSync(join(dir,'ok'),data.combined.split('\n').slice(0,2).join('\n').replace('8.50','1.00'));
  assert.equal(run(join(dir,'ok')).status,0);
  for(const file of ['reorder-ui.js','reorder.mjs','reorder-proof.mjs']){
    assert.doesNotMatch(readFileSync('src/'+file,'utf8'),/innerHTML|fetch\(|sendBeacon|localStorage|XMLHttpRequest/);
  }
});
test('public order assets and discovery sources are served from the app',async t=>{
  process.env.X402_ENABLED='false';
  process.env.CV_NO_LISTEN='1';
  const {app}=await import('../src/index.js');
  const server=app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(()=>server.close());
  for(const path of ['reorder','reorder.mjs','reorder.css','reorder-ui.js','reorder-proof.mjs','brand.css','favicon.ico','icon.svg','supplier.mjs','service-information','supplier','openapi.json','sitemap.xml','llms.txt','']){
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/'+path,{headers:{accept:'text/html'}});
    assert.equal(r.status,200,path);
    if(path==='reorder')assert.match(r.headers.get('content-security-policy'),/connect-src 'none'/);
    if(['openapi.json','sitemap.xml','llms.txt','','supplier'].includes(path))assert.ok((await r.text()).includes('/reorder'),path);
  }
});

test('all price outcomes require a valid pack count before a signed review',async()=>{
  for(const qty of ['0','-1','1.5','','six','1000000','1e2',' 1','+1','01']){
    for(const price of ['6.00','7.50','7.51']){
      const row=change(3,qty).replace('8.50',price);
      const report=check(row);
      assert.equal(report.held,1);
      assert.equal(report.decision,'review');
      assert.deepEqual(report.gapByCurrency,{});
      await assert.rejects(planFor(header+'\n'+row,25,undefined,day));
    }
  }
  for(const qty of ['1','999999']){
    assert.equal(check(change(3,qty).replace('8.50','7.50')).decision,'within_limits');
  }
  const {request}=await planFor(header+'\n'+change(4,'6.00'),25,undefined,day);
  request.reorderReview.terms[0].packs='0';
  assert.throws(()=>calculate(request,day));
});
