import { createHash } from 'node:crypto';

const DAY = 86_400_000;
const origin = 'https://pulse.chainverdict.xyz/v1/';
const sha = value => createHash('sha256').update(value).digest();

// Pulse promotes odd leaves. Hash exact wire strings, before JSON parsing.
export function recordRoot(lines) {
  if (!lines.length) return null;
  let level = lines.map(sha);
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(level[i + 1] ? sha(Buffer.concat([level[i], level[i + 1]])) : level[i]);
    }
    level = next;
  }
  return level[0].toString('hex');
}

export function checkedRows(day, data, anchor) {
  const lines = data.records;
  if (anchor?.day !== day || anchor.status !== 'verified' || anchor.chainMatches !== true ||
      anchor.duplicate !== false || data.day !== day || data.schema !== 'x402pulse.dataset.v1' ||
      !Array.isArray(lines) || !lines.length || lines.length > 3000 || data.endpoints !== lines.length ||
      data.rootMatchesAnchor !== true || data.anchoredRoot !== anchor.anchoredRoot ||
      data.merkleRoot !== anchor.anchoredRoot || recordRoot(lines) !== anchor.anchoredRoot) {
    throw Error('Inconsistent day');
  }
  const seen = new Set();
  const rows = [];
  for (const line of lines) {
    const {url, d, p, a, x, v, l, self} = JSON.parse(line);
    if (typeof url !== 'string' || seen.has(url) || d !== day || ![p, a, x, v].every(Number.isSafeInteger) ||
        p < 1 || a < 0 || a > p || v < 0 || v > x || x > p || (l !== null && (!Number.isSafeInteger(l) || l < 0))) {
      throw Error('Invalid observation');
    }
    seen.add(url);
    const u = new URL(url);
    // Keep query strings, userinfo and unresolved path templates out of the selector.
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash ||
        url.length > 300 || /[{}*]|%7[bd]|\/:/i.test(u.pathname)) continue;
    rows.push({url, p, v, l, self: self === 1});
  }
  return rows;
}

async function readPulse(path) {
  const response = await fetch(origin + path, {redirect:'error', signal:AbortSignal.timeout(6500)});
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('Missing public data');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 1_500_000) throw Error('Export too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

export async function buildHistory(now, read = readPulse) {
  const today = new Date(now).toISOString().slice(0, 10);
  const integrity = await read('archive/integrity');
  const days = [], skipped = [], pending = [];
  // The seven most recent exports include the unfinished UTC day.
  for (let i = 6; i >= 1; i--) {
    const day = new Date(now - i * DAY).toISOString().slice(0, 10);
    const anchors = integrity.rows.filter(row => row.day === day);
    if (day < '2026-10-04' || ['2026-11-27','2026-11-28'].includes(day) || anchors.length !== 1) {
      skipped.push(day);
      continue;
    }
    pending.push({day, anchor:anchors[0]});
  }
  // Three concurrent reads at most, with at most two rounds of day exports.
  async function worker() {
    while (pending.length) {
      const {day, anchor} = pending.shift();
      try {
        const rows = checkedRows(day, await read('datasets/day/' + day), anchor);
        days.push({day, root:anchor.anchoredRoot, rows});
      } catch { skipped.push(day); }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  days.sort((a,b) => a.day.localeCompare(b.day));
  skipped.sort();
  if (!days.length) throw Error('No matching days');
  return {schema:'chainverdict.comparison.v1', today, days, skipped};
}

// All buyers share a fixed, bounded read. No user URL, paid retry or forwarding of credentials.
export function historyCache(load = buildHistory, clock = Date.now) {
  let entry;
  return () => {
    const now = clock();
    const day = new Date(now).toISOString().slice(0, 10);
    if (entry?.day === day && now < entry.until) return entry.value;
    const current = { day, until: now + 60_000 };
    entry = current;
    current.value = load(now).then(result => {
      current.until = now + (result.skipped.length ? 600_000 : 3_600_000);
      return result;
    });
    return current.value;
  };
}
