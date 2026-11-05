// 2026-11-06 核对 OpenAI 模型页和官方图像成本计算器。金额单位：美元。
export const PRICING_SOURCE = 'https://developers.openai.com/api/docs/guides/image-generation#calculating-costs';
export const PRICING_DATE = '2026-11-06';
export function modelPricing(model) {
  const id = model.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  if (/^gpt-image-2\.[56]-(sunburst|flare)$/.test(id)) return { text: 5, image: 8, output: 30, family: id.includes('2.6') ? '2.6' : '2.5' };
  if (id === 'gpt-image-2') return { text: 2.5, image: 4, output: 15, family: '2' };
  if (id === 'gpt-image-1.5' || id === 'chatgpt-image-latest') return { text: 5, image: 8, output: 32, family: '1.5' };
  if (id === 'gpt-image-1-mini') return { text: 2, image: 2.5, output: 8, family: 'mini' };
  return null;
}
function roundEven(value) {
  const floor = Math.floor(value);
  return value - floor === .5 ? floor + floor % 2 : Math.round(value);
}
export function outputEstimate(model, size, quality) {
  const rate = modelPricing(model), match = /^(\d+)x(\d+)$/.exec(size || '');
  if (!rate || !match) return null;
  const width = Number(match[1]), height = Number(match[2]);
  if (!width || !height || width % 16 || height % 16 || Math.max(width, height) > 3840 || Math.max(width, height) / Math.min(width, height) > 3 || width * height < 655360 || width * height > 8294400) return null;
  if (['1.5', 'mini'].includes(rate.family)) {
    const index = width === height ? 0 : 1;
    if (!['1024x1024', '1024x1536', '1536x1024'].includes(size)) return null;
    const prices = rate.family === 'mini' ? { low: [.005, .006], medium: [.011, .015], high: [.036, .052] } : { low: [.009, .013], medium: [.034, .05], high: [.133, .20] };
    return prices[quality] ? { usd: prices[quality][index], tokens: null, rate } : null;
  }
  const grids = rate.family === '2' ? { low: 16, medium: 48, high: 96 } : { low: 16, medium: 24, high: 48, xhigh: 64, max: 96 };
  const long = grids[quality];
  if (!long) return null;
  const short = roundEven(long * Math.min(width, height) / Math.max(width, height));
  let tokens = Math.ceil(long * short * (2000000 + width * height) / 4000000);
  if (rate.family === '2.6') tokens = Math.round(tokens * ({ low: 4.2, medium: 3.3 }[quality] || 1));
  return { usd: tokens * rate.output / 1000000, tokens, rate };
}
export function usageCost(model, usage) {
  const rate = modelPricing(model);
  if (!rate || !usage || !Number.isFinite(usage.output_tokens)) return null;
  const details = usage.input_tokens_details;
  if (!details || !Number.isFinite(details.text_tokens) || !Number.isFinite(details.image_tokens)) return null;
  // 本站使用直接 Images API；该接口不适用 Responses 图像工具的缓存折扣。
  return (details.text_tokens * rate.text + details.image_tokens * rate.image + usage.output_tokens * rate.output) / 1000000;
}
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '大小待读取';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}
