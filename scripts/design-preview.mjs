import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { capabilities } from '../server/api.mjs';

// 本地布局检查用夹具，不连接 OpenAI，也不提供真实生成接口。
const root=resolve(import.meta.dirname,'../public');
const models=['gpt-image-1-mini','gpt-image-1.5','gpt-image-2','gpt-image-2-2026-04-21','gpt-image-2.5-flare','gpt-image-2.5-flare-2026-09-08','gpt-image-2.5-sunburst','gpt-image-2.5-sunburst-2026-09-08','gpt-image-2.6-flare','gpt-image-2.6-sunburst','chatgpt-image-latest'].map(capabilities);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf'};
const demoUser={id:'preview-account-0001',username:'demo',displayName:'映间体验',role:process.argv.includes('--admin')?'admin':'member',mustChangePassword:false};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname.startsWith('/api/')){
    res.setHeader('Content-Type','application/json');
    if(url.pathname==='/api/session')return res.end(JSON.stringify({authenticated:!process.argv.includes('--locked'),user:demoUser,role:process.argv.includes('--admin')?'admin':'member'}));
    if(url.pathname==='/api/config')return res.end(JSON.stringify({enabled:true,role:process.argv.includes('--admin')?'admin':'member',models,defaultModel:'gpt-image-2.5-flare'}));
    if(url.pathname==='/api/admin/invites')return res.end(JSON.stringify({revision:'preview',invites:[{id:'preview-invite-0001',code:'YJ-PREVIEW-FRIENDS',label:'布局预览示例',enabled:true,createdAt:Date.now()}]}));
    if(url.pathname==='/api/admin/provider')return res.end(JSON.stringify({configured:true,source:'environment',maskedKey:'••••••••demo',revision:null}));
    if(url.pathname==='/api/budget')return res.end(JSON.stringify({configured:false,remainingUsd:null,spentUsd:0,unpriced:0,imageCount:0,revision:null}));
    if(url.pathname==='/api/square')return res.end(JSON.stringify({posts:process.argv.includes('--filled')?[{id:'preview-share-0001',title:'海风经过的地方',prompt:'一座面朝大海的粉色拱门建筑，午后阳光，橄榄树的影子落在石灰岩地面上。',author:'布局示例',image:'/assets/architecture.jpg',ratio:'3:2',size:'1536x1024',model:'gpt-image-2.6-flare',quality:'精细',qualityCode:'high',fileBytes:(await readFile(resolve(root,'assets/architecture.jpg'))).length,canUnshare:true},{id:'preview-share-0002',title:'一束午后的光',prompt:'钴蓝色玻璃花瓶与橙红色马蹄莲，光线在桌面留下折射。',author:'布局示例',image:'/assets/still-life.jpg',ratio:'4:5',size:'1024x1280',model:'gpt-image-2.5-sunburst',quality:'标准',qualityCode:'medium',fileBytes:(await readFile(resolve(root,'assets/still-life.jpg'))).length,canUnshare:false}]:[],cursor:null}));
    if(url.pathname==='/api/works')return res.end(JSON.stringify({works:[],cursor:null}));
    res.statusCode=501;return res.end(JSON.stringify({error:{message:'此本地页面用于布局检查，未连接生成服务。'}}));
  }
  try{const file=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));if(!file.startsWith(root+'/'))throw new Error();const data=await readFile(file);res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');res.end(data);}catch{res.statusCode=404;res.end('页面不存在');}
});
const port=process.argv.includes('--filled')?4177:process.argv.includes('--admin')?4176:process.argv.includes('--locked')?4175:4174;
server.listen(port,'127.0.0.1',()=>console.log(`本地布局预览：http://127.0.0.1:${port}`));
