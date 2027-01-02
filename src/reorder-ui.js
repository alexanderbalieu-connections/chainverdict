import {review,examples,joinQuotes,requests} from './reorder.mjs';
import {planFor} from './reorder-proof.mjs';

const el=id=>document.getElementById(id);
let revision=0,active,plan;
function clear(){
  revision++;
  active=plan=null;
  el('status').textContent='';
  el('lines').replaceChildren();
  el('output').hidden=el('prepared').hidden=true;
  el('proof').open=false;
  el('preview').textContent='';
}
function download(name,data){
  const a=document.createElement('a');
  a.download=name;
  a.href=URL.createObjectURL(new Blob([data],{type:name.endsWith('.csv')?'text/csv':'application/json'}));
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
async function read(id){
  const f=el(id).files[0];
  if(!f||f.size>720000)throw Error('Choose the required CSV files under 720 KB each.');
  const bytes=await f.arrayBuffer();
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
function show(report,sample){
  const {rows,negotiate,held,gapByCurrency}=report;
  const gaps=Object.entries(gapByCurrency).map(([k,v])=>k+' '+v).join(' · ');
  el('badge').textContent=(sample?'Sample order':'Your order')+' · '+report.margin+'% target';
  el('gap').textContent=gaps?'Negotiation target · '+gaps:held?'Check held lines before ordering':'All lines fit your target';
  el('counts').textContent=negotiate+' to renegotiate · '+held+' on hold · '+(rows.length-held-negotiate)+' within target';
  const labels=['SKU','Packs','Quote','Max per pack','Order gap','Next step'];
  for(const r of rows){
    const tr=el('lines').insertRow(),amount=v=>v?r.currency+' '+v:'—';
    tr.className=r.action;
    const values=[r.sku,r.packs??'—',amount(r.quoted),amount(r.maxQuote),amount(r.gap),(r.action==='hold'?'Hold line '+r.line+'. ':'')+r.reason];
    values.forEach((v,i)=>{const td=tr.insertCell();td.textContent=v;td.dataset.label=labels[i];});
  }
  el('ask').hidden=el('requestNote').hidden=!negotiate;
  el('ready').hidden=sample||held>0;
  el('block').textContent=sample?'Choose your own files for a signing request.':held?'Resolve held lines and run the review again first.':'';
  el('status').textContent=(sample?'Sample · ':'')+rows.length+' lines checked · '+negotiate+' to renegotiate · '+held+' on hold';
  el('output').hidden=false;
}
async function run(sample){
  clear();
  const id=revision;
  try{
    if(sample)el('order').value=el('market').value='';
    const two=el('format').value==='two';
    const text=sample?examples().combined:two?joinQuotes(...await Promise.all([read('order'),read('market')])):await read('order');
    if(id!==revision)return;
    const report=review(text,el('margin').valueAsNumber);
    active={text,report,sample};show(report,sample);
  }catch(e){if(id===revision)el('status').textContent=e.message;}
}
for(const [id,key] of [['quotes','order'],['prices','market'],['combined','combined']]){
  el(id).onclick=()=>download('sample-'+key+'.csv',examples()[key]);
}
el('sample').onclick=()=>run(true);
el('run').onclick=()=>run(false);
el('format').onchange=()=>{
  clear();
  el('order').value=el('market').value='';
  const single=el('format').value==='one';
  el('second').hidden=single;
  el('label').textContent=single?'Combined order':'Supplier quote';
};
el('clear').onclick=()=>{el('margin').value='25';el('format').value='two';el('format').onchange();};
for(const id of ['order','market','margin'])el(id).oninput=clear;
el('save').onclick=()=>active&&download('order-report.json',JSON.stringify({sample:active.sample,...active.report},null,2));
el('ask').onclick=()=>active&&download((active.sample?'sample-':'')+'requested-prices.csv',requests(active.report));
el('prepare').onclick=async()=>{
  if(!active||active.sample||active.report.held||plan)return;
  const id=revision;
  try{
    const p=await planFor(active.text,active.report.margin);
    if(id!==revision||plan)return;
    plan=p;el('preview').textContent=JSON.stringify(plan.request,null,2);el('prepared').hidden=false;
  }catch(e){if(id===revision)el('block').textContent=e.message;}
};
el('plan').onclick=()=>plan&&download('private-plan.json',JSON.stringify(plan));
el('sendFile').onclick=()=>plan&&download('request.json',JSON.stringify(plan.request));
