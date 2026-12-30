// Companion-service examples use the public quote fixtures. The independent
// owner check compares each method, price and endpoint against the live manifest.
const tasks = [
  ["GET /v1/token/verdict/*","Token safety on Base · Is this token a scam? Check warning signals"],
  ["GET /v1/wallet/dossier/*","Wallet risk and address activity on Base"],
  ["GET /v1/verify/payment/*","Verify a payment on Base and reconcile USDC transfers"],
  ["GET /v1/verify/token/*","Match a token symbol or address against the Base registry"],
  ["GET /v1/security/email/*","Email SPF DMARC checks and optional DKIM lookup"],
  ["GET /v1/security/tls/*","TLS certificate check and expiry"],
  ["GET /v1/security/typosquat/*","Lookalike domain and typosquatting signals"],
  ["GET /v1/validate/iban/*","IBAN validation and bank account format"],
  ["GET /v1/validate/vat/*","EU VAT number check and checksum"],
  ["GET /v1/validate/bic/*","SWIFT and BIC bank code validation"],
  ["GET /v1/validate/lei/*","LEI validation for legal entity identifiers"],
  ["GET /v1/validate/isin/*","ISIN validation for securities"],
  ["POST /v1/batch/validate","Bulk GTIN barcode and IMO vessel list validation with duplicate detection, plus IBAN, VAT, BIC, ISIN and LEI"],
  ["POST /v1/doc/html-to-markdown","Convert HTML to Markdown"],
  ["POST /v1/doc/diff","Compare text documents for changes"],
  ["GET /v1/data/gas","Gas price on Base and L2 transaction fee estimates"],
  ["GET /v1/data/block","Latest Base block and timestamp"],
  ["GET /v1/data/supply/*","Token supply on Base"],
  ["GET /v1/data/activity/*","ERC-20 token transfer activity"],
  ["GET /v1/data/portfolio/*","Wallet balances and Base token portfolio"],
  ["GET /v1/gtin/validate","GTIN barcode validation for UPC and EAN","0.004","https://trade.chainverdict.xyz/v1/gtin/validate?code=4006381333931"],
  ["GET /v1/gtin/checkdigit","Calculate a missing GTIN barcode check digit","0.004","https://trade.chainverdict.xyz/v1/gtin/checkdigit?body=400638133393"],
  ["GET /v1/gtin/prefix","GS1 organisation for a GTIN barcode prefix","0.004","https://trade.chainverdict.xyz/v1/gtin/prefix?code=4006381333931"],
  ["GET /v1/sscc/validate","SSCC logistics unit validation","0.004","https://trade.chainverdict.xyz/v1/sscc/validate?code=106141411928374657"],
  ["GET /v1/container/validate","Shipping container number validation under ISO 6346","0.004","https://trade.chainverdict.xyz/v1/container/validate?code=CSQU3054383"],
  ["GET /v1/imo/validate","IMO vessel number validation for a ship","0.004","https://trade.chainverdict.xyz/v1/imo/validate?code=IMO%209074729"],
  ["GET /v1/gs1/decode","GS1 barcode decode for batch, lot and expiry via query string","0.006","https://trade.chainverdict.xyz/v1/gs1/decode?data=(01)04006381333931(17)261231(10)LOT1"],
  ["POST /v1/gs1/decode","GS1 barcode decode for batch, lot and expiry via JSON body","0.006","https://trade.chainverdict.xyz/v1/gs1/decode",{"data":"(01)04006381333931(17)261231(10)LOT1"}],
  ["GET /v1/hs/classify","HS code classification for customs tariff research","0.05","https://trade.chainverdict.xyz/v1/hs/classify?q=running%20shoes"],
  ["GET /v1/verdict","API uptime monitoring and x402 endpoint quality for a single API","0.03","https://pulse.chainverdict.xyz/v1/verdict?url=https%3A%2F%2Fchainverdict.xyz%2Fv1%2Fdata%2Fblock"],
  ["GET /v1/rankings","Compare x402 endpoint quality rankings","0.07","https://pulse.chainverdict.xyz/v1/rankings"],
  ["GET /v1/attest","Signed API observation report","0.12","https://pulse.chainverdict.xyz/v1/attest?url=https%3A%2F%2Fchainverdict.xyz%2Fv1%2Fdata%2Fblock"],
  ["GET /v1/feed","Bulk x402 API monitoring feed","0.15","https://pulse.chainverdict.xyz/v1/feed"],
  ["GET /v1/archive/full","Historical API observations and archive commitments","0.50","https://pulse.chainverdict.xyz/v1/archive/full"],
];
// Some agent directories only return the OpenAPI summary and price.
const taskNames = new Map(tasks.map(([key, task]) => [key, task]));
export function operationTitle(route) {
  const title = taskNames.get(route);
  if (!title) throw new Error('Missing catalogue title for ' + route);
  return title;
}

export function catalog(prices, examples) {
  const resources = tasks.map(([key, task, price, url, body]) => {
    const [method, path] = key.split(' ');
    if (!url) {
      const sample = examples[key];
      price = prices[key].slice(1);
      url = 'https://chainverdict.xyz' + path.replace('*',encodeURIComponent(sample.ex));
      body = sample.body;
    }
    const host = new URL(url).hostname;
    const service = host === 'chainverdict.xyz' ? 'ChainVerdict' : host === 'trade.chainverdict.xyz' ? 'TradeRails' : 'Pulse';
    return { task, service, method, priceUSDC:price, exampleUrl:url, ...(body ? {exampleBody:body} : {}) };
  });
  return { schema:'chainverdict.catalog.v1', network:'eip155:8453',
    usage:'Examples for unsigned x402 quotes. POST examples require application/json. Check the actual quote, input and recipient before authorizing any payment.',
    attribution:{optionalHeader:'X-ChainVerdict-Source',values:['bazaar','402index','x402scan','x402apis','agent402','agentcash','mcp','skill','website','github','glama','payapi','nitrograph','mcptry'],
      usage:'Optional on the paid retry. Use only a known source of discovery. Omit when unknown or for privacy. No identifiers.'},
    resources };
}
