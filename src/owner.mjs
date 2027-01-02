import {routes,guides} from './owner-products.mjs';
import {summary} from './owner-report.mjs';

const $=id=>document.getElementById(id);
const all=[...guides,...routes],batch=routes.find(p=>p.match==='chainverdict: POST /v1/batch/validate');
const money=n=>(n/1e6).toFixed(6).replace(/0{1,3}$/,'');
const date=v=>new Date(v).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const range=w=>date(w.start)+' – '+date(w.end);
const base='/pulse/v1/owner/';
let report=null, epoch=0, timer, selected,tab='products',scroll=0;
function el(tag,text,cls){
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(cls)n.className=cls;
  return n;
}
function link(text,href,cls){
  const n=el('a',text,cls);n.href=href;return n;
}
function row(title,value){
  const n=el('div',null,'row');n.append(el('span',title),el('b',value));return n;
}
function metrics(a,b){
  const box=el('div',null,'metrics');
  for(const [label,k] of [['USDC gross','gross'],['Paid calls','calls'],['Returning¹','repeat']]){
    const fmt=v=>k==='gross'?money(v):String(v);
    const n=el('div');n.append(el('small',label),el('b',fmt(a[k])),el('small',b?'Prior '+fmt(b[k]):'Prior —'));box.append(n);
  }
  return box;
}
function measure(p,w){
  if(p.label)return w?.split?.[p.label];
  if(p.id==='mcp')return w?.mcp;
  if(p.method)return w?.items[routes.indexOf(p)];
}
const paid=p=>p.label||p.id==='mcp'||p.method;
const price=p=>p.method?p.price+' USDC':p.label?(p.status==='Optional signing'?'Free · signed 0.10 USDC':'0.10 USDC per batch'):p.id==='mcp'?'0.005 USDC per paid tool':p.status;
function matches(p){
  const term=$('search').value.toLowerCase().trim();
  if(![p.name,p.desc,p.cat,p.service,p.method,p.path,p.label].join(' ').toLowerCase().includes(term))return false;
  const a=measure(p,report?.recent),b=measure(p,report?.previous);
  switch($('sort').value){
    case 'paid':return a?.calls>0;
    case 'prior':return a?.calls===0&&b?.calls>0;
    case 'missing':return report?.listed?.[routes.indexOf(p)]===false;
    default:return true;
  }
}
function drawSummary(){
  const box=$('summary');box.replaceChildren();
  $('sort').hidden=!report;
  if(!report){$('sort').value='all';return;}
  const {recent,previous,at,listed,offers}=report;
  box.append(el('small',range(recent)+' vs '+range(previous)+' · completed UTC days'),metrics(recent,previous));
  const n=routes.length;
  box.append(el('small',recent.items.filter(x=>x.calls).length+'/'+n+' used · '+(offers??'—')+'/'+n+' quotes · '+(listed?listed.filter(Boolean).length:'—')+'/'+n+' in Bazaar'));
  if(listed)listed.forEach((v,i)=>{if(!v)box.append(link('Missing in Bazaar · '+routes[i].name,'#'+routes[i].id,'small'));});
  const d=el('details');d.append(el('summary','How to read these numbers','small'),
    el('p','¹ Wallets returning on a different day in the same period. They can be monitors. Only matched transfers with completed responses count. Known self-tests are excluded. Free use is unmeasured. Gross is before costs. Transfers needing review: '+recent.review+'.','small'),
    el('p','Direct routes and MCP contribute to totals. A signed report is included in batch validation. Never add child figures to that total. The endpoint list excludes MCP. Listing checks measure catalogue presence, not search rank.','small'),
    el('small','Monitor sample · '+new Date(at).toISOString().slice(0,16).replace('T',' ')+' UTC'));
  box.append(d);
}
function details(p){
  const box=$('detail');box.replaceChildren();box.hidden=!p;
  if(!p)return;
  box.append(link('← Back to list','#'+tab,'back'),el('small',(p.service||'ChainVerdict')+' / '+p.cat+' · '+price(p)),el('h2',p.name),
    el('p',p.desc),el('p',p.limit,'small'));
  const a=measure(p,report?.recent),b=measure(p,report?.previous);
  if(a){
    box.append(metrics(a,b),el('small',range(report.recent)+' vs '+range(report.previous)+' · UTC'));
    box.append(el('p',a.repeat?'A wallet returned on another day. Its purpose is unknown.':a.calls?'Paid use recorded. No repeat wallet for this item in the latest period.':b?.calls?'Paid in the prior period only.':'No matched payments in the latest period.','small'));
  }else if(paid(p))box.append(el('p',report?'Breakdown unavailable. Check the batch total.':'Unlock owner sales to view paid use.','small'));
  if(p===batch&&report){
    if(report.recent.split){
      box.append(el('h3','Included in this total'));
      for(const [title,values] of Object.entries(report.recent.split)){
        const child=guides.find(g=>g.label===title);
        box.append(row(child?.name||title,values.calls+' · '+money(values.gross)+' USDC'));
      }
    }else box.append(el('p','No reconciled breakdown.','small'));
  }
  const route=p.label?batch:p.method?p:null;
  if(p.label)box.append(link('Included in batch validation →','#'+batch.id));
  if(route){
    box.append(el('code',route.method+' '+route.host+route.path));
    if(report)box.append(el('p',report.listed?(report.listed[routes.indexOf(route)]?'Listed in Bazaar':'Missing in Bazaar'):'Bazaar status unknown','small'));
  }
  if(p.id==='mcp')box.append(el('code','POST https://chainverdict.xyz/mcp'));
  box.append(link(p.method?'Open service guide ↗':'Open product ↗',p.link,'primary'));
}
function draw(){
  drawSummary();
  for(const id of ['products','endpoints'])$(id).setAttribute('aria-pressed',String(id===tab));
  const cards=$('cards'),ys=cards.scrollTop;
  const visible=(tab==='products'?all:routes).filter(matches);
  if(tab==='endpoints'&&report)visible.sort((a,b)=>measure(b,report.recent).gross-measure(a,report.recent).gross);
  cards.replaceChildren();
  const pick=visible.includes(selected)?selected:visible[0];
  const groups=tab==='products'?[...new Set(visible.map(p=>p.cat))]:['Direct API requests'];
  let chosen=null;
  for(const group of groups){
    cards.append(el('h3',group));
    for(const p of visible.filter(x=>tab==='endpoints'||x.cat===group)){
      const a=link('','#'+p.id,'entry'),text=el('span'),m=measure(p,report?.recent);
      text.append(el('b',p.name),el('small',p.method?p.method+' '+p.path:price(p)));
      const meta=el('span',m?money(m.gross)+' USDC':p.method?price(p):'›');
      if(m)meta.append(el('small',m.calls+' paid · '+m.repeat+' repeat'));
      if(p===pick){a.setAttribute('aria-current','page');chosen=a;}
      a.append(text,meta);cards.append(a);
    }
  }
  cards.hidden=!visible.length;
  cards.scrollTop=ys;
  $('found').textContent=visible.length?visible.length+(visible.length===1?' entry · ':' entries · ')+(tab==='products'?'Includes shared checkouts':report?'Sorted by gross revenue':'Select an endpoint'):'No matches. Change your search or filter.';
  const expanded=!!pick&&pick===selected;
  $('screen').classList.toggle('show',expanded);details(pick);
  if(expanded&&chosen){
    const bounds=cards.getBoundingClientRect(),r=chosen.getBoundingClientRect();
    if(r.top<bounds.top||r.bottom>bounds.bottom)cards.scrollTop+=r.top-bounds.top-40;
  }
}
function route(){
  const id=location.hash.slice(1);
  selected=all.find(p=>p.id===id);
  if(!selected)tab=id==='endpoints'?'endpoints':'products';
  if(selected&&!selected.method)tab='products';
  if(selected&&!matches(selected)){$('search').value='';$('sort').value='all';}
  draw();
  if(selected){
    if(matchMedia('(max-width:760px)').matches)$('detail').scrollIntoView();
  }else window.scrollTo(0,scroll);
}
function reset(){
  ++epoch;clearTimeout(timer);report=null;$('secret').value='';$('lock').hidden=true;$('signin').hidden=false;
  $('access').hidden=true;$('remember').checked=false;draw();
}
async function request(path,method='GET',token=''){
  return fetch(path,{method,headers:token?{Authorization:'Bearer '+token}:{},credentials:'same-origin',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(18000)});
}
async function load(token='',remember=false){
  const turn=++epoch;
  $('status').textContent='Checking owner access…';
  $('signin').disabled=true;$('access').hidden=true;
  try{
    if(remember){
      const session=await request(base+'session','POST',token);
      if(!session.ok)throw Error('session');
      $('lock').hidden=false;
      token='';
    }
    if(turn!==epoch)return;
    const r=await request(base+'payments','GET',token);
    if(turn!==epoch)return;
    if(r.status===404){
      $('status').textContent=remember?'Browser login unavailable. Retry without remembering.':token?'Access not confirmed. Check your token.':'Explore the catalogue. Sign in for private sales.';
      return;
    }
    if(!r.ok||!r.headers.get('cache-control')?.includes('no-store'))throw Error('private');
    const data=await r.json();
    if(turn!==epoch)return;
    $('lock').hidden=false;$('signin').hidden=true;
    let ledger=null;
    if(data.operations?.sales?.recent&&[data.operations.sales.recent,data.operations.sales.previous].some(w=>w?.products?.some(p=>p.name===batch.match))){
      try{
        const t=await request('/pulse/v1/payments/transfers?limit=10000');
        if(t.ok)ledger=await t.json();
      }catch{ /* Missing ledger makes the detailed split unavailable. */ }
    }
    if(turn!==epoch)return;
    report=summary(data,ledger);
    $('status').textContent='Private sales · known self-tests excluded';
    draw();
    timer=setTimeout(()=>{reset();$('lock').hidden=false;$('status').textContent='View cleared. Reload for the latest figures.';},900000);
  }catch{
    if(turn===epoch){report=null;draw();$('status').textContent='Sales unavailable or incomplete. This does not mean zero payments. Reload to retry.';}
  }finally{if(turn===epoch)$('signin').disabled=false;}
}
$('signin').onclick=()=>{$('access').hidden=false;$('secret').focus()};
$('cancel').onclick=()=>{$('secret').value='';$('access').hidden=true};
$('access').onsubmit=e=>{
  e.preventDefault();const token=$('secret').value.trim();$('secret').value='';
  if(token)load(token,$('remember').checked);
};
$('lock').onclick=async()=>{
  reset();$('signin').disabled=true;$('status').textContent='Clearing browser login…';
  try{
    if(!(await request(base+'session','DELETE')).ok)throw Error();
    $('status').textContent='Owner view locked.';
  }catch{$('status').textContent='Figures hidden. Logout failed. Clear site data before sharing this browser.';}
  finally{$('signin').disabled=false;}
};
for(const id of ['products','endpoints'])$(id).onclick=()=>{
  scroll=0;$('sort').value='all';$('search').value='';$('cards').scrollTop=0;
  if(location.hash==='#'+id)route();else location.hash=id;
};
for(const id of ['search','sort'])$(id).oninput=()=>{
  selected=null;history.replaceState(null,'','#'+tab);$('cards').scrollTop=0;draw();
};
$('cards').onclick=()=>{scroll=window.scrollY};
addEventListener('hashchange',route);
addEventListener('pagehide',()=>{reset();$('status').textContent='Sales hidden.';});
addEventListener('pageshow',e=>{if(e.persisted)load()});
route();load();
