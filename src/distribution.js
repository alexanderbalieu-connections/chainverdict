import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const body = readFileSync(new URL('../skills/chainverdict/SKILL.md',import.meta.url));
const description = body.toString().match(/^description: (.+)$/m)[1];
const base = 'https://chainverdict.xyz';
const origins = [base, 'https://trade.chainverdict.xyz', 'https://pulse.chainverdict.xyz'];
const skillPath = '/.well-known/agent-skills/chainverdict/SKILL.md';
export const skillRoutes = ['/SKILL.md',skillPath,'/.well-known/skills/chainverdict/SKILL.md'];
export const indexes = ['/.well-known/api-catalog','/.well-known/agent-skills/index.json','/.well-known/skills/index.json'];

export function distribution(app) {
  app.get(skillRoutes, (_req,res)=>res.type('text/markdown').send(body.toString()));
  app.get(indexes[1], (_req,res)=>res.json({
    $schema:'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    skills:[{name:'chainverdict',description,type:'skill-md',url:base+skillPath,
      digest:'sha256:'+createHash('sha256').update(body).digest('hex')}]
  }));
  app.get(indexes[2], (_req,res)=>res.json({
    skills:[{name:'chainverdict',description,files:['SKILL.md']}]
  }));
  app.get(indexes[0], (_req,res)=>res.type('application/linkset+json').send(JSON.stringify({
    linkset:origins.map(origin=>({
      anchor:origin+'/',
      'service-desc':[{href:origin+'/openapi.json',type:'application/json'}],
      'service-doc':[{href:origin+'/llms.txt',type:'text/plain'}]
    }))
  })));
}
