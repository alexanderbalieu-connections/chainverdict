import {readFileSync} from 'node:fs';
import {Actor} from 'apify';
import {review,joinQuotes,requests} from './reorder.mjs';

await Actor.main(async()=>{
  const input=await Actor.getInput();
  if(!input||typeof input.order!=='string'||typeof input.prices!=='string')
    throw Error('Provide order and prices as CSV text.');
  const fields=JSON.parse(readFileSync(new URL('./.actor/input.json',import.meta.url),'utf8')).properties;
  if(Object.keys(input).some(k=>!Object.hasOwn(fields,k)))
    throw Error('Unknown field. Use order, prices, inputsConfirmed and optional margin.');
  const clean=s=>s.replace(/\r\n/g,'\n').trim();
  const demoOrder=clean(input.order)===fields.order.prefill;
  const demoPrices=clean(input.prices)===fields.prices.prefill;
  if(demoOrder!==demoPrices || (!demoPrices && input.prices.includes('DEMO')))
    throw Error('Replace both example files. Use current reference dates and your own supplier order.');
  const sample=demoOrder&&demoPrices;
  if(!sample && input.inputsConfirmed!==true)
    throw Error('Confirm pre-tax prices per pack and comparable product identifiers before a real run.');
  const today=new Date().toISOString().slice(0,10);
  const prices=sample?fields.prices.prefill.replace(',DEMO',','+today):input.prices;
  const margin=Object.hasOwn(input,'margin')?input.margin:fields.margin.default;
  const joined=joinQuotes(sample?fields.order.prefill:input.order,prices);
  // GS1 restricted circulation ranges. A checksum cannot confirm a shared product.
  for(const [index,row] of joined.split('\n').slice(1).entries()){
    const digits=row.split(',')[1].padStart(14,'0').slice(1);
    const restricted=digits.startsWith('00000')
      ? /^[02]/.test(digits.slice(5))
      : /^(02|04|2)/.test(digits);
    if(restricted)throw Error('Possible store-only barcode on order line '+(index+2)+'. Confirm a global retail identifier.');
  }
  const report=review(joined,margin,today);
  if(report.held===report.rows.length)throw Error('All rows on hold. Check dates, pack counts, amounts, currency and barcodes.');
  const requestedPrices=report.negotiate?requests(report):null;
  await Actor.pushData({
    sample, ...report, humanReviewRequired:true, orderAuthorized:false,
    partial:report.held>0, requestedPrices,
    scope:'Arithmetic on supplied pre-tax prices per pack. Independently check product identity, fees, dates and terms before ordering.',
  });
});
