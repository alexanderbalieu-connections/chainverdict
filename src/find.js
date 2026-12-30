// Shared by the browser and the free MCP tool. Never fetch a user-supplied URL.
const batchPath = '/v1/batch/validate';
export function matchTasks(entries, query) {
  const tokens = s => (s.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter(w => !['is','a','an','the','this','on','for','to','of','and','with'].includes(w))
    .map(w => w.startsWith('validat') ? 'validat' : w);
  const words = tokens(query);
  if (!words.length) return [];
  const bulk = words.some(w => ['bulk', 'batch', 'list', 'duplicates', 'duplicate'].includes(w));
  const matches = entries.filter(item => {
    const url = new URL(item.exampleUrl);
    const fields = tokens([item.method,item.service,item.task,url.pathname.split('/').slice(0,4).join('/')].join(' '));
    if (url.pathname === batchPath) fields.push('batch', 'duplicates');
    return words.every(w => fields.some(field => field.startsWith(w)));
  });
  // Keep the catalogue's order for equally suitable calls. A single ID should
  // surface the individual check before the higher-priced import endpoint.
  const penalty = item => Number((new URL(item.exampleUrl).pathname === batchPath) !== bulk);
  return matches.sort((a, b) => penalty(a) - penalty(b));
}
if (typeof document !== 'undefined') {
  const input = document.getElementById('task-query');
  const results = document.getElementById('task-results');
  const status = document.getElementById('task-count');
  const cards = document.querySelector('#developers .cv-catalog-grid');
  function text(tag, value) {
    const el = document.createElement(tag);
    el.textContent = value;
    return el;
  }
  fetch('/catalog.json').then(r => {
    if (!r.ok) throw Error();
    return r.json();
  }).then(({resources}) => {
    if (!resources?.length) throw Error();
    function show() {
      const q = input.value.trim();
      cards.hidden = Boolean(q);
      results.replaceChildren();
      status.textContent = '';
      if (!q) return;
      const matches = matchTasks(resources,q);
      status.textContent = matches.length ? matches.length+' matching '+(matches.length===1?'call':'calls') :
        'No match. Try a shorter search or clear the field to see all services.';
      for (const r of matches) {
        const d = document.createElement('details');
        d.append(text('summary',r.task+' · '+r.priceUSDC+' USDC'));
        d.append(text('p',r.service+' · Example for an unsigned price check'));
        d.append(text('code',r.method+' '+r.exampleUrl));
        if (r.exampleBody) d.append(text('pre','Content-Type: application/json\n'+JSON.stringify(r.exampleBody,null,2)));
        d.append(text('p','Optional referral header for calls found here: X-ChainVerdict-Source: website. Omit for privacy.'));
        const link = text('a','API reference');
        link.href = new URL('/openapi.json',r.exampleUrl).href;
        d.append(text('p',''));
        d.lastChild.append(link);
        results.append(d);
      }
    }
    input.addEventListener('input',show);
    document.getElementById('task-find').hidden=false;
    show();
  }).catch(() => { cards.hidden=false; document.getElementById('task-find').hidden=true; });
}
