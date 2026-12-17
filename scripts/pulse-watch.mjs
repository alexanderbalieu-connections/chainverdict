// Local diff for saved Pulse feed JSON. No wallet, network requests or auto-routing.
// node pulse-watch.mjs previous.json current.json [watchlist.json]
// watchlist.json is an array of exact public URLs. Use trusted snapshots only.
import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const HOUR = 3600000;
function index(feed, now) {
  if (feed?.schema !== 'x402pulse.feed.v1' || !Number.isSafeInteger(feed.generatedAt) ||
      feed.generatedAt <= 0 || feed.generatedAt > now + 60_000 || !Array.isArray(feed.rows) ||
      feed.rows.length !== feed.count || !Number.isSafeInteger(feed.total) || feed.total < feed.count ||
      feed.count < 1 || feed.count > 5000) throw Error('Invalid, empty or future snapshot');
  const map = new Map();
  for (const row of feed.rows) {
    if (typeof row?.url !== 'string' || map.has(row.url) || !Array.isArray(row.flags) ||
        !row.flags.every(f => typeof f === 'string') ||
        !Number.isSafeInteger(row.lastProbeTs) || row.lastProbeTs <= 0 || row.lastProbeTs > feed.generatedAt ||
        !Number.isSafeInteger(row.probes) || row.probes < 1 ||
        ![row.availability,row.priceUsd].every(v => v === null || (Number.isFinite(v) && v >= 0)) ||
        row.availability > 1) throw Error('Malformed or duplicate feed row');
    map.set(row.url,row);
  }
  return map;
}

export function changes(before, after, watch, now = Date.now()) {
  const prior = index(before, now), latest = index(after, now);
  if (before.generatedAt >= after.generatedAt) throw Error('Supply two snapshots in increasing time order');
  const targets = watch ?? [...new Set([...prior.keys(),...latest.keys()])];
  if (!Array.isArray(targets) || !targets.length || targets.length > 10000 ||
      targets.some(x => typeof x !== 'string' || !/^https?:\/\//.test(x))) throw Error('Expected an array of public URLs');
  const review = [];
  for (const url of new Set(targets)) {
    const a = prior.get(url), b = latest.get(url);
    const reasons = [];
    if (!a) reasons.push('missing_baseline');
    if (!b) reasons.push('absent_from_latest');
    if (b) {
      if (now - b.lastProbeTs > HOUR) reasons.push('probe_over_one_hour_old');
      if (b.probes < 3) reasons.push('few_probes');
      if (b.priceUsd == null) reasons.push('price_unknown');
      if (b.availability == null) reasons.push('availability_unknown');
    }
    if (a && b) {
      if (b.lastProbeTs <= a.lastProbeTs) reasons.push('no_newer_probe');
      if (b.priceUsd !== a.priceUsd) reasons.push('observed_price_changed');
      if (b.kind !== a.kind) reasons.push('response_kind_changed');
      if (b.flags.some(flag => !a.flags.includes(flag))) reasons.push('new_flags');
      if (a.availability != null && b.availability != null && a.availability - b.availability >= 0.05 - 1e-10) {
        reasons.push('availability_down_5_points');
      }
    }
    if (reasons.length) review.push({url, reasons, priorUsd:a?.priceUsd ?? null, latestUsd:b?.priceUsd ?? null,
      newFlags:b?.flags.filter(flag => !a?.flags.includes(flag)) ?? []});
  }
  return {schema:'chainverdict.watch.v1', from:before.generatedAt, to:after.generatedAt,
    partial: [before,after].some(f => f.sample === true || f.count < f.total),
    checked:new Set(targets).size, review,
    limits:'Local comparison of supplied files only. No signature checks or paid delivery tests. Missing rows may reflect sampling. A quoted minimum is not a binding offer. Recheck terms before paying.'};
}

function read(file) {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw Error('Expected a JSON file up to 16 MiB');
  return JSON.parse(readFileSync(file, 'utf8'));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , first, second, watch] = process.argv;
    if (!first || !second || process.argv.length > 5) throw Error();
    const result = changes(read(first),read(second),watch ? read(watch) : undefined);
    console.log(JSON.stringify(result,null,2));
    if (result.review.length || result.partial) process.exitCode = 2;
  } catch {
    console.error('Check file formats and dates. Usage: node pulse-watch.mjs older.json newer.json [watchlist.json]');
    process.exitCode = 1;
  }
}
