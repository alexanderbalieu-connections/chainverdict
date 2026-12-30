import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createApp } from '../server.js';

async function boot() {
  const { app, signer } = createApp({ payTo: null, log: () => {} });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  return { base: `http://127.0.0.1:${srv.address().port}`, srv, signer };
}

test('free mode: paid handlers answer and responses are signed + verifiable', async (t) => {
  const { base, srv, signer } = await boot();
  t.after(() => srv.close());

  const r = await (await fetch(`${base}/v1/gtin/validate?code=4006381333931`)).json();
  assert.equal(r.valid, true);
  assert.ok(r._attestation?.jws);

  // Verify the JWS against the published key.
  const wk = await (await fetch(`${base}/.well-known/signing-key.json`)).json();
  const pub = crypto.createPublicKey({ key: wk.keys[0], format: 'jwk' });
  const [h, p, s] = r._attestation.jws.split('.');
  assert.equal(crypto.verify(null, Buffer.from(`${h}.${p}`), pub, Buffer.from(s, 'base64url')), true);
  // Tamper detection.
  const bad = Buffer.from(`${h}.${p}x`);
  assert.equal(crypto.verify(null, bad, pub, Buffer.from(s, 'base64url')), false);
});

test('endpoints return correct results end-to-end', async (t) => {
  const { base, srv } = await boot();
  t.after(() => srv.close());
  const get = async (u) => (await fetch(base + u)).json();

  assert.equal((await get('/v1/container/validate?code=CSQU3054383')).valid, true);
  assert.equal((await get('/v1/imo/validate?code=IMO%209074729')).valid, true);
  assert.equal((await get('/v1/gs1/decode?data=(01)04006381333931(17)261231(10)LOT1')).valid, true);
  assert.equal((await get('/v1/hs/classify?q=running%20shoes')).candidates[0].hsHeading, '6404');
  assert.match((await get('/v1/gtin/prefix?code=4006381333931')).memberOrganisation, /Germany/);
});

test('health + discovery are free and well-formed', async (t) => {
  const { base, srv } = await boot();
  t.after(() => srv.close());
  assert.equal((await (await fetch(`${base}/health`)).json()).ok, true);
  assert.equal((await (await fetch(`${base}/.well-known/x402.json`)).json()).x402Version, 2);
  assert.match(await (await fetch(`${base}/llms.txt`)).text(), /TradeRails/);
  assert.ok((await (await fetch(`${base}/openapi.json`)).json()).paths['/v1/gtin/validate']);
});

test('paid mode: paid routes return HTTP 402 with a valid offer', async (t) => {
  const { app } = createApp({
    payTo: '0xAe2634E709c454f2720C65A0b2F9ba168e431842',
    facilitatorClient: {
      async getSupported() { return { kinds: [{ x402Version: 2, scheme: 'exact', network: 'eip155:8453' }], extensions: [], signers: {} }; },
      async verify() { return { isValid: false, invalidReason: 'stub' }; },
      async settle() { return { success: false, errorReason: 'stub', transaction: '', network: 'eip155:8453' }; },
    },
    syncFacilitatorOnStart: true,
    log: () => {},
  });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.address().port}`;
  await new Promise((r) => setTimeout(r, 300));

  const res = await fetch(`${base}/v1/gtin/validate?code=4006381333931`);
  assert.equal(res.status, 402);
  for (const [query, status] of [['',402],['?q=',400],['?limit=1',400],['?bogus=1',400],['?q=tablet',422],['?q=steam+turbine',422],['?q=coffee&limit=-1',400],['?q=a&q=b',400],['?q=cotton+t-shirt',402],['?description=running+shoes',402]]) {
    const result = await fetch(base + '/v1/hs/classify' + query);
    assert.equal(result.status,status,query);
    assert.equal(result.headers.has('payment-required'),status===402);
    assert.equal(result.headers.get('access-control-allow-origin'), '*');
  }
  const discovery = await fetch(base+'/v1/hs/classify');
  const body = await discovery.json();
  assert.deepEqual(body, JSON.parse(Buffer.from(discovery.headers.get('payment-required'),'base64')));
  assert.equal(body.extensions.bazaar.info.input.queryParams.q, 'running shoes');
  assert.match(body.resource.description,/before signing/);
  assert.match(discovery.headers.get('link'), /running%20shoes/);
  assert.equal(discovery.headers.get('cache-control'),'no-store');
  const doc = await (await fetch(base+'/.well-known/x402.json')).json();
  for (const route of doc.endpoints.filter(r => r.method==='GET')) {
    const u = new URL(route.exampleUrl);
    assert.equal(u.pathname,route.path);
    assert.equal((await fetch(base+u.pathname+u.search)).status,402,route.path);
  }
  // Health stays free even in paid mode.
  assert.equal((await (await fetch(`${base}/health`)).json()).mode, 'paid');
});

test('HS check stops unsupported payments and returns a signed result through the real SDK with a local facilitator', async t => {
  let settled = 0, verified = 0;
  const payer = '0x' + '9'.repeat(40);
  const {app,signer} = createApp({
    payTo:'0x' + '8'.repeat(40), log:()=>{}, syncFacilitatorOnStart:true,
    facilitatorClient: {
      async getSupported() { return {kinds:[{x402Version:2,scheme:'exact',network:'eip155:8453'}],extensions:[],signers:{}}; },
      async verify() { verified++; return {isValid:true,payer}; },
      async settle() { settled++; return {success:true,transaction:'0x'+'b'.repeat(64),network:'eip155:8453',payer}; },
    },
  });
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>server.close());
  const path = 'http://127.0.0.1:' + server.address().port + '/v1/hs/classify?q=';
  const decode = new URL('/v1/gs1/decode',path);
  const post = (body,headers={}) => fetch(decode,{method:'POST',headers:{'content-type':'application/json',...headers},body});
  const price = await post('{}');
  assert.equal(price.status,402);
  const offerPreview = await price.json();
  assert.equal(offerPreview.extensions.bazaar.info.input.method,'POST');
  const retry = Buffer.from(JSON.stringify({x402Version:2,resource:offerPreview.resource,
    accepted:offerPreview.accepts[0],payload:{signature:'synthetic',authorization:{from:payer}}})).toString('base64');
  for (const key of ['payment-signature','x-payment']) {
    for (const input of ['{}',undefined]) {
      const bad = await post(input,{[key]:retry});
      assert.equal(bad.status,400);
      assert.ok(!bad.headers.has('payment-required') && !bad.headers.has('payment-response'));
    }
  }
  for(const body of ['[]','{"data":""}','{"wrong":"123"}']) assert.equal((await post(body)).status,400);
  assert.equal((await post('{"data":"(01)04006381333931"}')).status,402);
  assert.equal(verified,0);
  assert.equal(settled,0);
  const quote = await fetch(path+'cotton+t-shirt');
  assert.equal(quote.status,402);
  const offer = JSON.parse(Buffer.from(quote.headers.get('payment-required'),'base64').toString());
  const payment = {x402Version:2,resource:offer.resource,accepted:offer.accepts[0],payload:{signature:'synthetic',authorization:{from:payer}}};
  const headers = {'payment-signature':Buffer.from(JSON.stringify(payment)).toString('base64')};
  for (const key of ['payment-signature','x-payment']) {
    const bare = await fetch(path.split('?')[0],{headers:{[key]:headers['payment-signature']}});
    assert.equal(bare.status,400);
    assert.ok(!bare.headers.has('payment-required'));
  }
  assert.equal((await fetch(path+'portable+charger',{headers})).status,422);
  assert.equal(verified,0);
  assert.equal(settled,0);
  const response = await fetch(path+'cotton+t-shirt',{headers});
  assert.equal(response.status,200);
  const result = await response.json();
  assert.equal(result.candidates[0].hsHeading,'6109');
  assert.equal(result._attestation.keyId,signer.keyId);
  const [h,p,s] = result._attestation.jws.split('.');
  const key = crypto.createPublicKey({key:signer.wellKnown().keys[0],format:'jwk'});
  assert.ok(crypto.verify(null,Buffer.from(h+'.'+p),key,Buffer.from(s,'base64url')));
  assert.deepEqual(JSON.parse(Buffer.from(p,'base64url')).candidates,result.candidates);
  assert.equal(settled,1);
});
