# ChainVerdict — chainverdict.xyz

Hosting: the main API and TradeRails share one service; Pulse retains its own server and data disk. See [the hosting and rollback guide](HOSTING.md).

Checks an autonomous agent runs **before a proposed payment**:
token safety verdicts and wallet risk profiles on Base, on-chain payment
verification, financial-identifier validation, and live domain security posture.

Every call is paid per request in USDC on Base over the **x402** protocol —
no accounts, no API keys, no signup. Every response carries an evidence record
saying what was checked, how fresh it is and what it does **not** establish, and
is Ed25519-signed. **No LLM inference anywhere:** every answer is a deterministic
computation or a live read of external state, results from live external sources can change over time.

## Try the two buyer workflows

- [Compare x402 APIs](https://chainverdict.xyz/compare) over shared UTC days. The [free JSON sample](https://chainverdict.xyz/compare/history.json) contains unpaid GET observations. A readable offer does not prove delivery. Choose a [fresh verdict](https://pulse.chainverdict.xyz/openapi.json) for one URL or [preview the bulk feed](https://pulse.chainverdict.xyz/v1/feed/sample) for a watchlist.
- [Check HS coverage](https://chainverdict.xyz/traderails#coverage) before requesting a signed shortlist. The English matcher covers 35 headings. Missing input returns 400 and unsupported descriptions return 422 before payment. The shortlist needs human tariff review.

For recurring checks, save two Pulse feed snapshots and run the [offline watchlist script](scripts/pulse-watch.mjs) with Node 24. It reads no credentials and never makes a request.

```sh
node scripts/pulse-watch.mjs older.json newer.json
```

Add an optional third file with a JSON array of exact public URLs. Exit 2 means review or partial data, 1 means invalid input and 0 means no flags on complete inputs. The free five-row sample rotates. This is a local diff, so verify sources separately.

These examples request quotes only. Inspect the returned payment terms before any signed retry.

```sh
curl -i 'https://pulse.chainverdict.xyz/v1/verdict?url=https%3A%2F%2Fchainverdict.xyz%2Fv1%2Fdata%2Fblock'
curl -i 'https://trade.chainverdict.xyz/v1/hs/classify?q=knitted%20cotton%20T-shirt'
```

## MCP server

ChainVerdict is a remote **MCP (Model Context Protocol) server**, built on the
official [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk)
and served over **Streamable HTTP** at:

```
https://chainverdict.xyz/mcp
```

It is published in the official MCP registry as `xyz.chainverdict/chainverdict`.

- **`initialize` and `tools/list` are free**, so registries and clients can index
  the server without paying.
- **`tools/call` is x402-paid** at the price of the route behind the tool — except
  `payment_info`, which is free.
- 20 MCP **tools**, all read-only and idempotent, annotated with
  `readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint`.
- No MCP **resources** or **prompts** are exposed; this server is tools-only.

Tool descriptions interpolate the live price from the same map the payment
middleware charges from, so `tools/list` can never advertise a rate that is not
the rate. `test/mcp-parity.test.js` fails the build if a tool exists for a route
that is no longer sold, or if a sold route has no tool.

### Tools

| Tool | What it answers |
|---|---|
| `payment_info` | **Free.** How x402 payment works, the price of every tool, where payments settle. |
| `token_verdict` | Heuristic ERC-20 risk signals on Base; not a safety guarantee. |
| `wallet_dossier` | Wallet risk profile for a Base address before you pay it. |
| `verify_payment` | Decode and confirm an on-chain payment on Base. |
| `verify_token` | Resolve a symbol or address to the canonical Base token. |
| `validate_iban` `validate_vat` `validate_bic` `validate_lei` `validate_isin` | Deterministic check-digit and format validation. |
| `security_email` `security_tls` `security_typosquat` | SPF/DMARC/DKIM posture, live TLS probe, brand look-alike analysis. |
| `data_gas` `data_block` `data_token_supply` `data_token_activity` `data_portfolio` | Live Base chain reads. |
| `html_to_markdown` `text_diff` | Document utilities. |

[Barcode imports](https://chainverdict.xyz/barcodes) accept GTIN text (UPC/EAN included).
Each valid repeated code points to the first zero-based row via duplicateOf after
left-padding to 14 digits. Compare within a request only. No GS1 registry lookups.

`POST /v1/batch/validate` is HTTP-only by design: 500 identifiers do not belong
in a tool-call argument.

## HTTP rate card

Every endpoint answers an unpaid request with a 402 quote.

| Route | Price |
|---|---|
| `GET /v1/token/verdict/*` | $0.01 |
| `GET /v1/wallet/dossier/*` | $0.01 |
| `GET /v1/validate/iban/*` | $0.001 |
| `GET /v1/validate/vat/*` | $0.001 |
| `GET /v1/validate/bic/*` | $0.001 |
| `POST /v1/doc/html-to-markdown` | $0.002 |
| `POST /v1/doc/diff` | $0.002 |
| `GET /v1/verify/payment/*` | $0.02 |
| `GET /v1/verify/token/*` | $0.005 |
| `GET /v1/validate/lei/*` | $0.002 |
| `GET /v1/validate/isin/*` | $0.001 |
| `POST /v1/batch/validate` | $0.10 |
| `GET /v1/security/email/*` | $0.01 |
| `GET /v1/security/tls/*` | $0.01 |
| `GET /v1/security/typosquat/*` | $0.005 |
| `GET /v1/data/gas` | $0.002 |
| `GET /v1/data/block` | $0.001 |
| `GET /v1/data/supply/*` | $0.003 |
| `GET /v1/data/activity/*` | $0.005 |
| `GET /v1/data/portfolio/*` | $0.004 |

Free to read before you pay for anything: `/` (discovery), `/health`,
`/openapi.json`, `/llms.txt`, `/v1/methodology`, `/.well-known/x402.json`.

The whole portfolio, machine-readable:
<https://pulse.chainverdict.xyz/.well-known/portfolio.json>

## Local dev

```bash
npm ci
X402_ENABLED=false npm start   # free mode, no payments
npm test                       # 34 tests
```

## Ops

Stateless. No database, no cron, no maintained data set. Sources are pure
arithmetic over public specifications plus live Base RPC.

## Limitations

These are informational signals. **None is a compliance control**, none discharges
a legal obligation, and none is regulated financial, legal or compliance advice.
A valid signature proves a response came from this service unaltered — not that
the answer is correct. A signed wrong answer is still wrong, and still signed.

Operated by Alexander Balieu, independent professional established in Luxembourg.

## Licence

MIT. See [LICENSE](./LICENSE).

## Local development and repository hygiene

Run `npm ci` before `npm test` or `npm start`. Dependencies are installed from
`package-lock.json`; `node_modules/` is local-only and is not stored in Git.
Never commit environment files or signing keys. Live reads can change with
upstream state; signed responses authenticate the statement, not its accuracy.
