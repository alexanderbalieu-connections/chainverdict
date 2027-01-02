import {calculate,fields} from '../reorder-proof.mjs';
import {digest,productionKey} from '../supplier.mjs';
import {signingInfo} from './signing.js';

export function checkOrder(req,res,next){
  const marked=Array.isArray(req.body?.items)&&req.body.items.some(r=>r?.type==='reorder_gtin_v1');
  if(!marked&&!Object.hasOwn(req.body??{},'reorderReview'))return next();
  res.set('Cache-Control','no-store');
  try{res.locals.orderReport=calculate(req.body);}
  catch{return res.status(400).json({error:'Invalid order, stale date or held rows. Recheck at /reorder.'});}
  if((process.env.CDP_API_KEY_ID||process.env.NODE_ENV==='production')&&signingInfo().public_key_spki_b64!==productionKey)
    return res.status(503).json({error:'Report signing identity unavailable.'});
  return next();
}
export async function signedOrder(body,result){
  return {...result,requestHash:await digest(body)};
}
export function describeOrder(op){
  const request=op.requestBody.content['application/json'].schema;
  request.properties.items.items.properties.type.enum.push('reorder_gtin_v1');
  request.properties.reorderReview={type:'object',additionalProperties:false,
    description:'Optional signed reorder report. Use only reorder_gtin_v1 items, one corresponding terms object per GTIN and no supplierReview. Send no SKUs. Commercial terms are visible to the API. See https://chainverdict.xyz/reorder#agent.',
    required:['version','day','margin','commitment','terms'],properties:{
      version:{type:'integer',enum:[1]},day:{type:'string',format:'date',description:'Current UTC date'},
      margin:{type:'integer',minimum:0,maximum:99},commitment:{type:'string',pattern:'^[a-f0-9]{64}$'},
      terms:{type:'array',minItems:1,maxItems:500,items:{type:'object',additionalProperties:false,
        required:fields,properties:Object.fromEntries(fields.map(k=>[k,{type:'string',maxLength:14}]))}}}};
  op.responses[200].content['application/json'].schema.properties.reorderReview={
    type:'object',required:['schema','requestHash','commitment','rows','gapByCurrency','asOfUTC','margin'],
    properties:{schema:{type:'string',enum:['chainverdict.reorder.v1']},requestHash:{type:'string'},commitment:{type:'string'},
      rows:{type:'array',items:{type:'object'}},gapByCurrency:{type:'object',additionalProperties:{type:'string'}},
      asOfUTC:{type:'string',format:'date'},margin:{type:'integer'}}};
}
