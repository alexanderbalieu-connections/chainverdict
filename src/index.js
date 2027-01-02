import {shelfHandler} from './lib/shelf.js';
import {checkOrder,signedOrder,describeOrder} from './lib/reorder-contract.js';
import { checkReview, signedFields, describeBatch } from './lib/supplier-contract.js';
import { distribution, skillRoutes, indexes } from './distribution.js';
import { catalog, operationTitle } from './catalog.js';
import { outputFor } from './lib/offer-schema.js';
import { previewEmptyPost, blockPostPreview } from '../apps/traderails/lib/post-preview.js';
import { paidCors } from "./lib/paid-cors.js";
import { shortlist } from "./shortlist.js";
import { historyCache } from "./comparison-history.js";
import { pulseWebsite } from "./pulse-website.js";
import { settlementBuffer } from './lib/settlement-buffer.js';
import { settlementEvidence } from './lib/settlement-evidence.js';
import { rejectInvalidPaidPath } from './lib/reject-invalid-paid-path.js';
import { rejectPaidHead } from './lib/reject-paid-head.js';
import express from "express";
import TurndownService from "turndown";
import * as Diff from "diff";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { createFacilitatorConfig } from "@coinbase/x402";
import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { paidOperation } from './lib/paid-operation.js';
import { validateGtin, validateImo } from "../apps/traderails/src/identifiers.js";
import { validateIBAN, validateVAT, validateBIC } from "./lib/validators.js";
import { tokenVerdict, walletDossier } from "./lib/chain.js";
import { handleMcpRequest, isPaidMcpCall } from "./mcp-http.js";
import { validateLEI, validateISIN, verifyToken, verifyPayment } from "./lib/institutional.js";
import { signResponses, signingInfo } from "./lib/signing.js";
import { mirror402Body } from "./lib/mirror-402.js";
import { emailPosture, tlsPosture, typosquatCheck } from "./lib/security.js";
import { gasOracle, tokenSupply, tokenActivity, blockInfo, portfolio } from "./lib/onchain-data.js";
import { enrich } from "./lib/enrich.js";
import { evidenceMiddleware, methodologyDocument, METHODOLOGY_VERSION, noteBlockHeight } from "./evidence.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const __dir = dirname(fileURLToPath(import.meta.url));
const LANDING = readFileSync(join(__dir, "landing.html"), "utf8");

const app = express();

// Stable readiness path for the staged shared-host rollout.
app.get("/_portfolio/health", (_req, res) => res.json({ ok: true }));

app.set('trust proxy', true); // Render terminates TLS at its proxy; without this req.protocol is 'http' and CDP rejects the bazaar declaration
let mcpGate = null;
app.use(signResponses("/v1/"));
app.use(express.json({ limit: "2mb" }));
// Evidence layer: annotates /v1/* responses with checks, sources, freshness,
// confidence and limitations. Registered after signResponses so the Ed25519
// signature covers the evidence block too.
app.use(evidenceMiddleware());

// One canonical host. www and the apex both served identical JSON with no
// redirect between them, so agents, crawlers and link-shorteners each picked a
// different address for the same service.
app.use((req, res, next) => {
  // req.hostname, not req.headers.host: with trust proxy set this honours the
  // X-Forwarded-Host that Render and Cloudflare put in front, and it drops the
  // port. Reading the raw header gets the internal address behind the proxy.
  const host = req.hostname || "";
  const bare = host.slice(4);
  if (host.startsWith("www.") && bare.includes(".")) return res.redirect(301, "https://" + bare + req.originalUrl);
  next();
});

// CORS on the public documents. A discovery document a browser cannot read is
// not discoverable: an agent running in a page — or this portfolio's own status
// dashboard — got an opaque CORS failure instead of the spec, while x402pulse,
// which sets the header, was readable. These are public documents with no
// credentials and no side effects; there is nothing here to protect.
const PUBLIC_DOCS = new Set([
  ...skillRoutes, ...indexes,
  "/", "/catalog.json", "/compare/history.json", "/compare/shortlist.json", "/openapi.json", "/llms.txt", "/health", "/robots.txt", "/sitemap.xml",
  "/.well-known/x402", "/.well-known/x402.json", "/v1/methodology",
]);
app.use((req, res, next) => {
  if (!PUBLIC_DOCS.has(req.path)) return next();
  res.set("access-control-allow-origin", "*");
  // A GET carrying any header outside the CORS safelist — cache-control, for one —
  // is not a simple request: the browser sends an OPTIONS preflight first and
  // refuses to make the real call unless that preflight answers with these. The
  // allow-origin header above was correct and unreachable, because nothing here
  // answered the preflight. Measured, not guessed: OPTIONS returned 200 with no
  // CORS headers at all while GET returned them fine.
  res.set("access-control-allow-headers", "*");
  res.set("access-control-allow-methods", "GET, HEAD, OPTIONS");
  res.set("access-control-max-age", "86400");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const PAY_TO = process.env.PAY_TO_ADDRESS;            // your Base wallet (public address only)
const RAW_NET = process.env.X402_NETWORK || "base";
const NETWORK = RAW_NET === "base" ? "eip155:8453" : RAW_NET === "base-sepolia" ? "eip155:84532" : RAW_NET; // CAIP-2 (x402 v2)
const FACILITATOR_URL = process.env.FACILITATOR_URL || "https://x402.org/facilitator";
const USE_CDP = !!(process.env.CDP_API_KEY_ID && process.env.CDP_API_KEY_SECRET);
const X402_ENABLED = process.env.X402_ENABLED !== "false";

// ---- Pricing (USDC) — tune freely, redeploys in seconds ----
// NOTE: x402 middleware matches "*" wildcards (not ":param").
const PRICE = (k) => (PRICES[k] || "see /.well-known/x402.json").replace("$", "$");
const PRICES = {
  "GET /v1/token/verdict/*": "$0.01",
  "GET /v1/wallet/dossier/*": "$0.01",
  "GET /v1/validate/iban/*": "$0.001",
  "GET /v1/validate/vat/*": "$0.001",
  "GET /v1/validate/bic/*": "$0.001",
  "POST /v1/doc/html-to-markdown": "$0.002",
  "POST /v1/doc/diff": "$0.002",
  "POST /mcp": "$0.005",
  "GET /v1/verify/payment/*": "$0.02",
  "GET /v1/verify/token/*": "$0.005",
  "GET /v1/validate/lei/*": "$0.002",
  "GET /v1/validate/isin/*": "$0.001",
  "POST /v1/batch/validate": "$0.10",
  "GET /v1/security/email/*": "$0.01",
  "GET /v1/security/tls/*": "$0.01",
  "GET /v1/security/typosquat/*": "$0.005",
  "GET /v1/data/gas": "$0.002",
  "GET /v1/data/block": "$0.001",
  "GET /v1/data/supply/*": "$0.003",
  "GET /v1/data/activity/*": "$0.005",
  "GET /v1/data/portfolio/*": "$0.004"
};


// ---- Bazaar discovery metadata -------------------------------------------------
// The CDP facilitator only catalogs a route if it declares extensions.bazaar.
// Each entry gives the real path-parameter name, a working example value, and the
// output shape so an agent can call the endpoint correctly without guessing.
const BAZAAR_ROUTES = {
  "GET /v1/token/verdict/*":     { p: "address", ex: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", d: "ERC-20 token contract address on Base", out: { verdict: "hold", score: 80 } },
  "GET /v1/wallet/dossier/*":    { p: "address", ex: "0xAe2634E709c454f2720C65A0b2F9ba168e431842", d: "Base address (EOA or contract)", out: { type: "eoa", flags: [] } },
  "GET /v1/validate/iban/*":     { p: "iban",    ex: "DE89370400440532013000", d: "IBAN incl. country prefix", out: { valid: true } },
  "GET /v1/validate/vat/*":      { p: "vat",     ex: "DE123456789", d: "EU VAT number incl. country prefix", out: { valid: true } },
  "GET /v1/validate/bic/*":      { p: "bic",     ex: "DEUTDEFF", d: "BIC/SWIFT code, 8 or 11 chars", out: { valid: true } },
  "GET /v1/verify/payment/*":    { p: "tx",      ex: "0x94efa7ccb96a6e906f5a8bb511b63c44cbaf98239d368ac2d428a8c176578082", d: "Base transaction hash", out: { confirmations: 12 } },
  "GET /v1/verify/token/*":      { p: "q",       ex: "USDC", d: "Token contract address or symbol", out: { canonical: true } },
  "GET /v1/validate/lei/*":      { p: "lei",     ex: "5299000J2N45DDNE4Y28", d: "20-character LEI (ISO 17442)", out: { valid: true } },
  "GET /v1/validate/isin/*":     { p: "isin",    ex: "US0378331005", d: "12-character ISIN (ISO 6166)", out: { valid: true } },
  "GET /v1/security/email/*":    { p: "domain",  ex: "example.com", d: "Domain to check SPF/DMARC/DKIM", out: { checks: { spf: {present:true}, dmarc: {present:true} } } },
  "GET /v1/security/tls/*":      { p: "domain",  ex: "example.com", d: "Hostname to probe over TLS", out: { tls_authorized: true, days_to_expiry: 34 } },
  "GET /v1/security/typosquat/*":{ p: "domain",  ex: "c0inbase.com", d: "Domain to analyse for brand impersonation", out: { suspicious: true } },
  "GET /v1/data/supply/*":       { p: "addr",    ex: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", d: "ERC-20 contract address on Base", out: { total_supply: "1000000" } },
  "GET /v1/data/activity/*":     { p: "addr",    ex: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", d: "ERC-20 contract address on Base", out: { transfer_count: 42 } },
  "GET /v1/data/portfolio/*":    { p: "addr",    ex: "0xAe2634E709c454f2720C65A0b2F9ba168e431842", d: "Base address to read balances for", out: { eth_balance: "0.5" } },
  "GET /v1/data/gas":            { out: { chain: "base", block: 41234567, base_fee_gwei: 0.004 } },
  "GET /v1/data/block":          { out: { number: 41234567 } },
  "POST /v1/doc/html-to-markdown": { body: { html: "<h1>Hello</h1>" }, out: { markdown: "# Hello" } },
  "POST /v1/doc/diff":           { body: { a: "line one", b: "line two" }, out: { identical: false } },
  "POST /v1/batch/validate":     { body: { items: [{ type: "gtin", value: "4006381333931" }] }, out: { summary: { total: 1, valid: 1, invalid: 0, errors: 0, gtin: { total: 1, uniqueValid: 1, duplicates: 0 } } } },
};

// ---- Bazaar route descriptions -------------------------------------------------
// This is the text an agent reads in the Bazaar catalog when deciding whether to
// call an endpoint, so it states what the check actually does, what it returns,
// and — where it matters — what it does NOT establish. Kept separate from the
// `d` fields above, which describe the path PARAMETER, not the route.
const ROUTE_DESCRIPTIONS = {
  "GET /v1/token/verdict/*":
    "Is this token a scam? Check a Base ERC-20 contract for token safety warning signs using bytecode, ownership and metadata. Returns a heuristic score, verdict and reasons. No trade simulation or audit. It cannot certify safety or detect every scam.",
  "GET /v1/wallet/dossier/*":
    "Base wallet risk profile for a payer or recipient. Reports account type, ETH balance, transaction count, activity band and behavioural flags. Activity cannot verify identity or intent.",
  "GET /v1/verify/payment/*":
    "Verify a payment on Base by transaction hash. Reports receipt status, confirmations and ERC-20 transfer details for reconciliation. An on-chain payment alone cannot establish delivery.",
  "GET /v1/verify/token/*":
    "Resolve a token symbol or contract address to the canonical Base contract, so an agent swapping or accepting 'USDC' gets the real one. Catches lookalike and impostor contracts sharing a symbol.",
  "GET /v1/validate/iban/*":
    "IBAN validation for bank transfer forms and payment files. Check the country length, character format and MOD 97 checksum of one international bank account number. Does not verify ownership or whether an account is open.",
  "GET /v1/validate/vat/*":
    "Validate an EU VAT number's structure and per-country check digits. Format only — no VIES lookup, so it does not confirm the registration is active or belongs to the named trader.",
  "GET /v1/validate/bic/*":
    "Validate a BIC/SWIFT code against ISO 9362: 8 or 11 characters, bank and country segments, location and branch codes. Structural only; does not confirm the institution is reachable.",
  "GET /v1/validate/lei/*":
    "Validate a Legal Entity Identifier against ISO 17442: 20 characters, allowed character set and mod-97 check digits. Structural only — no GLEIF registry lookup, so it does not confirm the LEI is issued or active.",
  "GET /v1/validate/isin/*":
    "Validate an ISIN against ISO 6166: country prefix, 9-character NSIN and Luhn check digit. Structural only; does not confirm the instrument exists or is tradeable.",
  "POST /v1/batch/validate":
    "Check up to 500 identifiers per import. GTIN barcode check digits and duplicate detection across UPC, EAN and GTIN-14. Vessel imports support duplicate detection and check digits for seven-digit IMO ship numbers. Each item has a type and text value. Also supports IBAN, VAT, BIC, LEI and ISIN. Structural checks only.",
  "GET /v1/security/email/*":
    "Check email SPF and DMARC records for a domain using live DNS. Supply a DKIM selector for an optional key lookup. These records cannot prove who sent a particular message.",
  "GET /v1/security/tls/*":
    "TLS certificate check for a hostname. Reports certificate issuer, expiry, authorization status and protocol at the time of the check.",
  "GET /v1/security/typosquat/*":
    "Analyse a domain for brand impersonation: homoglyph substitution, character insertion and omission, TLD swaps and known-brand proximity. Returns a suspicion verdict with the specific patterns matched. Heuristic — a match is a reason to check, not proof of intent.",
  "POST /v1/doc/html-to-markdown":
    "Convert an HTML document to clean Markdown for LLM ingestion: strips scripts, styles and navigation chrome, preserves headings, lists, tables and links. Deterministic for identical input.",
  "POST /v1/doc/diff":
    "Structured diff of two text blocks: per-line additions, deletions and changes, plus an identical flag. Use it to detect whether a contract, policy or spec changed between two fetches.",
  "GET /v1/data/portfolio/*":
    "Native ETH and ERC-20 token balances for a Base address in one call, read live from chain at a stated block height.",
  "GET /v1/data/activity/*":
    "Recent transfer activity for an ERC-20 on Base: transfer count and volume over the sampled window, for judging whether a token is actually in use. Live chain read.",
  "GET /v1/data/supply/*":
    "Total and circulating supply for an ERC-20 on Base, read live from chain with decimals applied and the block height returned.",
  "GET /v1/data/gas":
    "Base gas price and fee estimates for L2 execution. Check the gas price Base applications can use for transaction planning. Read the current block, base fee and recent range with priority fee estimates when available. Covers Base layer 2 execution only. Excludes L1 data fees.",
  "GET /v1/data/block":
    "Latest Base block: number, timestamp and hash. The cheapest call on the service — useful as a liveness and connectivity check.",
};
function bazaarRouteKey(route) {
  const meta = BAZAAR_ROUTES[route];
  return meta?.p ? route.replace(/\/\*$/, `/:${meta.p}`) : route;
}

function bazaarExtensionFor(route) {
  const meta = BAZAAR_ROUTES[route];
  if (!meta) return undefined;
  try {
    if (meta.body) {
      return declareDiscoveryExtension({
        bodyType: "json",
        input: meta.body,
        inputSchema: { type: 'object', required: Object.keys(meta.body),
          properties: Object.fromEntries(Object.keys(meta.body).map(k => [k, k === 'items' ?
            { type: 'array', minItems: 1, maxItems: 500, items: { type:'object', required:['type','value'],
              properties:{ type:{ type:'string', description:'Supported identifiers include '+[...batchValidators.keys()].join(', ') }, value:{type:'string'} } } } :
            { type:'string' }])) },
        output: outputFor(meta.out),
      });
    }
    if (meta.p) {
      return declareDiscoveryExtension({
        pathParams: { [meta.p]: meta.ex },
        pathParamsSchema: { type: "object", properties: { [meta.p]: { type: "string", description: meta.d } }, required: [meta.p] },
        output: outputFor(meta.out),
      });
    }
    return declareDiscoveryExtension({
      output: outputFor(meta.out),
    });
  } catch (e) {
    console.error(`bazaar declaration failed for ${route}:`, e.message);
    return undefined;
  }
}

const settlementRecords = settlementBuffer();
settlementRecords.install(app);
const settlements = settlementEvidence({ service: 'chainverdict', logAttempt: line => { settlementRecords.attempt(line); console.log(line); }, onRecord: r => settlementRecords.add(r), routeKeys: Object.keys(PRICES) });
app.use(paidCors(Object.keys(PRICES).filter(route => route !== "POST /mcp")));
app.use(settlements.middleware);
app.use(rejectPaidHead(Object.keys(PRICES)));
const batchValidators = new Map(Object.entries({
  iban: validateIBAN, vat: validateVAT, bic: validateBIC, lei: validateLEI, isin: validateISIN, gtin: validateGtin, imo: raw => validateImo(raw.trim()),
}));
const batchType = item => typeof item?.type === "string" ? item.type.toLowerCase() : "";

// Both the OpenAPI and Bazaar route spellings can advertise a price without a value.
// Never send a signed template to the SDK, even with an empty payment header.
const checkPaidPath = rejectInvalidPaidPath(BAZAAR_ROUTES);
const advertisedPaths = new Map();
const specPaths = Object.keys(openapiSpec().paths);
for (const [route,meta] of Object.entries(BAZAAR_ROUTES)) {
  if (!meta.p) continue;
  const prefix = route.slice(4,-1);
  const example = 'https://chainverdict.xyz' + prefix + encodeURIComponent(meta.ex);
  const openapi = specPaths.find(p => p.startsWith(prefix+'{'));
  if (openapi) advertisedPaths.set(openapi, example);
  advertisedPaths.set(bazaarRouteKey(route).slice(4), example);
}
app.use((req, res, next) => {
  if (X402_ENABLED && req.method === 'GET' && !req.originalUrl.includes('?') &&
      req.get('payment-signature') === undefined && req.get('x-payment') === undefined) {
    const path = req.path.replace(/%7B/gi, '{').replace(/%7D/gi, '}').replace(/%3A/gi, ':');
    if (advertisedPaths.has(path)) {
      res.set('Link', '<'+advertisedPaths.get(path)+'>; rel="example"');
      res.set('Cache-Control', 'no-store');
      res.set('X-ChainVerdict-Discovery', 'quote-only; replace path parameter before signing');
      res.locals.templateQuote = true;
      return next();
    }
  }
  return checkPaidPath(req, res, next);
});

// Reject malformed request bodies before asking the buyer to sign.
app.post("/v1/batch/validate", checkReview, checkOrder, (req, res, next) => {
  if (X402_ENABLED && previewEmptyPost(req, res)) return next();
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: "body.items (array) required, e.g. [{type:'iban',value:'...'}]" });
  if (items.length > 500) return res.status(400).json({ error: "max 500 items per batch" });
  if (req.body.supplierReview || res.locals.orderReport) return next();
  if (!items.some(item => batchValidators.has(batchType(item))))
    return res.status(400).json({ error: "No supported identifiers", supported: [...batchValidators.keys()] });
  const badImo = items.findIndex(item => batchType(item) === "imo" &&
    (typeof item.value !== "string" || item.value.length > 64 ||
     !/^(?:IMO)?\d{7}$/i.test(item.value.trim().replace(/[\s-]/g, "")) ||
     !/^(?:IMO)?[\s\d-]+$/i.test(item.value.trim())));
  if (badImo !== -1) return res.status(400).json({ error: "Send each seven-digit ship number as text, optionally prefixed IMO. Other formats are unsupported.", index: badImo });
  const bad = items.findIndex(item => batchType(item) === "gtin" &&
    (typeof item.value !== "string" || !item.value.trim() || item.value.length > 64));
  if (bad !== -1) return res.status(400).json({ error: "Send each GTIN as text (1–64 characters). Preserve leading zeros.", index: bad });
  next();
});
app.post("/v1/doc/html-to-markdown", (req, res, next) => {
  if (X402_ENABLED && previewEmptyPost(req, res)) return next();
  const html = req.body?.html;
  if (typeof html !== "string") return res.status(400).json({ error: "body.html (string) required" });
  next();
});
app.post("/v1/doc/diff", (req, res, next) => {
  if (X402_ENABLED && previewEmptyPost(req, res)) return next();
  const { a, b } = req.body || {};
  if (typeof a !== "string" || typeof b !== "string")
    return res.status(400).json({ error: "body.a and body.b (strings) required" });
  next();
});

if (X402_ENABLED) {
  if (!PAY_TO) { console.error("PAY_TO_ADDRESS is required when X402_ENABLED"); process.exit(1); }
  const facilitatorClient = USE_CDP
    ? new HTTPFacilitatorClient(createFacilitatorConfig(process.env.CDP_API_KEY_ID, process.env.CDP_API_KEY_SECRET))
    : new HTTPFacilitatorClient({ url: FACILITATOR_URL });
  const resourceServer = new x402ResourceServer(facilitatorClient).register(NETWORK, new ExactEvmScheme());
  settlements.attach(resourceServer);
  const routes = Object.fromEntries(
    Object.entries(PRICES).filter(([r]) => r !== "POST /mcp")
      .map(([route, price]) => {
        const cfg = { accepts: { scheme: "exact", price, network: NETWORK, payTo: PAY_TO }, mimeType: "application/json" };
        const ext = bazaarExtensionFor(route);
        if (ext) cfg.extensions = ext;
        const desc = ROUTE_DESCRIPTIONS[route] || BAZAAR_ROUTES[route]?.d;
        cfg.description = ROUTE_DESCRIPTIONS[route] || (desc ? `${route} - ${desc}` : route);
        return [bazaarRouteKey(route), cfg];
      })
  );
  const declared = Object.values(routes).filter(r => r.extensions?.bazaar).length;
  console.log(`bazaar discovery declared on ${declared}/${Object.keys(routes).length} routes`);
  app.use(mirror402Body());
  app.use(paymentMiddleware(routes, resourceServer, undefined, undefined, true));
  app.use(blockPostPreview);
  // Defense in depth if an SDK update ever passes an unsigned template through.
  app.use((req, res, next) => res.locals.templateQuote ? checkPaidPath(req, res, next) : next());
  mcpGate = paymentMiddleware({ "POST /mcp": { accepts: { scheme: "exact", price: PRICES["POST /mcp"], network: NETWORK, payTo: PAY_TO }, mimeType: "application/json" } },
    resourceServer, undefined, undefined, false);
  console.log(`x402 enabled → payments to ${PAY_TO} on ${NETWORK} via ${USE_CDP ? "Coinbase CDP facilitator" : FACILITATOR_URL}`);
} else {
  console.log("x402 DISABLED (free mode for local testing)");
}

// ---- Free discovery endpoints (agents & humans) ----
app.use(pulseWebsite);
// The shell and catalogue are public. Sales require the existing authenticated Pulse API.
app.get(['/owner','/owner.css','/owner.mjs','/owner-products.mjs','/owner-report.mjs'], (req,res)=>{
  res.set({
    'Cache-Control':'private, no-store',
    'X-Robots-Tag':'noindex, nofollow',
    'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
  });
  const page=req.path.toLowerCase().replace(/\/$/,'');
  res.sendFile(page==='/owner'?'owner.html':page.slice(1),{root:__dir});
});

const recentHistory = historyCache();
app.get("/shortlist.js", (_req, res) => res.sendFile("shortlist.js", { root: __dir }));
app.get("/compare/shortlist.json", async (_req, res) => {
  try {
    const data = await recentHistory();
    if (data.today !== new Date().toISOString().slice(0,10)) throw Error('UTC rollover');
    res.set('Cache-Control','public, max-age=60, must-revalidate').json(shortlist(data));
  } catch {
    res.set('Retry-After','60').status(503).json({error:'Recent checked observations unavailable'});
  }
});
app.get("/compare", (_req, res) => res.sendFile("compare.html", { root: __dir }));
app.get("/pulse-watch.mjs", (_req, res) => res.download(join(__dir, "../scripts/pulse-watch.mjs"), "pulse-watch.mjs"));
app.get("/compare.js", (_req, res) => res.sendFile("compare.js", { root: __dir }));
app.get("/hs-check.js", (_req, res) => res.sendFile("hs-check.js", { root: __dir }));
app.get("/compare/history.json", async (_req, res) => {
  try {
    const data = await recentHistory();
    res.set("Cache-Control", "public, max-age=60, must-revalidate").json(data);
  } catch {
    res.set("Retry-After", "60").status(503).json({error: "No checked recent data available"});
  }
});
app.get("/shelf.json",shelfHandler());
app.get("/shelf.js",(_req,res)=>res.sendFile("shelf.js",{root:__dir}));
app.get("/shelf",(_req,res)=>{
  res.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  res.set("Referrer-Policy","no-referrer");
  res.sendFile("shelf.html",{root:__dir});
});
app.get(["/supplier","/reorder"], (req, res) => {
  res.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
  res.set("Referrer-Policy","no-referrer");
  res.sendFile(req.path.replace(/\/$/,"").toLowerCase()==="/reorder" ? "reorder.html" : "supplier.html", { root: __dir });
});
for (const asset of ["supplier.mjs","supplier-ui.js","supplier.css","reorder.mjs","reorder-ui.js","reorder-proof.mjs","reorder.css"]) {
  app.get("/"+asset, (_req,res)=>res.sendFile(asset,{root:__dir}));
}
app.get("/vessels", (_req, res) => res.sendFile("vessels.html", { root: __dir }));
app.get("/barcodes", (_req, res) => res.sendFile("barcodes.html", { root: __dir }));
app.get("/barcodes.js", (_req, res) => res.sendFile("barcodes.js", { root: __dir }));
app.get("/traderails", (_req, res) => res.sendFile("traderails.html", { root: __dir }));

app.get("/", (req, res) => {
  res.set("Link", '</.well-known/api-catalog>; rel="api-catalog", </SKILL.md>; rel="alternate"; type="text/markdown"');
  if ((req.headers.accept || "").includes("text/html")) return res.type("html").send(LANDING);
  res.json({
  service: "ChainVerdict",
  homepage: "https://chainverdict.xyz",
  catalog: "https://chainverdict.xyz/catalog.json",
  skill: "https://chainverdict.xyz/SKILL.md",
  compare: "https://chainverdict.xyz/compare",
  dailyShortlist: "https://chainverdict.xyz/compare/shortlist.json",
  barcodes: "https://chainverdict.xyz/barcodes",
  vesselImports: "https://chainverdict.xyz/vessels",
  purchaseEvidence: "https://chainverdict.xyz/pulse/purchase-evidence.html",
  description: "Repeatable checks on tokens, wallets, payments, identifiers and domains for software using crypto payments. Each result explains the sources, freshness and limitations. Observations do not establish trustworthiness, safety or successful delivery.",
  payment: { protocol: "x402", network: NETWORK, currency: "USDC" },
  // POST /mcp is filtered out of the resource lists in x402.json (line ~312) and
  // openapi.json because it is a transport, not a resource: tools/list is free
  // and only an actual tool call reaches the payment gate. This descriptor did
  // not filter it, so the root advertised 23 routes while every other surface
  // advertised 22 — the same intent written in two places and forgotten in a
  // third. MCP is still advertised, one line below, as a capability rather than
  // as something an agent can buy for $0.005 and get a result back.
  endpoints: Object.entries(PRICES).filter(([r]) => r !== "POST /mcp").map(([route, price]) => ({ route, price })),
  openapi: "/openapi.json",
  mcp: "/mcp",
  llms: "/llms.txt",
  methodology: "/v1/methodology",
  methodologyVersion: METHODOLOGY_VERSION,
  attestation: "https://pulse.chainverdict.xyz/v1/attestations/latest?url=https://chainverdict.xyz/v1/data/block",
  x402_discovery: "/.well-known/x402.json",
  health: "/health"
  });
});
distribution(app);
const publicCatalog = catalog(PRICES, BAZAAR_ROUTES);
app.get("/catalog.json", (_req, res) => res.json(publicCatalog));
app.get("/find.js", (_req, res) => res.sendFile("find.js", { root: __dir }));
app.get("/brand.css", (_req, res) => res.sendFile("brand.css", { root: __dir }));
app.get("/service-information", (_req, res) => res.sendFile("service-information.html", { root: __dir }));
app.get("/health", (_req, res) => res.json({ ok: true, ts: Date.now(), methodologyVersion: METHODOLOGY_VERSION }));
// Public methodology: what each endpoint checks, its sources, freshness model,
// confidence basis and limitations. Free by design — buyers should be able to
// audit how a verdict is produced before paying for one.
app.get("/v1/methodology", (_req, res) => res.json(methodologyDocument()));
app.get("/openapi.json", (_req, res) => res.json(openapiSpec()));

// A service whose whole strategy is being discovered was publishing no crawler
// policy at all: both of these returned 404. Nothing here is private, and the
// agent-readable entry points are named explicitly rather than left to be found.
app.get("/robots.txt", (_req, res) => res.type("text/plain").send(
`User-agent: *
Allow: /

# Agent-readable entry points
# llms.txt:   https://chainverdict.xyz/llms.txt
# OpenAPI:    https://chainverdict.xyz/openapi.json
# x402:       https://chainverdict.xyz/.well-known/x402.json
# Methodology:https://chainverdict.xyz/v1/methodology

Sitemap: https://chainverdict.xyz/sitemap.xml
`));
app.get("/sitemap.xml", (_req, res) => res.type("application/xml").send(
`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${["/", "/compare", "/supplier", "/reorder", "/shelf", "/barcodes", "/vessels", "/traderails", "/service-information", "/pulse/", "/pulse/evidence.html", "/pulse/inspector.html", "/pulse/purchase-evidence.html", "/pulse/status.html", "/pulse/verify.html", "/pulse/collection-method.html", "/pulse/comparison.html", "/pulse/evidence-example.html", "/llms.txt", "/openapi.json", "/.well-known/x402.json", "/v1/methodology"]
  .map((u) => `  <url><loc>https://chainverdict.xyz${u}</loc></url>`).join("\n")}
</urlset>
`));
// CORS: the verifier page at pulse.chainverdict.xyz/verify fetches published keys
// from every service. A public signing key is public by definition — without
// this header the browser blocks the fetch and receipts from this service
// silently appear unverifiable.
app.get('/.well-known/402index-verify.txt', (_req, res) => res.type('text/plain').send('49dbd0133d6e76080a3b3131ab2ecdce5939f962eeb61ea93054e32edad585af'));
// Public provider challenge tied to the project mailbox.
app.get('/.well-known/x402apis.txt', (_req, res) => res.type('text/plain').send('K8WdLVSSRL5vzOnkTi4GyeXMgvUD_FMv'));
app.get("/.well-known/signing-key.json", (_req, res) => {
  res.set("access-control-allow-origin", "*");
  res.json(signingInfo());
});
// One portfolio manifest, maintained in a single place rather than copied here.
app.get("/.well-known/portfolio.json", (_req, res) =>
  res.redirect(302, "https://pulse.chainverdict.xyz/.well-known/portfolio.json"));

app.get("/llms.txt", (_req, res) => res.type("text/plain").send(
`# ChainVerdict
> Agent guide https://chainverdict.xyz/SKILL.md and free MCP search find_service at https://chainverdict.xyz/mcp
> All three services with methods, prices and unsigned request examples: https://chainverdict.xyz/catalog.json
> GS1 barcode decoding supports both GET with a data query and POST with a JSON data field at https://trade.chainverdict.xyz/v1/gs1/decode.
> Evidence-backed checks an autonomous agent runs before a proposed payment.
> Profile a recipient address, verify a token is canonical, confirm a payment settled,
> validate an IBAN/VAT/BIC/LEI/ISIN, or check a domain's email/TLS posture — in one call, with no account.
>
> Every paid response carries a machine-readable _evidence object: checksPerformed, dataSources, freshness
> (with explicit stale-data risk), an ordinal assurance level, limitations, and whether human approval is recommended.
> Assurance is ordinal, never numeric: a number would imply a calibration that has not been performed.
> Responses carry an Ed25519 signature in an x-signature header over canonical JSON + '|' + x-signed-at;
> the public key is base64 SPKI at /.well-known/signing-key.json, which states the exact recipe. This is not
> the compact-JWS form the other services use; https://chainverdict.xyz/pulse/verify.html checks both forms.
> Methodology is public and free to read: https://chainverdict.xyz/v1/methodology
>
> Honest scope: these are informational signals for decision support. They are NOT regulated financial, legal or
> compliance advice, and the absence of a negative signal is never a guarantee of safety.
>
> Billing is per call in USDC on Base (x402) — no API keys, no signup, no subscription.

## Product focus
Before an agent buys: https://chainverdict.xyz/pulse/purchase-evidence.html
Free local selected Base-USDC policy comparison plus a separate new dataset of sampled option fingerprints and x401 envelope counts. No purchase execution or credential verification; first day partial, no backfill.
Existing Pulse feed/archive supply reusable bundles; read their live quotes. Cache within your own freshness policy.
Original archive checker: https://pulse.chainverdict.xyz/evidence.html
## Check a supplier quote or catalogue
Grocery shelf prices (free): https://chainverdict.xyz/shelf and https://chainverdict.xyz/shelf.json?gtin=3017620422003&country=FR · Open Prices by Open Food Facts, ODbL. Historical only. Check status, dates and sample sizes. No automatic order approval.
Purchasing decisions: https://chainverdict.xyz/reorder and offline Node client https://chainverdict.xyz/reorder.mjs. Match buyer-provided quotes and recent retail prices by GTIN, check packs and calculate reorder ceilings after freight and fees. Optional signed recalculation via POST /v1/batch/validate with reorderReview, 0.10 USDC on Base for 1–500 lines. Shares commercial terms. Never auto-pay or auto-order.
Supplier catalogue changes: https://chainverdict.xyz/supplier and offline Node client https://chainverdict.xyz/supplier.mjs. Compare two supplier files locally. Optional signed GTIN transitions via POST /v1/batch/validate with supplierReview. Inspect the quote and require approval before paying.

## Compare two x402 providers before routing a batch
Free daily GET https://chainverdict.xyz/compare/shortlist.json for web search, Base gas and weather forecast APIs. Require a current asOfUTC. Inspect groups[].providers[].signal, latest and baseline. An offer_rate_fell flag calls for a review before the next batch. Never switch or pay on this flag alone. A verdictQuote link requests a separate 0.03 USDC Pulse offer. No samples means unknown.
Free comparison https://chainverdict.xyz/compare and JSON https://chainverdict.xyz/compare/history.json
Join days[].rows by exact url on shared dates only. p = unpaid probes, v = parsable offers, l = daily mean milliseconds, self = same operator as Pulse. Missing samples are unknown. GET-only probes can miss POST or parameterised routes. Inspect skipped days. Record hashes are checked against Pulse roots, not independently authenticated.
For a local watchlist diff, see https://chainverdict.xyz/compare#buy and https://chainverdict.xyz/pulse-watch.mjs (no wallet or network needed for the script).
For a watchlist, inspect https://pulse.chainverdict.xyz/v1/feed/sample then request GET https://pulse.chainverdict.xyz/v1/feed for a paid snapshot. Check each lastProbeTs against your freshness limit. For a fresh individual probe use Verdict.
GET https://pulse.chainverdict.xyz/v1/verdict?url=https%3A%2F%2Fchainverdict.xyz%2Fv1%2Fdata%2Fblock
Replace url with each percent-encoded endpoint. Inspect the unpaid 402 quote before authorizing each request.
Compare verdict.metrics.probes, firstProbeTs and lastProbeTs before comparing availability and latencyP95Ms. Review verdict.flags for payment changes. Sparse or disjoint samples are inconclusive. Prepayment observations cannot establish paid delivery.
## Find candidate Harmonized System headings
GET https://trade.chainverdict.xyz/v1/hs/classify?q=cotton%20t-shirt
The bare HS URL advertises terms only. Before signing, supply q with an English goods description and request a new quote. The 35-heading subset uses keyword matches. Invalid input returns 400 and unsupported descriptions return 422 before payment. Review the 402 offer before a paid retry. Confirm the heading against the applicable tariff before filing.
TradeRails is active with no scheduled retirement. Lifecycle notice at https://trade.chainverdict.xyz/retirement.json

## Input privacy
Literal OpenAPI paths with braces return price previews only. Replace parameters and request a new quote before signing. Signed placeholders are rejected without verification or settlement.
Identifier GET routes put the submitted value in the URL. URLs can appear in browser history and intermediary logs. Do not send sensitive account details merely to try the service; prefer local validation when confidentiality is required.

## Paid endpoints (x402, USDC on Base)
- GET https://chainverdict.xyz/v1/token/verdict/{address} — token safety verdict on Base, ${PRICE("GET /v1/token/verdict/*")}
- GET https://chainverdict.xyz/v1/wallet/dossier/{address} — wallet profile, ${PRICE("GET /v1/wallet/dossier/*")}
- GET https://chainverdict.xyz/v1/data/gas — Base gas oracle (recent mined fees, priority percentiles and L2 execution scenarios when available, excludes L1 data fees), ${PRICE("GET /v1/data/gas")}
- GET https://chainverdict.xyz/v1/data/block — latest Base block info & utilization, ${PRICE("GET /v1/data/block")}
- GET https://chainverdict.xyz/v1/data/supply/{token} — token supply & burn distribution on Base, ${PRICE("GET /v1/data/supply/*")}
- GET https://chainverdict.xyz/v1/data/activity/{token} — recent transfer count/volume/unique wallets, ${PRICE("GET /v1/data/activity/*")}
- GET https://chainverdict.xyz/v1/data/portfolio/{address} — ETH + canonical token balances, ${PRICE("GET /v1/data/portfolio/*")}
- GET https://chainverdict.xyz/v1/security/email/{domain} — SPF/DMARC/DKIM email-spoofing posture, ${PRICE("GET /v1/security/email/*")}
- GET https://chainverdict.xyz/v1/security/tls/{domain} — live TLS certificate validity/expiry check, ${PRICE("GET /v1/security/tls/*")}
- GET https://chainverdict.xyz/v1/security/typosquat/{domain} — brand look-alike/homoglyph structural check, ${PRICE("GET /v1/security/typosquat/*")}
- POST https://chainverdict.xyz/v1/batch/validate — batch-validate up to 500 GTIN/IMO/IBAN/VAT/BIC/LEI/ISIN items, ${PRICE("POST /v1/batch/validate")} per file of up to 500 rows. POST JSON {"items":[{"type":"gtin","value":"4006381333931"}]}. Preserve leading zeros. Each duplicateOf is the zero-based index of the first matching valid GTIN in this request. Check digits and duplicates only, no registry lookup. https://chainverdict.xyz/barcodes
  For vessel lists, send {"items":[{"type":"imo","value":"IMO 9074729"},{"type":"imo","value":"9074729"}]}. Check results[].valid and duplicateOf (zero-based), summary.imo and detail.normalized. Seven-digit checksum only. No vessel identity or registration check. https://chainverdict.xyz/vessels
- GET https://chainverdict.xyz/v1/verify/payment/{txhash} — on-chain ERC-20 settlement verification on Base, ${PRICE("GET /v1/verify/payment/*")}
- GET https://chainverdict.xyz/v1/verify/token/{addressOrSymbol} — canonical token verification on Base, ${PRICE("GET /v1/verify/token/*")}
- GET https://chainverdict.xyz/v1/validate/lei/{lei} — ISO 17442 LEI validation, ${PRICE("GET /v1/validate/lei/*")}
- GET https://chainverdict.xyz/v1/validate/isin/{isin} — ISO 6166 ISIN validation, ${PRICE("GET /v1/validate/isin/*")}
- GET https://chainverdict.xyz/v1/validate/iban/{iban} — IBAN mod-97 validation, ${PRICE("GET /v1/validate/iban/*")}
- GET https://chainverdict.xyz/v1/validate/vat/{vat} — EU VAT format+checksum validation, ${PRICE("GET /v1/validate/vat/*")}
- GET https://chainverdict.xyz/v1/validate/bic/{bic} — BIC/SWIFT validation, ${PRICE("GET /v1/validate/bic/*")}
- POST https://chainverdict.xyz/v1/doc/html-to-markdown — HTML to Markdown, ${PRICE("POST /v1/doc/html-to-markdown")}
- POST https://chainverdict.xyz/v1/doc/diff — structured text diff, ${PRICE("POST /v1/doc/diff")}

## Free integration example
- https://pulse.chainverdict.xyz/evidence.html — downloadable x402 observation checker, dated example, trust limits and x401 scope. No wallet needed.
- Historical Pulse records for 56 days are mismatched; the checker excludes those and the 2 October 2026 transition day.
- x401 proof requirements are distinct from x402 payment. This portfolio does not establish credential eligibility.

## Machine-readable
- Methodology (free): https://chainverdict.xyz/v1/methodology
- OpenAPI: https://chainverdict.xyz/openapi.json
- x402 discovery: https://chainverdict.xyz/.well-known/x402.json
- Response signing key (Ed25519, all /v1/* responses signed): https://chainverdict.xyz/.well-known/signing-key.json
- Cached same-operator quality attestation (Ed25519-signed; automatic refresh is off, inspect expiry): https://pulse.chainverdict.xyz/v1/attestations/latest?url=https://chainverdict.xyz/v1/data/block
`));
app.get("/.well-known/x402", (_req, res) => res.json({
  version: 1,
  resources: Object.keys(PRICES).filter(route => route.startsWith("GET ")).map(route => {
    const meta = BAZAAR_ROUTES[route];
    const path = route.slice(4);
    return "https://chainverdict.xyz" + (meta?.p ? path.replace("*", encodeURIComponent(meta.ex)) : path);
  }),
}));
app.get("/.well-known/x402.json", (_req, res) => res.json({
  x402Version: 2,
  name: "ChainVerdict",
  catalog: "https://chainverdict.xyz/catalog.json",
  skill: "https://chainverdict.xyz/SKILL.md",
  description: "Pay-per-call verdict APIs for autonomous agents on Base.",
  url: "https://chainverdict.xyz",
  network: NETWORK,
  currency: "USDC",
  payTo: PAY_TO || null,
  resources: Object.entries(PRICES).filter(([r]) => r !== "POST /mcp").map(([route, price]) => {
    const [method, path] = route.split(" ");
    const meta = BAZAAR_ROUTES[route];
    const examplePath = meta?.p ? path.replace("*", encodeURIComponent(meta.ex)) : path;
    return { method, path, price, description: ROUTE_DESCRIPTIONS[route], discoverable: true, exampleUrl: `https://chainverdict.xyz${examplePath}`, ...(meta?.body ? { exampleBody: meta.body } : {}) };
  }),
  openapi: "https://chainverdict.xyz/openapi.json",
  contact: "https://chainverdict.xyz"
}));

// ---- Paid: on-chain verdicts ----
app.get("/v1/token/verdict/:address", async (req, res) => {
  try { res.json(enrich("token/verdict", await tokenVerdict(req.params.address))); }
  catch (e) { res.status(502).json({ error: "chain_read_failed", detail: String(e.message || e) }); }
});
app.get("/v1/wallet/dossier/:address", async (req, res) => {
  try { res.json(enrich("wallet/dossier", await walletDossier(req.params.address))); }
  catch (e) { res.status(502).json({ error: "chain_read_failed", detail: String(e.message || e) }); }
});

// ---- Paid: deterministic validators ----
app.get("/v1/validate/iban/:iban", (req, res) => res.json(enrich("iban", validateIBAN(req.params.iban))));
app.get("/v1/validate/vat/:vat", (req, res) => res.json(enrich("vat", validateVAT(req.params.vat))));
app.get("/v1/validate/bic/:bic", (req, res) => res.json(enrich("bic", validateBIC(req.params.bic))));

// ---- Paid: institutional trust & compliance suite ----
app.get("/v1/verify/payment/:tx", async (req, res) => {
  try { res.json(enrich("verify/payment", await verifyPayment(req.params.tx))); }
  catch (e) { res.status(502).json({ error: "chain_read_failed", detail: String(e.message || e) }); }
});
app.get("/v1/verify/token/:q", (req, res) => res.json(enrich("verify/token", verifyToken(req.params.q))));
app.get("/v1/validate/lei/:lei", (req, res) => res.json(enrich("lei", validateLEI(req.params.lei))));
app.get("/v1/validate/isin/:isin", (req, res) => res.json(enrich("isin", validateISIN(req.params.isin))));


// ---- Paid: batch validation (up to 500 items) ----
app.post("/v1/batch/validate", async (req, res) => {
  const items = req.body?.items;
  // Keep the first row index for each valid code within its own namespace.
  const groups = new Map();
  const results = items.map((item, index) => {
    const type = (req.body.supplierReview || res.locals.orderReport) ? "gtin" : batchType(item);
    const validate = batchValidators.get(type);
    if (!validate) return { index, type: item?.type ?? null, error: "unknown_type", supported: [...batchValidators.keys()] };
    const detail = validate(item.value);
    const row = { index, type: item.type, value: item.value, valid: detail.valid, detail };
    if (type === "gtin" || type === "imo") {
      if (!groups.has(type)) groups.set(type, { first: new Map(), total: 0, duplicates: 0 });
      const group = groups.get(type);
      group.total++;
      if (detail.valid) {
        const key = type === "imo" ? detail.normalized : detail.gtin14;
        if (group.first.has(key)) {
          row.duplicateOf = group.first.get(key);
          group.duplicates++;
        } else group.first.set(key, index);
      }
    }
    return row;
  });
  const summary = { total: items.length, valid: results.filter(r => r.valid).length, invalid: results.filter(r => r.valid === false).length, errors: results.filter(r => r.error).length };
  for (const [type, group] of groups) {
    summary[type] = { total: group.total, uniqueValid: group.first.size, duplicates: group.duplicates };
  }
  if (res.locals.orderReport) {
    try { return res.json({summary,results,reorderReview:await signedOrder(req.body,res.locals.orderReport)}); }
    catch { return res.status(503).json({error:'Signed report unavailable'}); }
  }
  if (req.body.supplierReview) {
    try { return res.json({ summary, results, supplierReview: await signedFields(req.body) }); }
    catch { return res.status(503).json({error:'Comparison unavailable'}); }
  }
  res.json({ summary, results });
});

// ---- Paid: on-chain data pack (direct Base reads, no third-party) ----
app.get("/v1/data/gas", async (_req, res) => { try { res.json(enrich("data/gas", await gasOracle())); } catch(e){ res.status(502).json({error:"chain_read_failed",detail:String(e.message||e)}); } });
app.get("/v1/data/block", async (_req, res) => { try { res.json(await blockInfo()); } catch(e){ res.status(502).json({error:"chain_read_failed",detail:String(e.message||e)}); } });
app.get("/v1/data/supply/:addr", async (req, res) => { try { res.json(enrich("data/supply", await tokenSupply(req.params.addr))); } catch(e){ res.status(502).json({error:"chain_read_failed",detail:String(e.message||e)}); } });
app.get("/v1/data/activity/:addr", async (req, res) => { try { res.json(enrich("data/activity", await tokenActivity(req.params.addr, Number(req.query.blocks)||2000))); } catch(e){ res.status(502).json({error:"chain_read_failed",detail:String(e.message||e)}); } });
app.get("/v1/data/portfolio/:addr", async (req, res) => { try { res.json(enrich("data/portfolio", await portfolio(req.params.addr))); } catch(e){ res.status(502).json({error:"chain_read_failed",detail:String(e.message||e)}); } });

// ---- Paid: security posture (deterministic DNS/TLS lookups) ----
app.get("/v1/security/email/:domain", async (req, res) => {
  try { res.json(enrich("security/email", await emailPosture(req.params.domain, req.query.selector))); }
  catch (e) { res.status(502).json({ error: "lookup_failed", detail: String(e.message || e) }); }
});
app.get("/v1/security/tls/:domain", async (req, res) => {
  try { res.json(enrich("security/tls", await tlsPosture(req.params.domain))); }
  catch (e) { res.status(502).json({ error: "handshake_failed", detail: String(e.message || e) }); }
});
app.get("/v1/security/typosquat/:domain", (req, res) => res.json(enrich("security/typosquat", typosquatCheck(req.params.domain, req.query.brands))));

// ---- Paid: doc utilities ----
const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
app.post("/v1/doc/html-to-markdown", (req, res) => {
  const html = req.body?.html;
  res.json({ markdown: turndown.turndown(html), chars_in: html.length });
});
app.post("/v1/doc/diff", (req, res) => {
  const { a, b, mode = "lines" } = req.body || {};
  const fn = mode === "words" ? Diff.diffWords : mode === "chars" ? Diff.diffChars : Diff.diffLines;
  const parts = fn(a, b).map(p => ({ value: p.value, added: !!p.added, removed: !!p.removed }));
  const changed = parts.filter(p => p.added || p.removed).length;
  res.json({ mode, changed_hunks: changed, identical: changed === 0, parts });
});

// ---- Hosted MCP endpoint: list free, calls x402-gated flat $0.005 ----
app.post("/mcp", (req, res) => {
  if (mcpGate && isPaidMcpCall(req.body)) return mcpGate(req, res, () => handleMcpRequest(req, res, PRICES, publicCatalog));
  return handleMcpRequest(req, res, PRICES, publicCatalog);
});
app.get("/mcp", (_req, res) => res.status(405).json({
  jsonrpc: "2.0", error: { code: -32000, message: "Stateless server: POST only. tools/list, find_service and payment_info are free. Other tools require x402 payment on Base." }, id: null
}));

function openapiSpec() {
  const P = (name, desc, example) => [{ name, in: "path", required: true, description: desc, schema: { type: "string", example }, example }];
  const PARAMS = {
    "/v1/token/verdict/{address}": P("address", "ERC-20 token contract address on Base (0x-prefixed, 42 chars)", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"),
    "/v1/wallet/dossier/{address}": P("address", "Base address (EOA or contract)", "0xAe2634E709c454f2720C65A0b2F9ba168e431842"),
    "/v1/validate/iban/{iban}": P("iban", "IBAN incl. country prefix", "DE89370400440532013000"),
    "/v1/validate/vat/{vat}": P("vat", "EU VAT number incl. country prefix", "DE123456789"),
    "/v1/validate/bic/{bic}": P("bic", "BIC/SWIFT, 8 or 11 chars", "DEUTDEFF"),
    "/v1/verify/payment/{tx}": P("tx", "Base transaction hash (0x, 66 chars)", "0x94efa7ccb96a6e906f5a8bb511b63c44cbaf98239d368ac2d428a8c176578082"),
    "/v1/verify/token/{q}": P("q", "Token address or symbol", "USDC"),
    "/v1/validate/lei/{lei}": P("lei", "20-char LEI (ISO 17442)", "5299000J2N45DDNE4Y28"),
    "/v1/validate/isin/{isin}": P("isin", "12-char ISIN (ISO 6166)", "US0378331005"),
    "/v1/security/email/{domain}": P("domain", "Domain to check SPF/DMARC/DKIM", "example.com"),
    "/v1/security/tls/{domain}": P("domain", "Hostname to probe over TLS", "example.com"),
    "/v1/security/typosquat/{domain}": P("domain", "Domain to analyse for brand look-alikes", "c0inbase.com"),
    "/v1/data/supply/{token}": P("token", "ERC-20 contract address on Base", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"),
    "/v1/data/activity/{token}": P("token", "ERC-20 contract address on Base", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"),
    "/v1/data/portfolio/{address}": P("address", "Base address to read balances for", "0xAe2634E709c454f2720C65A0b2F9ba168e431842"),
  };
  const BODIES = {
    "/v1/doc/html-to-markdown": { required: true, content: { "application/json": { schema: { type: "object", required: ["html"], properties: { html: { type: "string", example: "<h1>Hello</h1>" } } } } } },
    "/v1/doc/diff": { required: true, content: { "application/json": { schema: { type: "object", required: ["a", "b"], properties: { a: { type: "string", example: "line one" }, b: { type: "string", example: "line two" }, mode: { type: "string", enum: ["lines", "words", "chars"] } } } } } },
    "/v1/batch/validate": { required: true, content: { "application/json": { schema: { type: "object", required: ["items"], properties: { items: { type: "array", minItems: 1, maxItems: 500, items: { type: "object", required: ["type", "value"], properties: { type: { type: "string", enum: [...batchValidators.keys()] }, value: { type: "string" } } }, example: [{ type: "gtin", value: "4006381333931" }, { type: "gtin", value: "04006381333931" }] } } } } } },
  };
  return {
    openapi: "3.0.3",
    info: { "x-guidance": "Replace {parameters} with real values before requesting a payment signature. Literal OpenAPI paths offer price previews only. Check Base tokens, wallets, gas and payments, or POST up to 500 identifiers to /v1/batch/validate for barcode duplicates and structural checks. Prices in USDC on Base. Inspect HTTP 402 before authorizing a retry.", title: "ChainVerdict API", version: "2.0.0", contact: { email: "contact@chainverdict.xyz" },
      description: "Evidence-backed checks for autonomous agents before moving money or trusting a counterparty. Every paid response includes an _evidence object (checks performed, data sources, freshness, an ordinal assurance level, limitations, recommended action) and is Ed25519-signed. Methodology: /v1/methodology. Informational signals only - not regulated financial, legal or compliance advice. Billing is per call in USDC on Base (x402); unpaid requests receive HTTP 402 with payment requirements." },
    servers: [{ url: "https://chainverdict.xyz" }],
    paths: Object.fromEntries(Object.entries(PRICES).filter(([r]) => r !== "POST /mcp").map(([route, price]) => {
      const [method, path] = route.split(" ");
      const RENAME = {
        "/v1/token/verdict/*": "/v1/token/verdict/{address}", "/v1/wallet/dossier/*": "/v1/wallet/dossier/{address}",
        "/v1/validate/iban/*": "/v1/validate/iban/{iban}", "/v1/validate/vat/*": "/v1/validate/vat/{vat}",
        "/v1/validate/bic/*": "/v1/validate/bic/{bic}",
        "/v1/verify/payment/*": "/v1/verify/payment/{tx}", "/v1/verify/token/*": "/v1/verify/token/{q}",
        "/v1/validate/lei/*": "/v1/validate/lei/{lei}", "/v1/validate/isin/*": "/v1/validate/isin/{isin}", "/v1/security/email/*": "/v1/security/email/{domain}",
        "/v1/security/tls/*": "/v1/security/tls/{domain}", "/v1/security/typosquat/*": "/v1/security/typosquat/{domain}",
        "/v1/data/supply/*": "/v1/data/supply/{token}", "/v1/data/activity/*": "/v1/data/activity/{token}",
        "/v1/data/portfolio/*": "/v1/data/portfolio/{address}",
      };
      const oaPath = RENAME[path] || path;
      const op = {
        ...paidOperation(route, price),
        description: ROUTE_DESCRIPTIONS[route] || BAZAAR_ROUTES[route]?.d,
        summary: `${operationTitle(route)} (${price} USDC via x402)`,
        parameters: PARAMS[oaPath] || [{ name: "format", in: "query", required: false, description: "Response format (json)", schema: { type: "string", enum: ["json"], default: "json" }, example: "json" }],
        responses: { 200: { description: "JSON result", content: { "application/json": { schema: { type: "object", additionalProperties: true } } } }, 400: { description: "Malformed path input or unresolved placeholder; rejected before payment" }, 402: { description: "Payment required (x402 v2)" } }
      };
      if (BODIES[oaPath]) {
        op.requestBody = BODIES[oaPath];
        op.requestBody.content["application/json"].example = BAZAAR_ROUTES[route].body;
      }
      if (oaPath === "/v1/batch/validate") { describeBatch(op); describeOrder(op); }
      return [oaPath, { [method.toLowerCase()]: op }];
    }))
  };
}

app.get("/favicon.ico", (_req, res) => res.sendFile("favicon.ico", { root: __dir }));
app.get("/icon.svg", (_req, res) => res.sendFile("icon.svg", { root: __dir }));
// Public domain-control proof: grants no API, wallet or account access.
app.get("/.well-known/agentcharts.txt", (_req, res) => res.type("text/plain").send("agentcharts-claim=21205ebd7faf8cb52a6067a0501b38159e2083f7\n"));
app.get("/.well-known/mcptry-verify.txt", (_req, res) => res.type("text/plain").send("mcptry-verify=ZlzdleYpm2QyfyQn9nIm_lDthQdO3LGr\n"));

const PORT = process.env.PORT || 3000;
// Exported so tests can boot the real app and read the real served surfaces.
// Every defect in the 24-25 August audit returned HTTP 200, so asserting the
// response body is the only assertion worth making.
export { app };
if (!process.env.CV_NO_LISTEN) app.listen(PORT, () => console.log(`AgentPay listening on :${PORT}`));
