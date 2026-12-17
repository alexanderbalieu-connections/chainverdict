import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildHistory, checkedRows, historyCache, recordRoot } from '../src/comparison-history.js';
import { compare } from '../src/compare.js';

const day = '2026-12-16';
const left = 'https://a.example/search', right = 'https://b.example/search';
const row = {d:day, url:left, p:10, a:10, x:8, v:7, l:20};
function fixtures(samples) {
  const records = samples.map(r => JSON.stringify(r));
  const root = recordRoot(records);
  return [
    {day, records, schema:'x402pulse.dataset.v1', endpoints:records.length, rootMatchesAnchor:true,
      anchoredRoot:root, merkleRoot:root},
    {day, status:'verified', chainMatches:true, duplicate:false, anchoredRoot:root},
  ];
}

test('recompute exact day bytes and promote an unpaired leaf', () => {
  const hash = s => createHash('sha256').update(s).digest();
  const pair = hash(Buffer.concat([hash('a'),hash('b')]));
  assert.equal(recordRoot(['a','b','c']),hash(Buffer.concat([pair,hash('c')])).toString('hex'));
  const [data,anchor] = fixtures([row, {...row, url:right, self:1}]);
  assert.equal(checkedRows(day,data,anchor)[1].self,true);
  for (const change of [{chainMatches:false},{duplicate:true},{status:'mismatched'}]) {
    assert.throws(() => checkedRows(day,data,{...anchor,...change}));
  }
  assert.throws(() => checkedRows(day,{...data,endpoints:11},anchor));
  data.records[0] += ' ';
  assert.throws(() => checkedRows(day,data,anchor));
});

test('reject inconsistent counts, days and duplicate URLs, omit queries and credentials', () => {
  for (const samples of [[row,row],[{...row,d:'2026-12-15'}],[{...row,v:9}],[{...row,p:-1}]]) {
    assert.throws(() => checkedRows(day,...fixtures(samples)));
  }
  for (const url of [left+'?q=hidden','https://user@example.com/','https://example.com/:id','http://example.com']) {
    assert.deepEqual(checkedRows(day,...fixtures([{...row,url}])),[]);
  }
});

test('fixed recent window skips unavailable days, refuses a wholly unverifiable window',async () => {
  const [data,anchor] = fixtures([row]);
  const paths = [];
  const read = async path => {
    paths.push(path);
    return path === 'archive/integrity' ? {rows:[anchor]} : data;
  };
  const time = Date.parse('2026-12-17T10:00Z');
  const result = await buildHistory(time,read);
  assert.deepEqual(paths,['archive/integrity','datasets/day/2026-12-16']);
  assert.equal(result.skipped.length,5);
  assert.equal(result.days.length,1);
  await assert.rejects(buildHistory(time,async () => ({rows:[]})));
});

test('matching days only, no silent treatment of missing probes as failures', () => {
  const days = [
    {day:'2026-12-15',rows:[{...row,p:100}]},
    {day,rows:[row,{...row,url:right,v:0}]},
  ];
  const pair = compare({days},left,right);
  assert.equal(pair.commonDays,1);
  assert.deepEqual(pair.a,{probes:10,offers:7});
  assert.equal(pair.b.offers,0);
  assert.equal(pair.limited,true);
  assert.equal(pair.rows[0].b,null);
  assert.equal(compare({days},left,left),null);
  assert.equal(compare({days},left,'https://other.example/').commonDays,0);
});

test('cache coalesces concurrent readers, backs off failures and rolls over at UTC midnight',async () => {
  let calls = 0, now = Date.parse('2026-12-16T23:58:00Z');
  const read = historyCache(async () => {
    if (++calls === 1) throw Error('unavailable');
    return {skipped:[]};
  }, () => now);
  await assert.rejects(read());
  await assert.rejects(read());
  assert.equal(calls,1);
  now += 60_001;
  await Promise.all([read(),read(),read()]);
  assert.equal(calls,2);
  now += 60_000;
  await read();
  assert.equal(calls,3);
});
