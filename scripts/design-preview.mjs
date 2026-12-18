import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { accountHistoryFixture } from './account-history-fixture.mjs';
import { factoryFixture } from './factory-fixture.mjs';
import { capabilities } from '../server/api.mjs';
import { DEFAULT_IMAGE_MODEL } from '../public/image-options.mjs';

// 本地布局检查用夹具，不连接 OpenAI，也不提供真实生成接口。
const root=resolve(import.meta.dirname,'../public');
const draftPreview=process.argv.includes('--drafts');
const imageErrorPreview=process.argv.includes('--image-errors');
const historyPreview=process.argv.includes('--history')||process.argv.includes('--history-detail');
const extraPreview=imageErrorPreview||historyPreview||process.argv.includes('--tasks')||process.argv.includes('--selection')||process.argv.includes('--parameter-pane');
const mediaPreview=process.argv.includes('--gif')||process.argv.includes('--references')||process.argv.includes('--stress');
const models=['gpt-image-1-mini','gpt-image-1.5','gpt-image-2','gpt-image-2-2026-04-21','gpt-image-2.5-flare','gpt-image-2.5-flare-2026-09-08','gpt-image-2.5-sunburst','gpt-image-2.5-sunburst-2026-09-08','gpt-image-2.6-flare','gpt-image-2.6-sunburst','chatgpt-image-latest'].map(capabilities);
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf'};
const demoUser={id:'preview-account-0001',username:'demo',displayName:'Ghost Studio 体验',role:process.argv.includes('--admin')?'admin':'member',mustChangePassword:false};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname.startsWith('/api/')){
    if(imageErrorPreview&&url.pathname.startsWith('/api/preview-assets/')){const index=Number(url.pathname.split('/').at(-1));res.statusCode=index===0?404:200;res.setHeader('Content-Type',index===1?'application/octet-stream':'image/jpeg');return res.end(index===2?(url.searchParams.has('retry')?await readFile(resolve(root,'assets/architecture.jpg')):'invalid image bytes'):'');}
    if(draftPreview&&url.pathname==='/api/auth/login'){
      let body='';for await(const chunk of req)body+=chunk;
      const {username}=JSON.parse(body),id=username==='demo_b'?'draft-preview-b':'draft-preview-a';
      res.setHeader('Content-Type','application/json');res.setHeader('Set-Cookie',`draft-preview=${id}; HttpOnly; SameSite=Lax; Path=/`);
      return res.end(JSON.stringify({authenticated:true,user:{...demoUser,id,displayName:id},role:'member'}));
    }
    if(draftPreview&&url.pathname==='/api/session'){
      const id=/draft-preview=(draft-preview-[ab])/.exec(req.headers.cookie||'')?.[1];
      res.setHeader('Content-Type','application/json');if(req.method==='DELETE')res.setHeader('Set-Cookie','draft-preview=; Max-Age=0; Path=/');
      return res.end(JSON.stringify({authenticated:Boolean(id)&&req.method!=='DELETE',user:id?{...demoUser,id,displayName:id}:null,role:'member'}));
    }
    if(url.pathname.startsWith('/api/prompt-factory/assets/')){res.setHeader('Content-Type','image/jpeg');return res.end(await readFile(resolve(root,'assets/architecture.jpg')));}
    res.setHeader('Content-Type','application/json');
    const analysis=process.argv.includes('--factory-running')?{...factoryFixture,state:'running',analysis:null,completed:null,analysisId:null,canCancel:true}:factoryFixture;
    if(url.pathname==='/api/prompt-factory')return res.end(JSON.stringify({config:{model:'gpt-6-luna',effort:'max'},tasks:process.argv.includes('--factory-filled')||process.argv.includes('--factory-running')?[analysis]:[]}));
    if(url.pathname==='/api/prompt-factory/'+analysis.id)return res.end(JSON.stringify(analysis));
    if(url.pathname==='/api/admin/prompt-optimizer')return res.end(JSON.stringify({model:'gpt-6.1-sol',effort:'xhigh',revision:null,models:['gpt-6-luna','gpt-6-sol','gpt-6.1-sol','gpt-6.1-terra','gpt-6-astra']}));
    if(url.pathname==='/api/prompt-optimizer'&&process.argv.includes('--optimizer')){await new Promise(resolve=>setTimeout(resolve,800));return res.end(JSON.stringify({candidate:'一座面朝大海的粉色拱门建筑，日落时分，暖金色阳光掠过灰泥墙面，石灰岩地面呈现真实纹理。保留极简构图与建筑摄影风格，画面中不出现人物。',changes:['将午后改为日落，同步光线与阴影。','增强灰泥墙面与石灰岩的真实材质。','保留建筑主体和极简构图，明确无人物。']}));}
    if(url.pathname==='/api/admin/prompt-factory')return res.end(JSON.stringify({model:'gpt-6-luna',effort:'max',revision:null,models:['gpt-6-luna','gpt-6-sol','gpt-6.1-sol','gpt-6.1-terra','gpt-6-astra']}));
    if(url.pathname==='/api/session'&&process.argv.includes('--checking'))await new Promise(resolve=>setTimeout(resolve,15000));
    if(url.pathname==='/api/tasks')return res.end(JSON.stringify({tasks:process.argv.includes('--tasks')?Array.from({length:3},(_,i)=>({id:'preview-task-000'+i,state:i===0?'saving':'running',started:Date.now()-60000*(i+1),prompt:['粉色建筑，柔和日落光线与宁静的海面。','钴蓝色花瓶，玻璃折射与两枝马蹄莲。','白色陶瓷杯，干净的商业摄影背景。'][i],model:'gpt-image-2.6-sunburst',count:i+1,outputFormat:'jpeg',workIds:[],error:null})):(process.argv.includes('--factory-running')||process.argv.includes('--factory-filled')?[{...analysis,analysis:undefined,source:undefined}]:[]),maxActive:3}));
    if(url.pathname==='/api/session')return res.end(JSON.stringify({authenticated:!process.argv.includes('--locked'),user:demoUser,role:process.argv.includes('--admin')?'admin':'member'}));
    if(url.pathname==='/api/config')return res.end(JSON.stringify({enabled:true,role:process.argv.includes('--admin')?'admin':'member',models,defaultModel:DEFAULT_IMAGE_MODEL}));
    if(url.pathname==='/api/admin/invites')return res.end(JSON.stringify({revision:'preview',invites:[{id:'preview-invite-0001',code:'YJ-PREVIEW-FRIEND',label:'布局示例 · 朋友',enabled:true,createdAt:Date.now(),boundAccounts:[{id:'preview-new-user-0001',username:'friend_one',displayName:'朋友示例一'}]},{id:'preview-invite-0002',code:'YJ-PREVIEW-AVAILABLE',label:'布局示例 · 尚未使用',enabled:true,createdAt:Date.now(),boundAccounts:[]},{id:'preview-invite-0003',code:'YJ-PREVIEW-DISABLED',label:'布局示例 · 暂不开放',enabled:false,createdAt:Date.now(),boundAccounts:[]}]}));
    if(url.pathname==='/api/admin/accounts/'+accountHistoryFixture.account.id+'/history')return res.end(JSON.stringify(imageErrorPreview?{...accountHistoryFixture,works:accountHistoryFixture.works.map((row,i)=>i<3?{...row,image:'/api/preview-assets/'+i,mime:i===1?'image/gif':row.mime}:row)}:accountHistoryFixture));
    if(url.pathname==='/api/admin/accounts'){
      const accounts=[
        {...demoUser,imageCount:0,modelCounts:[],disabled:false,statusRevision:null},
        {id:'preview-new-user-0001',username:'friend_one',displayName:'朋友示例一',role:'member',imageCount:6,modelCounts:[{model:'gpt-image-2.6-sunburst',imageCount:4},{model:'gpt-image-2.5-flare',imageCount:2}],disabled:false,statusRevision:null},
        {id:'preview-new-user-0002',username:'friend_two',displayName:'朋友示例二',role:'member',imageCount:12,modelCounts:[{model:'gpt-image-1.5',imageCount:12}],disabled:true,statusRevision:'preview'},
        {id:'preview-old-user-0003',username:'legacy_demo',displayName:'历史账号示例',role:'member',imageCount:2,modelCounts:[{model:null,imageCount:2}],disabled:false,statusRevision:null}
      ];
      return res.end(JSON.stringify({accounts:accounts.sort((a,b)=>b.imageCount-a.imageCount),totalAccounts:accounts.length,activeAccounts:accounts.filter(user=>!user.disabled).length,totalImages:accounts.reduce((sum,user)=>sum+user.imageCount,0)}));
    }
    if(url.pathname==='/api/admin/provider')return res.end(JSON.stringify({configured:true,source:'environment',maskedKey:'••••••••demo',revision:null}));
    if(url.pathname==='/api/budget'||url.pathname==='/api/admin/budget')return res.end(JSON.stringify({configured:false,remainingUsd:null,spentUsd:0,unpriced:0,imageCount:0,revision:null}));
    if(url.pathname==='/api/square')return res.end(JSON.stringify({posts:process.argv.includes('--filled')?[{id:'preview-share-0001',title:'海风经过的地方',prompt:'一座面朝大海的粉色拱门建筑，午后阳光，橄榄树的影子落在石灰岩地面上。',author:'布局示例',image:imageErrorPreview?'/api/preview-assets/1':'/assets/architecture.jpg',ratio:'3:2',size:'1536x1024',model:'gpt-image-2.6-flare',quality:'精细',qualityCode:'high',fileBytes:(await readFile(resolve(root,'assets/architecture.jpg'))).length,canUnshare:true},{id:'preview-share-0002',title:'一束午后的光',prompt:'钴蓝色玻璃花瓶与橙红色马蹄莲，光线在桌面留下折射。',author:'布局示例',image:'/assets/still-life.jpg',ratio:'4:5',size:'1024x1280',model:'gpt-image-2.5-sunburst',quality:'标准',qualityCode:'medium',fileBytes:(await readFile(resolve(root,'assets/still-life.jpg'))).length,canUnshare:false}]:[],cursor:null}));
    if(url.pathname==='/api/works')return res.end(JSON.stringify({works:(process.argv.includes('--batch')||extraPreview)?Array.from({length:4},(_,i)=>({id:'preview-batch-work-000'+i,batchId:'preview-batch-0001',batchIndex:i,batchCount:4,title:'四张布局示例 · '+(i+1),prompt:'一座面朝大海的粉色拱门建筑。',image:imageErrorPreview&&i<3?'/api/preview-assets/'+i:i%2?'/assets/still-life.jpg':'/assets/architecture.jpg',ratio:i%2?'4:5':'3:2',quality:'标准',qualityCode:'medium',model:'gpt-image-2.6-sunburst',complexity:'high',size:i%2?'1024x1280':'1536x1024',timestamp:1,created:'2026-11-06 12:00',fileBytes:395000,live:true,mime:'image/jpeg'})):[],cursor:null}));
    res.statusCode=501;return res.end(JSON.stringify({error:{message:'此本地页面用于布局检查，未连接生成服务。'}}));
  }
  try{const file=resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));if(!file.startsWith(root+'/'))throw new Error();let data=await readFile(file);if(url.pathname==='/app.js'&&(extraPreview||mediaPreview)){
    const setup=[];
    if(mediaPreview)setup.push(`setModel('gpt-image-2.6-flare');outputFormat='${process.argv.includes('--gif')?'gif':'jpeg'}';references=[{id:'layout-reference-01',name:'建筑参考示例.jpg',url:'/assets/architecture.jpg',width:1536,height:1024,mime:'image/jpeg'},{id:'layout-reference-02',name:'色彩参考示例.jpg',url:'/assets/still-life.jpg',width:1024,height:1280,mime:'image/jpeg'}];previewSource=route==='edit';`);
    if(process.argv.includes('--parameter-pane'))setup.push("editorPane='parameters';");
    if(process.argv.includes('--stress'))setup.push("prompt='光线从拱门落在石灰岩地面上，远处是平静的海面。'.repeat(100).slice(0,2000);references=Array.from({length:16},(_,i)=>({...references[i%2],id:'stress-reference-'+i,name:'参考图 '+(i+1)+'.jpg'}));");
    setup.push('render();');
    if(historyPreview)setup.push("route='admin-accounts';location.hash='admin-accounts';renderAdmin();for(let i=0;i<100&&!document.querySelector('[data-action=admin-account-history]');i++)await new Promise(resolve=>setTimeout(resolve,20));await inviteAdmin.handleAction('admin-account-history',{dataset:{id:'preview-new-user-0001'}});");
    if(process.argv.includes('--history-detail'))setup.push("await inviteAdmin.handleAction('admin-account-history-view',{dataset:{key:'layout-image-0'}});");
    if(process.argv.includes('--selection'))setup.push('selectionMode=true;selectedWorks=new Set(state.works.slice(0,2).map(w=>w.id));renderLibrary();');
    if(process.argv.includes('--tasks'))setup.push('openTasks();');
    data=Buffer.from(data.toString().replace('\ninitialize();',`\ninitialize().then(async()=>{${setup.join('')}});`));
  }res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');res.end(data);}catch{res.statusCode=404;res.end('页面不存在');}
});
const port=Number(process.env.PREVIEW_PORT)|| (process.argv.includes('--gif')?4179:process.argv.includes('--references')?4180:process.argv.includes('--batch')?4178:process.argv.includes('--filled')?4177:process.argv.includes('--admin')?4176:process.argv.includes('--locked')?4175:4174);
server.listen(port,'127.0.0.1',()=>console.log(`本地布局预览：http://127.0.0.1:${port}`));
