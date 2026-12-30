// Settlement metadata only. Never copy a URL, free text, token or user agent.
// This is an unsigned hint, never a pricing, routing or authorization input.
const supported = new Set(['bazaar','402index','x402scan','x402apis','agent402','agentcash','mcp','skill','website','github','glama','payapi','nitrograph','mcptry']);
const origins = new Map([
  ['402index.io','402index'], ['x402scan.com','x402scan'], ['x402apis.com','x402apis'],
  ['agent402.tools','agent402'], ['agentcash.dev','agentcash'], ['app.agentcash.dev','agentcash'],
  ['agentic.market','bazaar'], ['glama.ai','glama'], ['payapi.market','payapi'],
  ['nitrograph.com','nitrograph'], ['mcptry.com','mcptry'], ['chainverdict.xyz','website'],
  ['pulse.chainverdict.xyz','website'], ['trade.chainverdict.xyz','website']
]);
export function channelHint(headers = {}) {
  const raw = headers['x-chainverdict-source'];
  const declared = typeof raw === 'string' && raw.length <= 24 ? raw.trim().toLowerCase() : '';
  if (raw !== undefined && !supported.has(declared)) return;
  let observed;
  for (const value of [headers.referer, headers.origin]) {
    if (typeof value !== 'string' || value.length > 2048) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) continue;
      const label = origins.get(url.hostname.replace(/^www\./, ''));
      if (!label) continue;
      if ((declared && label !== declared) || (observed && label !== observed)) return;
      observed = label;
    } catch { /* Missing evidence is normal for direct agent calls. */ }
  }
  if (declared || observed) return { channel: declared || observed, channelEvidence: declared ? 'declared' : 'origin' };
}
export function validHint(r) {
  return (r.channel === undefined && r.channelEvidence === undefined) ||
    supported.has(r.channel) && ['declared','origin'].includes(r.channelEvidence);
}
