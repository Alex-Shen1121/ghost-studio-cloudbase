import { analysisEfforts } from './factory-options.mjs';
import { OPTIMIZER_DEFAULTS } from './optimizer-options.mjs';
import { AGENT_DEFAULTS } from './agent-options.mjs';

export const createOptimizerAdmin = deps => createModelAdmin(deps, 'optimizer');
export const createAgentAdmin = deps => createModelAdmin(deps, 'agent');

function createModelAdmin({ request, esc, icon, toast, rerender }, id) {
  const agent = id === 'agent';
  const endpoint = agent ? 'admin/agent' : 'admin/prompt-optimizer';
  const label = agent ? 'Agent 对话' : '优化';
  const defaults = agent ? AGENT_DEFAULTS : OPTIMIZER_DEFAULTS;
  const fresh = () => ({ value: null, ...defaults, loading: false, saving: false, error: '' });
  let state = fresh(), epoch = 0;
  const valid = () => state.value?.models.includes(state.model) && analysisEfforts(state.model).includes(state.effort);

  function html() {
    const disabled = !state.value || state.loading || state.saving ? 'disabled' : '';
    const models = [...new Set([...(state.value?.models || []), state.model])];
    const levels = { none: '无', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高' };
    return `<section class="api-settings opt-admin"><h2>${agent ? 'Agent 创作' : '提示词优化'}</h2>
      <p>${agent ? '配置创作助手的对话、参考图分析、规划与质检模型。' : '配置已有生图提示词的优化模型，所有账户共享。'}使用「API 设置」中已保存的 OpenAI 密钥。</p>
      <form id="${id}-settings-form"><div class="form-field"><label for="${id}-analysis-model">${label}模型</label>
        <select id="${id}-analysis-model" name="model" class="select-control" data-${id}-config ${disabled}>
        ${models.map(model => `<option value="${esc(model)}" ${model === state.model ? 'selected' : ''}>${esc(model)}${state.value && !state.value.models.includes(model) ? ' · 当前密钥不可用' : ''}</option>`).join('')}</select></div>
      <div class="form-field"><label for="${id}-analysis-effort">${label}思考强度</label>
        <select id="${id}-analysis-effort" name="effort" class="select-control" data-${id}-config ${disabled}>
        ${analysisEfforts(state.model).map(level => `<option value="${level}" ${level === state.effort ? 'selected' : ''}>${levels[level]} · ${level}</option>`).join('')}</select>
        <p class="hint">与提示词工厂的反推思考强度、工作台的生图思考强度及生成质量分别设置。</p></div>
      <div class="opt-policy">${agent ? '所有账户共享此配置，创作页只展示当前选择。已提交的任务沿用原配置。<br>图片生成和修改使用项目中选择的生图模型，用户确认后才会执行。' : '用户可补充修改要求，预览并编辑优化结果，再主动应用到原提示词。<br>优化不会自动生图，也不改变参考图、模型或生成参数。'}</div>
      <p class="error-inline" role="alert">${esc(state.error)}</p><div class="dialog-actions"><button class="btn" type="button" data-action="${id}-admin-refresh" ${state.loading || state.saving ? 'disabled' : ''}>${icon('refresh')}刷新配置</button>
        <button class="btn primary" type="submit" ${disabled || !valid() ? 'disabled' : ''}>${state.saving ? '正在保存…' : state.loading ? '正在读取…' : '保存配置'}</button></div></form></section>`;
  }

  async function update(saving) {
    if (state.loading || state.saving || (saving && !valid())) return;
    const token = epoch;
    state.saving = saving;
    state.loading = !saving;
    state.error = '';
    rerender();
    try {
      const value = await request(endpoint, saving ? { method: 'PUT', body: JSON.stringify({
        model: state.model, effort: state.effort, revision: state.value.revision,
      }) } : undefined);
      if (token !== epoch) return;
      Object.assign(state, { value, model: value.model, effort: value.effort });
      if (!valid()) state.error = `当前${label}模型或强度不可用，请选择有效配置，不会自动切换模型。`;
      else if (saving) toast(`${label}配置已保存，对新任务立即生效。`);
    } catch (error) { if (token === epoch) state.error = error.message; }
    finally { if (token === epoch) { state.loading = state.saving = false; rerender(); } }
  }

  function input(el) {
    if (el.name === 'model') {
      state.model = el.value;
      const efforts = analysisEfforts(el.value);
      if (!efforts.includes(state.effort)) state.effort = efforts.includes(defaults.effort) ? defaults.effort : efforts[0];
    } else if (el.name === 'effort') state.effort = el.value;
    else return;
    state.error = '';
    rerender();
  }
  const refresh = () => update(false);
  return { html, refresh, submit: () => update(true), input,
    ensureLoaded() { if (!state.value && !state.loading && !state.error) return refresh(); },
    reset() { epoch++; state = fresh(); } };
}
