import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PRICE_ROUTE} from '../src/mcp-http.js';

process.env.CV_NO_LISTEN='1';
process.env.X402_ENABLED='false';
const {app}=await import('../src/index.js');
const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url)));
async function setup(t) {
  const s=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>s.once('listening',resolve));
  t.after(()=>s.close());
  return 'http://127.0.0.1:'+s.address().port;
}
test('agent discovery is consistent between website, GitHub and both skill indexes',async t=>{
  const base=await setup(t);
  const a=await fetch(base+'/.well-known/api-catalog');
  assert.match(a.headers.get('content-type'),/^application\/linkset\+json/);
  const d=await a.json();
  assert.equal(d.linkset.length,3);
  assert.match((await fetch(base)).headers.get('link'),/api-catalog/);
  const get=async path=>(await fetch(base+path)).json();
  const index=await get('/.well-known/agent-skills/index.json');
  const doc=index.skills[0];
  const md=readFileSync(new URL('../skills/chainverdict/SKILL.md',import.meta.url),'utf8');
  assert.equal(doc.digest,'sha256:'+createHash('sha256').update(md).digest('hex'));
  assert.ok(md.includes('description: '+doc.description+'\n'));
  assert.equal(doc.name,'chainverdict');
  assert.equal((await get('/.well-known/skills/index.json')).skills[0].name,doc.name);
  for(const path of ['/SKILL.md',new URL(doc.url).pathname,'/.well-known/skills/chainverdict/SKILL.md']){
    const r=await fetch(base+path);
    assert.equal(r.headers.get('access-control-allow-origin'),'*');
    assert.equal(await r.text(),md);
  }
});
test('MCP can find direct offers without billing, including the HTTP-only GS1 POST and bulk import',async t=>{
  const base=await setup(t);
  const rpc=async (method,params)=>{
    const r=await fetch(base+'/mcp',{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    assert.equal(r.status,200);
    const b=await r.text();
    return JSON.parse(b.startsWith('event:')?b.split('data: ')[1].split('\n')[0]:b).result;
  };
  const call=async(name,args={})=>JSON.parse((await rpc('tools/call',{name,arguments:args})).content[0].text);
  const info=await call('payment_info');
  const {tools}=await rpc('tools/list',{});
  assert.equal((await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'unit',version:'1'}})).serverInfo.version,pkg.version);
  assert.equal(tools.length,21);
  for(const name of Object.keys(PRICE_ROUTE)){
    assert.equal(info.prices[name],'$0.005');
    assert.match(tools.find(t=>t.name===name).description,/\$0\.005 per call/);
  }
  assert.deepEqual(info.freeTools.sort(),['find_service','payment_info']);
  const find=async query=>(await call('find_service',{query})).matches;
  const [gs1]=await find('GS1 decode POST');
  assert.equal(gs1.method,'POST');
  assert.ok(gs1.exampleBody.data);
  assert.equal(gs1.mcpAlternative,undefined);
  assert.equal((await find('HS code'))[0].service,'TradeRails');
  assert.equal((await find('API uptime'))[0].service,'Pulse');
  assert.equal((await find('bulk GTIN'))[0].mcpAlternative,undefined);
  const [gas]=await find('gas price');
  assert.equal(gas.priceUSDC,'0.002');
  assert.deepEqual(gas.mcpAlternative,{name:'data_gas',priceUSDC:'0.005'});
  assert.equal((await find('sanctions screening')).length,0);
});
