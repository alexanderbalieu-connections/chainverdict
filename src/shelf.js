const el=id=>document.getElementById(id);
let generation=0;
function reset(){
  generation++; el('own').value=''; el('own').oninput=null; el('comparison').textContent=''; el('output').hidden=true; el('status').textContent='';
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
    const best=d.windows.find(w=>w.median!==null);
    const age=d.windows.at(-1).latestAgeDays;
    el('status').textContent='Checked '+d.asOfUTC+' UTC · '+(age===null?'No observations in 365 days':age===0?'Last reported today':'Last reported '+age+' day'+(age===1?'':'s')+' ago');
    el('badge').textContent=[d.product.name,d.product.pack,d.country,d.code,d.currency].filter(Boolean).join(' · ');
    el('median').textContent=best?money(best.median)+' median over '+best.days+' days':'No reliable price estimate';
    el('age').textContent=(d.product.conflictingSizes?'Pack sizes conflict. Check the barcode before comparing. ':'')+
      (best?.days===365?'Only the year has enough data. Treat this as older context. ':'')+
      (best?shops(d.observationsLast3Days)+' reported in the last three UTC dates.':'A complete sample needs three shops. Try a different market or barcode.');
    el('windows').replaceChildren();
    for(const w of d.windows){
      const tr=document.createElement('tr');
      const labels=['Period','Shops','Median','Range','Per unit','Dates'];
      [w.days+' days',w.locations,w.median!==null?money(w.median):!w.complete?'Incomplete':'Too few',
       w.median===null?'—':money(w.low)+' – '+money(w.high),w.perUnit?money(w.perUnit.amount)+' / '+w.perUnit.unit:'—',
       !w.latest?'—':w.oldest===w.latest?w.latest:w.oldest+' to '+w.latest].forEach((value,i)=>{
         const td=document.createElement('td');td.textContent=value;td.dataset.label=labels[i];tr.append(td);
       });
      el('windows').append(tr);
    }
    el('comparePrice').hidden=!best||best.days>90||d.product.conflictingSizes;
    if(!el('comparePrice').hidden)el('own').oninput=()=>{
      const input=el('own'),diff=Math.round(input.valueAsNumber*100)-Math.round(best.median*100);
      el('comparison').textContent=!input.validity.valid?'Use a positive price with up to two decimals.':
        !input.value?'':diff===0?'Equal to the historical median.':
        money(Math.abs(diff)/100)+' ('+(Math.abs(diff)/best.median).toFixed(1)+'%) '+(diff>0?'above':'below')+' the '+best.days+'-day median. Check current prices separately.';
    };
    el('change').textContent=d.matchedChange===null?'No reliable change estimate. '+shops(d.matchedLocations)+' matched across periods.':'Median same-shop change of '+(d.matchedChange>0?'+':'')+money(d.matchedChange)+' across '+shops(d.matchedLocations)+' versus the preceding 90 days.';
    el('source').href=d.sourceUrl;
    el('raw').href=url;
    el('output').hidden=false;
  }catch{if(id===generation)el('status').textContent='Lookup unavailable. Try again later.';}
};
