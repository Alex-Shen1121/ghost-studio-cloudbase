import { outputEstimate } from './pricing.mjs';

export const AGENT_DEFAULTS = { model: 'gpt-6.2-sol', effort: 'medium' };
export const REFERENCE_ROLES = ['主体', '场景', '色彩', '构图', '风格'];
export const MAX_AGENT_REFS = 4;
export const MAX_SHOTS = 4;
export const recommendationLimit = count => Math.floor(count / 3);
export function missingSummaries(shots) {
  const versions = shots.flatMap(shot => shot.versions);
  const ids = new Set(versions.map(version => version.id));
  return versions.filter(version => ids.has(version.parentId) && !version.changeSummary);
}
export const findVersion = (shot, id) => shot?.versions.find(version => version.id === id);
export const currentVersion = shot => findVersion(shot, shot?.current);
export const versionNumber = (shot, id) => shot && id ? shot.versions.findIndex(version => version.id === id) + 1 || null : null;
export const agentBusy = project => ['queued', 'running'].includes(project?.activity?.state);
export const needsReview = shot => {
  const version = currentVersion(shot);
  return version && !version.review && !version.accepted;
};
export function defaultImageOptions(models, preferred) {
  const model = models.find(row => row.id === 'gpt-image-2.6-flare') || models.find(row => row.id === preferred) || models[0];
  return { imageModel: model?.id || '', quality: model?.qualities.includes('high') ? 'high' : model?.qualities[0], autoReview: false };
}
export function estimateShots(shots, model, quality) {
  const costs = shots.map(shot => model && outputEstimate(model.id, model.sizes[shot.ratio], quality)?.usd);
  return costs.every(Number.isFinite) ? costs.reduce((sum, cost) => sum + cost, 0) : null;
}
export function shotStatus(shot) {
  if (shot.candidates) return '待选图';
  if (shot.pending) return '待选择';
  if (shot.error) return '未完成';
  const version = currentVersion(shot);
  if (!version) return '待生成';
  if (version.accepted || version.review?.passed) return '已通过';
  return version.review ? '待处理' : '待质检';
}
