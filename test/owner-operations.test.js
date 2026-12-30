import test from 'node:test';
import assert from 'node:assert/strict';
import { settlementBuffer as main, relaySignature, deriveRelayKey } from '../src/lib/settlement-buffer.js';
import { settlementBuffer as trade } from '../apps/traderails/lib/settlement-buffer.js';

for (const factory of [main,trade]) test('only authenticated relay gets bounded SDK failures without request secrets', () => {
  const b=factory({secret:'fixture'}),host='chainverdict.xyz',ts=String(Date.now());
  let handler, data, status;
  b.install({get(_,fn){handler=fn;}});
  const res={set(){},status(s){status=s;return this;},end(){},json(x){data=x;}};
  handler({method:'GET',get:()=>''},res);
  assert.equal(status,404);
  assert.equal(data,undefined);
  const a={route:'GET /test',reason:'terms', paymentHeader:'v2', signature:'private'};
  for(let i=0;i<203;i++) b.attempt(JSON.stringify({...a, verify:'failed'}));
  b.attempt(JSON.stringify({...a,verify:'passed'}));
  b.attempt('not json');
  const signature=relaySignature(deriveRelayKey('fixture',host),ts,host);
  handler({method:'GET',get:k=>k==='x-cv-time'?ts:signature},res);
  assert.equal(data.failures.length,200);
  assert.equal(data.failures.at(-1).stage,'verification');
  assert.ok(!JSON.stringify(data).includes('private'));
  assert.equal(data.records.length,0);
});
