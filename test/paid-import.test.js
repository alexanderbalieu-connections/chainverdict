import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

test('paid import uses local facilitator only, attributes settled imports without item values', async t => {
  const payer = '0x' + 'a'.repeat(40);
  const calls = [], logs = [];
  const facilitator = http.createServer(async (req, res) => {
    for await (const _ of req) {} // discard the mock payload
    calls.push(req.url);
    const results = {
      '/supported': {kinds:[{x402Version:2,scheme:'exact',network:'eip155:8453'}],extensions:[],signers:{}},
      '/verify': {isValid:true,payer},
      '/settle': {success:true,transaction:'0x'+'b'.repeat(64),network:'eip155:8453',payer},
    };
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify(results[req.url] ?? {}));
  });
  const start = async server => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    return 'http://127.0.0.1:' + server.address().port;
  };
  delete process.env.CDP_API_KEY_ID;
  delete process.env.CDP_API_KEY_SECRET;
  delete process.env.SIGNING_KEY_PKCS8_B64;
  Object.assign(process.env, {
    X402_ENABLED: 'true', CV_NO_LISTEN: '1', X402_NETWORK: 'base',
    PAY_TO_ADDRESS: '0x'+'8'.repeat(40), FACILITATOR_URL: await start(facilitator)
  });
  t.mock.method(console,'log',line => logs.push(String(line)));
  const {app} = await import('../src/index.js');
  const url = await start(http.createServer(app)) + '/v1/batch/validate';
  const send = (value, headers = {}) => fetch(url, {
    method:'POST', headers:{'content-type':'application/json',...headers},
    body:JSON.stringify({items:[{type:'gtin',value}]})
  });
  // A directory may request a preview, but even a structurally valid retry must be
  // rejected before a permissive local facilitator could authorize a placeholder.
  for (const suffix of ['%7Baddress%7D',':address','%3Aaddress']) {
    const path = new URL('/v1/token/verdict/'+suffix,url);
    const preview = await fetch(path);
    assert.equal(preview.status,402);
    const price = await preview.json();
    const templated = {x402Version:2,resource:price.resource,accepted:price.accepts[0],
      payload:{signature:'synthetic',authorization:{from:payer}}};
    for (const key of ['payment-signature','x-payment']) {
      const headers = {[key]:Buffer.from(JSON.stringify(templated)).toString('base64')};
      const blocked = await fetch(path,{headers});
      assert.equal(blocked.status,400);
      assert.ok(!blocked.headers.has('payment-required') && !blocked.headers.has('payment-response'));
    }
    assert.ok(!calls.includes('/verify') && !calls.includes('/settle'));
  }
  const item = '04006381333931';
  const quote = await send(item);
  assert.equal(quote.status,402);
  const offer = await quote.json();
  assert.equal(offer.accepts[0].amount,'100000');
  const payment = {x402Version:2,resource:offer.resource,accepted:offer.accepts[0],
    payload:{signature:'synthetic',authorization:{from:payer}}};
  const headers = {'payment-signature':Buffer.from(JSON.stringify(payment)).toString('base64')};
  assert.equal((await send(4006381333931,headers)).status,400);
  assert.ok(!calls.includes('/verify') && !calls.includes('/settle'));
  const paid = await send(item,headers);
  assert.equal(paid.status,200);
  assert.ok(paid.headers.has('payment-response'));
  assert.ok(paid.headers.has('x-signature'));
  assert.equal((await paid.json()).summary.gtin.uniqueValid,1);
  assert.deepEqual(calls.filter(c=>c!=='/supported'),['/verify','/settle']);
  const records = logs.filter(l => l.includes('chainverdict.settlement.v1')).map(l=>JSON.parse(l));
  assert.equal(records.length,1);
  assert.equal(records[0].outcome,'settled_response_finished');
  assert.equal(records[0].product,'barcode_import');
  assert.ok(!JSON.stringify(logs).includes(item));
  const ship = value=>({type:'imo',value});
  const sendList = (items,auth={})=>fetch(url,{method:'POST',headers:{'content-type':'application/json',...auth},body:JSON.stringify({items})});
  for (const value of [9074729,'90747290',null,'','IMO 3',{},'I-M-O9074729']) {
    assert.equal((await sendList([ship(value)],headers)).status,400);
  }
  assert.equal((await sendList(Array(501).fill(ship('9074729')),headers)).status,400);
  assert.equal(calls.filter(s=>s==='/settle').length,1);
  assert.equal(calls.filter(s=>s==='/verify').length,1);
  const ships = [' IMO 9074729 ', '9074729','9074728','9074728'].map(ship);
  assert.equal((await sendList(ships)).status,402);
  const response = await sendList(ships,headers);
  assert.equal(response.status,200);
  assert.ok(response.headers.has('payment-response') && response.headers.has('x-signature'));
  const out=await response.json();
  assert.deepEqual(out.summary.imo,{total:4,uniqueValid:1,duplicates:1});
  assert.equal(out.results[1].duplicateOf,0);
  assert.equal(out.results[3].duplicateOf,undefined);
  assert.equal(out.results[2].detail.expectedCheckDigit,9);
  const m=await (await sendList([ship('9074729'),{type:'gtin',value:item}],headers)).json();
  assert.equal(m.summary.imo.uniqueValid,1);
  assert.equal(m.summary.gtin.uniqueValid,1);
  const names=logs.filter(l=>l.includes('chainverdict.settlement.v1')).map(l=>JSON.parse(l).product);
  assert.deepEqual(names,['barcode_import','vessel_import','mixed_import']);
  assert.ok(!JSON.stringify(logs).includes('9074729'));

  const {compare,productionKey}=await import('../src/supplier.mjs');
  const file='sku,gtin,currency,cost,retail,stock\nSECRET-SKU,4006381333931,USD,3,7,1';
  const plan=await compare(file,file.replace('SECRET-SKU','OTHER-SKU'));
  const postReview=(payload,h={})=>fetch(url,{method:'POST',headers:{'content-type':'application/json',...h},body:JSON.stringify(payload)});
  const count=()=>calls.filter(x=>x==='/settle').length;
  const prior=count();
  const review=plan.request.supplierReview;
  for (const invalid of [{items:plan.request.items},{...plan.request,supplierReview:{...review,links:[2]}},
    {...plan.request,items:Array(501).fill(plan.request.items[0])},{...plan.request,extra:'hot'}]) {
    assert.equal((await postReview(invalid,headers)).status,400);
  }
  assert.equal(count(),prior);
  const preview=await postReview(plan.request);
  assert.equal(preview.status,402);
  const current=await preview.json();
  assert.equal(current.resource.url,url);
  assert.equal(current.accepts[0].amount,'100000');
  const {inspectQuote}=await import('../src/supplier.mjs');
  const inspect=(offer,body=plan.request)=>inspectQuote(file,file.replace('SECRET-SKU','OTHER-SKU'),plan,body,offer,process.env.PAY_TO_ADDRESS);
  await assert.rejects(inspect(current)); // local host must be rejected
  current.resource.url='https://chainverdict.xyz/v1/batch/validate';
  assert.equal((await inspect(current)).decision,'manual_approval_required');
  for(const delta of [{amount:'100001'},{asset:payer},{network:'base'},{payTo:payer},{maxTimeoutSeconds:301},{extra:{name:'other'}}]){
    await assert.rejects(inspect({...current,accepts:[{...current.accepts[0],...delta}]}));
  }
  await assert.rejects(inspect({...current,resource:{url:'https://example.org/'}}));
  await assert.rejects(inspect(current,{}));
  const supplierResponse=await postReview(plan.request,headers);
  assert.equal(supplierResponse.status,200);
  assert.equal(count(),prior+1);
  assert.equal(supplierResponse.headers.get('cache-control')?.includes('no-store'),true);
  const receipt={body:await supplierResponse.json(),signature:supplierResponse.headers.get('x-signature'),signedAt:supplierResponse.headers.get('x-signed-at')};
  assert.ok(receipt.body.supplierReview.rows[0].reasons.includes('code_on_other_sku'));
  assert.ok(!JSON.stringify(receipt).includes('SECRET-SKU'));
  assert.ok(logs.some(l=>l.includes('supplier_review'))&&!logs.some(l=>l.includes(review.commitment)));
  const {signingInfo}=await import('../src/lib/signing.js');
  const {readFileSync}=await import('node:fs');
  const src=readFileSync(new URL('../src/supplier.mjs',import.meta.url),'utf8').replace(productionKey,signingInfo().public_key_spki_b64);
  const client=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
  assert.ok((await client.verifyReview(file,file.replace('SECRET-SKU','OTHER-SKU'),plan,receipt)).verified);

  const {examples}=await import('../src/reorder.mjs');
  const {planFor,inspectOrder}=await import('../src/reorder-proof.mjs');
  const order=examples().combined.split('\n').slice(0,3).join('\n');
  const p=await planFor(order,25);
  const bad=structuredClone(p.request);
  bad.reorderReview.terms[0].market_pack='9';
  for(const value of [bad,{items:p.request.items},{...p.request,sku:'sensitive'},
    {...p.request,supplierReview:review},{...p.request,items:plan.request.items}]){
    assert.equal((await postReview(value,headers)).status,400);
  }
  assert.equal(count(),prior+1);
  const orderOffer=await postReview(p.request);
  assert.equal(orderOffer.status,402);
  const challenge=await orderOffer.json();
  challenge.resource.url='https://chainverdict.xyz/v1/batch/validate';
  const inspectReorder=o=>inspectOrder(order,p,p.request,o,process.env.PAY_TO_ADDRESS);
  assert.equal((await inspectReorder(challenge)).decision,'manual_approval_required');
  await assert.rejects(inspectReorder({...challenge,accepts:[{...challenge.accepts[0],amount:'500000'}]}));
  const orderPaid=await postReview(p.request,headers);
  assert.equal(orderPaid.status,200);
  assert.equal(count(),prior+2);
  assert.ok(orderPaid.headers.get('cache-control').includes('no-store'));
  const signed={body:await orderPaid.json(),signature:orderPaid.headers.get('x-signature'),signedAt:orderPaid.headers.get('x-signed-at')};
  assert.equal(signed.body.reorderReview.rows[0].gap,'100.00');
  assert.ok(!JSON.stringify(signed).includes('MUG'));
  assert.ok(logs.some(l=>l.includes('reorder_review'))&&!logs.some(l=>l.includes(p.request.reorderReview.commitment)));
  const proof=readFileSync(new URL('../src/reorder-proof.mjs',import.meta.url),'utf8')
    .replace('./supplier.mjs','data:text/javascript;base64,'+Buffer.from(src).toString('base64'))
    .replace('./reorder.mjs',new URL('../src/reorder.mjs',import.meta.url).href);
  const {verifyOrder}=await import('data:text/javascript;base64,'+Buffer.from(proof).toString('base64'));
  assert.ok((await verifyOrder(order,p,signed)).verified);
  await assert.rejects(verifyOrder(order.replace('MUG','CUP'),p,signed));
  await assert.rejects(verifyOrder(order,p,{...signed,body:{}}));
  await assert.rejects(verifyOrder(order,p,signed,Date.now()+86500000));
});
