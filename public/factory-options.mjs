import { PROMPT_SECTIONS } from './prompt-format.mjs';
import { sizeError, sizePresets } from './image-options.mjs';

export const FACTORY_DEFAULTS = { model: 'gpt-6-luna', effort: 'max' };
export const ANALYSIS_SECTIONS = [['goal','任务目标'],...PROMPT_SECTIONS];
// 按 OpenAI 官方模型页核对，标准短上下文每百万 Token 的美元价格。
export const ANALYSIS_PRICING_DATE = '2026-12-18';
export const ANALYSIS_MODELS = {
  'gpt-6-luna': { input: .1, cached: .01, output: .5, none: true },
  'gpt-6-sol': { input: 2, cached: .2, output: 10, none: true },
  'gpt-6.1-sol': { input: 2, cached: .1, output: 10, none: false },
  'gpt-6.1-terra': { input: 1, cached: .05, output: 5, none: true },
  'gpt-6-astra': { input: 10, cached: 1, output: 50, none: false },
  'gpt-6.2-sol': { input: 2, cached: .1, output: 10, none: false },
  'gpt-6.2-astra': { input: 8, cached: .4, output: 40, none: false },
  'gpt-6.3-astra': { input: 8, cached: .4, output: 40, none: false },
};
export const analysisBase = model => typeof model === 'string' ? model.replace(/-\d{4}-\d{2}-\d{2}$/, '') : '';
export function analysisEfforts(model) { const spec=ANALYSIS_MODELS[analysisBase(model)];return spec?[...(spec.none?['none']:[]),'low','medium','high','xhigh','max']:[]; }
export function analysisCost(model,usage) {
  const rate=ANALYSIS_MODELS[analysisBase(model)];
  if(!rate||!Number.isFinite(usage?.input_tokens)||!Number.isFinite(usage?.output_tokens))return null;
  const cached=Math.max(0,Math.min(usage.input_tokens,usage.input_tokens_details?.cached_tokens||0));
  const writes=Math.max(0,Math.min(usage.input_tokens-cached,usage.input_tokens_details?.cache_write_tokens||0));
  const longWrites=Math.max(0,Math.min(writes,usage.input_tokens_details?.cache_write_tokens_details?.ttl_12h_tokens||0));
  const input=(usage.input_tokens-cached-writes)*rate.input+cached*rate.cached+(writes-longWrites)*rate.input*1.25+longWrites*rate.input*2.5;
  const output=usage.output_tokens*rate.output;
  // 超过 272K 输入时，整次请求按长上下文计价，含缓存读写。
  return (usage.input_tokens>272000 ? input*2+output*1.5 : input+output)/1000000;
}
export function analysisSettings(source,recommendations,model) {
  if(!model)return null;
  const original=source.width/source.height,aspect=Math.max(1/3,Math.min(3,original));
  const closest=model.ratios.reduce((a,b)=>Math.abs(Math.log(original/(+a.split(':')[0]/+a.split(':')[1])))<Math.abs(Math.log(original/(+b.split(':')[0]/+b.split(':')[1])))?a:b);
  const quality=model.qualities.includes(recommendations.quality)?recommendations.quality:model.qualities.includes('high')?'high':model.qualities.at(-1);
  const complexity=model.complexities?.includes(recommendations.complexity)?recommendations.complexity:model.complexities?.at(-1);
  const resolution=['standard','high','ultra'].includes(recommendations.resolution)?recommendations.resolution:'high';
  const result={model:model.id,ratio:closest,quality,complexity,resolution,count:1,outputFormat:'jpeg',note:''};
  const [a,b]=closest.split(':').map(Number);
  if(model.customSize&&Math.abs(Math.log(original/(a/b)))>.005){
    const edge={standard:1792,high:2048,ultra:3840}[resolution];
    const long=Math.min(edge,Math.sqrt(model.limits.maxPixels*Math.max(aspect,1/aspect)));
    let width=Math.floor((aspect>=1?long:long*aspect)/16)*16,height=Math.floor((aspect>=1?long/aspect:long)/16)*16;
    while(width*height>model.limits.maxPixels){if(width>=height)width-=16;else height-=16;}
    while(width>height*3)width-=16;while(height>width*3)height-=16;
    const size=`${width}x${height}`;
    if(!sizeError(size,model)){Object.assign(result,{ratio:'custom',size,width,height,resolution:'custom'});result.note='按原图画幅适配为模型支持的像素尺寸。';}
  }
  if(!result.size){const presets=sizePresets(model,closest),preset=presets.find(item=>item.id===resolution)||presets[0];result.size=preset.size;result.resolution=preset.id;}
  if(Math.abs(Math.log(original/(Number(result.size.split('x')[0])/Number(result.size.split('x')[1]))))>.02)result.note='原图比例超出当前模型的可用范围，已选择最接近的画幅。';
  return result;
}
