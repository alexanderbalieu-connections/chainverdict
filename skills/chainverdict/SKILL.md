---
name: chainverdict
description: Find x402 API quotes, check Base payment receipts and token signals, validate GTIN barcodes and IMO ship numbers, or compare paid API history. Free discovery before any purchase.
---

# ChainVerdict

Start with the public [catalogue](https://chainverdict.xyz/catalog.json). It lists methods, example URLs, JSON bodies for POST calls and prices in USDC on Base. This is a read-only guide. It installs no software and requires no key.

## Pick the task

- **Compare paid APIs**. Use the free [daily report](https://chainverdict.xyz/compare/shortlist.json) for web search, Base gas and weather. Check the UTC date, sample counts and missing days. A readable payment offer cannot establish post-payment delivery. For a fresh quote for one target, look for Pulse Verdict in the catalogue. Use only a public URL without tokens.
- **Prepare inventory or vessel imports**. Use TradeRails to check one GTIN or IMO number. For up to 500 rows, compare the cost of individual checks with the batch quote. The batch body accepts items with type `gtin` or `imo` and a text value. Preserve leading zeros. Review each row, check digit failures and zero-based duplicate references. A checksum cannot confirm ownership or registration.
- **Decode GS1 barcodes**. The GET example puts data in a query. The POST example puts data in JSON. Neither needs a wallet for the initial quote.
- **Find possible customs headings**. Try the free [coverage check](https://chainverdict.xyz/traderails#coverage) before requesting the four-digit HS shortlist. Treat it as a lead for review. It cannot determine the applicable duty or replace a customs ruling.
- **Check a Base transfer**. Use the payment verification route with a real public transaction hash. Compare the chain, token contract, recipient, amount and confirmations against the invoice. Do not infer identity or delivery from a transfer.

## Inspect without paying

These requests contain no payment header. Use a standard HTTP client without automatic payment or redirect handling.

```sh
curl -sS https://chainverdict.xyz/catalog.json
curl -si 'https://trade.chainverdict.xyz/v1/hs/classify?q=running%20shoes'
curl -si -H 'Content-Type: application/json' --data '{"data":"(01)04006381333931(17)261231(10)LOT1"}' https://trade.chainverdict.xyz/v1/gs1/decode
```

A 402 response gives a quote. A 400 or 422 means the input needs review. Replace sample values before asking for a real quote. Never sign a placeholder or empty request. For a purchase, require the owner's spending authorization, check the exact method, resource, amount, network, token and recipient, and use an approved x402 client. Never paste secrets into a request. Stop on ambiguous settlement and reconcile before retrying.

## Use from MCP

The Streamable HTTP server is https://chainverdict.xyz/mcp. The free `find_service` tool accepts a short task such as `GS1 decode POST`, `HS code` or `API uptime`. The free `payment_info` tool lists MCP prices. Direct HTTP and MCP prices may differ. TradeRails, Pulse and batch calls are direct HTTP operations.

## Optional source reporting

If the buyer chooses to share how they found a direct HTTP call, send the header `X-ChainVerdict-Source` on the paid retry. For example, use `skill` for this guide, or `402index` only if that directory actually supplied the result. See the catalogue for accepted labels. Omit for privacy or when unknown. Never send a personal identifier or an account token. This has no effect on access, price or payment approval.
