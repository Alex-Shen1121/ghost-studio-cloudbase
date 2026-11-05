import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { capabilities } from '../server/api.mjs';

// 本地布局检查用夹具，不连接 OpenAI，也不提供真实生成接口。
const root=resolve(import.meta.dirname,'../public');
const models=['gpt-image-1-mini','gpt-image-1.5','gpt-image-2','gpt-image-2-2026-04-21','gpt-image-2.5-flare','gpt-image-2.5-flare-2026-09-08','gpt-image-2.5-sunburst','gpt-image-2.5-sunburst-2026-09-08','gpt-image-2.6-flare','gpt-image-2.6-sunburst','chatgpt-image-latest'].map(capabilities);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf'};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname.startsWith('/api/')){
    res.setHeader('Content-Type','application/json');
    if(url.pathname==='/api/session')return res.end(JSON.stringify({authenticated:!process.argv.includes('--locked'),role:process.argv.includes('--admin')?'admin':'member'}));
    if(url.pathname==='/api/config')return res.end(JSON.stringify({enabled:true,role:process.argv.includes('--admin')?'admin':'member',models,defaultModel:'gpt-image-2.5-flare'}));
    if(url.pathname==='/api/admin/invites')return res.end(JSON.stringify({revision:'preview',invites:[{id:'preview-invite-0001',code:'YJ-PREVIEW-FRIENDS',label:'布局预览示例',enabled:true,createdAt:Date.now()}]}));
    if(url.pathname==='/api/admin/provider')return res.end(JSON.stringify({configured:true,source:'environment',maskedKey:'••••••••demo',revision:null}));
    if(url.pathname==='/api/works')return res.end(JSON.stringify({works:[],cursor:null}));
    res.statusCode=501;return res.end(JSON.stringify({error:{message:'此本地页面用于布局检查，未连接生成服务。'}}));
  }
  try{const file=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));if(!file.startsWith(root+'/'))throw new Error();const data=await readFile(file);res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');res.end(data);}catch{res.statusCode=404;res.end('页面不存在');}
});
const port=process.argv.includes('--admin')?4176:process.argv.includes('--locked')?4175:4174;
server.listen(port,'127.0.0.1',()=>console.log(`本地布局预览：http://127.0.0.1:${port}`));
