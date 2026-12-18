import { dimensions, ratioOf, sizeError } from './image-options.mjs';

const positive = value => Number.isFinite(value) && value > 0;
function gcd(a, b) { while (b) [a, b] = [b, a % b]; return a; }

// 优先保留精确比例；原图比例无法落入模型像素网格时，选择接近原比例的合法尺寸。
export function fitDimensions(width, height, model, { aspect = { width, height }, axis } = {}) {
  if (!model || ![width, height, aspect.width, aspect.height].every(positive)) return null;
  const requestedRatio = aspect.width / aspect.height;
  const ratio = model.customSize ? Math.max(1 / model.limits.maxRatio, Math.min(model.limits.maxRatio, requestedRatio)) : requestedRatio;
  let targetWidth = width, targetHeight = height;
  if (axis === 'width') targetHeight = width / ratio;
  else if (axis === 'height') targetWidth = height * ratio;
  else if (ratio !== width / height) {
    targetWidth = Math.sqrt(width * height * ratio);
    targetHeight = targetWidth / ratio;
  }
  const distance = candidate => Math.log(candidate.width / targetWidth) ** 2 + Math.log(candidate.height / targetHeight) ** 2;
  let candidates = [];
  if (!model.customSize) {
    candidates = Object.values(model.sizes).map(dimensions).filter(Boolean);
    candidates.sort((a, b) => 1000 * (Math.abs(Math.log(a.width / a.height / ratio)) - Math.abs(Math.log(b.width / b.height / ratio))) + distance(a) - distance(b));
  } else {
    const { step, maxEdge } = model.limits;
    let a = Math.round(aspect.width), b = Math.round(aspect.height);
    if (ratio !== requestedRatio) [a, b] = ratio >= 1 ? [model.limits.maxRatio, 1] : [1, model.limits.maxRatio];
    const divisor = gcd(a, b); a /= divisor; b /= divisor;
    const add = (w, h) => {
      if (!sizeError(`${w}x${h}`, model)) candidates.push({ width: w, height: h });
    };
    for (let unit = step; unit * Math.max(a, b) <= maxEdge; unit += step) add(a * unit, b * unit);
    if (candidates.length) candidates.sort((a, b) => distance(a) - distance(b));
    else {
      for (let w = step; w <= maxEdge; w += step) {
        const h = Math.round(w / ratio / step) * step;
        for (const offset of [-step, 0, step]) add(w, h + offset);
      }
      const score = candidate => distance(candidate) + 100 * Math.log(candidate.width / candidate.height / ratio) ** 2;
      candidates.sort((a, b) => score(a) - score(b));
    }
  }
  const fitted = candidates[0];
  if (!fitted) return null;
  return { ...fitted, ratio: ratioOf(`${fitted.width}x${fitted.height}`), adjusted: fitted.width !== width || fitted.height !== height };
}

export function dimensionLimits(model, lockedAspect) {
  const { step, maxEdge, minPixels, maxPixels } = model.limits;
  if (lockedAspect) {
    const [w, h] = ratioOf(`${lockedAspect.width}x${lockedAspect.height}`).split(':').map(Number), unit = w * h;
    const minScale = Math.ceil(Math.sqrt(minPixels / unit) / step) * step;
    const maxScale = Math.floor(Math.min(maxEdge / Math.max(w, h), Math.sqrt(maxPixels / unit)) / step) * step;
    if (minScale <= maxScale) return {
      width: { min: w * minScale, max: w * maxScale, step: w * step },
      height: { min: h * minScale, max: h * maxScale, step: h * step },
    };
  }
  return { width: { min: step, max: maxEdge, step }, height: { min: step, max: maxEdge, step } };
}
