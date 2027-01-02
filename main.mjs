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
  const report=review(joined,margin,today);
  if(report.held===report.rows.length){
    const reasons=report.rows.slice(0,3).map(r=>'Order line '+r.line+' — '+r.reason);
    throw Error('All lines on hold. '+reasons.join('. '));
  }
  const requestedPrices=report.negotiate?requests(report):null;
  await Actor.pushData({
    sample, ...report, humanReviewRequired:true, orderAuthorized:false,
    partial:report.held>0, requestedPrices,
    scope:'Arithmetic on supplied pre-tax prices per pack. Independently check product identity, fees, dates and terms before ordering.',
  });
});
