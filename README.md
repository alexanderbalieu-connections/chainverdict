# ChainVerdict — chainverdict.xyz

Find a paid API, check its terms and choose whether to use it. The [live catalogue](https://chainverdict.xyz/catalog.json) has 34 calls with example inputs and USDC prices on Base. Browsing and unsigned quotes are free.

- **TradeRails** checks GTIN and GS1 barcodes, container and ship numbers, and possible HS customs headings.
- **Pulse** compares historical offers from paid APIs. [Compare providers for free](https://chainverdict.xyz/compare#daily).
- **ChainVerdict** checks Base transfers, tokens, wallets, identifiers and domains. [Prepare a vessel list](https://chainverdict.xyz/vessels) or [a barcode import](https://chainverdict.xyz/barcodes) for batch validation.

## Agent setup

Read the [ChainVerdict skill](skills/chainverdict/SKILL.md) or inspect the [published guide](https://chainverdict.xyz/SKILL.md). The skill is plain Markdown. It contains no executable scripts or wallet credentials. Clients supporting Agent Skills can discover it through the public well-known index.

For a compatible skills CLI, preview the available skill without installing it.

```sh
npx skills add alexanderbalieu-connections/chainverdict --list
```

With a compatible MCP client, connect to https://chainverdict.xyz/mcp and try the free tool `find_service` with `{"query":"GS1 decode POST"}`. It returns an HTTP example including the JSON body. It does not purchase anything. An agent using AgentCash can also discover each API host directly.

```sh
npx agentcash discover https://chainverdict.xyz
npx agentcash discover https://trade.chainverdict.xyz
npx agentcash discover https://pulse.chainverdict.xyz
```

Prices for direct HTTP and MCP may differ. Check the actual quote before any payment. See the [hosting and rollback guide](HOSTING.md) for the deployment layout.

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
- The two free tools are `find_service` and `payment_info`. Each of the 19 other MCP tools costs 0.005 USDC through the MCP server.
- Direct HTTP API prices vary by route. TradeRails, Pulse and batch calls are direct HTTP operations. The tool search provides their URLs and example requests.

### Tools

| Tool | What it answers |
|---|---|
| `find_service` | **Free.** Search the three services for a task and compare HTTP and MCP prices. |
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

### Optional referral label

Callers can opt in by including `X-ChainVerdict-Source` on the paid retry. Use the actual discovery source only, such as `402index`, `agentcash`, `x402scan`, `x402apis`, `agent402` or `bazaar`. The [catalogue](https://chainverdict.xyz/catalog.json) lists the supported labels. Leave the header out for privacy or if the source is unknown. A label never changes a quote or grants access. Do not send customer IDs, wallet information or URLs in this field. Revenue reports treat labels and recognised referring sites as unverified indications.
