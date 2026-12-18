import { ApiError } from './errors.mjs';
import { sizeError, dimensions } from '../public/image-options.mjs';
import { GIF_DEFAULTS, gifError } from '../public/media-options.mjs';

// 普通创作和 Agent 共用输出限制。只把已确认的生图参数写入任务。
export function imageOutput(input, model, gif = false) {
  if (!gif && !model.ratios.includes(input.ratio) && !(model.customSize && input.ratio === 'custom')) throw new ApiError(400, 'invalid_ratio', '所选模型不支持这个比例。');
  const size = gif ? 'auto' : input.size === undefined ? model.sizes[input.ratio] : input.size;
  if (gif && input.size !== undefined && input.size !== 'auto') throw new ApiError(400, 'invalid_size', 'GIF 请使用自动尺寸，由模型按帧数和数量选择合适的分辨率。');
  const error = gif ? gifError(input.frameCount ?? GIF_DEFAULTS.frameCount, input.frameDurationMs ?? GIF_DEFAULTS.frameDurationMs) : sizeError(size, model);
  if (error) throw new ApiError(400, gif ? 'invalid_animation' : 'invalid_size', error);
  if (!gif && input.ratio !== 'custom') {
    const [a, b] = input.ratio.split(':').map(Number), value = dimensions(size);
    if (value.width * b !== value.height * a) throw new ApiError(400, 'invalid_size', '图片尺寸与所选比例不一致。');
  }
  if (!model.qualities.includes(input.quality)) throw new ApiError(400, 'invalid_quality', '所选模型不支持这个画质。');
  if (input.complexity !== undefined && !model.complexities?.includes(input.complexity)) throw new ApiError(400, 'invalid_complexity', '所选模型不支持这个思考强度。');
  return { model: model.id, ratio: input.ratio, size, quality: input.quality,
    ...(model.complexities?.length ? { complexity: input.complexity || 'high' } : {}) };
}
