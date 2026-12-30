import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { verify, createPublicKey } from 'node:crypto';
import { signingInfo } from '../src/lib/signing.js';
import { gasSnapshot } from '../src/lib/onchain-data.js';

process.env.CV_NO_LISTEN = '1';
process.env.X402_ENABLED = 'false';
const { app } = await import('../src/index.js');
const gtin = value => ({ type: 'gtin', value });
const canonical = obj => obj && typeof obj === 'object'
  ? Array.isArray(obj) ? obj.map(canonical) : Object.fromEntries(Object.keys(obj).sort().map(k => [k, canonical(obj[k])]))
  : obj;

test('supplier file produces signed row evidence, no loss of leading zeros or legacy rows', async t => {
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const post = items => fetch('http://127.0.0.1:' + server.address().port + '/v1/batch/validate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items })
  });
  const a = gtin('4006381333931'), b = gtin('04006381333931'), bad = gtin('4006381333932');
  const iban = { type: 'iban', value: 'DE89370400440532013000' };
  const unknown = { type: 'constructor', value: 'x' };
  const res = await post([a, b, bad, bad, iban, unknown, gtin('036000291452'),gtin('0036000291452')]);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.summary.gtin, { total: 6, uniqueValid: 2, duplicates: 2 });
  assert.equal(body.results[1].duplicateOf, 0);
  assert.equal(body.results[7].duplicateOf, 6);
  assert.equal(body.results[1].value, b.value);
  assert.equal(body.results[2].detail.expectedCheckDigit, 1);
  assert.equal(body.results[3].duplicateOf, undefined);
  assert.equal(body.results[4].valid, true);
  assert.equal(body.results[5].error, 'unknown_type');
  const key = createPublicKey({ key: Buffer.from(signingInfo().public_key_spki_b64, 'base64'), format: 'der', type: 'spki' });
  assert.ok(verify(null, Buffer.from(JSON.stringify(canonical(body)) + '|' + res.headers.get('x-signed-at')), key, Buffer.from(res.headers.get('x-signature'), 'base64')));
  assert.deepEqual((await (await post([iban])).json()).summary, { total:1, valid:1, invalid:0, errors:0 });
  assert.equal((await (await post(Array(500).fill(a))).json()).summary.gtin.duplicates,499);
  for (const items of [[gtin(123)], [gtin(' ')], [unknown], [], [gtin('0'.repeat(65))], Array(501).fill(a)]) {
    const invalid = await post(items);
    assert.equal(invalid.status,400);
    assert.equal(invalid.headers.has('payment-required'), false);
  }
});

test('local file preparation preserves codes, rejects internal blanks and avoids truncation', () => {
  const elements = { codes:{value:'',addEventListener(){}}, save:{addEventListener(){}}, price:{} };
  const prepare = runInNewContext(readFileSync(new URL('../src/barcodes.js', import.meta.url), 'utf8')+'\nprepare', {
    document:{getElementById: id => elements[id]}
  });
  elements.codes.value = '036000291452\r\n04006381333931\r\n';
  assert.equal(prepare().items[0].value,'036000291452');
  assert.match(elements.price.textContent,/0.008/);
  for (const invalid of ['','00000000\n\n00000000','1.3e+8','12345678\n'.repeat(501)]) {
    elements.codes.value = invalid;
    assert.equal(prepare(),undefined);
    assert.ok(elements.save.disabled);
  }
});

const block = { number: 42n, timestamp: 1700000000n, baseFeePerGas: 3000000n };
const history = {oldestBlock:40n, baseFeePerGas:[1000000n,4000000n,3000000n,999999999n],
  reward: [[1n,2n,3n],[4n,5n,6n],[0n,1000000n,2000000n]]};
test('fee scenarios exclude the prediction and use aligned, mined tips including zero', () => {
  const snapshot = gasSnapshot(block,history);
  assert.equal(snapshot.execution_cost_eth[1].p50, '0.0000002');
  assert.equal(snapshot.execution_cost_eth[1].p50, snapshot.est_erc20_transfer_fee_eth);
  assert.deepEqual(snapshot.recent_base_fee_gwei, { first_block:40,last_block:42,count:3,min:0.001,median:0.003,max:0.004 });
  assert.equal(snapshot.priority_fee_gwei.p10,0);
  assert.equal(snapshot.priority_fee_block,42);
  assert.equal(gasSnapshot({...block,number:41n,baseFeePerGas:4000000n},history).recent_base_fee_gwei.median,0.0025);
});
test('missing, inconsistent or stale fees give explicit fallback, never made-up percentiles', () => {
  for (const h of [null,{...history, reward:[]},{...history, oldestBlock:1n},{...history,baseFeePerGas:[1n,2n,3n,4n]}]) {
    const snapshot = gasSnapshot(block,h);
    assert.equal(snapshot.execution_cost_eth,null);
    assert.equal(snapshot.priority_fee_block,null);
    assert.match(snapshot.estimate_source,/fallback/);
  }
});
