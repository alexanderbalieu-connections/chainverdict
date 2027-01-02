const el=id=>document.getElementById(id);
let generation=0;
function reset(){
  generation++; el('output').hidden=true; el('status').textContent='';
}
el('search').addEventListener('input',reset);
el('sample').onclick=()=>{
  el('gtin').value='3017620422003'; el('country').value='FR';
  el('search').requestSubmit();
};
el('search').onsubmit=async e=>{
  e.preventDefault();reset();
  const id=generation;
  const url='/shelf.json?'+new URLSearchParams({gtin:el('gtin').value,country:el('country').value});
  el('status').textContent='Checking public observations…';
  try{
    const r=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000)});
    const d=await r.json();
    if(id!==generation)return;
    if(!r.ok){
      el('status').textContent=(d.error||'Unavailable.')+(r.headers.has('retry-after')?' Retry in '+r.headers.get('retry-after')+' seconds.':'');
      return;
    }
    const money=n=>new Intl.NumberFormat('en',{style:'currency',currency:d.currency}).format(n);
    const shops=n=>n+(n===1?' shop':' shops');
    el('status').textContent=shops(d.locations)+' in the last 90 days · '+d.asOfUTC+' UTC';
    el('badge').textContent=d.country+' · '+d.code+' · '+d.currency;
    el('median').textContent=d.truncated?'Partial sample — estimate withheld':d.median===null?'Too few shops to estimate a price':money(d.median)+' median shelf price';
    el('range').textContent=d.median===null?'At least three comparable shops are required.':'Observed range of '+money(d.low)+' to '+money(d.high)+'.';
    el('age').textContent=d.latest?'Reports from '+d.oldest+' to '+d.latest+'. '+shops(d.observationsLast3Days)+' reported in the last three UTC dates.':'No comparable prices in this window. Try another market or barcode.';
    el('change').textContent=d.matchedChange===null?'No reliable change estimate. '+shops(d.matchedLocations)+' matched across periods.':'Median same-shop change of '+(d.matchedChange>0?'+':'')+money(d.matchedChange)+' across '+shops(d.matchedLocations)+' versus the preceding 90 days.';
    el('source').href=d.sourceUrl;
    el('raw').href=url;
    el('output').hidden=false;
  }catch{if(id===generation)el('status').textContent='Lookup unavailable. Try again later.';}
};
