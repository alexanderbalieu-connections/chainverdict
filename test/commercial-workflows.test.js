import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { shortlist } from '../src/shortlist.js';

const path = 'https://api.mrscraper.com/v1/cdp/web-search';
const data = (v=90) => ({today:'2027-01-01', skipped:[], days:[31,30,29,28].map(n=>({
  day:'2026-12-'+n,rows:[{url:path,p:100,v:n===31?v:100,l:101,self:false}]
}))});
const item = d => shortlist(d).groups[0].providers[0];
test('daily report compares only completed days, distinguishes missing and low coverage, exact threshold',()=>{
  assert.equal(item(data()).signal,'offer_rate_fell');
  assert.equal(item(data(91)).signal,'no_drop_flag');
  assert.equal(item(data(0)).verdictQuote,null);
  assert.equal(new URL(item(data()).verdictQuote).searchParams.get('url'),path);
  assert.equal(item(data()).baseline.days,3);
  assert.equal(shortlist(data()).groups[1].providers[0].latest,null);
  for (const change of [d=>d.days.pop(), d=>d.days[1].rows[0].self=true,
    d=>d.days[0].rows[0].p=15,d=>d.skipped.push('2026-12-29'),d=>d.days[0].day=d.today,
    d=>d.days[1].rows.push(d.days[1].rows[0]),d=>d.days[0].rows[0].p=0]) {
    const d=data();change(d);assert.equal(item(d).signal,'insufficient_history');
  }
  const bad=data(0);
  bad.days.forEach(d=>d.rows[0].v=0);
  assert.equal(item(bad).signal,'no_readable_offers');
});
test('vessel importer prepares text, checks volume and shows the cheaper option without submitting',()=>{
  const elements={codes:{dataset:{type:'imo'},value:'',addEventListener(){}},save:{addEventListener(){}},price:{}};
  const prepare=runInNewContext(readFileSync(new URL('../src/barcodes.js',import.meta.url),'utf8')+'\nprepare',{
    document:{getElementById:key=>elements[key]}
  });
  for (const [n,re] of [[1,/cost less/],[25,/same/],[26,/0.004 USDC/],[500,/1.900 USDC/]]) {
    elements.codes.value='IMO 9074729\n'.repeat(n);
    const input=prepare();
    assert.equal(input.items.length,n);
    assert.equal(input.items[0].type,'imo');
    assert.match(elements.price.textContent,re);
  }
  for(const s of ['90747290','IMO','0000000\n\n9074729','1e34567','9074729\n'.repeat(501)]){
    elements.codes.value=s;
    assert.equal(prepare(),undefined);
    assert.equal(elements.save.disabled,true);
  }
});
