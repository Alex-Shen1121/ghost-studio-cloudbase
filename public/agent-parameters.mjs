import { commonRatios, dimensions, isExperimental, MAX_IMAGE_COUNT, ratioOf, ratioProfiles, sizeError, sizePresets } from './image-options.mjs';
import { dimensionLimits, fitDimensions } from './image-dimensions.mjs';
import { outputEstimate } from './pricing.mjs';

const strengths = { low: '低', medium: '中', high: '高' };
const pixels = size => size.replace('x', ' × ');
const aspect = (width, height) => ({ width, height });
function presetRatio(model, size) {
  const ratio = ratioOf(size);
  return model?.ratios.find(key => ratioOf(model.sizes[key]) === ratio);
}

// 每次打开确认框都从计划或所选版本重新初始化。切换节点只换可见面板，不丢失其他节点的输入。
export function mountParameters(container, entries, { models, modelName, qualityName, money, esc }, onUpdate) {
  const modelById = id => models.find(model => model.id === id);
  const rows = entries.map(({ index, name, defaults, count, fallback }) => {
    const model = modelById(defaults.model);
    const size = defaults.size || model?.sizes[defaults.ratio];
    const { width, height } = dimensions(size) || {};
    const ratio = defaults.ratio === 'custom' ? presetRatio(model, size) || model?.ratios[0] : defaults.ratio;
    const preset = model && defaults.ratio !== 'custom' && sizePresets(model, ratio).find(item => item.size === size);
    return { index, name, count, model, modelId: defaults.model, quality: defaults.quality,
      complexity: defaults.complexity || 'high', ratio, resolution: preset?.id || 'custom',
      width, height, lock: aspect(width, height), note: fallback ? '沿用上次失败批次确认的参数' : '' };
  });
  const initial = rows.map(row => ({ ...row }));
  const option = (value, label, current) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`;
  const tabs = rows.length < 2 ? '' : `<div class="output-tabs" aria-label="选择要调整的图片">${rows.map(({ name, index }, pos) =>
    `<button type="button" data-output-tab="${pos}" aria-pressed="${!pos}"><span class="ellipsis">${index + 1}. ${esc(name)}</span><small></small></button>`).join('')}</div>`;
  container.innerHTML = tabs + rows.map((_, pos) => `<div class="output-row" data-pos="${pos}" ${pos ? 'hidden' : ''}></div>`).join('');
  const panels = [...container.querySelectorAll('.output-row')], buttons = [...container.querySelectorAll('[data-output-tab]')];

  function resolutionOptions({ model, ratio, resolution }) {
    const presets = sizePresets(model, ratio);
    return presets.map(item => option(item.id, (model.customSize ? item.label : '固定尺寸') + ' · ' + pixels(item.size), resolution)).join('') +
      (model.customSize ? option('custom', '自定义像素', resolution) : '');
  }

  function render(pos) {
    const row = rows[pos], { model, index, resolution, width, height, lock } = row;
    const current = resolution === 'custom' ? presetRatio(model, `${width}x${height}`) : row.ratio;
    const ratios = model?.ratios || [], common = commonRatios.filter(ratio => ratios.includes(ratio));
    const more = ratios.filter(ratio => !common.includes(ratio));
    const selected = more.includes(current) ? current : '';
    const custom = model?.customSize && resolution === 'custom';
    const limits = custom && dimensionLimits(model, lock);
    const dimension = (key, label) => {
      const { min, max, step } = limits[key];
      return `<label>${label}<input type="number" inputmode="numeric" min="${min}" max="${max}" step="${step}" data-dimension="${key}" value="${row[key] || ''}"></label>`;
    };
    const modelField = `<label class="output-model">生图模型<select data-output="model">
      ${model ? '' : '<option disabled selected>原模型不可用，请选择</option>'}
      ${models.map(item => option(item.id, modelName(item.id), row.modelId)).join('')}</select></label>`;
    panels[pos].innerHTML = `<div class="output-heading"><strong>生成参数</strong>
      <button type="button" class="btn link" data-output-reset>恢复初始参数</button></div>
      <div class="output-models">${modelField}
      ${model ? `<label>生成画质<select data-output="quality">${model.qualities.map(q => option(q, qualityName(q), row.quality)).join('')}</select></label>
        ${model.complexities.length ? `<label title="用于生图时的构图规划">思考强度<select data-output="complexity">${model.complexities.map(c => option(c, strengths[c], row.complexity)).join('')}</select></label>` : ''}` : ''}</div>
      ${model ? `<div class="output-aspects"><div class="output-heading">画面比例
        ${more.length ? `<select aria-label="更多比例" data-output="ratio" class="${selected ? 'active' : ''}">
          <option value="" disabled ${!selected ? 'selected' : ''}>更多比例</option>${more.map(r => option(r, r + ' · ' + ratioProfiles[r][0], selected)).join('')}</select>` : ''}</div>
        <div class="output-ratios">${common.map(ratio => {
          const [a, b] = ratio.split(':').map(Number), unit = 20 / Math.max(a, b);
          return `<button type="button" data-frame="${ratio}" aria-pressed="${ratio === current}" title="${ratioProfiles[ratio].join(' · ')}">
            <span><i style="width:${Math.round(a * unit)}px;height:${Math.round(b * unit)}px"></i></span>${ratio}</button>`;
        }).join('')}</div></div>` : ''}
      <div class="output-size">${model ? `<label>图片分辨率<select data-output="resolution" ${model.customSize ? '' : 'disabled'}>
        ${resolutionOptions(row)}</select></label>` : ''}
        <label>生成数量<select class="output-count" data-output="count" data-i="${index}" aria-label="第 ${index + 1} 个节点生成数量">
          ${Array.from({ length: MAX_IMAGE_COUNT }, (_, j) => option(String(j + 1), j + 1 + ' 张', String(row.count))).join('')}</select></label></div>
      ${custom ? `<div class="output-dimensions">${dimension('width', '宽度（像素）')}<span>×</span>${dimension('height', '高度（像素）')}
        <label class="checkline"><input type="checkbox" data-output="lock" ${lock ? 'checked' : ''}>锁定比例</label></div>` : ''}
      <div class="output-note" role="status"></div>`;
  }

  function update() {
    const mainFirst = rows.length > 1 && rows[0].index === 0 && rows[0].count > 1;
    const results = rows.map((row, pos) => {
      const { model, count, index, quality, width, height } = row;
      const size = `${width}x${height}`, custom = row.resolution === 'custom';
      const output = { model: row.modelId, quality, size, ratio: custom ? 'custom' : row.ratio,
        ...(model?.complexities.length ? { complexity: row.complexity } : {}) };
      const error = !model ? '请选择可用的生图模型。' : sizeError(size, model);
      const cost = error ? null : outputEstimate(model.id, size, quality)?.usd;
      const note = panels[pos].querySelector('.output-note');
      note.classList.toggle('bad', !!error);
      note.textContent = error || [custom && (ratioOf(size) + ' · ' + pixels(size) + ' 像素'), row.note,
        isExperimental(size, model) && '实验尺寸', '单张输出预估 ' + money(cost)].filter(Boolean).join(' · ');
      if (custom && model) {
        const ratio = presetRatio(model, size);
        if (ratio && ratio !== row.ratio) {
          row.ratio = ratio;
          panels[pos].querySelector('[data-output=resolution]').innerHTML = resolutionOptions(row);
        }
        for (const b of panels[pos].querySelectorAll('[data-frame]')) b.setAttribute('aria-pressed', String(b.dataset.frame === ratio));
        const more = panels[pos].querySelector('[data-output=ratio]');
        if (more) {
          more.value = ratio && !commonRatios.includes(ratio) ? ratio : '';
          more.classList.toggle('active', !!more.value);
        }
      }
      const deferred = mainFirst && pos > 0;
      if (buttons[pos]) {
        buttons[pos].classList.toggle('invalid', !!error);
        buttons[pos].querySelector('small').textContent = (deferred ? '下一步 · ' : '') + (error ? '请检查参数' : pixels(size) + ' · ' + count + ' 张');
      }
      return { index, output, count, deferred, error, cost: Number.isFinite(cost) ? cost * count : null };
    });
    onUpdate(results);
  }

  function changeRatio(row, ratio) {
    row.ratio = ratio;
    if (row.resolution === 'custom') {
      const [w, h] = ratio.split(':').map(Number);
      const fitted = fitDimensions(row.width > 0 ? row.width : w, h, row.model, { aspect: aspect(w, h), axis: 'width' });
      row.width = fitted.width;
      row.height = fitted.height;
      row.lock = aspect(row.width, row.height);
      return;
    }
    const choices = sizePresets(row.model, ratio);
    const next = choices.find(item => item.id === row.resolution) || choices[0];
    row.resolution = next.id;
    Object.assign(row, dimensions(next.size));
  }

  function changeDimension(input, commit) {
    const panel = input.closest('.output-row'), row = rows[panel.dataset.pos], key = input.dataset.dimension;
    row.note = '';
    row[key] = input.valueAsNumber;
    if (row.lock && row[key] > 0) {
      const factor = row.lock.width / row.lock.height, step = row.model.limits.step;
      if (key === 'width') row.height = Math.max(step, Math.round(row.width / factor / step) * step);
      else row.width = Math.max(step, Math.round(row.height * factor / step) * step);
      if (commit) {
        const fitted = fitDimensions(row.width, row.height, row.model, { aspect: row.lock, axis: key });
        if (fitted.adjusted) row.note = '已按模型要求对齐像素';
        row.width = fitted.width;
        row.height = fitted.height;
      }
      for (const field of panel.querySelectorAll('[data-dimension]')) {
        if (field !== input || commit) field.value = row[field.dataset.dimension];
      }
    }
    update();
  }

  container.addEventListener('click', ({ target }) => {
    const tab = target.closest('[data-output-tab]');
    if (tab) {
      buttons.forEach((button, pos) => {
        button.setAttribute('aria-pressed', String(button === tab));
        panels[pos].hidden = button !== tab;
      });
      return;
    }
    const button = target.closest('button');
    if (!button) return;
    const pos = Number(button.closest('.output-row').dataset.pos);
    if (button.hasAttribute('data-output-reset')) rows[pos] = { ...initial[pos] };
    else {
      rows[pos].note = '';
      changeRatio(rows[pos], button.dataset.frame);
    }
    render(pos);
    update();
  });
  container.addEventListener('input', ({ target }) => {
    if (target.dataset.dimension) changeDimension(target, false);
  });
  container.addEventListener('change', ({ target }) => {
    if (target.dataset.dimension) return changeDimension(target, true);
    const pos = Number(target.closest('.output-row').dataset.pos), row = rows[pos];
    const key = target.dataset.output, value = target.value;
    row.note = '';
    if (key === 'model') {
      const model = modelById(value);
      row.model = model;
      row.modelId = value;
      if (!model.qualities.includes(row.quality)) row.quality = model.qualities.includes('high') ? 'high' : model.qualities[0];
      const previous = `${row.width}x${row.height}`;
      const fit = fitDimensions(row.width, row.height, model);
      const size = fit ? `${fit.width}x${fit.height}` : model.sizes[model.ratios[0]];
      const ratio = presetRatio(model, size);
      const preset = ratio && sizePresets(model, ratio).find(item => item.size === size);
      row.ratio = ratio || model.ratios[0];
      row.resolution = preset?.id || 'custom';
      Object.assign(row, dimensions(size));
      row.lock = aspect(row.width, row.height);
      if (size !== previous) row.note = '已按所选模型调整尺寸';
    } else if (key === 'resolution') {
      row.resolution = value;
      if (value !== 'custom') {
        if (!row.model.ratios.includes(row.ratio)) row.ratio = row.model.ratios[0];
        changeRatio(row, row.ratio);
      }
      row.lock = aspect(row.width, row.height);
    } else if (key === 'ratio') changeRatio(row, value);
    else if (key === 'lock') {
      const fit = target.checked && fitDimensions(row.width, row.height, row.model);
      row.lock = fit ? aspect(fit.width, fit.height) : null;
      if (fit) {
        row.width = fit.width;
        row.height = fit.height;
        if (fit.adjusted) row.note = '已按模型要求对齐像素';
      }
    } else {
      row[key] = key === 'count' ? Number(value) : value;
      update();
      return;
    }
    render(pos);
    update();
  });
  rows.forEach((_, pos) => render(pos));
  update();
}
