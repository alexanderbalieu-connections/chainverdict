import test from 'node:test';
import assert from 'node:assert/strict';
import { changes } from '../scripts/pulse-watch.mjs';
const now = 1800000000000;
const row = {url:'https://api.example/', priceUsd:0.01, flags:[], kind:'x402', probes:10, availability:1};
const snapshot = (time,patch={}) => ({schema:'x402pulse.feed.v1', generatedAt:time, count:1, total:1,
  rows:[{...row,lastProbeTs:time-1000,...patch}]});
const before = snapshot(now-60000), after = snapshot(now);
test('watch detects price, availability, response and flag changes, never infers delivery',() => {
  assert.deepEqual(changes(before,after,undefined,now).review,[]);
  const latest = snapshot(now,{priceUsd:0.02,kind:'error',availability:0.95,flags:['changed']});
  assert.deepEqual(changes(before,latest,undefined,now).review[0].reasons,
    ['observed_price_changed','response_kind_changed','new_flags','availability_down_5_points']);
});
test('partial snapshots, missing URLs and stale probes are explicit',() => {
  const latest = {...snapshot(now,{lastProbeTs:now-7200000}),sample:true};
  const report = changes(before,latest,[row.url,'https://other.example/'],now);
  assert.equal(report.partial,true);
  assert.ok(report.review[0].reasons.includes('probe_over_one_hour_old'));
  assert.ok(report.review[1].reasons.includes('absent_from_latest'));
});
test('refuse backwards time, duplicate and malformed records',() => {
  for (const bad of [before, {...after,count:2,total:2,rows:[...after.rows,...after.rows]},snapshot(now,{availability:2}),snapshot(now,{priceUsd:-1})]) {
    assert.throws(()=>changes(before,bad,undefined,now));
  }
});
