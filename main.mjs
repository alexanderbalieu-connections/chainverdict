import {readFileSync} from 'node:fs';
import {Actor} from 'apify';
import {review,joinQuotes,requests} from './reorder.mjs';
await Actor.main(async()=>{
  const input=await Actor.getInput();
  if(!input||typeof input.order!=='string'||typeof input.prices!=='string')
    throw Error('Provide order and prices as CSV text.');
  const fields=JSON.parse(readFileSync(new URL('./.actor/input.json',import.meta.url),'utf8')).properties;
  const clean=s=>s.replace(/\r\n/g,'\n').trim();
  const sample=clean(input.order)===fields.order.prefill && clean(input.prices)===fields.prices.prefill;
  if(!sample&&clean(input.prices)===fields.prices.prefill) throw Error('Replace the demo reference with a dated reference file.');
  const today=new Date().toISOString().slice(0,10);
  const prices=sample?fields.prices.prefill.replace(',DEMO',','+today):input.prices;
  const report=review(joinQuotes(input.order,prices),input.margin??25,today);
  if(report.held===report.rows.length)throw Error('All rows on hold. Check dates, pack sizes, amounts, currency and barcodes.');
  const requestedPrices=report.negotiate?requests(report):null;
  // Single dataset item. No external API or payment provider.
  await Actor.pushData({sample,...report,requestedPrices});
});
