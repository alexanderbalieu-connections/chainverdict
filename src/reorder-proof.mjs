// Optional, explicit signed review. This module never sends requests or uses a wallet.
import {review,normalize,headings,utcDay} from './reorder.mjs';
import {endpoint,digest,canonical,inspectBatchOffer,verifyBatchSignature} from './supplier.mjs';

const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function ensure(ok){if(!ok)throw Error('Recheck the file, date, terms and held rows before requesting a signed report.');}
export const fields=headings.split(',').slice(2);
export function calculate(body,day=utcDay()){
  ensure(exact(body,['items','reorderReview'])&&Array.isArray(body.items)&&body.items.length>=1&&body.items.length<=500);
  const meta=body.reorderReview;
  ensure(exact(meta,['version','day','margin','commitment','terms'])&&meta.version===1&&meta.day===day&&
    hash(meta.commitment)&&Array.isArray(meta.terms)&&meta.terms.length===body.items.length);
  const lines=body.items.map((row,i)=>{
    const t=meta.terms[i];
    ensure(exact(row,['type','value'])&&row.type==='reorder_gtin_v1'&&exact(t,fields));
    const values=[row.value,...fields.map(k=>t[k])];
    ensure(values.every(v=>typeof v==='string'&&v.length<=14&&/^[A-Z0-9.\-]+$/.test(v)));
    return [i+1,...values].join(',');
  });
  const result=review([headings,...lines].join('\n'),meta.margin,day);
  ensure(!result.held);
  return {...result,rows:result.rows.map(({sku,...row})=>row),commitment:meta.commitment,
    schema:'chainverdict.reorder.v1',endpoint};
}
export async function planFor(text,margin,salt,day=utcDay()){
  if(salt===undefined)salt=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
  ensure(hash(salt));
  const order=normalize(text);
  ensure(!review(order,margin,day).held);
  const rows=order.split('\n').slice(1).map(s=>s.split(','));
  const commitment=await digest(['cv-reorder-v1',endpoint,order,margin,day,salt]);
  const items=rows.map(r=>({type:'reorder_gtin_v1',value:r[1]}));
  const terms=rows.map(r=>Object.fromEntries(fields.map((k,i)=>[k,r[i+2]])));
  const request={items,reorderReview:{version:1,day,margin,commitment,terms}};
  calculate(request,day);
  return {request,margin,day,salt};
}
export async function inspectOrder(text,plan,body,offer,pinnedRecipient){
  ensure(plan.day===utcDay()&&hash(plan.salt));
  const fresh=await planFor(text,plan.margin,plan.salt);
  ensure(canonical(plan)===canonical(fresh)&&canonical(body)===canonical(fresh.request));
  return inspectBatchOffer(body,offer,pinnedRecipient);
}
export async function verifyOrder(text,plan,receipt,now=Date.now()){
  const {body,signedAt}=await verifyBatchSignature(receipt,now);
  ensure(hash(plan.salt)&&typeof plan.day==='string'&&signedAt.slice(0,10)===plan.day);
  const fresh=await planFor(text,plan.margin,plan.salt,plan.day);
  ensure(canonical(plan)===canonical(fresh));
  const expected={...calculate(fresh.request,plan.day),requestHash:await digest(fresh.request)};
  ensure(canonical(body.reorderReview)===canonical(expected));
  return {verified:true,scope:'Arithmetic on supplied terms only',signedAt,report:expected};
}
