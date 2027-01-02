// Inputs are supplied by the buyer. This tool performs no lookups or purchases.
const check = (v,m) => {if (!v) throw Error(m)};
export const headings='sku,gtin,pack,packs,quoted,freight,market_gtin,market_pack,retail,fees,currency,market_currency,observed';
const money = n => (n<0n?'-':'')+(n<0n?-n:n)/100n+'.'+String((n<0n?-n:n)%100n).padStart(2,'0');
function cents(s) {
  check(/^(0|[1-9]\d{0,7})(\.\d{1,2})?$/.test(s),'Use nonnegative amounts with at most two decimals');
  const [whole,fraction='']=s.split('.');
  return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
}
function qty(s){
  check(/^[1-9]\d{0,5}$/.test(s),'Use positive whole pack counts up to 999999');
  return BigInt(s);
}
function gtin(s){
  check(/^(?:\d{8}|\d{12}|\d{13}|0\d{13})$/.test(s)&&!/^0+$/.test(s)&&
    [...s].reverse().reduce((n,c,i)=>n+Number(c)*(i%2?3:1),0)%10===0,'Check the retail barcode and its check digit');
  return s.padStart(14,'0');
}
// Apply only to checksum-valid, normalized retail codes, never raw CSV cells.
function restricted(code){
  const digits=code.slice(1);
  // Zero-padded GTIN-8 has different restricted ranges from UPC-A and GTIN-13.
  return digits.startsWith('00000') ? /^[02]/.test(digits.slice(5)) : /^(02|04|2)/.test(digits);
}
function date(s){
  check(/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s,'Use a real YYYY-MM-DD date');
  return Date.parse(s);
}
function observedDay(value,asOf){
  if(value.length===10)return date(value);
  // A local calendar date without a zone cannot be safely converted to UTC.
  const parts=/^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.exec(value);
  check(parts && !value.endsWith('-00:00'),'Use a UTC date or an ISO timestamp with a known offset');
  date(parts[1]);
  const instant=Date.parse(value);
  check(Number.isFinite(instant),'Invalid observation time');
  check(instant<=asOf,'Observation time is in the future. Check the time zone');
  return date(new Date(instant).toISOString().slice(0,10));
}
export const quoteHeader='sku,gtin,pack,packs,quoted,freight,currency';
export const marketHeader='market_gtin,market_pack,retail,fees,market_currency,observed';
export const utcDay=()=>new Date().toISOString().slice(0,10);

function records(text,header){
  check(typeof text==='string' && text.length<=180000,'Use a file of up to 180,000 characters.');
  const [head,...lines]=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n$/,'').split('\n');
  const cols=header.split(',');
  // Accept ordinary Excel-style double quotes without allowing embedded newlines or delimiters.
  const unquote=s=>s.startsWith('"')&&s.endsWith('"')&&s.length>1?s.slice(1,-1):s;
  check(!head.includes(';'),'Use a comma-separated CSV. Semicolon headers are unsupported');
  const keys=head.split(',').map(unquote);
  check(keys.length===cols.length && cols.every(k=>keys.includes(k)),
    'Expected the following columns — '+header);
  check(lines.length>0&&lines.length<=500,'Use 1–500 rows per file.');
  return lines.map((row,i)=>{
    const values=row.split(',').map(unquote);
    check(values.length===cols.length && !values.some(v=>/["\r\n]/.test(v)),'Check the columns on line '+(i+2)+'.');
    return cols.map(k=>values[keys.indexOf(k)]);
  });
}
export function normalize(text){
  return [headings,...records(text,headings).map(row=>row.join(','))].join('\n');
}

// Preserve every order line. An ambiguous join always puts the affected line on hold.
export function joinQuotes(order,market){
  const lookup=new Map();
  for(const [i,row] of records(market,marketHeader).entries()){
    let id;
    try{id=gtin(row[0]);}catch{throw Error('Reference line '+(i+2)+' — check barcode digits and leading zeros');}
    lookup.set(id,lookup.has(id)?null:row);
  }
  const lines=records(order,quoteHeader).map(([sku,g,p,n,q,ship,cc])=>{
    let match;
    try{match=lookup.get(gtin(g));}catch{/* review flags invalid input */}
    const [mg,mp,price,fees,mc,day]=match??[match===null?'duplicate':'','','','','',''];
    return [sku,g,p,n,q,ship,mg,mp,price,fees,cc,mc,day].join(',');
  });
  return [headings,...lines].join('\n');
}
export function requests(report){
  // Export only the fields needed to ask for a revised quote.
  const rows=report.rows.filter(r=>r.action==='negotiate');
  check(rows.length,'No revised prices to request.');
  return ['sku,packs,currency,quoted_per_pack,requested_per_pack',
    ...rows.map(r=>[r.sku,r.packs,r.currency,r.quoted,r.maxQuote].join(','))].join('\r\n')+'\r\n';
}
export function examples(today=utcDay()){
  const order=[quoteHeader,'MUG,4006381333931,1,100,8.50,0.50,EUR',
    'TEA,036000291452,6,40,9,1,EUR','BAG,96385074,4,50,5,1,EUR'].join('\n');
  const market=[marketHeader,'036000291452,6,18,2,EUR,'+today,
    '4006381333931,1,12,1,EUR,'+today,'96385074,1,10,1,EUR,'+today].join('\n');
  return {order,market,combined:joinQuotes(order,market)};
}

export function review(text,margin=25,today=new Date().toISOString().slice(0,10)){
  const now=date(today);
  const asOf=Math.min(Date.now(),now+86400000-1);
  check(Number.isInteger(margin)&&margin>=0&&margin<100,'Use a whole target from 0 to 99');
  const ids=new Map(), codes=new Map();
  const data=records(text,headings).map(f=>{
    const id=f[0].trim().toUpperCase(),code=(f[1]||'').trim().padStart(14,'0');
    ids.set(id,(ids.get(id)||0)+1);codes.set(code,(codes.get(code)||0)+1);
    return {f,id,code};
  });
  const sums=new Map();
  const rows=data.map(({f,id,code},i)=>{
    const [sku,g,p,n,q,ship,mg,mp,retail,fees,cc,mc,d]=f;
    const ref={line:i+2,sku:/^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/.test(sku)?sku:'?'};
    try {
      check(f.length===13&&ref.sku!=='?','Fix the SKU or column count');
      check(ids.get(id)===1&&codes.get(code)===1,'Resolve duplicate SKU or barcode');
      const normalized=gtin(g);
      check(!restricted(normalized),'Possible store-only barcode. Verify a global retail identifier');
      check(mg!=='duplicate','Multiple reference prices. Choose one comparable offer.');
      check(mg!=='','No matching reference price.');
      check(normalized===gtin(mg),'Barcode mismatch');
      const packs=qty(n);
      check(qty(p)===qty(mp),'Pack sizes differ');
      check(['EUR','USD','GBP'].includes(cc)&&cc===mc,'Use matching EUR, USD or GBP');
      const age=(now-observedDay(d,asOf))/86400000;
      check(age>=0,'Date is after '+today+' UTC. Use the actual observation time with its offset');
      check(age<=2,'Stale reference. Use today or the previous two UTC dates');
      const price=cents(retail),quote=cents(q),freight=cents(ship),other=cents(fees);
      check(price>0n&&quote>0n,'Check zero retail or supplier price');
      // Round the ceiling down to protect the requested margin.
      const ceiling=price*BigInt(100-margin)/100n-freight-other;
      const gap=quote-ceiling;
      const result={...ref,currency:cc,packs:n,quoted:money(quote),landed:money(quote+freight),
        contribution:money(price-quote-freight-other),maxQuote:ceiling>=0n?money(ceiling):null};
      if(ceiling<=0n)return {...result,action:'hold',reason:'No positive quote fits. Review fees or retail.'};
      if(gap<=0n)return {...result,action:'within',reason:'Within cost ceiling. Review terms before ordering.'};
      const total=gap*packs;
      sums.set(cc,(sums.get(cc)||0n)+total);
      return {...result,action:'negotiate',perPack:money(gap),gap:money(total),
        reason:'Ask for '+money(gap)+' less per pack or reconsider the line.'};
    } catch(e){return {...ref,action:'hold',reason:e.message};}
  });
  const held=rows.filter(r=>r.action==='hold').length;
  const count=rows.filter(r=>r.action==='negotiate').length;
  return {version:1,asOfUTC:today,margin,decision:held||count?'review':'within_limits',held,negotiate:count,
    gapByCurrency:Object.fromEntries([...sums].map(([cc,x])=>[cc,money(x)])),rows};
}
if(typeof process!=='undefined'&&process.versions?.node&&import.meta.main){
  try{
    const fs=await import('node:fs');
    const [file,floor='25',market,...rest]=process.argv.slice(2);
    check(file&&!rest.length&&/^\d{1,2}$/.test(floor),'Use node reorder.mjs order.csv [margin] [prices.csv]');
    function read(path){
      const stat=fs.statSync(path);
      check(stat.isFile()&&stat.size<=720000,'Expected a CSV under 720 KB.');
      return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(path));
    }
    const r=review(market?joinQuotes(read(file),read(market)):read(file),Number(floor));
    console.log(JSON.stringify(r));if(r.decision==='review')process.exitCode=2;
  }catch(e){console.error(e.message);process.exitCode=1;}
}
