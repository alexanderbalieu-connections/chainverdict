import { shortlist } from './shortlist.js';

export function compare(data, left, right) {
  if (!left || !right || left === right) return null;
  const rows = data.days.map(({day, root, rows}) => ({
    day, root, a: rows.find(r => r.url === left) ?? null, b: rows.find(r => r.url === right) ?? null,
  }));
  const common = rows.filter(r => r.a && r.b);
  function total(side) {
    const probes = common.reduce((sum,r) => sum + r[side].p, 0);
    const offers = common.reduce((sum,r) => sum + r[side].v, 0);
    return {probes, offers};
  }
  const a = total('a'), b = total('b');
  return {
    schema: 'chainverdict.pair.v1', asOfUTC: data.today, left, right,
    commonDays: common.length, a, b, limited: common.length < 3 || Math.min(a.probes,b.probes) < 30,
    rows, skipped: data.skipped,
    method: 'Unpaid GET samples only. p = probes, v = readable offers, l = daily mean milliseconds. A missing row is not a failure. Totals cover shared days. No paid delivery, endorsement or independent timestamp verification.',
  };
}

function mount(data) {
  const el = id => document.getElementById(id);
  const all = new Map(data.days.flatMap(d => d.rows.map(r => [r.url, r.self])));
  const urls = [...all.keys()].sort();
  const dates = data.days.map(d => d.day);
  el('state').textContent = urls.length + ' paths · ' + dates[0] + ' to ' + dates.at(-1) + ' UTC' +
    (data.skipped.length ? ' · Excluded days with missing or inconsistent data — ' + data.skipped.join(', ') : '');
  const sample = ['https://api.agentsearchhq.com/x402/v1/search','https://websearch.use.x402atlas.com/search'];
  let report;
  function select(side, filter, chosen) {
    const picker = el(side);
    const matches = urls.filter(url => url.toLowerCase().includes(filter.trim().toLowerCase()));
    picker.replaceChildren(new Option(matches.length ? 'Select from ' + matches.length + ' paths' : 'No matching paths', ''));
    for (const url of matches) picker.add(new Option(url.slice(8), url));
    picker.value = matches.includes(chosen) ? chosen : '';
  }
  function show() {
    const a = el('a').value, b = el('b').value;
    el('quotes').replaceChildren();
    for (const [label,url] of [['A',a],['B',b]]) {
      el('label'+label).textContent = url + (all.get(url) ? ' · Operated by ChainVerdict' : '');
      if (!url || (label === 'B' && a === b)) continue;
      const link = document.createElement('a');
      link.textContent = 'Verdict quote for ' + label;
      link.href = 'https://pulse.chainverdict.xyz/v1/verdict?url=' + encodeURIComponent(url);
      el('quotes').append(link);
    }
    if (!a && !b) el('quotes').textContent = 'Choose an API above to get its quote link.';
    report = compare(data,a,b);
    el('results').hidden = !report;
    el('days').replaceChildren();
    if (!report) {
      el('summary').textContent = a && b ? 'Choose two different API paths.' : 'Select a path on each side to compare.';
      return;
    }
    const ratio = r => r.offers + '/' + r.probes + ' (' + (100*r.offers/r.probes).toFixed(1) + '%)';
    el('summary').textContent = !report.commonDays ? 'No shared days. These samples cannot be compared.' :
      (report.limited ? 'Limited overlap. ' : '') + 'Readable offers across ' + report.commonDays +
      ' shared UTC day' + (report.commonDays === 1 ? '' : 's') + ' · A ' + ratio(report.a) + ' · B ' + ratio(report.b) +
      (new URL(a).hostname === new URL(b).hostname ? ' · Same host' : '') +
      (!report.a.offers || !report.b.offers ? ' · Check the required request method and inputs before drawing conclusions.' : '');
    for (const row of report.rows) {
      const tr = el('days').insertRow();
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = row.day;
      tr.append(th);
      for (const r of [row.a,row.b]) {
        tr.insertCell().textContent = r ? r.v + '/' + r.p + ' · ' + (r.l === null ? 'No timing' : r.l + ' ms') : 'No sample';
      }
    }
  }
  function reset(values) {
    for (const [i,side] of ['a','b'].entries()) {
      el('filter'+side.toUpperCase()).value = '';
      select(side,'',values[i]);
    }
    show();
  }
  for (const side of ['a','b']) {
    el('filter'+side.toUpperCase()).oninput = e => {select(side,e.target.value,el(side).value); show();};
    el(side).onchange = show;
  }
  el('download').onclick = () => {
    if (!report) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(report,null,2)], {type:'application/json'}));
    link.download = 'pulse-comparison-' + data.today + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  };
  const daily = shortlist(data);
  const signals = {insufficient_history:'Too few samples',offer_rate_fell:'Offer rate fell',
    no_readable_offers:'No readable offers',no_drop_flag:'No drop flagged'};
  el('asof').textContent = 'Readable offers / probes · ' + daily.observedDay + ' UTC';
  const displayRate = r => r?.probes ? (100*r.offers/r.probes).toFixed(1)+'% ('+r.offers+'/'+r.probes+')' : 'Unknown';
  for (const [i,group] of daily.groups.entries()) el('task').add(new Option(group.task,String(i)));
  function drawTask() {
    el('changes').replaceChildren();
    const group = daily.groups[Number(el('task').value)];
    for (const item of group.providers) {
      const row = el('changes').insertRow();
      const title = document.createElement('th');
      title.scope='row';
      title.textContent=item.url.slice(8);
      row.append(title);
      row.insertCell().textContent=displayRate(item.latest);
      row.insertCell().textContent=displayRate(item.baseline);
      const signal=row.insertCell();
      signal.textContent=signals[item.signal];
      if (item.verdictQuote) {
        const link=document.createElement('a');
        link.href=item.verdictQuote;
        link.textContent='Verdict quote';
        link.setAttribute('aria-label','Verdict quote for '+item.url.slice(8));
        signal.append(document.createElement('br'),link);
      }
    }
  }
  el('task').onchange=drawTask;
  drawTask();
  const supported = sample.every(url => all.has(url));
  el('sample').hidden = !supported;
  el('sample').onclick = () => reset(sample);
  el('clear').onclick = () => reset([]);
  reset(supported ? sample : []);
  el('controls').hidden = false;
}

if (typeof document !== 'undefined') {
  fetch('/compare/history.json', {credentials:'omit',signal:AbortSignal.timeout(24000)})
    .then(async r => {
      if (!r.ok) throw Error();
      const data = await r.json();
      if (data.today !== new Date().toISOString().slice(0,10) || !data.days.some(d => d.rows.length)) throw Error();
      mount(data);
    }).catch(() => {
      document.getElementById('state').textContent = 'Recent records could not be checked. Reload to try again or see service status.';
    });
}
