import {compare} from './supplier.mjs';
const el=id=>document.getElementById(id);
const header='sku,gtin,currency,cost,retail,stock\n';
const oldFile=header+'MUG,4006381333931,EUR,6,10,8\nTEA,036000291452,EUR,3,8,24\nBAG,96385074,EUR,2,6,11\n';
const newFile=header+'MUG,04006381333931,EUR,8.50,10,8\nTEA,036000291452,EUR,3,8,24\nBOX,96385074,EUR,4,8,10\n';
const labels={currency_changed:'Currency changed',cost_up:'Cost rose',retail_down:'Selling price fell',
  out_of_stock:'Now out of stock',below_margin:'Below margin floor',margin_down:'Margin fell',
  invalid_code:'Invalid check digit or zero code',duplicate_code:'Duplicate barcode',new_sku:'New SKU',
  invalid_previous:'Invalid previous code',duplicate_previous:'Previous barcode duplicated',
  changed_code:'Barcode changed',code_on_other_sku:'Barcode previously on another SKU'};
let plan, revision=0;
function clear() {
  revision++;
  plan=null;
  el('status').textContent='';
  el('result').hidden=true;
  el('rows').replaceChildren();
  el('preview').textContent='';
}
function download(name,text) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([text],{type:name.endsWith('.csv')?'text/csv':'application/json'}));
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}
function row(values,flag) {
  const tr=el('rows').insertRow();
  if(flag) tr.className='flag';
  for (const value of values) tr.insertCell().textContent=value;
}
async function read(id) {
  const file=el(id).files[0];
  if (!file || file.size>800000) throw Error('Select two CSVs under 800 KB each.');
  const bytes=await file.arrayBuffer();
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
}
async function run(demo) {
  clear();
  const id=revision;
  try {
    if(demo) el('before').value=el('after').value='';
    const floor=el('floor').valueAsNumber;
    const [before,after]=demo?[oldFile,newFile]:await Promise.all([read('before'),read('after')]);
    const result=await compare(before,after,floor);
    if(id!==revision)return;
    plan=result;
    el('status').textContent=(demo?'Sample · ':'')+plan.report.length+' incoming rows · '+plan.held+' flagged · '+plan.removed.length+' missing';
    el('caption').textContent=demo?'Example comparison':'Local comparison';
    for (const r of plan.report) row([r.sku,r.line,r.marginPercent+'%',r.flags.map(f=>labels[f]).join(' · ')||'No flags'],r.flags.length);
    for (const r of plan.removed) row([r.sku,'Old '+r.previousLine,'—','Missing from incoming file'],true);
    el('preview').textContent=JSON.stringify(plan.request,null,2);
    el('result').hidden=false;
  } catch(e) { if(id===revision)el('status').textContent=e.message; }
}
el('example').textContent=oldFile;
el('oldExample').onclick=()=>download('previous.csv',oldFile);
el('newExample').onclick=()=>download('incoming.csv',newFile);
el('demo').onclick=()=>run(true);
el('run').onclick=()=>run(false);
el('reset').onclick=()=>{clear();el('before').value=el('after').value='';el('floor').value='20';};
for(const id of ['before','after','floor']) el(id).oninput=clear;
el('request').onclick=()=>plan&&download('request.json',JSON.stringify(plan.request));
el('save').onclick=()=>plan&&download('plan.json',JSON.stringify(plan));
