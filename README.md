# Purchase order review and supplier price requests

Before each reorder, supply current quote and reference CSV text. Receive one structured dataset item with per-pack limits, amounts to negotiate, held lines and a price-request CSV string when changes are needed. This tool performs no scraping, price lookup, supplier contact or ordering. Use data you are authorized to process on Apify. Inputs and outputs are stored in the platform's run storage. No external API receives them.

## Before relying on a report

This is a calculation on your inputs. A result of **within_limits** means only that the quoted amounts fit your target using the costs you entered. A valid barcode can still refer to the wrong product. Verify identifiers, per-pack amounts, all costs and the date independently before acting. The report never approves an order or guarantees accuracy, savings or profit. Every result has humanReviewRequired set to true and orderAuthorized set to false. A partial report excludes held lines from totals. Do not send sample results to suppliers.

See the [Apify Standard Actor Contract](https://docs.apify.com/legal/standard-actor-contract) for the applicable limitations and your verification responsibilities.

## Quick start

Run the prefilled example to see a synthetic 100-pack order. The output marks it as a sample. For real data replace both CSV inputs. The DEMO date works only for the exact built-in example. Mixing an unchanged prefilled order with real prices will stop the run. Use your own SKU.

Use these exact headers, one supplier and one market per run. Keep identifiers as text and remove embedded commas or line breaks. Each CSV accepts 1–500 rows. Use alphanumeric SKUs with optional dots, dashes and underscores. Amounts are per pack before tax, with up to two decimals. Currency must match in EUR, GBP or USD.

## Order example

    sku,gtin,pack,packs,quoted,freight,currency
    CUP-01,4006381333931,1,100,8.50,0.50,EUR

## Selling price example

Replace YYYY-MM-DD with the actual current observation date. Use today or the previous two UTC dates. For observations close to midnight, send the actual local timestamp and offset. For example, 2027-01-03T00:15:00+02:00 falls on 2 January UTC. A timestamp in the future is rejected. Do not change a real observation date to pass this check.

    market_gtin,market_pack,retail,fees,market_currency,observed
    4006381333931,1,12,1,EUR,YYYY-MM-DD

Use retail unit barcodes on both sides. Pack is the number of units. Packs is the quantity ordered. Enter inbound freight separately and include all other variable costs in fees. At the default 25% margin, the example gives a maximum supplier price of EUR 7.50. The EUR 100 gap is a reduction to request. It cannot establish savings.

Review the output before using it. Hold ambiguous barcodes, changed pack sizes and stale prices. An entirely held input produces an error with reasons for up to three lines and no report. A partially held order produces one report including exceptions. Gaps exclude holds. Product identity, available inventory, real market prices, taxes and sales are outside the calculation. Never auto-approve a purchase from the result.

## Automating the check

Set `inputsConfirmed` to true only after checking that every amount excludes tax and refers to the same pack and product. For example, a shelf price including VAT overstates the affordable cost if treated as a net price. Expand UPC-E to UPC-A, keep leading zeros and use commas as separators. The checker holds individual order lines with missing, malformed or restricted barcodes and excludes them from price requests. A broken reference barcode stops the run and identifies the line. A passing check cannot establish global ownership of an identifier.

Run whenever a supplier sends a new quote. Use the first and only JSON dataset item. Check that sample is false. Start by routing held lines to a buyer. Use the negotiate count and gapByCurrency for prioritization. Never sum across currencies. Review requestedPrices before sharing it with a supplier. It contains only SKU, pack count, currency, quoted price and requested price. Keep the full dataset private.

Each completed report is one dataset item, irrespective of how many products were checked. There is no separate per-product charge. Check the displayed price before running the example or scheduling any runs.
