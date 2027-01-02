import { transitions, validReview, digest, productionKey } from '../supplier.mjs';
import { signingInfo } from './signing.js';


export function checkReview(req,res,next) {
  const marked=Array.isArray(req.body?.items) && req.body.items.some(r=>r?.type==='supplier_gtin_v1');
  if (!marked && !Object.hasOwn(req.body??{},'supplierReview')) return next();
  res.set('Cache-Control','no-store');
  if (!validReview(req.body)) return res.status(400).json({error:'Invalid supplier comparison. See /supplier.'});
  if ((process.env.CDP_API_KEY_ID || process.env.NODE_ENV==='production') && signingInfo().public_key_spki_b64 !== productionKey)
    return res.status(503).json({error:'Supplier signing identity unavailable.'});
  return next();
}
export async function signedFields(body) {
  return {...transitions(body),requestHash:await digest(body)};
}

const id={type:'integer',minimum:0,maximum:499};
const ids={type:'array',maxItems:500,items:id};
const hash={type:'string',pattern:'^[a-f0-9]{64}$'};
const version={type:'integer',enum:[1]};
const link={...id,nullable:true};

export function describeBatch(op) {
  const request=op.requestBody.content['application/json'].schema;
  request.properties.items.items.properties.type.enum.push('supplier_gtin_v1');
  request.properties.supplierReview={type:'object',additionalProperties:false,
    description:'Optional signed supplier barcode comparison. Requires supplier_gtin_v1 for every item. Provide one unique previous row index per current item, or null for a new SKU. See https://chainverdict.xyz/supplier for the offline client.',
    required:['version','previous','links','commitment'],properties:{version,commitment:hash,
      previous:{type:'array',minItems:1,maxItems:500,items:{type:'string',pattern:'^([0-9]{8}|[0-9]{12,14})$'}},
      links:{...ids,minItems:1,items:link}}};
  const success=op.responses[200];
  success.headers={'X-Signature':{schema:{type:'string'}},'X-Signed-At':{schema:{type:'string',format:'date-time'}}};
  success.content['application/json'].schema={type:'object',required:['results','summary'],properties:{
    results:{type:'array',items:{type:'object',required:['index'],properties:{index:id,type:{type:'string',nullable:true},
      valid:{type:'boolean'},duplicateOf:id,error:{type:'string'},detail:{type:'object'}}}},
    summary:{type:'object',properties:Object.fromEntries(['total','valid','invalid','errors'].map(k=>[k,{type:'integer'}]))},
    supplierReview:{type:'object',required:['version','commitment','requestHash','rows','removed','invalidPrevious'],
      properties:{schema:{type:'string'},endpoint:{type:'string'},version,commitment:hash,requestHash:hash,removed:ids,invalidPrevious:ids,
        rows:{type:'array',items:{type:'object',required:['index','from','reasons'],properties:{
          index:id,from:link,reasons:{type:'array',items:{type:'string'}}}}}}}
  }};
}
