import test from 'node:test';import assert from 'node:assert/strict';
import {fork} from 'node:child_process';import {generateKeyPairSync,createPublicKey,createPrivateKey} from 'node:crypto';
import http from 'node:http';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const key=()=>generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64');
const jwk=k=>createPublicKey(createPrivateKey({key:Buffer.from(k,'base64'),format:'der',type:'pkcs8'})).export({format:'jwk'});
test('real API launcher keeps both signing identities and unpaid gates separate', {timeout:45000}, async()=>{
 const keys={chainverdict:key(),traderails:key(),pulse:key()},payTo='0x1234567890123456789012345678901234567890';
 const facilitator=http.createServer(async(req,res)=>{for await(const c of req){}res.setHeader('content-type','application/json');res.end(JSON.stringify({kinds:[{x402Version:2,scheme:'exact',network:'eip155:8453'}],extensions:[],signers:{}}));});
 await new Promise(r=>facilitator.listen(0,'127.0.0.1',r));
 const base={PAY_TO_ADDRESS:payTo,FACILITATOR_URL:'http://127.0.0.1:'+facilitator.address().port,X402_NETWORK:'eip155:8453'};
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cv-wiring-'));
 const env={PATH:process.env.PATH,HOME:os.tmpdir(),...base,ATTEST_PRIVATE_KEY:keys.pulse,DATA_DIR:dir,PORT:'0',ENABLE_SCHEDULER:'0',ENABLE_BAZAAR_SYNC:'0',CHAINVERDICT_LEGACY_CONFIG:JSON.stringify({...base,SIGNING_KEY_PKCS8_B64:keys.chainverdict}),TRADERAILS_LEGACY_CONFIG:JSON.stringify({...base,SIGNING_KEY_PKCS8_B64:keys.traderails})};
 const processChild=fork(new URL('../scripts/serve-apis.mjs',import.meta.url),[],{env,execArgv:['--max-old-space-size=64'],stdio:['ignore','pipe','pipe','ipc']});let port,exited=false;const pids={};processChild.on('exit',()=>{exited=true;});processChild.on('message',m=>{if(m.childReady)pids[m.childReady]=m.pid;if(m.childExited)delete pids[m.childExited];});
 processChild.stdout.on('data',b=>{const m=String(b).match(/portfolio gateway listening on (\d+)/);if(m)port=Number(m[1]);});processChild.stderr.on('data',()=>{});
 const request=(host,url,method='GET',headers={})=>new Promise((resolve,reject)=>{const req=http.request({hostname:'127.0.0.1',port,path:url,method,headers:{host,...headers}},res=>{const chunks=[];res.on('data',b=>chunks.push(b));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString(),headers:res.headers}));});req.on('error',reject);req.setTimeout(2000,()=>req.destroy(Error('request timeout')));req.end();});
 try{
  const until=Date.now()+25000;let ready=false;while(Date.now()<until&&!exited){if(port){try{ready=(await request('localhost','/_portfolio/health')).status===200;}catch{}}if(ready)break;await sleep(100);}
  assert.ok(ready,'both children become ready');
  const main=await request('chainverdict.xyz','/.well-known/signing-key.json');assert.equal(main.status,200);assert.equal(JSON.parse(main.body).public_key_spki_b64,createPublicKey(createPrivateKey({key:Buffer.from(keys.chainverdict,'base64'),format:'der',type:'pkcs8'})).export({format:'der',type:'spki'}).toString('base64'));
  for(const [role,host]of [['traderails','trade.chainverdict.xyz']]){const r=await request(host,'/.well-known/signing-key.json');assert.equal(r.status,200);assert.equal(JSON.parse(r.body).keys[0].x,jwk(keys[role]).x);}
  for (const [host,url] of [['chainverdict.xyz','/v1/validate/iban/DE89370400440532013000'],['trade.chainverdict.xyz','/v1/imo/validate?code=9074729']]) {
    const origin = { origin: 'https://buyer.example' };
    const quote = await request(host,url,'GET',origin);
    assert.equal(quote.status,402);
    assert.equal(quote.headers['access-control-allow-origin'],'*');
    assert.match(quote.headers['access-control-expose-headers'],/PAYMENT-REQUIRED/);
    assert.equal(quote.headers['access-control-allow-credentials'],undefined);
    const preflight = await request(host,url,'OPTIONS',{...origin,'access-control-request-method':'GET','access-control-request-headers':'payment-signature'});
    assert.equal(preflight.status,204);
    assert.match(preflight.headers['access-control-allow-headers'],/PAYMENT-SIGNATURE/);
    assert.equal(preflight.headers['payment-required'],undefined);
  }
  for (const [host, url] of [
    ['chainverdict.xyz','/v1/batch/validate'], ['chainverdict.xyz','/v1/doc/html-to-markdown'],
    ['chainverdict.xyz','/v1/doc/diff'], ['trade.chainverdict.xyz','/v1/gs1/decode'],
  ]) {
    const preview = await request(host,url,'POST');
    assert.equal(preview.status,402,url);
    assert.equal(preview.headers['cache-control'],'no-store');
    assert.match(preview.headers['x-chainverdict-discovery'], /quote-only/);
    const offer = JSON.parse(preview.body);
    assert.equal(offer.extensions.bazaar.info.input.method,'POST');
    const ext = offer.extensions.bazaar;
    assert.deepEqual(ext.schema.properties.input.properties.body.required,Object.keys(ext.info.input.body));
    assert.ok(Object.keys(ext.schema.properties.output.properties.example.properties).length>0);
    assert.ok(preview.headers['payment-required'].length<8000);
    assert.deepEqual(offer,JSON.parse(Buffer.from(preview.headers['payment-required'],'base64')));
    assert.equal((await request(host,url,'POST',{'x-payment':''})).status,400);
    const response = await request(host,url,'POST',{'payment-signature':'intentionally-invalid'});
    assert.equal(response.status,400);
    assert.equal(response.headers['payment-required'],undefined);
  }
  const schema = JSON.parse((await request('chainverdict.xyz','/openapi.json')).body);
  const templates = Object.keys(schema.paths).filter(path=>path.includes('{'));
  assert.equal(templates.length,15);
  for (const path of templates) {
    const url = encodeURI(path);
    const preview = await request('chainverdict.xyz',url);
    assert.equal(preview.status,402,path);
    assert.ok(preview.headers['payment-required']);
    assert.match(preview.headers['x-chainverdict-discovery'], /quote-only/);
    for (const key of ['payment-signature', 'x-payment']) {
      const blocked = await request('chainverdict.xyz',url,'GET',{[key]:'intentionally-invalid'});
      assert.equal(blocked.status,400);
      assert.equal(blocked.headers['payment-required'],undefined);
    }
  }
  // Exercise the exact route strings emitted by Bazaar, including the escaped legacy spelling.
  const entries = JSON.parse((await request('chainverdict.xyz','/.well-known/x402.json')).body).resources;
  const paths = entries.filter(e => e.path.includes('*'));
  assert.equal(paths.length, 15);
  for (const e of paths) {
    const real = await request('chainverdict.xyz', new URL(e.exampleUrl).pathname);
    const input = JSON.parse(real.body).extensions.bazaar.info.input;
    const param = Object.keys(input.pathParams)[0];
    for (const p of [':'+param,'%3A'+param]) {
      const url = e.path.replace('*',p);
      const q = await request('chainverdict.xyz',url);
      assert.equal(q.status,402,url);
      assert.equal(q.headers.link, '<'+e.exampleUrl+'>; rel="example"');
      assert.match(q.headers['x-chainverdict-discovery'], /quote-only/);
      assert.equal(q.headers['cache-control'],'no-store');
      for (const key of ['payment-signature','x-payment']) {
        for (const value of ['','fake']) {
          const denied=await request('chainverdict.xyz',url,'GET',{[key]:value});
          assert.equal(denied.status,400,url);
          assert.equal(denied.headers['payment-required'],undefined);
          assert.equal(denied.headers['payment-response'],undefined);
        }
      }
    }
  }
  for (const bad of [':wrong', '%3Aaddress?x=1', '%7Bwrong%7D', '%7Baddress%7D?x=1', '0x123']) assert.equal((await request('chainverdict.xyz','/v1/token/verdict/'+bad)).status,400);
  assert.equal((await request('evil.test','/.well-known/signing-key.json')).status,404);
  const old=pids.traderails;assert.ok(old);process.kill(old,'SIGKILL');
  await sleep(250);assert.equal((await request('chainverdict.xyz','/.well-known/signing-key.json')).status,200);
  assert.equal((await request('trade.chainverdict.xyz','/health')).status,503);
  const restartDeadline=Date.now()+10000;while(Date.now()<restartDeadline&&(!pids.traderails||pids.traderails===old))await sleep(100);
  assert.ok(pids.traderails&&pids.traderails!==old);const restored=await request('trade.chainverdict.xyz','/.well-known/signing-key.json');assert.equal(JSON.parse(restored.body).keys[0].x,jwk(keys.traderails).x);
 }finally{
  processChild.kill('SIGTERM');await Promise.race([new Promise(r=>processChild.once('exit',r)),sleep(22000).then(()=>processChild.kill('SIGKILL'))]);
  await new Promise(r=>facilitator.close(r));fs.rmSync(dir,{recursive:true,force:true});
 }
});
