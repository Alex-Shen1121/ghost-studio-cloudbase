import test from 'node:test';
import assert from 'node:assert/strict';
import { analysisSettings, analysisEfforts, analysisCost } from '../public/factory-options.mjs';
import { modelCapabilities, sizeError } from '../public/image-options.mjs';
import { imagePayload } from '../server/api.mjs';
import { validateAnalysis } from '../server/prompt-factory.mjs';
import { factoryFixture } from '../scripts/factory-fixture.mjs';

test('原图比例与建议质量映射为各模型真正支持的生图参数',()=>{
  for(const id of ['gpt-image-1-mini','gpt-image-1.5','gpt-image-2.5-flare','gpt-image-2.6-sunburst']){
    const model=modelCapabilities(id);
    for(const [width,height] of [[1536,1024],[1000,1000],[800,1000],[1234,2048],[10000,500],[500,10000]])for(const resolution of ['standard','high','ultra']){
      const plan=analysisSettings({width,height},{quality:'max',complexity:'high',resolution},model);
      assert.equal(sizeError(plan.size,model),'');assert.equal(plan.count,1);assert.equal(plan.outputFormat,'jpeg');
      const payload=imagePayload({...plan,prompt:'复现原图的构图与色彩',mode:'generate'},model,'owner');assert.equal(payload.model,id);
      assert.equal(model.complexities.length?payload.complexity==='high':!('complexity' in payload),true);
    }
  }
  assert.equal(analysisSettings({width:800,height:1000},{quality:'high',complexity:'high',resolution:'high'},modelCapabilities('gpt-image-2.6-flare')).ratio,'4:5');
  assert.equal(analysisSettings({width:1234,height:2048},{quality:'high',complexity:'high',resolution:'high'},modelCapabilities('gpt-image-2.6-flare')).ratio,'custom');
});
test('分析强度与生图参数分开，费用含缓存折扣，结构化提示词限长',()=>{
  assert.ok(analysisEfforts('gpt-6-luna').includes('max'));assert.ok(analysisEfforts('gpt-6-luna').includes('none'));assert.equal(analysisEfforts('gpt-6-astra').includes('none'),false);
  assert.equal(analysisCost('gpt-6-luna',{input_tokens:10000,input_tokens_details:{cached_tokens:1000},output_tokens:2000}),.00191);
  assert.equal(analysisCost('gpt-6-luna',{input_tokens:1000,input_tokens_details:{cached_tokens:100,cache_write_tokens:400},output_tokens:100}),.000151);
  assert.equal(analysisCost('unknown',{input_tokens:100,output_tokens:100}),null);
  assert.equal(validateAnalysis(factoryFixture.analysis).prompt,factoryFixture.analysis.prompt);
  assert.throws(()=>validateAnalysis({...factoryFixture.analysis,subject:'字'.repeat(5001)}),/过长/);
  assert.throws(()=>validateAnalysis({...factoryFixture.analysis,recommendations:{quality:'high',complexity:'max',resolution:'high'}}),/生图建议/);
});

test('最终提示词采用六章全文，条目、文案表格和原文字形完整保留',async()=>{
  const {analysisPrompt,MAX_PROMPT_LENGTH}=await import('../public/prompt-format.mjs');
  const table='| 位置 | 文案与表现 |\n| --- | --- |\n| 中央 | `黄霄雲`，保留「雲」字形 |\n| 下方 | `2026 CONCERT TOUR`，宽字距 |';
  const source={...factoryFixture.analysis,prompt:'旧版压缩摘要',subject:'- **皮肤：**保留毛孔、自然血色和细腻明暗。\n\n- **毛发：**保留单根发丝、分层发束和细小飞发。\n'+('主体间的站位、眼神方向和服饰细节分别描述。'.repeat(120)),setting:table};
  const result=validateAnalysis(source),prompt=result.prompt;
  assert.ok(prompt.length>2000);assert.ok(prompt.length<MAX_PROMPT_LENGTH);assert.match(prompt,/^\*\*1—Subject｜主体与核心视觉元素\*\*/);
  for(const heading of ['2—Style｜风格与色彩语言','3—Shot｜镜头与构图','4—Setting｜场景元素与文案','5—Scene lighting｜光照与影调','约束与冲突优先级'])assert.ok(prompt.includes('**'+heading+'**'));
  assert.ok(prompt.includes(source.subject));assert.ok(prompt.includes(table));assert.equal(prompt.includes('旧版压缩摘要'),false);assert.equal(analysisPrompt(source),prompt);
  assert.equal(imagePayload({model:'gpt-image-2.6-flare',prompt,ratio:'3:2',quality:'high',mode:'generate',count:1},modelCapabilities('gpt-image-2.6-flare'),'owner').prompt,prompt);
});

test('完整生图提示词支持 32000 字，超出长度明确拒绝而不是截断',()=>{
  const model=modelCapabilities('gpt-image-2.6-flare'),input={prompt:'字'.repeat(32000),ratio:'1:1',quality:'high',mode:'generate',count:1};
  assert.equal(imagePayload(input,model,'owner').prompt.length,32000);
  assert.throws(()=>imagePayload({...input,prompt:input.prompt+'字'},model,'owner'),/32000/);
});
