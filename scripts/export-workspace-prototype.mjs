import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import assert from 'node:assert/strict';
import { modelCapabilities } from '../public/image-options.mjs';

// 从当前前端源码导出离线演示；只模拟接口，不接入真实账户、存储或付费模型。
const root=resolve(import.meta.dirname,'../public');
const output=resolve(process.argv[2]||'prototype');
await mkdir(output,{recursive:true});
const mime={'.jpg':'image/jpeg','.svg':'image/svg+xml','.ttf':'font/ttf'};
const assets={};
for(const name of ['architecture.jpg','still-life.jpg','mark.svg','dm-sans-400.ttf','dm-sans-500.ttf','dm-sans-600.ttf','dm-sans-700.ttf']){
  assets['assets/'+name]=`data:${mime[extname(name)]};base64,${(await readFile(resolve(root,'assets',name))).toString('base64')}`;
}
const inlineAssets=text=>text.replace(/\/?assets\/[\w.-]+/g,path=>assets[path.replace(/^\//,'')]||path);
const imports={};
async function include(file){
  const key='ghost/'+file;if(key in imports)return;imports[key]='';
  let source=await readFile(resolve(root,file),'utf8');
  const dependencies=[];
  source=source.replace(/(['"])\.\/([^'"]+\.(?:m?js))\1/g,(_,quote,path)=>{
    const dependency=resolve(dirname(resolve(root,file)),path).slice(root.length+1);
    dependencies.push(dependency);return quote+'ghost/'+dependency+quote;
  });
  source=inlineAssets(source);
  imports[key]='data:text/javascript;base64,'+Buffer.from(source).toString('base64');
  for(const dependency of dependencies)await include(dependency);
}
await include('app.js');
const models=['gpt-image-2.6-flare','gpt-image-1.5'].map(modelCapabilities);
const fixture={models,images:[assets['assets/architecture.jpg'],assets['assets/still-life.jpg']]};
const mock=`
const fixture=${JSON.stringify(fixture)};
const user={id:'offline-demo',displayName:'离线演示',role:'member'};
let works=Array.from({length:4},(_,i)=>({id:'demo-work-'+i,batchId:'demo-batch',batchIndex:i,batchCount:4,title:'上一轮作品 · '+(i+1),prompt:'粉色拱门建筑，午后阳光。',image:fixture.images[i%2],ratio:i%2?'4:5':'3:2',size:i%2?'1024x1280':'1536x1024',quality:'快速',model:fixture.models[0].id,mime:'image/jpeg',live:true,created:'2026-11-13',timestamp:1}));
const tasks=[],nativeFetch=window.fetch.bind(window);
window.fetch=async(path,init={})=>{
  const url=String(path);if(/^(data:|blob:)/.test(url))return nativeFetch(path,init);
  if(url==='/api/session')return Response.json({authenticated:true,user,role:'member'});
  if(url==='/api/config'||url==='/api/config?refresh=1')return Response.json({enabled:true,models:fixture.models,defaultModel:fixture.models[0].id});
  if(url==='/api/budget')return Response.json({configured:false,remainingUsd:null,spentUsd:0,unpriced:0,imageCount:works.length});
  if(url==='/api/works')return Response.json({works,cursor:null});
  if(url==='/api/tasks'&&init.method==='POST'){
    const input=JSON.parse(init.body),task={...input,id:input.requestId,state:'running',kind:'image',started:Date.now(),workIds:[]};tasks.unshift(task);
    await new Promise(resolve=>setTimeout(resolve,500));return Response.json({task});
  }
  if(url==='/api/tasks'){
    for(const task of tasks.filter(task=>task.state==='running'&&Date.now()-task.started>6000)){
      if(task.prompt.startsWith('失败')){task.state='failed';task.error='本次为失败状态演示，请修改提示词后重试。';continue;}
      const results=Array.from({length:task.count},(_,i)=>({...works[0],id:task.id+'-'+i,batchId:task.id,batchIndex:i,batchCount:task.count,title:'本轮结果 · '+(i+1),prompt:task.prompt,image:fixture.images[(tasks.indexOf(task)+i+1)%2],ratio:task.ratio,size:task.size,model:task.model,quality:({low:'快速',medium:'标准',high:'精细'})[task.quality]||'快速',timestamp:Date.now()}));
      works=[...results,...works];task.state='done';task.workIds=results.map(work=>work.id);
    }
    return Response.json({tasks,maxActive:3});
  }
  if(url==='/api/prompt-optimizer')return Response.json({candidate:JSON.parse(init.body).prompt+'\\n柔和光线，主体清晰，保留自然质感。',changes:['添加光线与质感要求（演示）。']});
  if(url==='/api/prompt-factory')return Response.json({config:{model:'演示',effort:'max'},tasks:[]});
  if(url==='/api/square')return Response.json({posts:[],cursor:null});
  return Response.json({error:{code:'demo_only',message:'离线演示仅支持创作、重置、生成进度和作品查看。'}},{status:501});
};
`;
let html=await readFile(resolve(root,'index.html'),'utf8');
html=html.replace(/<script[^>]+><\/script>/g,'');
for(const match of [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)])html=html.replace(match[0],'<style>'+inlineAssets(await readFile(resolve(root,match[1]),'utf8'))+'</style>');
html=inlineAssets(html).replace('</head>',`<script>${mock}</script><script type="importmap">${JSON.stringify({imports})}</script><script type="module">import 'ghost/app.js';</script></head>`);
assert(!/<(?:script|link)[^>]+(?:src|href)="(?!data:)/.test(html),'原型不能依赖外部脚本或样式');
assert(Object.values(imports).every(Boolean),'所有模块必须内联');
await writeFile(resolve(output,'prototype.html'),html);
const wireframe='<style>:root{--accent:#444;--accent-ink:#222;--accent-soft:#eee;--accent-track:#ccc;--radius-card:0;--radius-control:0;--font:sans-serif}*{box-shadow:none!important;border-radius:0!important;animation:none!important;transition:none!important}body{filter:grayscale(1)}.preview-image,.batch-thumbnail img{visibility:hidden}.preview-stage{border:2px dashed #999}.preview-canvas:after{content:"图片内容区域";position:absolute;inset:40%;white-space:nowrap;color:#555}.brand img{filter:grayscale(1)}</style>';
await writeFile(resolve(output,'wireframe.html'),html.replace('</head>',wireframe+'</head>'));
await writeFile(resolve(output,'design-tokens.css'),(await readFile(resolve(root,'style.css'),'utf8')).match(/:root\{[^}]+\}/)[0]+'\n');
console.log('已导出高保真与低保真单文件 HTML；全部样式、模块、字体和示例图片均已内联。');
