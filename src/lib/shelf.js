// Public observations only. Keep both supplier files and private margin inputs out of this service.
const markets={AT:'EUR',BE:'EUR',DE:'EUR',ES:'EUR',FI:'EUR',FR:'EUR',GR:'EUR',IE:'EUR',IT:'EUR',LU:'EUR',NL:'EUR',PT:'EUR',GB:'GBP',US:'USD'};
const day=86400000;
const source='https://prices.openfoodfacts.org';
const iso=t=>new Date(t).toISOString().slice(0,10);
export function barcode(value){
  if(typeof value!=='string'||!/^(?:\d{8}|\d{12}|\d{13}|0\d{13})$/.test(value)||/^0+$/.test(value)||
    [...value].reverse().reduce((s,c,i)=>s+Number(c)*(i%2?3:1),0)%10) return null;
  return value.length===8?value:value.padStart(13,'0').slice(-13);
}
function median(values){
  const a=values.sort((a,b)=>a-b), mid=Math.floor(a.length/2);
  return Math.round((a[mid]+a[a.length-1-mid])/2)/100;
}
export function summarize(data,code,country,now){
  if(!Array.isArray(data?.items)||!Number.isSafeInteger(data.total)||data.total<data.items.length||
    data.items.length>100||(!data.items.length&&data.total)) throw Error('Missing source data');
  const today=iso(now), currency=markets[country], latest=new Map(), prior=new Map();
  for(const x of data.items){
    const shop=x?.location_id,price=x?.price, date=x?.date;
    if(x?.type!=='PRODUCT'||x.product_code!==code||x.location?.osm_address_country_code!==country||
      x.location.type!=='OSM'||!Number.isSafeInteger(shop)||shop<1||x.location.id!==shop||
      x.currency!==currency||x.price_is_discounted!==false||x.duplicate_of!=null||
      ![null,'UNIT'].includes(x.price_per)||!Number.isFinite(price)||price<=0||price>100000||
      Math.abs(price*100-Math.round(price*100))>1e-6||!/^\d{4}-\d\d-\d\d$/.test(date)||
      !Number.isFinite(Date.parse(date))||iso(date)!==date||date>today)continue;
    const age=(Date.parse(today)-Date.parse(date))/day;
    if(age>=180)continue;
    const map=age<90?latest:prior, prev=map.get(shop), cents=Math.round(price*100);
    if(!prev||prev.date<date)map.set(shop,{date,cents,age});
    else if(prev.date===date&&prev.cents!==cents)prev.conflict=true;
  }
  const clean=[...latest].filter(([,v])=>!v.conflict);
  const recent=clean.map(([,v])=>v).sort((a,b)=>a.age-b.age);
  const truncated=data.total>data.items.length;
  const pairs=clean.filter(([shop])=>prior.has(shop)&&!prior.get(shop).conflict);
  const prices=recent.map(r=>r.cents);
  const enough=recent.length>=3&&!truncated;
  const dates=recent.map(r=>r.age);
  return {code,country,currency,asOfUTC:today,checkedAt:new Date(now).toISOString(),
    source:'Open Prices by Open Food Facts',sourceUrl:source+'/products/'+code,
    license:'https://opendatacommons.org/licenses/odbl/1-0/',
    windowDays:90,locations:recent.length,matchedLocations:pairs.length,truncated,
    conflicts:latest.size-recent.length,observationsLast3Days:dates.filter(a=>a<=2).length,
    latest:recent[0]?.date??null,oldest:recent.at(-1)?.date??null,
    status:truncated?'partial':!recent.length?'no_comparable_prices':!enough?'thin_sample':'historical_sample',
    median:enough?median([...prices]):null,low:enough?Math.min(...prices)/100:null,high:enough?Math.max(...prices)/100:null,
    matchedChange:!truncated&&pairs.length>=3?median(pairs.map(([id,v])=>v.cents-prior.get(id).cents)):null,
    use:'Historical shelf prices only. Verify tax, unit, region and current selling price separately. Never price or order automatically.'};
}
async function limited(response){
  const parts=[];let size=0;
  for await(const part of response.body){
    if((size+=part.byteLength)>1500000)throw Error('Large response');
    parts.push(Buffer.from(part));
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
export function shelfHandler(request=fetch,clock=Date.now){
  const cache=new Map();
  let next=0,running=false;
  return async(req,res)=>{
    res.set('Cache-Control','no-store');
    if(req.method!=='GET')return res.status(405).set('Allow','GET').end();
    const q=req.query,code=barcode(q.gtin),country=q.country;
    if(!code||typeof country!=='string'||!Object.hasOwn(markets,country)||Object.keys(q).length!==2)
      return res.status(400).json({error:'Check the retail barcode and supported country.'});
    const key=country+code,now=clock(),prev=cache.get(key);
    const send=(v)=>res.set('Cache-Control','public, max-age=60').json(v);
    if(prev&&prev.until>now&&prev.value.asOfUTC===iso(now))return send(prev.value);
    const slow=()=>res.status(429).set('Retry-After',String(Math.max(2,Math.ceil((next-clock())/1000)))).json({error:'Lookup busy. Please wait before trying again.'});
    if(now<next||running)return slow();
    running=true;next=now+1200;
    try{
      const url=new URL('/api/v1/prices',source);
      url.search=new URLSearchParams({product_code:code,location__osm_address_country_code:country,currency:markets[country],
        date__gte:iso(now-179*day),date__lte:iso(now),order_by:'-date',size:'100',price_is_discounted:'false',duplicate_of__isnull:'true'});
      const r=await request(url,{redirect:'error',headers:{accept:'application/json','user-agent':'ChainVerdict/1.0 (contact@chainverdict.xyz)'},signal:AbortSignal.timeout(7500)});
      if(!r.ok||!r.headers.get('content-type')?.includes('application/json')){
        await r.body?.cancel();
        if(r.status===429){
          const retry=r.headers.get('retry-after');
          const seconds=/^\d+$/.test(retry)?Number(retry):(Date.parse(retry)-clock())/1000;
          next=clock()+Math.max(60,seconds||60)*1000;
          return slow();
        }
        throw Error('No price response');
      }
      const value=summarize(await limited(r),code,country,now);
      if(cache.size>=256)cache.delete(cache.keys().next().value);
      cache.set(key,{value,until:now+3600000});
      return send(value);
    }catch{
      next=Math.max(next,clock()+10000);
      return res.status(503).set('Retry-After','10').json({error:'Price source unavailable. No estimate made.'});
    }finally{running=false;}
  };
}
