import { MAX_PROMPT_LENGTH } from './prompt-format.mjs';
import { analysisBase, ANALYSIS_MODELS } from './factory-options.mjs';
export const OPTIMIZER_DEFAULTS = { model: 'gpt-6.1-sol', effort: 'xhigh' };
export const MAX_OPTIMIZER_REQUIREMENTS = 2000;
// 官方模型页（2026-11-07）：https://developers.openai.com/api/docs/models/gpt-6.1-sol
// 目录中五种 GPT-6 / 6.1 模型均为 1,050,000 上下文、128,000 最大输出。
export function optimizerLimits(model) {
  return Object.hasOwn(ANALYSIS_MODELS, analysisBase(model)) ? { context: 1050000, output: 128000 } : null;
}
export function validCandidate(value) { return typeof value === 'string' && Boolean(value.trim()) && value.length <= MAX_PROMPT_LENGTH; }
