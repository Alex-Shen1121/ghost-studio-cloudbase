import assert from 'node:assert/strict';
import { optimizePrompt, optimizerAdmin } from '../server/prompt-optimizer.mjs';

// 显式手动执行，会调用真实模型；配置与用量仅写入进程内存，不触碰生产数据。
if(process.env.OPTIMIZER_SMOKE!=='1'||!process.env.OPENAI_API_KEY)throw new Error('需要 OPTIMIZER_SMOKE=1 和服务端 OPENAI_API_KEY 才能执行真实模型验收。');
const values=new Map();let version=0;
const BUCKET={
  async get(key){const value=values.get(key);return value?{etag:value.etag,json:async()=>JSON.parse(value.text)}:null;},
  async put(key,text,options={}){const previous=values.get(key);if(options.onlyIf?.etagDoesNotMatch==='*'&&previous)return null;if(options.onlyIf?.etagMatches&&options.onlyIf.etagMatches!==previous?.etag)return null;const etag=String(++version);values.set(key,{text,etag});return {etag};},
};
const env={BUCKET,OPENAI_API_KEY:process.env.OPENAI_API_KEY};
const config=await optimizerAdmin(env);assert.equal(config.model,'gpt-6.1-sol');assert.equal(config.effort,'xhigh');assert.ok(config.models.includes(config.model),'默认模型必须可用，不能降级');
console.log('OPTIMIZER_LIVE_CONFIG',JSON.stringify({model:config.model,effort:config.effort,available:true}));
const cases=[
  {name:'明确补充 / 图片编辑',prompt:'粉色拱门建筑，午后阳光。保留原建筑结构和极简构图，真实建筑摄影。',requirements:'改成日落、增强真实材质、不要人物',mode:'edit',outputFormat:'jpeg'},
  {name:'无补充 / GIF 动作',prompt:'Two blue paper boats drift slowly from left to right across a calm pond. The camera stays still. Seamless looping animation, no people, no text.',requirements:'',mode:'generate',outputFormat:'gif'},
  {name:'分章长文',prompt:Array.from({length:6},(_,i)=>`## ${i+1}—${['主体','风格','镜头','场景','光照','约束'][i]}\n\n`+Array.from({length:12},(_,j)=>`- 约束 ${i+1}.${j+1}：保留粉色拱门建筑第 ${j+1} 块石材上的自然纹理、细小磨损与清晰接缝，保持原有结构、主体数量和安静的真实建筑摄影风格。`).join('\n')).join('\n\n'),requirements:'保留每条编号约束及章节，仅把光照改为日落。',mode:'generate',outputFormat:'jpeg'},
];
for(const {name,...input} of cases){
  const started=Date.now(),result=await optimizePrompt(env,'optimizer-live-smoke',input);
  assert.ok(result.candidate.trim());assert.ok(result.candidate.length<=32000);
  if(name.startsWith('明确')){assert.match(result.candidate,/日落|落日|夕阳/);assert.match(result.candidate,/粉色.*拱门/);assert.match(result.candidate,/无人|没有人物|不.*人物|禁止.*人物/);}
  if(name.startsWith('无补充')){assert.match(result.candidate,/two|2/i);assert.match(result.candidate,/boat/i);assert.match(result.candidate,/left to right/i);assert.match(result.candidate,/loop/i);}
  if(name==='分章长文')for(let i=1;i<=6;i++)for(let j=1;j<=12;j++)assert.ok(result.candidate.includes(`${i}.${j}`),`缺少条目 ${i}.${j}`);
  console.log('OPTIMIZER_LIVE_PASS',JSON.stringify({name,inputLength:input.prompt.length,outputLength:result.candidate.length,elapsedMs:Date.now()-started,changes:result.changes,...(name!=='分章长文'?{candidate:result.candidate}:{})}));
}
console.log('OPTIMIZER_LIVE_COMPLETE 3/3');
