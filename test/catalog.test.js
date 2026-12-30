import test from 'node:test';
import assert from 'node:assert/strict';
import { matchTasks } from '../src/find.js';
import { createApp } from '../apps/traderails/server.js';
process.env.CV_NO_LISTEN='1';
process.env.X402_ENABLED='false';
const {app}=await import('../src/index.js');
test('task search covers public operations and distinguishes POST from GET without signing',async t=>{
  const fetchLocal=async (a,path)=>{
    const srv=a.listen(0,'127.0.0.1');
    await new Promise(resolve=>srv.once('listening',resolve));
    t.after(()=>srv.close());
    return (await fetch('http://127.0.0.1:'+srv.address().port+path)).json();
  };
  const {resources}=await fetchLocal(app,'/catalog.json');
  assert.equal(resources.length,34);
  assert.equal(new Set(resources.map(x=>x.method+' '+x.exampleUrl)).size,34);
  const own=await fetchLocal(app,'/.well-known/x402.json');
  const trade=await fetchLocal(createApp({log:()=>{},payTo:null}).app,'/.well-known/x402.json');
  for(const entry of [...own.resources,...trade.endpoints]){
    const target=resources.find(x=>x.method===entry.method&&decodeURIComponent(x.exampleUrl)===decodeURIComponent(entry.exampleUrl).replaceAll('+',' '));
    assert.ok(target,entry.exampleUrl);
    assert.equal(+target.priceUSDC,Number(entry.price.slice(1)));
    assert.deepEqual(target.exampleBody,entry.exampleBody);
  }
  for(const r of resources){
    assert.ok(r.task && Number(r.priceUSDC)>0);
    assert.ok(['chainverdict.xyz','trade.chainverdict.xyz','pulse.chainverdict.xyz'].includes(new URL(r.exampleUrl).hostname));
    assert.equal(Boolean(r.exampleBody),r.method==='POST');
  }
  for (const [q,suffix] of Object.entries({
    'IBAN validation':'validate/iban','VAT number check':'validate/vat','LEI validation':'validate/lei',
    'token safety':'token/verdict','is this token a scam':'token/verdict','wallet risk':'wallet/dossier',
    'verify a payment on Base':'verify/payment','gas price Base':'data/gas','TLS certificate check':'security/tls',
    'email SPF DMARC':'security/email','shipping container number':'container/validate','GTIN barcode':'gtin/validate',
    'HS code classification':'hs/classify','API uptime monitoring':'verdict','x402 endpoint quality':'rankings',
    'IMO vessel':'imo/validate','GS1 decode POST':'gs1/decode','batch validate':'batch/validate'})){
    assert.ok(matchTasks(resources,q).some(r=>r.exampleUrl.includes('/v1/'+suffix)),q);
  }
  for (const [q, path] of [['GTIN barcode','/v1/gtin/validate'], ['IMO vessel','/v1/imo/validate'],
    ['bulk validation','/v1/batch/validate'], ['batch GTIN','/v1/batch/validate'],
    ['IMO duplicates','/v1/batch/validate'], ['GS1 batch','/v1/gs1/decode']]) {
    const [first] = matchTasks(resources,q);
    assert.equal(new URL(first.exampleUrl).pathname,path,q);
  }
  assert.equal(matchTasks(resources,'sanctions screening').length,0);
  assert.deepEqual(matchTasks(resources,'GS1 decode').map(x=>x.method).sort(),['GET','POST']);
  assert.equal(matchTasks(resources,'GS1 decode POST')[0].exampleBody.data,'(01)04006381333931(17)261231(10)LOT1');
});
