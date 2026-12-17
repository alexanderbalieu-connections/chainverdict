import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyHs } from '../src/hs.js';

test('HS classify: ranks the obvious heading first', () => {
  assert.equal(classifyHs('running shoes')?.candidates[0]?.hsHeading, '6404');
  assert.equal(classifyHs('laptop computer')?.candidates[0]?.hsHeading, '8471');
  assert.equal(classifyHs('smartphone')?.candidates[0]?.hsHeading, '8517');
  assert.equal(classifyHs('wooden office desk')?.candidates[0]?.hsHeading, '9403');
  assert.equal(classifyHs('bottle of red wine')?.candidates[0]?.hsHeading, '2204');
});

test('HS classify: always carries the broker disclaimer + GRI note', () => {
  const r = classifyHs('coffee beans');
  assert.match(r.disclaimer, /licensed customs broker/);
  assert.match(r.griNote, /General Rules of Interpretation/);
  assert.equal(r.candidates[0].hsHeading, '0901');
});

test('HS classify: unknown goods -> none, honest coverage note', () => {
  const r = classifyHs('enriched uranium hexafluoride');
  assert.equal(r.confidence, 'none');
  assert.match(r.coverage, /does not cover/);
});

test('substrings, accessory descriptions and filler words cannot create a paid match', () => {
  for (const q of ['wholesale steel valves', 'portable charger', 'steam turbine', 'tablet', 'laptop sleeve', 'case for smartphone', 'of and for', 'coffee grinder']) {
    assert.equal(classifyHs(q).confidence, 'none', q);
  }
  assert.deepEqual(classifyHs('wooden coffee tables').candidates.map(r=>r.hsHeading), ['9403']);
  const shirt = classifyHs('short sleeve knitted cotton T-shirts').candidates[0];
  assert.equal(shirt.hsHeading,'6109');
  assert.equal(shirt.matchedPhrase,'t shirts');
  assert.equal(shirt.headingSummary,shirt.officialHeadingText);
  assert.equal(classifyHs('laptop and headphones',1).confidence,'low');
  assert.match(classifyHs('running shoes').review,/upper and outer sole/);
});
