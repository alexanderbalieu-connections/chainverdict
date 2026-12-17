const input = document.getElementById('goods');
const preview = document.getElementById('preview');
const answer = document.getElementById('answer');
const request = document.getElementById('request');
let active;
function reset() {
  active?.abort();
  active = undefined;
  preview.disabled = !input.value.trim();
  request.textContent = '';
  answer.textContent = 'Only the unpaid request is sent. No wallet needed.';
}
input.oninput = reset;
input.onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing) preview.click();
};
preview.onclick = async () => {
  const url = new URL('https://trade.chainverdict.xyz/v1/hs/classify');
  url.searchParams.set('q', input.value.trim());
  const controller = active = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  preview.disabled = true;
  answer.textContent = 'Checking coverage…';
  request.textContent = '';
  try {
    const r = await fetch(url, {credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', signal:controller.signal});
    if (active !== controller) return;
    if (r.status === 422) {
      answer.textContent = 'No supported match. Try a more specific product name. No payment requested.';
    } else if (r.status === 400) {
      answer.textContent = 'Use a single short goods description.';
    } else if (r.status === 402) {
      const offer = JSON.parse(atob(r.headers.get('payment-required'))).accepts.find(a =>
        a.payTo?.toLowerCase() === '0xae2634e709c454f2720c65a0b2f9ba168e431842' && a.network === 'eip155:8453' && a.asset?.toLowerCase() === '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' &&
        /^\d{1,12}$/.test(a.amount));
      if (!offer) throw Error();
      answer.textContent = 'Keyword match found. A signed shortlist costs ' + Number(offer.amount)/1e6 +
        ' USDC on Base. Nothing was paid. Copy this URL into your x402 client to request a quote.';
      request.textContent = url.href;
    } else throw Error();
  } catch {
    if (active === controller) answer.textContent = 'Coverage could not be checked. No payment sent. Please try again later.';
  } finally {
    clearTimeout(timer);
    if (active === controller) preview.disabled = !input.value.trim();
  }
};
reset();
