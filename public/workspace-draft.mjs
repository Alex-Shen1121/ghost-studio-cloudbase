import { countError, sizeError, sizePresets } from './image-options.mjs';
import { GIF_DEFAULTS, gifError, supportsGif, MAX_REFERENCE_IMAGES } from './media-options.mjs';
import { MAX_PROMPT_LENGTH } from './prompt-format.mjs';

export const DRAFT_PREFIX = 'ghost-studio-workspace-draft-v1:';

export function createDraftStorage(getStorage, onError) {
  const key = userId => DRAFT_PREFIX + userId;
  return {
    read(userId) {
      if (!userId) return null;
      try {
        const raw = getStorage().getItem(key(userId));
        if (!raw) return null;
        const value = JSON.parse(raw);
        if (value === null) return null;
        if (value?.version !== 1 || !value.values || typeof value.values !== 'object' || Array.isArray(value.values)) {
          throw new Error('invalid draft');
        }
        return value.values;
      } catch {
        onError('本地草稿无法读取，仍可继续创作；请勿依赖刷新恢复。');
        return null;
      }
    },
    write(userId, values) {
      if (!userId) return;
      try { getStorage().setItem(key(userId), JSON.stringify({ version: 1, values })); }
      catch { onError('本地草稿无法保存，仍可继续创作；刷新前请自行复制提示词。'); }
    },
    remove(userId) {
      if (!userId) return;
      try { getStorage().removeItem(key(userId)); }
      catch {
        // 某些存储实现仅拒绝删除，用空记录覆盖，避免旧稿再次出现。
        try { getStorage().setItem(key(userId), 'null'); }
        catch { onError('本地草稿无法清除，旧稿可能在下次访问时出现；仍可继续创作。'); }
      }
    },
  };
}

export function restoreDraft(raw, models, defaultModel, qualityLabels) {
  const notices = [];
  const fallback = models.find(model => model.id === defaultModel) || models[0];
  const model = models.find(model => model.id === raw.selectedModel) || fallback;
  if (!model) notices.push('当前没有可用模型，已恢复文本；请刷新模型列表后再生成。');
  else if (model.id !== raw.selectedModel) notices.push(`原模型已不可用，已改用 ${model.id}。`);
  const values = {
    prompt: '', selectedModel: model?.id || '', mode: raw.mode === 'edit' ? 'edit' : 'create',
    ratio: model?.ratios.includes('3:2') ? '3:2' : model?.ratios[0] || '3:2',
    resolution: 'standard', lastRatio: '3:2', customWidth: 1536, customHeight: 1024, dimensionLock: raw.dimensionLock !== false,
    count: 1, quality: qualityLabels[model?.qualities[0] || 'low'],
    complexity: model?.complexities?.includes('high') ? 'high' : model?.complexities?.[0] || 'high',
    outputFormat: 'jpeg', ...GIF_DEFAULTS, referenceCount: 0,
  };
  if (typeof raw.prompt === 'string' && raw.prompt.length <= MAX_PROMPT_LENGTH) values.prompt = raw.prompt;
  else notices.push('草稿提示词无效或过长，已清空；请重新填写。');
  if (model?.ratios.includes(raw.ratio) || (raw.ratio === 'custom' && model?.customSize)) values.ratio = raw.ratio;
  else notices.push('原画面比例不可用，已恢复默认比例。');
  if (model?.customSize && Number.isInteger(raw.customWidth) && Number.isInteger(raw.customHeight) && !sizeError(`${raw.customWidth}x${raw.customHeight}`, model)) {
    values.customWidth = raw.customWidth;
    values.customHeight = raw.customHeight;
  } else if (values.ratio === 'custom') {
    values.ratio = model.ratios.includes('3:2') ? '3:2' : model.ratios[0];
    notices.push('自定义尺寸无效，已恢复默认比例和分辨率。');
  }
  values.lastRatio = model?.ratios.includes(raw.lastRatio) ? raw.lastRatio : values.ratio === 'custom' ? model.ratios[0] : values.ratio;
  if (values.ratio === 'custom') values.resolution = 'custom';
  else if (model && sizePresets(model, values.ratio).some(preset => preset.id === raw.resolution)) values.resolution = raw.resolution;
  else if (raw.resolution !== 'standard') notices.push('原分辨率不可用，已恢复默认分辨率。');
  if (!countError(raw.count)) values.count = raw.count;
  else notices.push('生成数量无效，已改为 1。');
  if (model?.qualities.some(code => qualityLabels[code] === raw.quality)) values.quality = raw.quality;
  else notices.push('原生成质量不可用，已恢复默认质量。');
  if (model?.complexities?.includes(raw.complexity)) values.complexity = raw.complexity;
  else if (model?.complexities?.length) notices.push('原思考强度不可用，已恢复默认强度。');
  else if (raw.complexity !== 'high') notices.push('当前模型不支持独立思考强度，已忽略原设置。');
  if (raw.outputFormat === 'gif' && supportsGif(model?.id)) values.outputFormat = 'gif';
  else if (raw.outputFormat !== 'jpeg') notices.push('原输出格式不可用，已改为静态图片。');
  if (!gifError(raw.frameCount, raw.frameDurationMs)) {
    values.frameCount = raw.frameCount;
    values.frameDurationMs = raw.frameDurationMs;
  } else if (values.outputFormat === 'gif') notices.push('GIF 参数无效，已恢复默认帧数与时长。');
  if (Number.isInteger(raw.referenceCount) && raw.referenceCount > 0) values.referenceCount = Math.min(raw.referenceCount, MAX_REFERENCE_IMAGES);
  return { values, notices };
}
