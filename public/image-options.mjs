import { supportsGif } from './media-options.mjs';

export const DEFAULT_IMAGE_MODEL = 'gpt-image-2.6-sunburst';
export const MAX_IMAGE_COUNT = 10;
export function countError(count) { return Number.isInteger(count) && count >= 1 && count <= MAX_IMAGE_COUNT ? '' : `每次可以生成 1–${MAX_IMAGE_COUNT} 张图片，请填写整数。`; }

export const ratioProfiles={
  '1:1':['方形','头像、商品图'],'3:2':['横向照片','摄影、文章配图'],'2:3':['竖向照片','人像、海报'],
  '4:5':['社交封面','图文、社交分享'],'16:9':['横向宽屏','视频封面、幻灯片'],'9:16':['手机竖屏','壁纸、短视频封面'],
  '4:3':['日常配图','网页、演示配图'],'3:4':['竖版封面','笔记、杂志页'],'5:4':['横版展示','商品、印刷'],
  '2:1':['宽幅横图','横幅、双栏配图'],'1:2':['长竖图','展架、竖向广告'],'21:9':['电影宽屏','影视感场景'],
  '9:21':['窄屏壁纸','长屏手机'],'3:1':['全景横幅','网站横幅'],'1:3':['细长竖图','长条装饰']
};
export const commonRatios=['1:1','3:2','2:3','4:5','16:9','9:16'];

const BASIC_SIZES = { '1:1': '1024x1024', '3:2': '1536x1024', '2:3': '1024x1536' };
const FLEXIBLE_SIZES = {
  ...BASIC_SIZES, '4:3': '1344x1008', '3:4': '1008x1344', '4:5': '1024x1280', '5:4': '1280x1024',
  '16:9': '1792x1008', '9:16': '1008x1792', '2:1': '1536x768', '1:2': '768x1536',
  '21:9': '1792x768', '9:21': '768x1792', '3:1': '1536x512', '1:3': '512x1536',
};

export function modelCapabilities(id) {
  const base = id.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  const flexible = /^gpt-image-2(?:\.[56]-(?:sunburst|flare))?$/.test(base);
  const extended = /^gpt-image-2\.[56]-/.test(base);
  return {
    outputFormats: supportsGif(id) ? ['jpeg', 'gif'] : ['jpeg'],
    complexities: /^gpt-image-2\.6-/.test(base) ? ['low', 'medium', 'high'] : [],
    id, snapshot: /-\d{4}-\d{2}-\d{2}$/.test(id),
    ratios: Object.keys(flexible ? FLEXIBLE_SIZES : BASIC_SIZES),
    qualities: extended ? ['low', 'medium', 'high', 'xhigh', 'max'] : ['low', 'medium', 'high'],
    sizes: { ...(flexible ? FLEXIBLE_SIZES : BASIC_SIZES) },
    customSize: flexible,
    limits: flexible ? { step: 16, maxEdge: 3840, minPixels: 655360, maxPixels: 8294400, maxRatio: 3, experimentalPixels: 3686400 } : null,
  };
}

export function dimensions(size) {
  const match = typeof size === 'string' && /^(\d{1,5})x(\d{1,5})$/.exec(size);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
}

function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }
export function ratioOf(size) {
  const value = dimensions(size);
  if (!value || !value.width || !value.height) return '';
  const divisor = gcd(value.width, value.height);
  return `${value.width / divisor}:${value.height / divisor}`;
}

export function sizeError(size, model) {
  const value = dimensions(size);
  if (!value || value.width <= 0 || value.height <= 0) return '请输入有效的图片宽度和高度。';
  if (!model.customSize) return Object.values(model.sizes).includes(size) ? '' : '这个模型仅支持 1024×1024、1536×1024、1024×1536。';
  const { width, height } = value, limits = model.limits;
  if (width > limits.maxEdge || height > limits.maxEdge) return `图片的任意一边不能超过 ${limits.maxEdge} 像素。`;
  if (width % limits.step || height % limits.step) return `宽度和高度都需要是 ${limits.step} 的倍数。`;
  if (Math.max(width, height) > Math.min(width, height) * limits.maxRatio) return '长边与短边的比例不能超过 3:1。';
  if (width * height < limits.minPixels) return '图片总像素不能少于 655,360，请适当增大尺寸。';
  if (width * height > limits.maxPixels) return '图片总像素不能超过 8,294,400，请适当减小尺寸。';
  return '';
}

export function sizePresets(model, ratio) {
  const standard = model.sizes[ratio];
  if (!standard) return [];
  const values = [{ id: 'standard', label: '1080P 档', size: standard }];
  if (!model.customSize) return values;
  const [a0, b0] = ratio.split(':').map(Number), divisor = gcd(a0, b0), a = a0 / divisor, b = b0 / divisor;
  const { maxEdge, maxPixels, step } = model.limits;
  const ceiling = Math.min(maxEdge / Math.max(a, b), Math.sqrt(maxPixels / (a * b)));
  for (const [id, label, edge] of [['high', '2K 档', 2048], ['ultra', '4K 档', maxEdge]]) {
    const k = Math.floor(Math.min(edge / Math.max(a, b), ceiling) / step) * step;
    const size = `${a * k}x${b * k}`;
    if (!sizeError(size, model) && !values.some(value => value.size === size)) values.push({ id, label, size });
  }
  return values;
}

export function isExperimental(size, model) {
  const value = dimensions(size);
  return Boolean(model.limits && value && value.width * value.height > model.limits.experimentalPixels);
}
