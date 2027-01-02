// Runs offline in a browser or Node 24. No network, wallet or file writes.
export const endpoint = 'https://chainverdict.xyz/v1/batch/validate';
export const productionKey = 'MCowBQYDK2VwAyEAoB3/nQ+ZOGE/c5QaBfSyvZf6OHTFk95VWfi2YAPik58=';
const encoder = new TextEncoder();
export const canonical = v => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']' :
  v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k)+':'+canonical(v[k])).join(',') + '}' : JSON.stringify(v);
const hex = data => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2,'0')).join('');
export const digest = async data => hex(await crypto.subtle.digest('SHA-256',encoder.encode(canonical(data))));
const isHex = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
function requireRule(ok,msg) { if (!ok) throw Error(msg); }
const columns = ['sku','gtin','currency','cost','retail','stock'];
const code = v => typeof v === 'string' && /^(?:[0-9]{8}|[0-9]{12,14})$/.test(v);
const unique = (array) => new Set(array).size === array.length;
const exact = (obj,keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k=>Object.hasOwn(obj,k));

// Single-line quoted fields, doubled quotes, LF/CRLF and UTF-8 BOM.
// Intentionally reject alternate delimiters, ambiguous amounts and extra fields.
function fields(line,number) {
  const row = [];
  let i = 0;
  while (i <= line.length) {
    let v = '';
    if (line[i] === '"') {
      i++;
      while (i < line.length) {
        if (line[i] === '"') {
          if (line[i+1] !== '"') break;
          i++;
        }
        v += line[i++];
      }
      requireRule(line[i++] === '"' && (i === line.length || line[i] === ','),'Invalid quotes on line '+number);
    } else {
      while (i < line.length && line[i] !== ',') v += line[i++];
      requireRule(!v.includes('"'),'Unexpected quote on line '+number);
    }
    row.push(v);
    if (i===line.length) break;
    i++;
  }
  return row;
}
function cents(value,line) {
  requireRule(/^(0|[1-9]\d{0,7})(\.\d{1,2})?$/.test(value),'Use a nonnegative amount with up to two decimals on line '+line);
  const [whole,fraction='']=value.split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
}
export function parseCSV(text) {
  requireRule(typeof text==='string' && text.length <= 180000,'Use a CSV of up to 180,000 characters.');
  const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n');
  requireRule(lines.length>=2 && lines.length<=501,'Each file needs a header and 1–500 rows.');
  const header=fields(lines.shift(),1);
  requireRule(header.length===6 && columns.every(c=>header.includes(c)),'Expected six columns: '+columns.join(','));
  const seen=new Set();
  return lines.map((s,i)=>{
    const line=i+2, row=fields(s,line);
    requireRule(row.length===6,'Expected six fields on line '+line);
    const [sku,gtin,currency,cost,retail,stock]=columns.map(k=>row[header.indexOf(k)]);
    requireRule(sku && sku.length<=80 && sku.trim()===sku && !/[\x00-\x1f\x7f\uFFFD]/.test(sku),'Invalid SKU on line '+line);
    requireRule(!seen.has(sku),'Duplicate SKU on line '+line+'. Resolve before comparing.');
    seen.add(sku);
    requireRule(code(gtin),'Line '+line+' needs a GTIN of 8, 12, 13 or 14 digits. Preserve zeros.');
    requireRule(/^[A-Z]{3}$/.test(currency),'Use a three-letter currency on line '+line);
    requireRule(/^(0|[1-9]\d{0,8})$/.test(stock),'Invalid stock on line '+line);
    const price=cents(retail,line);
    requireRule(price>0,'Retail must be positive on line '+line);
    return {sku,gtin,currency,cost:cents(cost,line),retail:price,stock:Number(stock)};
  });
}

// Server-visible fields. Opaque row links in place of product names or SKUs.
export function validReview(body) {
  if (!exact(body,['items','supplierReview']) || !Array.isArray(body.items) ||
      !body.items.length || body.items.length>500 || !body.items.every(r=>exact(r,['type','value']) &&
        r.type==='supplier_gtin_v1' && code(r.value))) return false;
  const r=body.supplierReview;
  return !!(exact(r,['version','previous','links','commitment']) && r.version===1 &&
    isHex(r.commitment) && Array.isArray(r.previous) && r.previous.length>0 &&
    r.previous.length<=500 && r.previous.every(code) && Array.isArray(r.links) &&
    r.links.length===body.items.length && r.links.every(x=>x===null ||
      (Number.isSafeInteger(x) && x>=0 && x<r.previous.length)) && unique(r.links.filter(i=>i!==null)));
}

function validDigit(s) {
  const sum=[...s].reverse().reduce((n,x,i)=>n+Number(x)*(i%2 ? 3 : 1),0);
  return sum%10===0 && !/^0+$/.test(s);
}
const key = s=>s.padStart(14,'0');
function counts(list) {
  const map=new Map();
  for (const s of list) map.set(key(s),(map.get(key(s))||0)+1);
  return map;
}
export function transitions(body) {
  requireRule(validReview(body),'Invalid supplier review.');
  const {previous,links,commitment}=body.supplierReview;
  const old=counts(previous), current=counts(body.items.map(i=>i.value));
  const retained=new Set(links);
  const removed=previous.flatMap((_,i)=>retained.has(i)?[]:[i]);
  const invalidPrevious=previous.flatMap((v,i)=>validDigit(v)?[]:[i]);
  const rows=body.items.map(({value},index)=>{
    const from=links[index], id=key(value), reasons=[];
    if (!validDigit(value)) reasons.push('invalid_code');
    if (current.get(id)>1) reasons.push('duplicate_code');
    if (from===null) reasons.push('new_sku');
    else {
      const was=previous[from];
      if (!validDigit(was)) reasons.push('invalid_previous');
      if (old.get(key(was))>1) reasons.push('duplicate_previous');
      if (key(was)!==id) reasons.push('changed_code');
    }
    if (old.has(id) && (from===null || key(previous[from])!==id || old.get(id)>1)) reasons.push('code_on_other_sku');
    return {index,from,reasons};
  });
  return {schema:'chainverdict.supplier-review.v1',endpoint,version:1,commitment,rows,removed,invalidPrevious};
}

export async function compare(before,after,floor=20,salt=hex(crypto.getRandomValues(new Uint8Array(32)))) {
  requireRule(Number.isInteger(floor) && floor>=0 && floor<=100 && isHex(salt),'Use a whole margin threshold from 0 to 100 and a valid nonce.');
  const base=parseCSV(before), next=parseCSV(after);
  const index=new Map(base.map((v,i)=>[v.sku,i]));
  const commitment=await digest(['cv-supplier-v1',endpoint,salt,['previous',before],['incoming',after],['minimumMargin',floor]]);
  const request={items:next.map(r=>({type:'supplier_gtin_v1',value:r.gtin})),
    supplierReview:{version:1,previous:base.map(r=>r.gtin),links:next.map(r=>index.get(r.sku)??null),commitment}};
  const checks=transitions(request);
  const report=checks.rows.map(({index,from,reasons})=>{
    const row=next[index], old=base[from], flags=[...reasons];
    if (old && old.currency!==row.currency) flags.push('currency_changed');
    if (old && old.currency===row.currency) {
      if (row.cost>old.cost) flags.push('cost_up');
      if (BigInt(row.cost)*BigInt(old.retail)>BigInt(old.cost)*BigInt(row.retail)) flags.push('margin_down');
      if (row.retail<old.retail) flags.push('retail_down');
    }
    if (old?.stock>0 && !row.stock) flags.push('out_of_stock');
    if ((row.retail-row.cost)*100<floor*row.retail) flags.push('below_margin');
    return {sku:row.sku,line:index+2,previousLine:from===null?null:from+2,
      marginPercent:Math.floor(10000*(row.retail-row.cost)/row.retail)/100,flags};
  });
  const removed=checks.removed.map(i=>({sku:base[i].sku,previousLine:i+2}));
  const held=report.filter(r=>r.flags.length).length;
  return {schema:'chainverdict.supplier.v1',decision:held||removed.length?'review':'no_flags',
    floor,held,removed,report,request,salt};
}

// Feed this the decoded PAYMENT-REQUIRED value, exact outgoing body and the
// recipient pinned by the operator, never a recipient learned from the quote.
export async function inspectQuote(before,after,plan,body,offer,approvedRecipient) {
  requireRule(isHex(plan?.salt) && Number.isInteger(plan.floor),'Missing local evidence.');
  const result=await compare(before,after,plan.floor,plan.salt);
  requireRule(canonical(plan)===canonical(result) && canonical(body)===canonical(result.request),'File, policy or request changed.');
  return inspectBatchOffer(body,offer,approvedRecipient);
}
export async function inspectBatchOffer(body,offer,approvedRecipient) {
  requireRule(/^0x[0-9a-f]{40}$/i.test(approvedRecipient) && !/^0x0{40}$/i.test(approvedRecipient),'Pin a recipient independently.');
  requireRule(offer?.x402Version===2 && offer.resource?.url===endpoint && Array.isArray(offer.accepts) &&
    offer.accepts.length===1,'Unexpected resource or ambiguous offer.');
  const terms=offer.accepts[0];
  requireRule(terms?.scheme==='exact' && terms.network==='eip155:8453' &&
    terms.asset?.toLowerCase()==='0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' &&
    terms.payTo?.toLowerCase()===approvedRecipient.toLowerCase() && terms.amount==='100000' &&
    Number.isSafeInteger(terms.maxTimeoutSeconds) && terms.maxTimeoutSeconds>0 && terms.maxTimeoutSeconds<=300 &&
    terms.extra?.name==='USD Coin' && terms.extra?.version==='2','Unexpected payment terms.');
  return {decision:'manual_approval_required',requestHash:await digest(body),amountAtomic:terms.amount};
}

// Verify an independent signed answer against the exact saved pair and policy.
// The signature covers GTIN observations and an opaque commitment, never local economics.
export async function verifyReview(before,after,saved,receipt,now=Date.now()) {
  requireRule(isHex(saved?.salt) && Number.isInteger(saved?.floor),'Invalid plan.');
  const plan=await compare(before,after,saved.floor,saved.salt);
  requireRule(canonical(saved)===canonical(plan),'Plan or inputs changed.');
  const {body,signedAt}=await verifyBatchSignature(receipt,now);
  const expected={...transitions(plan.request),requestHash:await digest(plan.request)};
  requireRule(canonical(body.supplierReview)===canonical(expected),'Different file pair, policy or result.');
  return {verified:true,scope:'identifier comparison only',signedAt};
}
export async function verifyBatchSignature(receipt,now=Date.now()) {
  const {body,signature,signedAt}=receipt;
  requireRule(typeof signature==='string' && typeof body==='object' && body!==null,'Invalid evidence.');
  const stamp=Date.parse(signedAt);
  requireRule(typeof signedAt==='string' && Number.isFinite(stamp) && new Date(stamp).toISOString()===signedAt &&
    stamp<=now+60000 && stamp>=now-86400000,'Missing, expired or future evidence.');
  const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const pub=await crypto.subtle.importKey('spki',bytes(productionKey),'Ed25519',false,['verify']);
  requireRule(await crypto.subtle.verify('Ed25519',pub,bytes(signature),encoder.encode(canonical(body)+'|'+signedAt)),'Invalid signature.');
  return {body,signedAt};
}

if (typeof process!=='undefined' && process.versions?.node && import.meta.main) {
  const fs=await import('node:fs');
  const read=(file,limit=800000)=>{
    requireRule(fs.statSync(file).isFile() && fs.statSync(file).size<=limit,'Expected a bounded file.');
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(file));
  };
  try {
    const [cmd,a,b,param,receipt,...extra]=process.argv.slice(2);
    requireRule(a && b && !extra.length && ((cmd==='compare' && !receipt) || (cmd==='verify' && param && receipt)),
      'Use compare old.csv new.csv [marginPercent] or verify old.csv new.csv saved-plan.json receipt.json');
    const saved=cmd==='verify'?JSON.parse(read(param,2000000)):null;
    if (cmd==='verify') requireRule(isHex(saved?.salt) && Number.isInteger(saved?.floor),'Invalid plan.');
    const before=read(a),after=read(b);
    const plan=saved??await compare(before,after,Number(param??20));
    if (saved) {
      plan.evidence=await verifyReview(before,after,saved,JSON.parse(read(receipt,2000000)));
    }
    console.log(JSON.stringify(plan));
    if (plan.decision==='review') process.exitCode=2;
  } catch(e) { console.error('Review unavailable:',e.message);process.exitCode=1; }
}
