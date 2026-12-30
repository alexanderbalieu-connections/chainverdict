// Curated GET operations from public Bazaar discovery. No seller calls here.
// No promotional placements. Provider relevance and supported inputs can change.
const groups = [
  ['Web search', ['api.mrscraper.com/v1/cdp/web-search','search.cyberwarex.com/search','websearch.use.x402atlas.com/search','api.asi.xynatec.com/v1/x402/search']],
  ['Base gas', ['gas.apitoll.cloud/v1/base/gas','ontarioprotocol.com/api/x402/base/gas','api.oblique.markets/api/v1/paid/base-gas-price']],
  ['Weather forecasts', ['glyphcall.com/weather/forecast','x402.ottoai.services/weather','agent-data-tools.revmesh2074.workers.dev/weather/forecast']],
];
const previousDay = (today, n) => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0,10);

function describe(data, path) {
  const url = 'https://' + path;
  const samples = [];
  for (let i=1; i<=6; i++) {
    const day = previousDay(data.today,i);
    const matches = data.days.filter(d => d.day === day);
    if (matches.length !== 1 || data.skipped.includes(day)) continue;
    const rows = matches[0].rows.filter(r => r.url === url);
    if (rows.length !== 1 || rows[0].self) continue;
    const {p,v,l} = rows[0];
    if (!Number.isSafeInteger(p) || p<1 || !Number.isSafeInteger(v) || v<0 || v>p) continue;
    samples.push({day,probes:p,offers:v,meanMs:l});
  }
  const last = samples.find(d => d.day === previousDay(data.today,1)) ?? null;
  const prior = samples.filter(d => d !== last && d.probes>=30);
  const total = field => prior.reduce((sum,d) => sum+d[field],0);
  const base = {days:prior.length,probes:total('probes'),offers:total('offers')};
  let signal = 'insufficient_history';
  if (last && last.probes >= 30 && prior.length>=3) {
    // Compare the completed day with the weighted baseline. Avoid rounding at 10 points.
    const delta = last.offers*base.probes - base.offers*last.probes;
    signal = delta*10 <= -last.probes*base.probes ? 'offer_rate_fell' :
      last.offers===0 ? 'no_readable_offers' : 'no_drop_flag';
  }
  return {method:'GET',url,latest:last,baseline:base,signal,
    verdictQuote: last && last.offers>0 ? 'https://pulse.chainverdict.xyz/v1/verdict?url='+encodeURIComponent(url) : null};
}

export function shortlist(data) {
  return {schema:'chainverdict.shortlist.v1',asOfUTC:data.today,observedDay:previousDay(data.today,1),
    method:'Unpaid GET requests from one location. A drop is at least 10 percentage points versus pooled prior samples on at least 3 of 5 days. Each included day needs at least 30 probes. No flag does not imply good performance. Missing observations are unknown. No delivery, safety or provider equivalence claims.',
    source:'https://chainverdict.xyz/compare/history.json',skipped:data.skipped,
    groups:groups.map(([task,paths]) => ({task,providers:paths.map(path=>describe(data,path))}))};
}
