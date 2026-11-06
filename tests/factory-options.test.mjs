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
  assert.throws(()=>validateAnalysis({...factoryFixture.analysis,prompt:'字'.repeat(2001)}),/过长/);
  assert.throws(()=>validateAnalysis({...factoryFixture.analysis,recommendations:{quality:'high',complexity:'max',resolution:'high'}}),/生图建议/);
});
