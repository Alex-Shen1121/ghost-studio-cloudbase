import { canvasNodes, createCanvas } from './agent-canvas.mjs';
import { agentBusy, currentVersion, defaultImageOptions, estimateShots, findVersion, imageRatio, MAX_AGENT_REFS, missingSummaries, needsReview, outputDefaults, recommendationLimit, REFERENCE_ROLES, shotStatus, versionNumber } from './agent-options.mjs';
import { mountParameters } from './agent-parameters.mjs';
import { MAX_IMAGE_COUNT } from './image-options.mjs';
import { downloadArchive, downloadName } from './bulk-actions.mjs';
import { referenceFilesError, finishReferenceUpload } from './media-options.mjs';
import { MAX_PROMPT_LENGTH } from './prompt-format.mjs';

const views = [['A', '对话画布', '画布', 'graph'], ['B', '套图总览', '套图', 'grid'], ['C', '单图精修', '精修', 'compare']];
const modelName = id => id?.replace(/^gpt-image-/, 'GPT Image ').replace(/^gpt-/, 'GPT-').replace(/-(luna|astra|sol|terra|sunburst|flare)/, (_, name) => ' ' + name[0].toUpperCase() + name.slice(1)) || '未配置';
const money = amount => !Number.isFinite(amount) ? '价格待核对' : (amount > 0 && amount < .001 ? '< $0.001' : '$' + amount.toFixed(amount < .1 ? 3 : 2));
const workUrl = id => '/api/assets/' + encodeURIComponent(id);
const formatTime = time => new Date(time).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const attr = i => `data-i="${i}"`;
const examplePrompts = [
  ['电商套图', '为这件产品做 4 张电商图，包含主视觉、材质特写、使用场景和宣传海报。整组保持主体和光线一致。'],
  ['活动海报', '设计一张竖版活动海报，留出醒目的标题区域和底部信息区。活动主题是'],
  ['场景延展', '保留参考图中的主体和配色，分别展示清晨、午后和傍晚的场景。'],
];

const paths={
  sparkle:'<path d="M11 3.4 13.2 10 20 12.3 13.2 14.5 11 21.3 8.7 14.5 2 12.3 8.7 10Z"/><path d="M19.5 2v5M17 4.5h5"/>',
  ai:'<path fill="currentColor" stroke="none" d="M10.2 2.7C11.8 9 13.5 10.9 20 12.4c-6.5 1.4-8.2 3.3-9.8 9.9C8.7 15.7 6.8 13.8.4 12.4 6.8 10.9 8.7 9 10.2 2.7ZM19.5.5c.7 3.1 1.6 4 4.5 4.7-2.9.8-3.8 1.7-4.5 4.5-.7-2.8-1.6-3.7-4.6-4.5C17.9 4.5 18.8 3.6 19.5.5Z"/>',
  image:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.7"/><path d="m4 18 4-4 3 3 5.5-6 4.5 4.5"/>',
  file:'<path d="M14 2.5H6A2 2 0 0 0 4 4.5V20a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2.5V8h6M8 12h8m-8 4h6"/>',
  down:'<path d="m6 9 6 6 6-6"/>',up:'<path d="m6 14 6-6 6 6"/>',left:'<path d="m15 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',
  plus:'<path d="M5 12h14M12 5v14"/>',minus:'<path d="M5 12h14"/>',close:'<path d="M5 5l14 14M19 5 5 19"/>',
  plan:'<path d="m3 6 1.4 1.5L7 4.7M11 6h10M3 12l1.4 1.5L7 10.7M11 12h10M3 18l1.4 1.5L7 16.7M11 18h10"/>',
  clock:'<path d="M3 5v5h5M3.6 9a9 9 0 1 1 1 8"/><path d="M12 7v5l3.6 2.2"/>',
  edit:'<path d="m15.2 5 3.8 3.8M3 21l4.6-.9L21 6.7a1.7 1.7 0 0 0 0-2.5L19.8 3a1.8 1.8 0 0 0-2.5 0L3.9 16.4Z"/>',
  send:'<path stroke-width="2.2" d="M12 20V4m-7 7 7-7 7 7"/>',
  at:'<circle cx="12" cy="12" r="4"/><path d="M16 8v6a3 3 0 1 0 6-2 10 10 0 1 0-5 8.65"/>',
  graph:'<rect x="2" y="9" width="6" height="6" rx="1.5"/><rect x="16" y="3" width="6" height="6" rx="1.5"/><rect x="16" y="15" width="6" height="6" rx="1.5"/><path d="M8 12h2a2 2 0 0 0 2-2V8a2 2 0 0 1 2-2h2M8 12h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2h2"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><rect x="14" y="14" width="7" height="7" rx="1.2"/>',
  fit:'<path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4m0 8v4a1 1 0 0 1-1 1h-4m-8 0H4a1 1 0 0 1-1-1v-4"/><rect x="7.5" y="7.5" width="9" height="9" rx="1.2"/>',
  expand:'<path d="M15 3h6v6M9 21H3v-6m0 6 7-7m11-11-7 7"/>',
  fullscreen:'<path d="M8 3H3v5M3 16v5h5m8 0h5v-5M21 8V3h-5"/>',
  check:'<path d="m5 12 4.5 4.5L19 7" stroke-width="2.1"/>',
  ok:'<circle cx="12" cy="12" r="9"/><path d="m8 12 2.6 2.7 5.4-5.4" stroke-width="2"/>',
  warn:'<circle cx="12" cy="12" r="9"/><path d="M12 7.5V13m0 3v.3" stroke-width="2.1"/>',
  scan:'<path d="M8 3H5a2 2 0 0 0-2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M21 8V5a2 2 0 0 0-2-2h-3M7.2 12l3.3 3.3 6.3-6.5"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>',
  reload:'<path d="M3 10a9 9 0 0 1 15-5l3 3m0-6v6h-6m6 6a9 9 0 0 1-15 5l-3-3m0 6v-6h6"/>',
  wand:'<path d="m3 18 12-12 3 3L6 21zM12 9l3 3m3-10v3m-1.5-1.5h3M6 4v5M3.5 6.5h5M19 14v5m-2.5-2.5h5"/>',
  versions:'<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
  compare:'<path d="M12 2v20M8 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3M16 5h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-3"/>',
  adjust:'<path d="M3 6h9m4 0h5M3 12h3m4 0h11M3 18h11m4 0h3"/><circle cx="14" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>',
  chat:'<path d="M21 14a4 4 0 0 1-4 4H9l-6 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4zM7 9h10M7 13h6"/>',
  copy:'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V3H5a2 2 0 0 0-2 2v10h3"/>',
  time:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  coin:'<circle cx="12" cy="12" r="9"/><path d="M15 8c-1.2-.8-5.8-1.2-5.8 1.7 0 3.1 5.7 1.5 5.7 4.7 0 2.4-4.2 2.7-6 .9M12 5.8V7m0 10v1.2"/>',
  pause:'<path stroke-width="3" d="M8 5v14m8-14v14"/>',
  upload:'<path d="M12 16V3M6 9l6-6 6 6M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4"/>',
  spinner:'<path d="M21 12a9 9 0 1 1-9-9" stroke-width="2.4"/>',
  more:'<circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/>'
}
function ic(name,s=17,extra=''){return `<svg aria-hidden="true" class="icon ${extra} ${name==='spinner'?'spin':''}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name]||''}</svg>`}

export function createAgentStudio({ request, toast, esc, taskCenter, openTasks, getConfig, normalMode, prepareImage, uiState: stateClient }) {
  const canvas = createCanvas({ onChange: () => scheduleUiStateSave() });
  const drafts = new Map();
  const selections = new Map();
  const refPreviews = new Map();
  const refUrl = id => refPreviews.get(id) || '/api/agent/refs/' + encodeURIComponent(id);
  function releasePreviews(keep = []) {
    for (const [id, url] of refPreviews) {
      if (keep.some(ref => ref.id === id)) continue;
      URL.revokeObjectURL(url);
      refPreviews.delete(id);
    }
  }
  let root, app, dialog, mobile, epoch = 0, config, project, projects = [];
  let layout = 'A', selected = 0, inspector = 'review', filter = 'all', mosaic = false, full = false, drawer = false;
  let mobilePane = 'talk', pin = false, saving = false, syncing = false, loaded = false, issue = '';
  let showRefs = false, pickedId, preparingRefs = false, stagedRefs = [];
  let draft = { text: '', index: null }, dialogRevision, compareId, compareMode = 'split';
  let candidateNotice = null, uiState = null, uiStateScope = 'local', uiStateRemote = false, uiStateMessage = '', uiStateSaveQueued = false;
  let uiStateRemoteSaving = false, uiStateRemotePending = null;
  const uiStateClient = stateClient;
  const $ = selector => root.querySelector(selector);
  const btn = (action, text, icon = '', cls = '', extra = '') =>
    `<button type="button" data-act="${action}" class="btn ${cls}" ${extra}>${icon ? ic(icon, 16) : ''}${text}</button>`;
  const ib = (action, label, icon, cls = '', size = 17, extra = '') =>
    `<button type="button" class="ib ${cls}" data-act="${action}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${ic(icon, size)}</button>`;
  const savingState = () => project?.activity?.state === 'saving';
  const busy = () => saving || preparingRefs || agentBusy(project) || unknownState() || savingState();
  const activeJob = job => ['blocked', 'queued', 'running'].includes(job?.state);
  const failedImageJob = shot => project?.run?.jobs?.findLast?.(job => job.kind === 'image' && job.index === at(shot) && job.state === 'failed') ||
    project?.run?.jobs?.slice().reverse().find(job => job.kind === 'image' && job.index === at(shot) && job.state === 'failed');
  const unknownState = () => project?.activity?.state && !['queued', 'running', 'done', 'failed', 'saving'].includes(project.activity.state);
  const stageName = job => ({ chat: '对话规划', image: '图片生成', edit: '单图精修', reroll: '同词抽卡', review: 'AI 质检', recommend: '候选推荐', summary: '连线摘要' })[job?.kind] || ({ message: '对话规划', generate: '图片生成', edit: '单图精修', reroll: '同词抽卡' })[project?.run?.action] || '任务';
  const feeHint = job => {
    const value = project?.fees?.[job?.kind];
    if (Number.isFinite(value) && value > 0) return `项目已记录 ${stageName(job)}费用 ${money(value)}`;
    if (project?.fees?.unpriced) return '项目有未标价用量，费用待核对';
    return '本项费用尚未确认，补做确认后会按新的请求计费';
  };
  const accountId = () => getConfig()?.user?.id || null;
  const stateKey = id => {
    const owner = accountId();
    return owner && id ? `ghost-studio-agent-ui-v1:${encodeURIComponent(owner)}:${encodeURIComponent(id)}` : null;
  };
  const safeParse = value => { try { return JSON.parse(value); } catch { return null; } };
  const safeId = value => typeof value === 'string' && value.length <= 400 && !/^data:image\//i.test(value) ? value : null;
  function cleanUiState(value) {
    if (!value || typeof value !== 'object') return null;
    const clean = { version: 1 };
    if (['A', 'B', 'C'].includes(value.layout)) clean.layout = value.layout;
    for (const key of ['selected', 'inspector', 'filter', 'mosaic', 'pickedId']) {
      if (key === 'selected' && Number.isInteger(value[key])) clean.selected = value[key];
      else if (key === 'inspector' && ['review', 'versions', 'talk'].includes(value[key])) clean.inspector = value[key];
      else if (key === 'filter' && ['all', 'todo', 'pass'].includes(value[key])) clean.filter = value[key];
      else if (key === 'mosaic' && typeof value[key] === 'boolean') clean.mosaic = value[key];
      else if (key === 'pickedId' && (safeId(value[key]) || value[key] == null)) clean.pickedId = safeId(value[key]);
    }
    const source = value.draft;
    if (source && typeof source === 'object') {
      clean.draft = {
        text: typeof source.text === 'string' ? source.text.slice(0, 8000) : '',
        index: Number.isInteger(source.index) ? source.index : null,
        source: safeId(source.source),
        reference: safeId(source.reference),
      };
    }
    if (Array.isArray(value.selections)) clean.selections = value.selections.map(item => ({
      batchId: safeId(item?.batchId) || '',
      ids: Array.isArray(item?.ids) ? item.ids.map(safeId).filter(Boolean).slice(0, MAX_IMAGE_COUNT) : [],
      current: safeId(item?.current),
      summarize: item?.summarize !== false,
    })).filter(item => item.batchId);
    if (value.canvas && typeof value.canvas === 'object') {
      const offsets = Array.isArray(value.canvas.offsets) ? value.canvas.offsets.map(([key, offset]) =>
        [key, { x: offset?.x, y: offset?.y }]).filter(([key, offset]) =>
        safeId(key) && Number.isFinite(offset.x) && Number.isFinite(offset.y)) : [];
      clean.canvas = {
        pan: { x: value.canvas.pan?.x, y: value.canvas.pan?.y },
        zoom: value.canvas.zoom, fitted: value.canvas.fitted, offsets,
      };
    }
    return clean;
  }
  function readLocalUiState(id) {
    const key = stateKey(id);
    if (!key) return null;
    try { return cleanUiState(safeParse(root.ownerDocument.defaultView.localStorage.getItem(key))); }
    catch { uiStateScope = 'memory'; uiStateMessage = '本地状态保存不可用，刷新前请自行复制草稿。'; return null; }
  }
  function writeLocalUiState(id, value) {
    const key = stateKey(id);
    if (!key) return;
    try { root.ownerDocument.defaultView.localStorage.setItem(key, JSON.stringify(value)); }
    catch { uiStateScope = 'memory'; uiStateMessage = '草稿和布局仅保存在当前页面，无法跨设备同步。'; }
  }
  const remoteLoad = async id => {
    const unwrap = result => result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'state') &&
      Object.prototype.hasOwnProperty.call(result, 'revision') ? result.state : result;
    if (typeof uiStateClient?.load === 'function') return unwrap(await uiStateClient.load({ accountId: accountId(), projectId: id }));
    if (typeof uiStateClient?.get === 'function') return unwrap(await uiStateClient.get({ accountId: accountId(), projectId: id }));
    return null;
  };
  const remoteSave = async (id, value) => {
    if (typeof uiStateClient?.save === 'function') return uiStateClient.save({ accountId: accountId(), projectId: id, state: value });
    if (typeof uiStateClient?.set === 'function') return uiStateClient.set({ accountId: accountId(), projectId: id, state: value });
    return null;
  };
  function captureUiState() {
    const selectionsState = [...selections].map(([batchId, value]) => ({ batchId, ids: [...value.ids], current: value.current || null, summarize: value.summarize !== false }));
    return cleanUiState({ version: 1, layout, selected, inspector, filter, mosaic, pickedId: pickedId || null,
      draft: { text: draft.text || '', index: draft.index, source: draft.source || null, reference: draft.reference || null },
      selections: selectionsState, canvas: canvas.snapshot() });
  }
  async function restoreUiState(id, serverProject = null) {
    uiState = null;
    uiStateScope = 'local';
    uiStateRemote = false;
    uiStateMessage = '';
    if (!id || !accountId()) return;
    try {
      const remote = cleanUiState(await remoteLoad(id));
      if (remote) { uiState = remote; uiStateScope = 'account-project'; }
    } catch {
      uiStateMessage = '云端界面状态暂不可用，已使用本浏览器保存的状态。';
    }
    if (!uiState) {
      const fromProject = cleanUiState(serverProject?.uiState || serverProject?.ui?.state || serverProject?.ui);
      if (fromProject) { uiState = fromProject; uiStateScope = 'account-project'; uiStateRemote = Boolean(serverProject?.ui || serverProject?.uiState); }
    }
    if (!uiState) uiState = readLocalUiState(id);
    if (!uiState && !uiStateClient) uiStateMessage ||= '草稿、选图和布局仅保存在本浏览器，无法跨设备同步。';
  }
  function applyUiState() {
    const saved = uiState;
    if (!saved) {
      draft = drafts.get(project.id) || { text: '', index: null };
      drafts.set(project.id, draft);
      return;
    }
    if (saved.layout) layout = saved.layout;
    if (saved.inspector) inspector = saved.inspector;
    if (saved.filter) filter = saved.filter;
    if (typeof saved.mosaic === 'boolean') mosaic = saved.mosaic;
    draft = { text: '', index: null, ...(saved.draft || {}) };
    drafts.set(project.id, draft);
    selected = Number.isInteger(saved.selected) ? saved.selected : 0;
    pickedId = saved.pickedId || draft.source;
    selections.clear();
    for (const item of saved.selections || []) selections.set(item.batchId, { ids: new Set(item.ids), current: item.current, summarize: item.summarize !== false });
    if (saved.canvas) canvas.restore(saved.canvas);
  }
  function saveUiState() {
    if (!loaded || !project?.id || !accountId() || !root) return;
    const value = captureUiState();
    if (!value) return;
    uiState = value;
    if (uiStateScope !== 'account-project') return writeLocalUiState(project.id, value);
    if (uiStateClient) {
      remoteSave(project.id, value).catch(() => { uiStateMessage = '云端界面状态保存失败，已保留本浏览器副本。'; writeLocalUiState(project.id, value); });
      return;
    }
    if (!uiStateRemote) return writeLocalUiState(project.id, value);
    uiStateRemotePending = value;
    if (uiStateRemoteSaving) return;
    const saveRemote = async () => {
      const next = uiStateRemotePending;
      uiStateRemotePending = null;
      if (!next || !project?.id || !project.revision) return;
      uiStateRemoteSaving = true;
      const projectId = project.id;
      try {
        const saved = await request('agent/' + projectId, { method: 'POST', body: JSON.stringify({ action: 'state', revision: project.revision, value: next }) });
        if (project?.id === projectId) {
          if (saved?.project) {
            project = saved.project;
            if (dialog?.open) dialogRevision = project.revision;
          }
          if (saved?.state) uiState = cleanUiState(saved.state) || next;
        }
      } catch {
        uiStateRemote = false;
        uiStateMessage = '云端界面状态保存失败，已保留本浏览器副本。';
        writeLocalUiState(projectId, next);
        if (root) paint();
      } finally {
        uiStateRemoteSaving = false;
        if (uiStateRemotePending) saveRemote();
      }
    };
    saveRemote();
  }
  function scheduleUiStateSave() {
    if (uiStateSaveQueued) return;
    uiStateSaveQueued = true;
    queueMicrotask(() => { uiStateSaveQueued = false; saveUiState(); });
  }
  const editPanel = () => dialog?.open && dialog.dataset.kind === 'edit' ? $('#editRefs') : null;
  const model = () => getConfig().models.find(row => row.id === project.settings.imageModel);
  const quality = code => getConfig().qualityNames?.[code] || code;
  const total = () => project.fees.chat + project.fees.image + project.fees.review + (project.fees.recommend || 0) + (project.fees.summary || 0);
  const estimate = shots => {
    const jobs = agentBusy(project) ? project.run.jobs.filter(job => job.kind === 'image') : [];
    const costs = shots.map(shot => {
      const job = jobs.find(row => row.index === at(shot));
      if (jobs.length && !job) return 0;
      const output = job?.output || outputDefaults(shot, project.settings);
      const selectedModel = getConfig().models.find(row => row.id === output.model);
      const price = estimateShots([output], selectedModel, output.quality);
      return price == null ? null : price * (job?.count || shot.plannedCount || 1);
    });
    return money(costs.every(Number.isFinite) ? costs.reduce((sum, cost) => sum + cost, 0) : null);
  };
  const sizeLabel = (shot, version) => imageRatio(shot, version) + (version?.size ? ' · ' + version.size.replace('x', ' × ') : '');
  const completed = () => project.shots.filter(shot => shot.current);
  const missing = () => project.shots.filter(shot => !shot.current && !shot.candidates);
  const awaiting = () => project.shots.findIndex(shot => shot.candidates);
  const choose = i => btn('candidates', '挑选候选图（' + project.shots[i].candidates.items.length + '）', 'grid', 'primary small', attr(i));
  const disabled = () => busy() ? 'disabled' : '';
  const picked = shot => (layout === 'A' && shot === project.shots[selected] && findVersion(shot, pickedId)) || currentVersion(shot);
  const versionTag = (shot, id = shot.current) => id ? `<span class="version">V${versionNumber(shot, id)}</span>` : '';
  const at = shot => project.shots.indexOf(shot);
  const progressText = () => {
    const run = project.run;
    if (unknownState()) return '任务状态未知，未自动重试，请刷新项目核对阶段和费用';
    if (agentBusy(project)) {
      if (run.stopped) return '已停止后续任务，等待在途结果';
      if (run.action === 'message') return '正在整理创作方案…';
      const jobs = run.jobs.filter(job => ['queued', 'running'].includes(job.state));
      if (jobs.some(job => job.kind === 'image')) {
        const images = run.jobs.filter(job => job.kind === 'image');
        const count = images.reduce((total, job) => total + (job.count || 1), 0);
        if (images.length > 1) return `正在生成 · 本批共 ${count} 张`;
        if (run.action === 'reroll') return `正在用原提示词生成 ${count} 张候选图…`;
        if (count > 1) return `正在生成 ${count} 张候选图…`;
        return run.action === 'edit' ? '正在生成新版本…' : '正在生成 1 张图片…';
      }
      if (jobs.some(job => job.kind === 'recommend')) return 'AI 正在比较候选图…';
      if (jobs.some(job => job.kind === 'summary')) return 'AI 正在总结画面变化…';
      return '正在质检…';
    }
    const partial = project.shots.find(shot => shot.candidates && shot.candidates.items.length < shot.candidates.requested)?.candidates;
    if (partial) return `已保存 ${partial.items.length} / ${partial.requested} 张候选图`;
    if (awaiting() >= 0) return project.shots.filter(shot => shot.candidates).length + ' 组候选待选择';
    if (run?.stopped) return '已停止后续任务，已完成结果保留，未自动重试';
    if (project.activity?.state === 'failed') {
      const failed = run?.jobs?.find(job => job.state === 'failed');
      return `${stageName(failed)}失败 · ${feeHint(failed)} · 未自动重试`;
    }
    if (project.activity?.state === 'saving') return '正在保存结果，暂不重复提交';
    if (!project.shots.length) return project.messages.length ? '继续补充创作需求' : '说说想做的图片和用途';
    if (!completed().length) return '创作计划待确认';
    if (missing().length) return `已完成 ${completed().length} / ${project.shots.length}`;
    const versions = project.shots.reduce((sum, item) => sum + item.versions.length, 0);
    return `已完成 ${completed().length} 张` + (versions > project.shots.length ? ` · ${versions} 个版本` : '');
  };
  function candidateBanner() {
    if (!candidateNotice) return '';
    const shot = project.shots[candidateNotice.index];
    if (!shot?.candidates || shot.candidates.id !== candidateNotice.batchId) return '';
    return `<div class="notice candidate-notice" role="status">${ic('grid', 16)}<span><strong>${esc(shot.name)}</strong> 的 ${shot.candidates.items.length} 张候选图已到达，暂不打断当前操作。${btn('openCandidates', '打开选图', 'grid', 'primary small', attr(candidateNotice.index))}</span>${ib('dismissCandidate', '稍后处理', 'close')}</div>`;
  }
  function canAutoOpenCandidates(index, wasDragging = canvas.isDragging?.()) {
    if (!project?.shots[index]?.candidates || dialog?.open || draft.text.trim() || preparingRefs || saving || wasDragging) return false;
    if (layout !== 'A' || selected !== index) return false;
    const active = root?.activeElement;
    if (active && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) return false;
    return !project.run?.jobs?.some(job => job.kind === 'image' && job.index === index && activeJob(job));
  }

  function resetView() {
    showRefs = false;
    layout = 'A'; selected = 0; pickedId = null;
    filter = 'all'; inspector = 'review'; mosaic = full = drawer = pin = false;
    mobilePane = project.shots.length ? 'canvas' : 'talk';
    canvas.detach();
    canvas.fit();
    applyUiState();
    selected = project.shots[selected] ? selected : 0;
    if (draft.index != null && project.shots[draft.index]) selected = draft.index;
    pickedId = draft.source || pickedId;
  }
  function remember() {
    const { location, history } = root.ownerDocument.defaultView;
    const fragment = project.id ? '#agent?project=' + project.id : '#agent';
    if (location.hash !== fragment) history.replaceState(null, '', fragment);
  }
  function freshProject() {
    project = { id: null, title: '未命名项目', refs: [], shots: [], messages: [], fees: { image: 0, chat: 0, review: 0, unpriced: 0 },
      settings: defaultImageOptions(getConfig().models, getConfig().defaultModel) };
  }
  async function refreshProjects() {
    const token = epoch;
    const data = await request('agent');
    if (token !== epoch) return;
    config = data.config;
    projects = data.projects;
  }
  async function openProject(id) {
    const token = epoch;
    const next = id ? await request('agent/' + id) : null;
    if (token !== epoch) return;
    if (next) project = next;
    else { layout = 'A'; freshProject(); }
    await restoreUiState(project.id, project);
    if (token !== epoch) return;
    loaded = true;
    issue = '';
    resetView();
    remember();
    paint();
    if (agentBusy(project)) taskCenter.refresh();
  }
  async function init() {
    const token = epoch;
    const selectedId = new URLSearchParams(root.ownerDocument.location.hash.split('?')[1]).get('project');
    try {
      await refreshProjects();
      if (token !== epoch) return;
      const id = selectedId || (project ? project.id : projects[0]?.id);
      if (id && projects.some(row => row.id === id)) await openProject(id);
      else await openProject(null);
    } catch (error) {
      if (token === epoch) app.innerHTML = `<div class="load-info" role="alert">${esc(error.message)}<div class="actions">${btn('standard', '普通创作')}${btn('reload', '重试', 'reload', 'primary')}</div></div>`;
    }
  }

  function observe(tasks) {
    if (!loaded || !root || !project?.id || saving || syncing) return;
    const task = tasks.find(row => row.kind === 'agent' && row.projectId === project.id);
    if (!task || task.local || task.revision === project.revision) return;
    const token = epoch, old = project;
    const wasDragging = canvas.isDragging?.();
    syncing = true;
    request('agent/' + old.id).then(next => {
      if (token !== epoch || project !== old || saving) return;
      project = next;
      issue = '';
      selected = Math.min(selected, Math.max(0, next.shots.length - 1));
      if (next.planVersion !== old.planVersion && !completed().length) {
        canvas.fit();
        mobilePane = 'canvas';
        drawer = false;
      }
      const candidate = next.shots.findIndex((shot, i) => shot.pending && shot.pending !== old.shots[i]?.pending);
      if (candidate >= 0) {
        selected = candidate;
        pickedId = next.shots[candidate].pending;
        inspector = 'versions';
        if (layout === 'A' && !draft.text && !draft.reference && draft.index == null) {
          draft.index = candidate;
          draft.source = pickedId;
        }
        canvas.fit();
      }
      if (next.proposal && !old.proposal) {
        selected = next.proposal.index;
        pickedId = next.proposal.source;
      }
      const arrived = next.shots.findIndex((shot, i) => shot.candidates && shot.candidates.id !== old.shots[i]?.candidates?.id);
      if (arrived >= 0) candidateNotice = { index: arrived, batchId: next.shots[arrived].candidates.id };
      paint();
      if (dialog.open && dialog.dataset.kind === 'candidates') {
        const i = Number(dialog.dataset.index);
        if (next.shots[i]?.candidates) showCandidates(i);
        else dialog.close();
      } else if (arrived >= 0 && canAutoOpenCandidates(arrived, wasDragging)) {
        candidateNotice = null;
        showCandidates(arrived);
        paint();
      } else if (!agentBusy(project) && candidate >= 0 && layout !== 'A') {
        compare(candidate, next.shots[candidate].pending);
      }
    }).catch(error => { if (token === epoch) { issue = error.message; paint(); } })
      .finally(() => { if (token === epoch) syncing = false; });
  }

  async function attachReference({ image, requestId, position }) {
    const token = epoch, path = 'agent/' + project.id;
    const post = fields => request(path, {
      method: 'POST', signal: AbortSignal.timeout(180_000),
      body: JSON.stringify({ action: 'attach', revision: project.revision, requestId, ...fields }),
    });
    const start = Date.now(), panel = editPanel();
    let phase = '正在准备参考图', file;
    function confirmed(saved) {
      if (!saved?.refs) throw new Error('未收到完整的上传结果。');
      // 核对通过后复用直传时的文件，避免从 OSS 再下载一遍。
      const ref = saved.refs.find(item => item.requestId === requestId);
      if (file && ref && token === epoch && !refPreviews.has(ref.id)) {
        refPreviews.set(ref.id, URL.createObjectURL(file));
      }
      return saved;
    }
    const report = () => {
      if (token !== epoch || panel !== editPanel()) return;
      const seconds = Math.floor((Date.now() - start) / 1000);
      referenceNotice(`${phase} ${position}${seconds ? ' · 已用 ' + seconds + ' 秒' : ''}…`);
    };
    const timer = setInterval(report, 1000);
    try {
      report();
      let saved = await post({ image, preferDirect: true });
      if (saved?.upload && token === epoch) {
        phase = '正在直传参考图';
        report();
        file = await (await fetch(image)).blob();
        saved = await finishReferenceUpload(saved, {
          file, image, post, isCurrent: () => token === epoch,
          report: value => { phase = value; report(); },
        });
        if (token !== epoch) return;
      }
      return confirmed(saved);
    } catch (error) {
      if (token !== epoch || (error.status && error.status < 500 && ![408, 409].includes(error.status))) throw error;
      // 慢网时服务端可能仍在保存。只查本张图的请求编号，不重发图片或生图请求。
      phase = '正在核对参考图是否已保存';
      report();
      const waits = !error.status || [408, 504].includes(error.status) ? [0, 1000, 3000] : [0];
      for (const wait of waits) {
        if (wait) await new Promise(resolve => setTimeout(resolve, wait));
        if (token !== epoch) break;
        const latest = await request(path, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
        if (!latest || token !== epoch) break;
        if (latest.refs.some(ref => ref.requestId === requestId)) return confirmed(latest);
        if (latest.revision !== project.revision) {
          project = latest;
          break;
        }
      }
      throw error;
    } finally {
      clearInterval(timer);
    }
  }

  async function command(action, args = {}) {
    if (unknownState()) { toast('任务状态未知，未自动重试，请先刷新项目核对阶段和费用。'); return false; }
    if (saving || !loaded || ((agentBusy(project) || savingState()) && action !== 'stop')) return false;
    const token = epoch;
    if (dialog.open && dialogRevision !== project.revision) {
      dialog.close();
      toast('项目已更新，请核对后重新操作。');
      return false;
    }
    const post = (path, body) => request(path, { method: 'POST', body: JSON.stringify({ ...body, requestId: crypto.randomUUID() }) });
    const panel = editPanel();
    const controls = dialog.querySelectorAll('button:enabled:not([data-act="close"])');
    saving = true;
    issue = '';
    app.setAttribute('aria-busy', 'true');
    controls.forEach(button => button.disabled = true);
    if (panel) dialog.querySelector('.modal-core').inert = true;
    try {
      if (!project.id) {
        const result = await post('agent', project.settings);
        if (token !== epoch) return false;
        project = result;
        drafts.delete(null);
        drafts.set(project.id, draft);
        uiStateScope = 'local';
        uiStateRemote = false;
        uiState = null;
        remember();
      }
      // 精修确认前只在本地预览。按顺序上传，重试时沿用未完成图片的请求标识。
      if (action === 'edit' && stagedRefs.length) {
        const total = stagedRefs.length;
        while (stagedRefs.length) {
          const saved = await attachReference({ ...stagedRefs[0], position: `${total - stagedRefs.length + 1} / ${total}` });
          if (token !== epoch) return false;
          project = saved;
          if (editPanel() !== panel) return false;
          dialogRevision = project.revision;
          stagedRefs.shift();
        }
        referenceNotice('');
      }
      const result = action === 'attach' ? await attachReference(args) :
        await post('agent/' + project.id, { action, revision: project.revision, ...args });
      if (token !== epoch) { taskCenter.refresh(); return false; }
      const newActivity = result.activity && result.activity.id !== project.activity?.id;
      project = result;
      if (action === 'detach' && args.ref === draft.reference) draft.reference = null;
      if (action === 'message') {
        if (draft.text.trim() === args.text.trim()) {
          draft.text = '';
          if (!draft.source) draft.index = draft.reference = null;
        }
        showRefs = false;
        if (layout === 'B') drawer = true;
      }
      if (action === 'version' || action === 'edit' || action === 'reroll') {
        pickedId = action === 'version' ? args.workId : args.source;
        if (!draft.text && draft.index === args.index) draft.index = draft.source = null;
      }
      if (action === 'keep') {
        selections.delete(args.batchId);
        selected = args.index;
        pickedId = project.shots[selected].current;
        if (!draft.text && draft.index === args.index) draft.index = draft.source = null;
        canvas.fit();
      }
      if (['generate', 'edit', 'reroll'].includes(action)) { mobilePane = 'canvas'; drawer = false; }
      if (panel && action === 'detach') {
        dialogRevision = project.revision;
        referenceNotice('');
      } else if (dialog.open) dialog.close();
      if (newActivity || action === 'stop') {
        taskCenter.add({ ...project.activity, workIds: [], count: 0, revision: project.revision });
      }
      return true;
    } catch (error) {
      if (token !== epoch) return false;
      const uploading = action === 'attach' || (action === 'edit' && stagedRefs.length > 0);
      issue = `${stageName({ kind: action })}阶段失败：${error.message}`;
      if (uploading) issue = (error.status ? '参考图上传失败。' : '暂未确认参考图是否已保存。') + issue;
      if (!uploading && ['generate', 'edit', 'reroll', 'review', 'recommend', 'summary'].includes(action)) issue += ' 未自动重试，请先核对作品和项目用量。';
      if (!uploading && project.id && (error.status === 409 || !error.status)) {
        const latest = await request('agent/' + project.id).catch(() => null);
        if (token !== epoch) return false;
        if (latest) project = latest;
        if (dialog.open && project.revision !== dialogRevision) dialog.close();
        if (!error.status) issue += ' 已尝试同步进度，未自动重发。';
      }
      if (dialog.open) {
        if (panel && uploading) referenceNotice(issue, true);
        else dialog.querySelector('.form-error').textContent = issue;
      }
      return false;
    } finally {
      if (token === epoch) {
        saving = false;
        controls.forEach(button => button.disabled = false);
        if (panel && panel === editPanel()) {
          dialog.querySelector('.modal-core').inert = false;
          renderEditRefs();
        }
        app.removeAttribute('aria-busy');
        paint();
        if (agentBusy(project) || action === 'stop') taskCenter.refresh();
      }
    }
  }

  function switches(compact) {
    return `<nav class="view-switch" aria-label="Agent 视图">${views.map(([key, title, short, icon]) => {
      const chosen = key === layout && (!compact || mobilePane === 'canvas');
      return `<button data-act="layout" data-v="${key}" title="${key} · ${title}" aria-label="${title}" aria-pressed="${chosen}" class="switch ${chosen ? 'current' : ''}">${ic(icon, 15)}<span>${compact ? short : title}</span></button>`;
    }).join('')}</nav>`;
  }
  function header() {
    return `<div class="context">
      <div class="modes" aria-label="创作模式"><button data-act="standard" aria-pressed="false">普通创作</button><button class="current" aria-pressed="true" data-act="home">${ic('ai',15)}Agent 创作</button></div>
      <span class="vline"></span><button class="ptitle" data-act="rename" title="重命名项目"><span>${esc(project.title)}</span>${ic('edit',14)}</button>
      <div class="grow"></div>${mobile.matches ? '' : switches(false)}
      ${btn('history', '<span>历史项目</span>', 'clock', 'quiet history', 'aria-label="历史项目"')}
      ${btn('new', '<span>新建项目</span>', 'plus', 'new', 'aria-label="新建项目"')}
    </div>${mobile.matches ? `<div class="mobile-tabs"><button data-act="talk" data-v="talk" class="${mobilePane === 'talk' ? 'current' : ''}">${ic('chat',15)}对话</button>${switches(true)}<button data-act="rename" class="mobileHistory">${esc(project.title)} ${ic('edit',12)}</button></div>` : ''}`;
  }
  function flag(shot, detailed = false) {
    const job = agentBusy(project) && project.run.jobs.find(item => item.index === at(shot) && item.kind !== 'chat' && ['queued', 'running'].includes(item.state));
    const label = job ? job.state === 'queued' ? '排队中' : job.kind === 'review' ? '质检中' : '生成中' : shotStatus(shot);
    const [icon, color] = ({ 已通过: ['ok', 'green'], 待选图: ['grid', 'rose'], 待选择: ['compare', 'rose'], 待处理: ['warn', 'amber'], 未完成: ['warn', 'bad'],
      待质检: ['check', 'muted'], 待生成: ['time', 'muted'] })[label] || ['spinner', 'rose'];
    return `<span class="flag ${color}" title="${label}" aria-label="${label}">${ic(icon, 15)}${detailed || color === 'amber' ? label : ''}</span>`;
  }
  function picture(shot, version = currentVersion(shot)) {
    if (!version && shot.candidates) version = shot.candidates.items[0];
    if (!version) {
      const job = project.run?.jobs.find(item => item.kind === 'image' && item.index === at(shot));
      const running = ['queued', 'running', 'blocked'].includes(job?.state);
      return `<span class="placeholder ${running ? 'active' : shot.error ? 'failed' : ''}">${ic(running ? 'spinner' : shot.error ? 'warn' : 'image', 22)}
        <span>${running ? ({ blocked: '等待主图', queued: '排队中', running: '生成中' })[job.state] + (job.count > 1 ? ` · ${job.count} 张候选图` : '') : shot.error ? '未完成' : '待生成'}</span></span>`;
    }
    return `<span class="photo" style="--ar:${imageRatio(shot, version).replace(':', '/')}"><img draggable="false" src="${workUrl(version.id)}" alt="${esc(shot.name)}"></span>`;
  }
  function marker(shot) {
    const region = currentVersion(shot)?.review?.region;
    if (!pin || !region) return '';
    return `<span class="targetBox" style="left:${region.x}%;top:${region.y}%;width:${region.width}%;height:${region.height}%"><span>1</span></span>`;
  }
  function refs(list, mode = 'history') {
    const editing = mode === 'edit', editable = mode !== 'history';
    const tiles = list.map((ref, i) => {
      const pending = !ref.id;
      const label = pending ? '待添加' : editable ? esc(ref.role) : '图 ' + (i + 1);
      const preview = `<img alt="参考图 ${i + 1}" ${pending ? '' : `src="${refUrl(ref.id)}"`}><span>${label}</span>`;
      const thumb = editing ? `<span class="reference">${preview}</span>` :
        `<button class="reference" data-act="reference" data-v="${ref.id}" title="图 ${i + 1} · ${esc(ref.role)}参考">${preview}</button>`;
      if (!editable) return thumb;
      const remove = ib(pending ? 'unstage' : 'removeRef', '移除参考图 ' + (i + 1), 'close', 'remove-ref', 12,
        `data-v="${ref.id ?? i - project.refs.length}" ${disabled()}`);
      return `<div class="ref-item">${thumb}${remove}</div>`;
    });
    if (mode === 'chat' && list.length < MAX_AGENT_REFS) tiles.push(ib('upload', '添加参考图', 'plus', 'addref', 18, disabled()));
    return `<div class="refs ${editable ? 'editable' : ''}">${tiles.join('')}</div>`;
  }

  function renderEditRefs() {
    const panel = editPanel(), list = [...project.refs, ...stagedRefs];
    panel.innerHTML = `<div class="row between"><span>项目参考图 <small>${list.length} / ${MAX_AGENT_REFS}</small></span>
      ${btn('editUpload', '添加图片', 'plus', 'link', list.length >= MAX_AGENT_REFS ? 'disabled' : disabled())}</div>
      ${list.length ? refs(list, 'edit') : ''}
      <p class="tiny">可粘贴或拖入图片，确认生成时将新图加入项目。</p>`;
    panel.querySelectorAll('img:not([src])').forEach((img, i) => img.src = stagedRefs[i].image);
  }

  function referenceNotice(text, error = false) {
    const notice = editPanel() ? $('#editRefNotice') : $('.composer .ref-notice');
    if (notice) {
      notice.textContent = text;
      notice.classList.toggle('bad', error);
      if (error) notice.scrollIntoView({ block: 'nearest' });
    }
    if (error && !notice?.getClientRects().length) toast(text);
  }
  function composer(dense = false) {
    const shot = project.shots[draft.index];
    const source = draft.source ? findVersion(shot, draft.source) : currentVersion(shot);
    const ref = project.refs.find(item => item.id === draft.reference);
    const waiting = draft.uploads?.length;
    return `<div class="compose ${dense ? 'dense' : ''}"><div class="composer">
      ${shot ? `<div class="quote"><span>${source ? picture(shot, source) : ''}<span class="ellipsis">@${esc(shot.name)}</span>${source ? 'V' + versionNumber(shot, source.id) : ''}</span>${ib('unquote', '移除引用', 'close', '', 13)}</div>` : ''}
      ${ref ? `<div class="quote"><span><img src="${refUrl(ref.id)}" width="22" height="22" alt="">@参考图 ${project.refs.indexOf(ref) + 1} · ${esc(ref.role)}</span>${ib('unquote', '移除引用', 'close', '', 13)}</div>` : ''}
      ${project.refs.length && (!project.messages.length || showRefs) ? refs(project.refs, 'chat') : ''}
      ${waiting ? `<div class="ref-retry" role="status"><span>${waiting} 张参考图待上传</span>
        ${btn('retryUpload','继续上传','reload','link',disabled())}${btn('cancelUpload','取消剩余','','quiet small')}</div>` : ''}
      <div class="ref-notice" role="status"></div>
      <textarea id="words" maxlength="8000" rows="${dense ? 1 : project.shots.length ? 2 : 3}" aria-label="创作需求" placeholder="${shot ? '描述修改要求，也可粘贴或拖入参考图…' : project.shots.length ? '继续描述，粘贴参考图或输入 @ 引用图片…' : '描述你的创意，或粘贴、拖入参考图…'}">${esc(draft.text)}</textarea>
      <div class="input-actions">${project.messages.length && project.refs.length ? ib('toggleRefs', '管理参考图', showRefs ? 'minus' : 'plus', '', 19, disabled()) : ib('upload', '上传参考图', 'plus', '', 19, disabled())}${ib('mention', '引用图片', 'at')}
        <button class="model" data-act="settings" aria-label="生成设置" title="生图模型 · ${esc(project.settings.imageModel)}">${ic('image', 14)}<span>生图</span>${esc(modelName(project.settings.imageModel).replace('GPT Image', 'Image'))}${ic('down', 13)}</button>
        <span class="grow"></span><button data-act="send" class="send" title="发送（Enter）" aria-label="发送" ${waiting ? 'disabled' : disabled()}>${ic('send', 18)}</button>
      </div></div></div>`;
  }

  function actions(compact = false) {
    const count = missing().length, ready = completed().length;
    const pending = project.shots.findIndex(item => item.pending);
    const problem = project.shots.findIndex(item => shotStatus(item) === '待处理');
    const unchecked = project.shots.filter(needsReview);
    if (unknownState()) return `<div class="quality" role="alert"><div class="qtitle">${ic('warn')}<strong>任务状态未知</strong></div>
      <p>暂时无法确认当前阶段和费用，未自动重试。刷新项目后再决定是否补做。</p><div class="actions">${btn('sync', '刷新项目', 'reload', 'primary')}</div></div>`;
    if (project.activity?.state === 'saving') return `<div class="activity" role="status">${ic('spinner')}正在保存结果，暂不重复提交${btn('sync', '刷新项目', 'reload', 'link')}</div>`;
    if (agentBusy(project)) {
      return `<div class="activity">${ic('spinner')}${progressText()}${!project.run.stopped && project.run.jobs.some(job => ['queued', 'blocked'].includes(job.state)) ? btn('stop', '停止后续', '', 'link') : btn('tasks', '任务中心', '', 'link')}</div>`;
    }
    if (awaiting() >= 0) return choose(awaiting());
    if (project.proposal) {
      const { index, instruction, source } = project.proposal;
      return `<div class="quality"><h3>修改${esc(project.shots[index].name)} ${versionTag(project.shots[index], source)}</h3><p>${esc(instruction)}</p>${btn('proposal', '确认修改方案', 'edit', 'primary', attr(index))}</div>`;
    }
    if (pending >= 0) return btn('compare', '对比新版本', 'compare', 'primary', attr(pending));
    if (count) return `<div class="next-step">
      ${!ready && count > 1 ? btn('generate', '先生成主图', '', '', 'data-v="main"') : ''}
      ${btn('generate', (ready ? '生成其余 ' : '确认生成 ') + count + ' 张', 'ai', 'primary', 'data-v="all"')}</div>`;
    if (problem >= 0) {
      const shot = project.shots[problem], faults = project.shots.filter(item => shotStatus(item) === '待处理').length;
      return `<div class="quality"><div class="qtitle">${ic('scan')}<strong>AI 质检</strong><span class="grow"></span><em>${faults} 张待处理</em></div>
        <p>第 ${problem + 1} 张 · ${esc(currentVersion(shot).review.summary)}</p>
        <div class="actions">${btn('fix', '按建议修复', 'wand', 'primary', attr(problem))}${btn('review', '查看详情', '', '', attr(problem))}</div></div>`;
    }
    if (unchecked.length) return btn('checkAll', `质检 ${unchecked.length} 张图片`, 'scan', '', disabled());
    if (ready) return `<div class="next-step">${compact ? '' : '全部图片已确认'}${btn('zip', '下载套图', 'download')}</div>`;
    return '';
  }

  function conversation() {
    const messages = project.messages.map(message => {
      const version = message.source && versionNumber(project.shots[message.index], message.source);
      if (message.role === 'user') return `<div class="userbubble">${message.refs?.length ? refs(message.refs) : ''}${message.reference && message.refs?.some(ref => ref.id === message.reference) ? `<strong>@参考图 ${message.refs.findIndex(ref => ref.id === message.reference) + 1} </strong>` : ''}${message.index != null ? `<strong>@图 ${message.index + 1}${version ? ' V' + version : ''} </strong>` : ''}${esc(message.text)}</div>`;
      return `<div class="reply" title="${esc(message.model)} · ${esc(message.effort)}">${esc(message.text)}</div>`;
    }).join('');
    if (!messages) return `<div class="welcome"><div class="start-mark">${ic('ai', 26)}</div><h2>今天想创作什么？</h2>
      <p>说说画面、用途和张数。我会先拟一份创作计划，等你确认后再生成。</p>
      <div class="suggest">${examplePrompts.map(([label], i) => btn('example', label, 'sparkle', '', attr(i))).join('')}</div>
      <p class="tiny">每个项目可规划 1–4 张图片。对话和质检按模型用量计费。</p></div>`;
    const failedJob = project.run?.jobs?.find(job => job.state === 'failed');
    const feedback = project.activity?.state === 'failed' ? `<div class="failed-step" role="alert"><strong>${esc(stageName(failedJob))}阶段失败</strong> · ${esc(failedJob?.error || project.activity.message || '暂未完成')}<br><span>${esc(feeHint(failedJob))}，未自动重试。请核对作品和项目用量后，在确认框中手动补做。</span>
      ${project.run?.action === 'message' ? btn('retryText', '重新编辑需求', '', 'link') : ''}</div>` : project.run?.stopped ? `<div class="failed-step" role="status"><strong>后续任务已停止</strong> · 已完成结果保留，未自动重试。${esc(feeHint())}</div>` : unknownState() ? `<div class="failed-step" role="alert"><strong>任务状态未知</strong> · 未自动重试，请刷新项目核对阶段和费用。</div>` : '';
    let done = '';
    if (project.run?.action === 'edit' && project.run.jobs[0].state === 'done' && !(project.run.jobs[0].count > 1)) {
      const shot = project.shots[project.run.jobs[0].index], latest = shot.versions.at(-1);
      const parent = versionNumber(shot, latest.parentId);
      done = `<div class="version-result">${ic('ok', 16, 'green')}<span>${esc(shot.name)} V${shot.versions.length} 已生成${parent ? '，基于 V' + parent : ''}。当前使用 V${versionNumber(shot, shot.current)}。</span></div>`;
    }
    return messages + `<section class="assistant">${done}${project.shots.length ? `<button class="planline" data-act="plan">${ic('plan')}<strong>创作计划</strong><div class="grow"></div>${progressText()} ${ic('right',13)}</button>` : ''}
      ${feedback}${!completed().length && awaiting() < 0 && project.shots.length ? `<div class="inlineplan">${project.shots.map((shot, i) =>
        `<button data-act="prompt" ${attr(i)}><span class="idx">${i + 1}</span><span class="ellipsis">${esc(shot.name)}</span><small>${imageRatio(shot)}</small>${ic('edit',14)}</button>`).join('')}</div>
      <div class="cost-line"><span>图片输出预估</span><strong>${estimate(project.shots)}</strong></div>` : ''}
      ${actions()}</section>`;
  }
  function talk() {
    const current = agentBusy(project) ? project.run.config : config;
    return `<aside class="talk"><div class="paneltop"><h2>${ic('ai', 20, 'rose')}创作助手</h2>
      <button class="dialogModel" data-act="settings" aria-label="查看模型设置" title="对话模型 · ${esc(current.model)} / ${esc(current.effort)}">${esc(modelName(current.model))}${ic('down', 12)}</button>
      <button class="spend" data-act="costs" title="查看项目用量">${ic('coin',14)}${money(total())}${project.fees.unpriced ? ' *' : ''}${ic('right',12)}</button></div>
      <div class="thread scroll" id="thread" aria-live="polite">${conversation()}</div>${composer()}</aside>`;
  }

  function planStage() {
    if (!project.shots.length) {
      const files = project.refs.slice(0, 2);
      return `<div class="blankstage dots"><div class="art-pair">${(files.length ? files : [{}, {}]).map((ref, i) =>
        `<figure><img alt="${ref.id ? esc(ref.role) + '参考' : '构图示例'}" src="${ref.id ? refUrl(ref.id) : i ? 'assets/architecture.jpg' : 'assets/still-life.jpg'}"><figcaption>${ref.id ? esc(ref.role) + '参考' : i ? '场景示例' : '主体示例'}</figcaption></figure>`).join('')}</div>
        <h2>${agentBusy(project) ? '正在整理创作方案…' : files.length ? '参考图已就绪' : '从一个想法或一张图开始'}</h2>
        <p>${project.messages.length ? '在对话中补充需求，确认计划后开始生成。' : '可以只写描述，也可以上传主体、构图或风格参考。'}</p>
        ${mobile.matches ? btn('talk', '继续对话', 'chat') : btn('upload', '添加参考图', 'plus', '', disabled())}</div>`;
    }
    return `<section class="planstage scroll">
      <div class="planintro"><div><h2>确认创作计划</h2><p>${project.shots.length > 1 ? '先生成主视觉，再用它作为其他画面的参考。' : '确认提示词、尺寸和画质后再生成。'}</p></div>${btn('plan', '调整计划', 'edit', 'small')}</div>
      <div class="plan-grid">${project.shots.map((shot, i) =>
        `<button class="story" data-act="prompt" ${attr(i)}><div class="story-title"><b>${i + 1}</b><strong>${esc(shot.name)}</strong>${ic('edit', 15)}</div>
        <p>${esc(shot.prompt)}</p><div class="meta"><span>${imageRatio(shot)} · ${esc(quality(shot.plannedOutput?.quality || project.settings.quality))}画质</span><span>${i ? '参考主视觉' : project.refs.length ? project.refs.length + ' 张参考图' : '文字生图'}</span></div></button>`).join('')}</div>
      <div class="plan-price"><label class="checkline"><input type="checkbox" id="auto" ${project.settings.autoReview ? 'checked' : ''} ${disabled()}>套图生成后自动质检</label><div>输出预估 <b>${estimate(project.shots)}</b></div></div>
      <div class="mobileOnly">${actions()}</div></section>`;
  }

  function grid(items) {
    return `<div class="gallery count${items.length}">${items.map(shot => {
      const i = at(shot);
      return `<button data-act="select" ${attr(i)} class="gallery-item ${i === selected ? 'chosen' : ''}" aria-pressed="${selected === i}">
        <span class="gallery-label"><strong class="ellipsis">${esc(shot.name)}</strong>${flag(shot, true)}</span>
        <span class="imagebox">${picture(shot)}${shot.current ? `<span data-open title="放大查看">${ic('expand',15)}</span>` : ''}</span></button>`;
    }).join('')}</div>`;
  }
  function footer(board = false) {
    const shot = project.shots[selected], v = picked(shot);
    if (shot.candidates) return `<div class="${board ? 'selection-tools' : 'canvas-foot'}"><strong class="ellipsis">${esc(shot.name)}</strong><div class="grow"></div>${choose(selected)}</div>`;
    const other = v && v.id !== shot.current ? v.id : shot.pending;
    return `<div class="${board ? 'selection-tools' : 'canvas-foot'}"><div class="picked"><div><strong class="ellipsis">${esc(shot.name)}</strong>${versionTag(shot, v?.id)}</div>
      ${board ? '' : `<small>${sizeLabel(shot, v)} · ${esc(quality(v?.quality || project.settings.quality))}画质<span> · ${esc(modelName(v?.model || project.settings.imageModel))}</span></small>`}</div>
      ${btn('prompt', '<span>提示词</span>', 'file', 'quiet sm', `aria-label="提示词" ${v ? 'data-v="' + v.id + '"' : ''}`)}
      ${v ? `${board ? btn('quote', '<span>引用</span>', 'at', 'quiet sm', 'aria-label="引用"') : ''}
        ${btn('versions', '<span>版本</span>', 'versions', 'quiet sm', 'aria-label="版本记录"')}
        ${other && !board ? btn('compare', '<span>对比</span>', 'compare', 'quiet sm', `aria-label="对比版本" data-v="${other}"`) :
          btn('review', '<span>质检</span>', 'scan', 'quiet sm', 'aria-label="AI 质检"')}
        <span class="vline"></span>${ib('download', '下载选中图片', 'download', '', 17, `data-v="${v.id}"`)}${ib('more', '更多图片操作', 'more')}
        ${board ? '' : btn('reroll', '同词抽卡', '', 'sm branch', `data-v="${v.id}" title="原样复用这个版本的提示词" ${disabled()}`) +
          btn('quote', '继续修改', 'at', 'primary sm branch', `data-v="${v.id}" title="引用 V${versionNumber(shot, v.id)} 继续对话"`)}` :
        btn('generate', shot.error ? '单独补做' : '生成这张', '', 'small', `data-v="one" ${attr(selected)} ${disabled()}`)}</div>`;
  }
  function rail() {
    if (!mobile.matches) return '';
    if (awaiting() >= 0 && !agentBusy(project)) return project.shots[selected]?.candidates && layout !== 'C' ? '' :
      `<div class="run-rail"><span>${progressText()}</span><div class="grow"></div>${choose(awaiting())}</div>`;
    const pending = project.shots.findIndex(shot => shot.pending);
    if (!agentBusy(project) && !missing().length && pending === -1) return '';
    return `<div class="run-rail"><span>${progressText()}</span><div class="grow"></div>
      ${agentBusy(project) ? btn('talk', '查看进度', '', 'link') : pending >= 0 ? btn('compare', '对比版本', 'compare', 'small primary', attr(pending)) : btn('generate', '生成其余 ' + missing().length + ' 张', 'ai', 'small primary', 'data-v="all"')}</div>`;
  }
  function canvasItem({ shot, index, version, order, key, parentId, batch }) {
    if (batch) return `<button data-act="candidates" ${attr(index)} data-key="${key}" class="${mosaic ? 'gallery-item' : 'node'} batch-node">
      <span class="${mosaic ? 'gallery-label' : 'nodename'}"><b>${batch.items.length} 张待选</b><span class="ellipsis">${esc(shot.name)}</span></span>
      <span class="imagebox">${picture(shot, batch.items[0])}<span class="pick-badge">${ic('grid', 14)}选图</span></span></button>`;
    const chosen = index === selected && version?.id === picked(shot)?.id;
    const parent = versionNumber(shot, parentId);
    const title = project.shots.length > 1 ? shot.name : version?.reroll ? '同词抽卡 · V' + parent : parent ? '基于 V' + parent : order ? shot.name : '初次生成';
    const state = !version || shot.versions.length === 1 ? flag(shot) :
      version.id === shot.current ? '<span class="node-status">使用中</span>' :
      version.id === shot.pending ? '<span class="node-status pending">待确认</span>' : '';
    const label = `第 ${index + 1} 张，${esc(shot.name)}${version ? ' V' + (order + 1) : ''}`;
    return `<button data-act="select" ${attr(index)} data-key="${key}" ${version ? 'data-v="' + version.id + '"' : ''}
      class="${mosaic ? 'gallery-item' : 'node'} ${chosen ? 'chosen' : ''}" aria-pressed="${chosen}" aria-label="${label}" title="${label}${version ? ' · 点击引用修改' : ''}">
      <span class="${mosaic ? 'gallery-label' : 'nodename'}">${version ? `<b>V${order + 1}</b>` : ''}<span class="ellipsis">${esc(version ? title : shot.name)}</span>${state}</span>
      <span class="imagebox">${picture(shot, version)}${chosen && version?.id === shot.current ? marker(shot) : ''}${version ? `<span data-open title="放大查看">${ic('expand',15)}</span>` : ''}</span></button>`;
  }
  function canvasLayout(preview, nodes) {
    const pending = missingSummaries(project.shots);
    const tools = `${pending.length && !mosaic ? btn('summary', '<span>总结连线</span>', 'ai', 'quiet sm summary-action', `aria-label="AI 总结连线" ${disabled()}`) : ''}
      <div class="choice mapchoice">${ib('map', '关系视图', 'graph', mosaic ? '' : 'current', 16)}${ib('grid', '网格视图', 'grid', mosaic ? 'current' : '', 16)}</div><span class="vline"></span>
      ${mosaic ? btn('zip', '下载套图', 'download', 'quiet sm') : `<div class="zoomset">${ib('minus', '缩小', 'minus', '', 16)}<button data-act="fit" title="还原视图">${canvas.percent()}</button>${ib('plus', '放大', 'plus', '', 16)}</div>${ib('fit', '整理并适应画布', 'fit')}`}
      ${ib('full', full ? '退出专注模式' : '专注模式', full ? 'close' : 'fullscreen')}`;
    const count = nodes.filter(node => node.version).length;
    const items = nodes.map(canvasItem).join('');
    const notes = nodes.filter(node => node.version?.parentId && nodes.some(parent => parent.key === node.parentId)).map(({ version, index }) =>
      `<button class="edge-note ${version.changeSummary ? '' : 'unsummarized'}" data-act="edge" ${attr(index)} data-v="${version.id}" title="${esc(version.changeSummary || '对比前后画面并生成 AI 摘要')}">${esc(version.changeSummary || 'AI 总结')}</button>`).join('');
    const stage = mosaic ? `<div class="grid-scroll scroll"><div class="gallery compactgrid count${nodes.length}">${items}</div></div>` :
      `<div class="space dots"><div class="world"><svg width="100%" height="100%" class="wires" aria-hidden="true"></svg>${items}${notes}</div></div>`;
    return `<div class="workspace A ${full ? 'focus' : ''}">${talk()}<section class="canvas"><div class="paneltop canvashead ${nodes.length > 3 || mosaic ? 'many' : ''}">
      <h2>${preview ? '创作预览' : `创作画布<span class="counttext">${project.shots.length} 个节点${count > project.shots.length ? ' · ' + count + ' 个版本' : ''}</span>`}</h2>
      <div class="grow"></div>${preview ? btn('settings', '生成设置', 'adjust', 'quiet') : tools}</div>
      ${preview ? planStage() : stage + rail() + footer()}</section></div>`;
  }
  function boardLayout(preview) {
    const all = project.shots, pass = all.filter(shot => shotStatus(shot) === '已通过'), todo = all.filter(shot => !pass.includes(shot));
    if (!(filter === 'pass' ? pass : filter === 'todo' ? todo : all).length) filter = 'all';
    const items = filter === 'pass' ? pass : filter === 'todo' ? todo : all;
    if (items.length && !items.includes(all[selected])) selected = at(items[0]);
    const stage = preview ? `<div class="board-head"><h2>套图总览</h2><div class="grow"></div>${btn('settings', '生成设置', 'adjust', 'quiet')}</div>${planStage()}` : `<div class="board-head">
      <div class="filters">${[['all', '全部', all], ['todo', '待处理', todo], ['pass', '已通过', pass]].map(([id, title, list]) =>
        `<button data-act="filter" data-v="${id}" class="${filter === id ? 'current' : ''}" ${list.length ? '' : 'disabled'}>${title} <span>${list.length}</span></button>`).join('')}</div><div class="grow"></div>
      ${btn('plan','<span>创作计划</span>','plan','quiet','aria-label="创作计划"')}${btn('zip','<span>下载套图</span>','download','small','aria-label="下载套图"')}</div>
      <div class="gallery-space scroll">${grid(items)}</div>${rail()}${footer(true)}`;
    return `<div class="workspace B"><section class="board">${stage}
      <div class="board-chat"><div class="board-sum"><button data-act="drawer" class="assistant-title">${ic('ai',19,'rose')}创作助手 ${ic('right',15)}</button>
      <p>${progressText()}</p>${actions(true)}</div><div class="board-entry">${!drawer && !mobile.matches ? composer(true) : ''}</div></div></section>
      ${drawer || mobile.matches ? `<div class="side-cover"><button data-act="drawer" class="backdrop" aria-label="关闭对话"></button><div class="side-talk">${talk()}${ib('drawer', '收起', 'close', 'exitdrawer')}</div></div>` : ''}</div>`;
  }

  function report(shot) {
    if (shot.candidates) return `<div class="emptyreport"><h3>候选图待选择</h3>${choose(at(shot))}</div>`;
    const v = currentVersion(shot), check = v?.review;
    if (!v) return `<div class="emptyreport">${ic('image', 24)}<h3>${shot.error ? '这张图没有完成' : '等待生成图片'}</h3><p>${esc(shot.error || '出图后可检查主体、构图和画面文字。')}</p>
      ${btn('generate', '生成这张', '', 'primary', `data-v="one" ${disabled()}`)}</div>`;
    if (shot.pending) return `<div class="emptyreport">${ic('compare', 24)}<h3>新版本待确认</h3><p>选择保留的版本，再检查画面。</p>${btn('compare', '对比版本', 'compare', 'primary')}</div>`;
    if (!check) return `<div class="emptyreport">${ic('scan', 24)}<h3>这张图还没有质检</h3><p>将对照创作要求和参考图，检查主体、文字、构图与画面细节。</p>
      ${btn('check', '检查这张图', 'scan', 'primary', disabled())}</div>`;
    const problem = !check.passed && !v.accepted;
    return `<div class="report"><div class="report-intro ${problem ? 'problem' : ''}"><h3>${ic(problem ? 'warn' : 'ok')}${problem ? '发现待处理项' : v.accepted ? '已选择保留原图' : '质检通过'}</h3>
      <p>${esc(check.summary)}</p></div>
      ${check.checks.map(item => `<div class="pass-row">${ic(item.passed ? 'ok' : 'warn', 16, item.passed ? 'green' : 'amber')}<div>${esc(item.label)}<small>${esc(item.detail)}</small></div></div>`).join('')}
      ${check.suggestion ? `<div class="finding"><div class="findhead"><b>修复建议</b>${check.region ? btn('pin', pin ? '隐藏标记' : '定位问题', '', 'link') : ''}</div><p>${esc(check.suggestion)}</p></div>` : ''}
      <p class="tip">${esc(modelName(check.model))} · ${esc(check.effort)} · ${formatTime(check.time)}${check.region ? '<br>图中标记为估计范围，请以实际画面为准。' : ''}</p>
      <div class="report-actions">${problem ? btn('approve', '保留原图', '', '', disabled()) + btn('fix', '按建议修复', 'wand', 'primary', disabled()) : btn('check', '重新质检', 'scan', '', disabled())}</div>
    </div>`;
  }

  function versions(shot) {
    const source = picked(shot);
    return `<div class="version-pane"><p>选择版本对比或查看原图，切换版本会保留所有成图。</p>
      ${shot.versions.map((v, i) => `<div class="history-version">
        <button data-act="enlarge" data-v="${v.id}">${picture(shot, v)}<span><strong>V${i + 1} ${v.id === shot.current ? '<em>使用中</em>' : v.id === shot.pending ? '<em>待确认</em>' : ''}</strong>
        <small>${v.reroll ? '同词抽卡 · V' + versionNumber(shot, v.parentId) : esc(v.instruction || '初次生成')}</small><small>${formatTime(v.timestamp)}</small></span></button>
        ${v.id !== shot.current ? btn('compare', '对比', 'compare', 'small', `data-v="${v.id}"`) : ''}</div>`).reverse().join('')}
      <div class="actions">${source ? btn('reroll', '同词抽卡', '', '', `data-v="${source.id}" ${disabled()}`) +
        btn('edit', '基于 V' + versionNumber(shot, source.id) + ' 创建新版本', 'edit', 'primary', `data-v="${source.id}" ${disabled()}`) : ''}</div></div>`;
  }
  function detailLayout(preview) {
    if (preview) return `<div class="workspace C"><section class="precision"><div class="bigwork">
      <div class="paneltop"><h2>单图精修</h2><div class="grow"></div>${btn('settings', '生成设置', 'adjust', 'quiet')}</div>
      ${planStage()}</div></section><section class="inspect prep-chat">${talk()}</section></div>`;
    const shot = project.shots[selected];
    return `<div class="workspace C ${full ? 'focus' : ''}"><section class="precision">
      <div class="film"><h3>套图</h3>${project.shots.map((item, i) => `<button class="filmbtn ${selected === i ? 'selected' : ''}" data-act="select" ${attr(i)} title="${esc(item.name)}" aria-label="${esc(item.name)}">${picture(item)}${shotStatus(item) === '待处理' ? '<i></i>' : ''}</button>`).join('')}</div>
      <div class="bigwork"><div class="paneltop"><h2><span class="ellipsis">${esc(shot.name)}</span>${versionTag(shot)}</h2><div class="grow"></div>
      ${btn('prompt','<span>提示词</span>','file','quiet sm','aria-label="提示词"')}${ib('download','下载','download','',17,shot.current ? '' : 'disabled')}
      ${ib('full', full ? '退出专注模式' : '专注模式', full ? 'close' : 'fullscreen')}</div>
      <div class="proofing dots"><button class="proofphoto" data-act="enlarge" aria-label="放大选中图片" style="--ratio:${aspect(shot)}">${picture(shot)}${marker(shot)}</button></div>
      ${rail()}<div class="singletools">${ib('prev','上一张图片','left')}<span>${selected + 1} / ${project.shots.length}</span>${ib('next','下一张图片','right')}<div class="grow"></div>
      ${btn('quote','引用修改','at','quiet sm')}${btn('review','AI 质检','scan','mobileOnly sm')}${btn('versions','版本','versions','mobileOnly sm')}
      ${btn(shot.pending ? 'compare' : 'edit',shot.pending ? '版本对比' : '精修','edit','primary sm desktop-only',shot.current ? disabled() : 'disabled')}</div></div>
      </section><section class="inspect"><div class="inspecttabs">${[['review','质检','scan'],['versions','版本','versions'],['talk','对话','chat']].map(([id, title, icon]) =>
        `<button data-act="inspect" data-v="${id}" class="${inspector === id ? 'current' : ''}">${ic(icon,16)}${title}</button>`).join('')}</div>
      ${inspector === 'talk' || mobile.matches ? talk() : `<div class="scroll inspectbody">${inspector === 'review' ? report(shot) : versions(shot)}</div>`}</section></div>`;
  }
  function aspect(shot, version) {
    const [width, height] = imageRatio(shot, version).split(':').map(Number);
    return width / height;
  }

  function paint() {
    if (!loaded || !root) return;
    releasePreviews(project.refs);
    const old = $('#thread'), scroll = old?.scrollTop || 0;
    const atEnd = !old || old.scrollHeight - old.scrollTop - old.clientHeight < 30;
    const editor = root.activeElement?.id === 'words' && $('#words');
    const range = editor && [editor.selectionStart, editor.selectionEnd];
    const preview = !completed().length && awaiting() < 0 && !project.run?.jobs.some(job => job.kind === 'image' && job.state !== 'done');
    const nodes = layout === 'A' && !preview ? canvasNodes(project.shots, project.run?.jobs) : [];
    canvas.detach();
    app.className = 'mobile-' + mobilePane + (full ? ' maximized' : '');
    app.innerHTML = header() + (uiStateMessage ? `<div class="notice state-notice" role="status">${esc(uiStateMessage)}</div>` : '') +
      candidateBanner() + (issue ? `<div class="notice" role="alert">${esc(issue)}${btn('sync', '刷新项目', '', 'link')}${ib('dismiss', '关闭提示', 'close')}</div>` : '') +
      (layout === 'A' ? canvasLayout(preview, nodes) : layout === 'B' ? boardLayout(preview) : detailLayout(preview));
    if ($('.space')) canvas.attach($('.space'), nodes);
    const thread = $('#thread');
    if (thread) thread.scrollTop = atEnd ? thread.scrollHeight : scroll;
    if (range && $('#words')) {
      $('#words').focus({ preventScroll: true });
      $('#words').setSelectionRange(...range);
    }
    scheduleUiStateSave();
  }
  function show(kind, title, content, footer = '', cls = '') {
    dialogRevision = project.revision;
    dialog.className = cls;
    dialog.dataset.kind = kind;
    dialog.innerHTML = `<div class="modal-head"><h2 id="dialogTitle">${esc(title)}</h2>${ib('close','关闭','close','',19)}</div>
      <div class="modal-core scroll">${content}<p class="form-error" role="alert"></p></div>${footer ? `<div class="modal-foot">${footer}</div>` : ''}`;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('[data-focus]')?.focus();
  }
  const close = () => btn('close', '取消');
  const field = (id, label, choices, selectedValue, names = String) => `<label class="field">${label}<select id="${id}">${choices.map(choice => `<option value="${esc(choice)}" ${choice === selectedValue ? 'selected' : ''}>${esc(names(choice))}</option>`).join('')}</select></label>`;
  const checkOption = () => `<label class="checkline"><input type="checkbox" id="autoReview" ${project.settings.autoReview ? 'checked' : ''}>套图生成后自动质检</label>`;

  function settings() {
    const models = getConfig().models;
    const { imageModel, quality: selectedQuality } = project.settings;
    const available = model();
    show('settings', 'Agent 模型与生成设置', `<div class="form">
      <div class="readonly-model"><span>对话与规划模型</span><strong>${esc(config.model)}</strong><span>思考强度</span><strong>${esc(config.effort)}</strong></div>
      <p class="tiny">对话、参考图分析、创作规划与质检使用超级管理员配置的模型。已提交的任务沿用提交时的配置。</p>
      ${available ? '' : '<p class="bad">当前生图模型不可用，请重新选择。</p>'}
      ${field('imageModel', '生图模型', models.map(row => row.id), imageModel, modelName)}
      <div id="qualityField">${field('quality', '生成画质', (available || models[0])?.qualities || [], selectedQuality, quality)}</div>
      ${checkOption()}<p class="tiny">首次生成默认使用这些设置。修改和抽卡沿用所选版本，确认时可单独调整画幅、分辨率和画质。</p>
    </div>`, close() + btn('saveSettings', '保存设置', '', 'primary', !models.length ? 'disabled' : disabled()));
  }

  function plan() {
    show('plan', '创作计划', `<p class="muted">${esc(project.title)} · 计划第 ${project.planVersion} 版</p><div class="rowlist">
      ${project.shots.map((shot, i) => `<button data-act="prompt" ${attr(i)} class="plan-row">${shot.current ? picture(shot) : `<span class="idx">${i + 1}</span>`}
        <span class="plan-row-text"><strong>${esc(shot.name)}</strong><small>${imageRatio(shot)} · ${i ? '参考主视觉' : project.refs.length ? '参考上传素材' : '文字生图'}</small></span>
        ${flag(shot, true)}${ic('right', 14)}</button>`).join('')}</div>
      <div class="row between">${esc(modelName(project.settings.imageModel))} · ${esc(quality(project.settings.quality))}画质 ${btn('settings','生成设置','adjust','link')}</div>
      <p class="tiny">${missing().length ? '还有 ' + missing().length + ' 张未完成，图片输出预估 ' + estimate(missing()) + '。' : '点击图片可以查看当前版本的提示词。'}</p>`,
    btn('close', '返回') + (missing().length ? btn('generate', '生成 ' + missing().length + ' 张', 'ai', 'primary', `data-v="all" ${disabled()}`) : ''));
  }

  function promptEditor(i, id) {
    const shot = project.shots[i], v = id ? findVersion(shot, id) : currentVersion(shot), canEdit = !v && !busy();
    if (shot.candidates && !v) return showCandidates(i);
    const body = `<div class="form"><div class="source-head">${v ? picture(shot, v) : `<span class="idx">${i + 1}</span>`}
      <div><h3>${esc(shot.name)} ${versionTag(shot, v?.id)}</h3><p>${sizeLabel(shot, v)} · ${esc(modelName(v?.model || project.settings.imageModel))} · ${esc(quality(v?.quality || project.settings.quality))}画质</p></div>${v?.id === shot.current ? flag(shot, true) : ''}</div>
      ${canEdit ? `<label class="field">图片名称<input id="shotName" maxlength="40" value="${esc(shot.name)}"></label>` : ''}
      <label class="field">${v ? '版本提示词' : '画面提示词'}<textarea rows="7" id="shotPrompt" maxlength="${MAX_PROMPT_LENGTH}" ${canEdit ? '' : 'readonly'}>${esc(v?.prompt || shot.prompt)}</textarea></label>
      ${canEdit ? field('ratio', '画幅', model()?.ratios || [shot.ratio], shot.ratio) : ''}
      ${shot.error ? `<p class="bad">${esc(shot.error)}</p>` : ''}</div>`;
    show('prompt', canEdit ? '编辑创作计划' : '查看提示词', body, btn('copy','复制','copy','quiet') +
      (canEdit ? btn('saveShot','保存修改','','primary',attr(i)) : btn('quote','引用这张图片','at','primary',attr(i) + (v ? ` data-v="${v.id}"` : ''))));
  }

  let confirmation;
  const outputFooter = '<div class="output-price"><small>图片输出预估 · <span id="outputTotal"></span></small><strong id="outputCost" aria-live="polite"></strong></div>';
  function setupParameters(items, version, retryJob = null) {
    const kind = dialog.dataset.kind;
    const entries = items.map(shot => {
      const failure = retryJob || (kind === 'confirm' ? failedImageJob(shot) : null);
      return {
        index: at(shot), name: shot.name, fallback: Boolean(failure?.output),
        defaults: outputDefaults(shot, project.settings, version, failure),
        count: (kind === 'reroll' ? failure?.count ?? 3 : kind === 'edit' ? failure?.count ?? 1 : failure?.count ?? shot.plannedCount ?? 1),
      };
    });
    const context = { models: getConfig().models, modelName, qualityName: quality, money, esc };
    mountParameters($('#imageParameters'), entries, context, rows => {
      const current = rows.filter(row => !row.deferred);
      const mainFirst = current.length !== rows.length;
      const limits = current.map(row => recommendationLimit(row.count)).filter(Boolean);
      $('#recommendOption').hidden = !limits.length;
      $('#recommendHint').textContent = limits.length === 1 ? `最多推荐 ${limits[0]} 张，按对话模型实际用量另计。` :
        '按节点分别推荐，最多为各组张数的三分之一，按对话模型实际用量另计。';
      const summary = $('#summaryOption');
      if (summary) summary.hidden = !current.some(row => (kind === 'edit' || row.index > 0) && row.count === 1);
      const hint = $('#countHint');
      if (hint) hint.textContent = mainFirst ? '先选定主图，再确认其余节点。本次只计算主图费用。' :
        current.some(row => row.count > 1) ? '多张结果可勾选保留，所有生成结果均计入用量。' :
          kind === 'edit' ? '原版本会保留，新图生成后可对比选择。' : '每个节点可生成 1–10 张。';
      const count = current.reduce((sum, row) => sum + row.count, 0);
      const total = current.every(row => row.cost != null) ? current.reduce((sum, row) => sum + row.cost, 0) : null;
      $('#outputTotal').textContent = count + ' 张';
      $('#outputCost').textContent = money(total);
      const submit = dialog.querySelector('.modal-foot .primary');
      submit.textContent = (mainFirst ? '先生成主图 ' : kind === 'reroll' ? '确认抽 ' : '确认生成 ') + count + ' 张';
      const outputs = project.shots.map(() => null), counts = project.shots.map(() => 1);
      for (const row of rows) {
        outputs[row.index] = row.output;
        counts[row.index] = row.count;
      }
      confirmation = rows.some(row => row.error) ? null : { outputs, ...(kind === 'confirm' ? { counts } : { count }) };
      submit.disabled = busy() || !confirmation;
    });
  }
  const recommendOption = '<div id="recommendOption" hidden><label class="checkline"><input type="checkbox" id="autoRecommend" checked>生成后由 AI 自动推荐</label><p class="tiny" id="recommendHint"></p></div>';
  const summaryOption = () => '<div id="summaryOption"><label class="checkline"><input type="checkbox" id="autoSummary" checked>AI 对比前后图片，生成连线摘要</label><p class="tiny">按对话模型实际用量另计。多张候选在选留时确认。</p></div>';
  const summarize = () => !!$('#autoSummary')?.checked && !$('#summaryOption').hidden;

  function confirmImages(scope, index) {
    if (project.shots[0]?.candidates) return showCandidates(0);
    const items = project.shots.filter((item, i) => !item.current && !item.candidates && (scope === 'all' || (scope === 'main' ? i === 0 : i === index)));
    if (!items.length) return toast('所选图片已完成。');
    if (scope === 'one' && index > 0 && !project.shots[0].current) return toast('请先完成主视觉。');
    const failed = items.map(failedImageJob).filter(Boolean);
    const snapshots = failed.filter(job => job.output).length;
    show('confirm', scope === 'main' ? '先生成主视觉' : completed().length ? '确认补充生成' : '确认生成', `<div class="form">
      <p>${scope === 'main' ? '本次只生成主图。确认画面后，再决定是否制作其他图片。' : completed().length ? '只提交以下未完成项，成功图片会保留。' : items.length > 1 ? '先生成主视觉，再使用主图作为参考制作衍生图。' : '将根据已确认的提示词制作这张图。'}</p>
      <div id="imageParameters"></div>
      <p class="tiny" id="countHint"></p>${recommendOption}
      ${failed.length ? `<p class="bad">${snapshots ? '已沿用上次失败批次确认的模型、画质、尺寸、比例、数量和复杂度，可在上方调整。' : '未找到上次失败批次的完整参数快照，请核对当前参数后再补做。'} 上次请求可能已经计费，补做会作为新请求计费，不会自动重发。</p>` : items.some(item => item.error) ? '<p class="bad">上次请求可能已经计费，请先核对我的作品与项目用量。补做会作为新请求计费。</p>' : ''}
      ${project.settings.autoReview && scope !== 'main' ? '<p class="tiny">自动质检已开启，每个节点只检查采用的图片，选留后开始检查。</p>' : ''}
      ${items.some(item => at(item) > 0) ? summaryOption() : ''}
      <p class="tiny">估算不含输入、对话和质检费用，按模型实际用量计费。</p></div>`,
    outputFooter + close() + btn('run', '确认生成', '', 'primary', `data-v="${scope}" ${attr(index)} ${disabled()}`), 'generation-modal');
    setupParameters(items);
  }
  function showCheck(indexes) {
    if (!indexes.length) return;
    show('check', '确认质检', `<div class="form"><p>将对照创作要求和参考图，检查 ${indexes.length} 张成图。</p>
      <div class="confirm-items">${indexes.map(i => `<div><span>${i + 1}　${esc(project.shots[i].name)}</span>${versionTag(project.shots[i])}</div>`).join('')}</div>
      <p class="tiny">使用 ${esc(config.model)} · ${esc(config.effort)}，按实际用量计费。质检只提供建议，修复需另行确认。</p></div>`,
    close() + btn('runCheck', '开始质检', 'scan', 'primary', `data-v="${indexes.join(',')}" ${disabled()}`));
  }
  function openReport(i, tab) {
    selected = i;
    const shot = project.shots[i];
    inspector = tab;
    pin = tab === 'review' && shotStatus(shot) === '待处理';
    if (layout === 'C' && !mobile.matches && !full && !dialog.open) { paint(); return; }
    paint();
    if (!shot.current) return promptEditor(i);
    if (tab === 'versions') show('versions', shot.name + ' · 版本记录', versions(shot));
    else show('review', 'AI 质检 · ' + shot.name, `<div class="report-flex"><div class="review-canvas dots"><div class="review-image" style="--ratio:${aspect(shot)}">${picture(shot)}${marker(shot)}</div></div><div class="review-text">${report(shot)}</div></div>`, '', 'review-modal');
  }
  function reroll(i, source, retryJob = null) {
    const shot = project.shots[i], version = findVersion(shot, source);
    if (shot.candidates) return showCandidates(i);
    const base = version.inputs ? version.inputs.source : version.parentId;
    const parent = project.shots.find(item => findVersion(item, base));
    const refCount = version.inputs?.refs.length ?? project.refs.length;
    show('reroll', '同词抽卡', `<div class="form">
      <div class="source-head">${picture(shot, version)}<div><h3>${esc(shot.name)} ${versionTag(shot, source)}</h3>
        <p>${esc(modelName(version.model))} · ${sizeLabel(shot, version)} · ${esc(quality(version.quality))}画质</p></div></div>
      <details class="source-prompt"><summary>查看原提示词</summary><label class="field"><textarea id="originalPrompt" aria-label="原提示词" rows="4" readonly>${esc(version.prompt)}</textarea></label></details>
      <p class="tiny">${parent ? '复用底图「' + esc(parent.name) + '」V' + versionNumber(parent, base) : '不添加底图'}${refCount ? '，沿用 ' + refCount + ' 张上传参考图' : ''}。每张使用完全相同的提示词，结果由你挑选。</p>
      ${!version.inputs && refCount ? '<p class="amber">旧版本没有保存参考图清单，将使用当前项目的上传参考图。</p>' : ''}
      ${version.inputs?.removed ? '<p class="amber">已移除的参考图不会重新带入。</p>' : ''}
      <div id="imageParameters"></div>${recommendOption}
      <p class="tiny">所有生成结果均计入用量，输入费用另计。保留前不会切换当前版本。</p></div>`,
    outputFooter + close() + btn('runReroll', '确认抽卡', '', 'primary', `${attr(i)} data-v="${source}" ${disabled()}`), 'generation-modal');
    setupParameters([shot], version, retryJob);
  }

  function edit(i, instruction = '', source, retryJob = null) {
    const shot = project.shots[i];
    if (shot.candidates) return showCandidates(i);
    if (!shot.current) return promptEditor(i);
    const version = source ? findVersion(shot, source) : picked(shot);
    if (!version) return toast('找不到所选版本，请刷新项目。');
    selected = i;
    stagedRefs = [];
    show('edit', '创建新版本', `<div class="form"><div class="source-head">${picture(shot, version)}<div><h3>${esc(shot.name)} ${versionTag(shot, version.id)}</h3>
        <p>原图 ${sizeLabel(shot, version)} · ${esc(quality(version.quality))}画质 · ${esc(modelName(version.model))}</p></div></div>
      <label class="field">修改要求<textarea rows="3" maxlength="4000" id="instruction" data-focus placeholder="只改动哪些部分？哪些细节需要保留？">${esc(instruction)}</textarea></label>
      <div class="edit-references"><div id="editRefs"></div><div id="editRefNotice" class="ref-notice" role="status"></div>
        <input hidden type="file" id="editFiles" accept="image/png,image/jpeg,image/webp" multiple></div>
      <div id="imageParameters"></div>
      <p class="tiny" id="countHint"></p>${recommendOption}${summaryOption()}
      ${shot.error ? '<p class="bad">上次请求可能已经计费，请核对作品和用量后再确认。</p>' : ''}
      <p class="tiny">基于 V${versionNumber(shot, version.id)} 生成，采用前仍使用 V${versionNumber(shot, shot.current)}。所有旧版都会保留，输入费用另计。</p></div>`,
    outputFooter + close() + btn('runEdit', '确认生成', '', 'primary', `${attr(i)} data-v="${version.id}" ${disabled()}`), 'generation-modal');
    renderEditRefs();
    setupParameters([shot], version, retryJob);
  }

  function showCandidates(i) {
    const shot = project.shots[i], batch = shot.candidates;
    if (candidateNotice?.index === i && candidateNotice.batchId === batch?.id) candidateNotice = null;
    const { items, recommendations = [] } = batch, limit = recommendationLimit(items.length);
    if (!selections.has(batch.id)) selections.set(batch.id, { ids: new Set(), current: shot.current, summarize: true });
    const job = project.run?.jobs.find(job => job.kind === 'recommend' && job.index === i);
    const running = ['queued', 'running', 'blocked'].includes(job?.state);
    const failed = job?.state === 'failed';
    dialog.dataset.index = i;
    show('candidates', shot.name + ' · ' + items.length + ' 张候选图', `<div class="pick-panel">
      <div class="pick-intro"><div><h3>${running ? 'AI 正在比较候选图…' : recommendations.length ? 'AI 推荐了 ' + recommendations.length + ' 张' : '勾选要加入画布的图片'}</h3>
        <p class="tiny">${running ? '推荐完成后会自动显示理由，不改变你的勾选。' : recommendations.length ? '推荐只作参考，最终由你选择。' : limit ? `可请 ${esc(modelName(config.model))} 推荐至多 ${limit} 张，按对话模型实际用量计费。` : '至少有 3 张候选图时可使用 AI 推荐。'}</p></div>
        ${running ? ic('spinner', 18, 'rose') : recommendations.length ? btn('usePicks', '勾选推荐', 'ai', 'small', attr(i)) : limit ? btn('recommend', failed ? '重新推荐' : 'AI 推荐', 'ai', 'small rose', `${attr(i)} ${disabled()}`) : ''}</div>
      ${failed ? `<p class="bad">${esc(job.error)} 可手动选图，再次推荐会重新计费。</p>` : ''}
      ${items.length < batch.requested ? `<p class="amber">请求 ${batch.requested} 张，${batch.returned ? '模型返回 ' + batch.returned + ' 张，' : ''}已保存 ${items.length} 张。没有自动补做，请核对用量。</p>` : ''}
      <div class="pick-grid" style="--count:${Math.min(5, items.length)}">${items.map((item, j) => {
        const match = recommendations.find(rec => rec.id === item.id);
        return `<div class="pick-card"><button class="pick-image" data-act="togglePick" ${attr(i)} data-v="${item.id}" aria-label="候选图 ${j + 1}" aria-pressed="false">
          ${picture(shot, item)}<span class="pick-check">${ic('check', 15)}</span></button>
          ${ib('inspectPick', '放大候选图 ' + (j + 1), 'expand', 'pick-zoom', 15, `${attr(i)} data-v="${item.id}"`)}
          <div class="pick-caption"><b>图 ${j + 1}</b>${match ? `<span>${ic('ai', 13)}AI 推荐</span>` : ''}</div>
          ${match ? `<p class="pick-reason">${esc(match.reason)}</p>` : ''}</div>`;
      }).join('')}</div></div>`,
      `<div class="pick-options">${btn('pickAll', '全选', '', 'link', attr(i))}${btn('pickNone', '清空选择', '', 'link', attr(i))}
        <div class="grow"></div><label>采用版本 <select id="primaryPick" ${attr(i)}></select></label></div>
      ${items[0].parentId ? `<label class="checkline"><input type="checkbox" id="pickSummary" ${attr(i)} ${selections.get(batch.id).summarize ? 'checked' : ''}>AI 总结保留版本的连线，按用量计费</label>` : ''}
      <p class="tiny">${batch.autoReview ? '自动质检采用的版本。' : ''}未勾选的图留在「我的作品」，已生成图片均计费。</p>` +
      btn('discardPicks', '都不保留', '', 'link', `${attr(i)} ${disabled()}`) + '<div class="grow"></div>' + btn('close', '稍后再选') +
        btn('keep', '保留所选', '', 'primary', attr(i)), 'pick-modal');
    updateSelection(i);
    scheduleUiStateSave();
  }
  function updateSelection(i) {
    const shot = project.shots[i], batch = shot.candidates, choice = selections.get(batch.id);
    const { ids } = choice;
    for (const button of dialog.querySelectorAll('.pick-image')) button.setAttribute('aria-pressed', String(ids.has(button.dataset.v)));
    const options = shot.current ? [`<option value="${shot.current}">沿用 V${versionNumber(shot, shot.current)}</option>`] : [];
    batch.items.forEach((item, j) => {
      if (ids.has(item.id)) options.push(`<option value="${item.id}">候选图 ${j + 1}</option>`);
    });
    if (!choice.current || (choice.current !== shot.current && !ids.has(choice.current))) choice.current = shot.current || ids.values().next().value;
    const primary = $('#primaryPick');
    primary.innerHTML = options.join('') || '<option value="">待选择</option>';
    primary.value = choice.current || '';
    primary.disabled = !ids.size;
    const keep = dialog.querySelector('[data-act=keep]');
    keep.disabled = busy() || !ids.size;
    keep.textContent = '保留 ' + ids.size + ' 张';
    scheduleUiStateSave();
  }

  function showEdge(i, id) {
    const shot = project.shots[i], version = findVersion(shot, id);
    const source = project.shots.find(item => findVersion(item, version.parentId));
    const original = findVersion(source, version.parentId);
    const title = (item, v) => (item !== shot || source !== shot ? item.name + ' ' : '') + 'V' + versionNumber(item, v.id);
    const tile = (item, v) => `<figure>${picture(item, v)}<figcaption>${esc(title(item, v))}</figcaption></figure>`;
    show('edge', title(source, original) + ' → ' + title(shot, version),
      `<div class="edge-images">${tile(source, original)}${tile(shot, version)}</div>
        <h3 class="edge-summary">${ic('ai', 16, 'rose')}${esc(version.changeSummary || '这条连线还没有摘要')}</h3>
        ${version.instruction ? `<p class="tiny">修改要求　${esc(version.instruction)}</p>` : ''}`,
      btn('close', '返回画布') + (version.changeSummary ? '' : btn('summary', 'AI 总结这条连线', 'ai', 'primary', `data-v="${id}" ${disabled()}`)), 'edge-modal');
  }

  function enlarge(i, id) {
    const shot = project.shots[i];
    if (!shot.current) return promptEditor(i);
    const version = id ? findVersion(shot, id) : picked(shot);
    show('enlarge', shot.name + ' · V' + (shot.versions.indexOf(version) + 1), `<div class="lightbox dots"><div class="lightimage" style="--ratio:${aspect(shot, version)}">${picture(shot, version)}${version.id === shot.current ? marker(shot) : ''}</div></div>`,
      btn('versions','版本记录','versions','quiet', attr(i)) + btn('quote','引用修改','at','',`${attr(i)} data-v="${version.id}"`) +
      btn('download','下载原图','download','primary', `${attr(i)} data-v="${version.id}"`), 'large-modal');
  }
  function compare(i, id) {
    const shot = project.shots[i], original = currentVersion(shot), other = findVersion(shot, id || shot.pending);
    if (!other || other === original) return;
    compareId = other.id;
    selected = i;
    const from = '当前 · V' + (shot.versions.indexOf(original) + 1), to = 'V' + (shot.versions.indexOf(other) + 1);
    const tile = (version, title) => `<div class="compare-tile" style="--ratio:${aspect(shot, version)}">${picture(shot, version)}<span class="versioncaption">${title} · ${sizeLabel(shot, version)}</span></div>`;
    const parent = versionNumber(shot, other.parentId);
    show('compare', '版本对比 · ' + shot.name, `<div class="compare-head"><div class="compare-note">${parent ? '基于 V' + parent + ' · ' : ''}${esc(other.instruction || '初次生成')}</div><div class="choice">
      ${btn('sideBySide', '并排', 'grid', compareMode === 'split' ? 'current' : '')}${btn('slider', '滑动', 'compare', compareMode === 'slider' ? 'current' : '')}</div></div>
      <div class="compare-stage dots" style="--ratio:${aspect(shot, other)}">${compareMode === 'split' ?
        `<div class="before-and-after">${tile(original, from)}${tile(other, to)}</div>` :
        `<div class="scrub"><div class="scrubinner">${picture(shot, other)}<div class="over">${picture(shot, original)}</div>
        <span class="splitter"><b>${ic('left',11)}${ic('right',11)}</b></span><span class="edge">${from}</span><span class="edge after">${to}</span>
        <input type="range" min="0" max="100" value="49" class="scrubrange" aria-label="对比滑块"></div></div>`}</div>`,
      btn('version','保留当前版本','','',`data-v="${original.id}" ${disabled()}`) + btn('version','采用 ' + to,'check','primary',`data-v="${other.id}" ${disabled()}`), 'compare-modal');
  }

  async function historyList() {
    const token = epoch;
    await refreshProjects();
    if (token !== epoch) return;
    show('history', '历史项目', `<div class="rowlist">${projects.length ? projects.map(item =>
      `<button class="plan-row" data-act="open" data-v="${esc(item.id)}">${ic('clock')}<span class="plan-row-text"><strong>${esc(item.title)}</strong>
        <small>${formatTime(item.updated)} · ${item.count} 张计划${['running', 'queued'].includes(item.state) ? ' · 执行中' : item.state === 'failed' ? ' · 未完成' : ''}</small></span>
        ${item.id === project.id ? '<span class="version">当前</span>' : ic('right')}</button>`).join('') : '<p class="muted">还没有已保存的项目。</p>'}</div>`, btn('new','新建项目','plus','primary'));
  }

  function jumpToChat() {
    full = false;
    drawer = layout === 'B';
    if (layout === 'C') inspector = 'talk';
    mobilePane = 'talk';
    paint();
    $('#words')?.focus();
  }
  function mention() {
    const references = project.refs.map((ref, i) =>
      `<button class="plan-row" data-act="quoteRef" data-v="${ref.id}"><img src="${refUrl(ref.id)}" alt=""><span class="plan-row-text"><strong>参考图 ${i + 1}</strong><small>${esc(ref.role)}参考</small></span></button>`).join('');
    const images = canvasNodes(project.shots).filter(node => !node.batch).map(({ shot, index, version }) =>
      `<button class="plan-row" data-act="quote" ${attr(index)} ${version ? 'data-v="' + version.id + '"' : ''}>${version ? picture(shot, version) : `<span class="idx">${index + 1}</span>`}<span class="plan-row-text"><strong>图 ${index + 1} · ${esc(shot.name)}</strong>${version ? `<small>${version.id === shot.current ? '使用中' : version.id === shot.pending ? '待确认' : '历史版本'}</small>` : ''}</span>${versionTag(shot, version?.id)}</button>`).join('');
    show('mention', '引用图片', `<div class="rowlist">${images + references || '<p class="tiny">添加参考图或制定计划后，可以在对话中引用。</p>'}</div>`,
      project.refs.length < MAX_AGENT_REFS ? btn('upload', '添加参考图', 'plus', '', disabled()) : '');
  }
  async function upload(files) {
    if (!loaded || files?.length === 0) return;
    if (busy()) return referenceNotice(agentBusy(project) ? '正在执行创作任务，请等任务结束后再添加参考图。' : '正在处理图片，请稍后再添加。', true);
    const token = epoch, panel = editPanel();
    if (!panel && files && draft.uploads) return referenceNotice('请先继续上传或取消剩余图片。', true);
    const queue = files ? files.map(file => ({ file, requestId: crypto.randomUUID() })) :
      draft.uploads.filter(item => !project.refs.some(ref => ref.requestId === item.requestId));
    const count = project.refs.length + (panel ? stagedRefs.length : 0);
    if (queue.length + count > MAX_AGENT_REFS) return referenceNotice(`最多添加 ${MAX_AGENT_REFS} 张参考图，当前已有 ${count} 张。`, true);
    const error = referenceFilesError(queue.map(item => item.file), count);
    if (error) return referenceNotice(error, true);
    if (!panel) delete draft.uploads;
    preparingRefs = true;
    const submit = panel ? $('[data-act="runEdit"]') : $('[data-act="send"]');
    if (submit) submit.disabled = true;
    let failure = '';
    try {
      for (const [i, { file, requestId }] of queue.entries()) {
        const id = project.id;
        referenceNotice(`正在读取参考图 ${i + 1} / ${queue.length}…`);
        const image = await prepareImage(file);
        if (token !== epoch || project.id !== id || panel !== editPanel()) return;
        if (panel) {
          stagedRefs.push({ image, requestId });
        } else {
          showRefs = true;
          if (!await command('attach', { image, requestId, position: `${i + 1} / ${queue.length}` })) {
            if (token === epoch) draft.uploads = queue.slice(i);
            return;
          }
        }
      }
    } catch (error) {
      failure = '参考图读取失败。' + error.message;
    } finally {
      if (token === epoch) {
        preparingRefs = false;
        if (panel && panel === editPanel()) {
          renderEditRefs();
          submit.disabled = busy() || !confirmation;
          $('#instruction').focus({ preventScroll: true });
        } else if (!panel && !dialog.open) {
          jumpToChat();
        }
        if (panel === editPanel()) referenceNotice(failure, !!failure);
      }
    }
  }
  function receiveImages(event) {
    if (!loaded || (dialog.open && !editPanel())) return;
    const data = event.clipboardData || event.dataTransfer;
    if (!data) return;
    // 同一张截图可能同时出现在 files 和 items 中。只有文件列表为空时才从 items 取图。
    const files = Array.from(data.files || []);
    if (!files.length) {
      const images = Array.from(data.items || []).filter(item => item.type.startsWith('image/'));
      files.push(...images.map(item => item.getAsFile()).filter(Boolean));
      if (!files.length) {
        if (data.getData?.('text/plain')?.trim()) return;
        if (images.length) event.preventDefault();
        else if (!/<img\b/i.test(data.getData?.('text/html') || '')) return;
        return referenceNotice('未读到图片文件，请复制图片本身、粘贴截图或选择本地文件。', true);
      }
    }
    event.preventDefault();
    upload(files).catch(errorNotice);
  }
  async function download(all, versionId, index) {
    const shots = all ? completed() : [project.shots[index]];
    if (!shots.length || !shots[0].current) return toast('还没有可下载的成图。');
    const works = shots.map(shot => {
      const version = versionId ? findVersion(shot, versionId) : currentVersion(shot);
      return { title: shot.name + '-V' + (shot.versions.indexOf(version) + 1), mime: version.mime, image: workUrl(version.id) };
    });
    const link = document.createElement('a');
    link.download = all ? project.title + '.zip' : downloadName(works[0], index);
    if (all) {
      link.href = URL.createObjectURL(await downloadArchive(works));
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } else link.href = works[0].image;
    link.click();
  }

  async function click(button, target) {
    const { act, v } = button.dataset;
    const i = Number(button.dataset.i ?? selected), shot = project?.shots[i];
    if (act === 'standard') return normalMode();
    if (act === 'reload') return init();
    if (act === 'close') return dialog.close();
    if (saving || preparingRefs || !loaded) return;
    switch (act) {
      case 'home': full = drawer = false; break;
      case 'tasks': openTasks(); return;
      case 'dismiss': issue = ''; break;
      case 'dismissCandidate': candidateNotice = null; scheduleUiStateSave(); break;
      case 'openCandidates': candidateNotice = null; showCandidates(i); paint(); return;
      case 'sync': return openProject(project.id);
      case 'history': return historyList();
      case 'open':
      case 'new':
        dialog.close();
        if (act === 'new') drafts.delete(null);
        return openProject(act === 'open' ? v : null);
      case 'rename':
        return show('rename', '重命名项目', `<label class="field">项目名称<input id="projectTitle" maxlength="48" data-focus value="${esc(project.title)}"></label>`,
          close() + btn('saveTitle', '保存', '', 'primary', disabled()));
      case 'saveTitle': return command('rename', { title: $('#projectTitle').value });
      case 'layout':
        if (v === 'C' && layout !== 'C') {
          inspector = shot?.pending ? 'versions' : 'review';
          pin = !!shot && shotStatus(shot) === '待处理';
        }
        layout = v; mobilePane = 'canvas'; full = drawer = false;
        break;
      case 'talk': return jumpToChat();
      case 'drawer': drawer = !drawer; break;
      case 'inspect': inspector = v; pin = v === 'review' && shotStatus(shot) === '待处理'; break;
      case 'filter': filter = v; break;
      case 'full': full = !full; break;
      case 'grid':
      case 'map': mosaic = act === 'grid'; break;
      case 'fit': return canvas.fit();
      case 'plus':
      case 'minus': return canvas.scale(act === 'plus' ? .1 : -.1);
      case 'prev':
      case 'next': selected = (selected + (act === 'prev' ? -1 : 1) + project.shots.length) % project.shots.length; pin = false; break;
      case 'select':
        if (shot.candidates && !v) return showCandidates(i);
        if (target.closest('[data-open]') || (i === selected && layout === 'B' && shot.current)) return enlarge(i, v);
        selected = i;
        pin = inspector === 'review' && layout === 'C' && shotStatus(shot) === '待处理';
        if (layout === 'A' && v) {
          pickedId = draft.source = v;
          draft.index = i;
          draft.reference = null;
          paint();
          if (!mobile.matches && !full) $('#words').focus({ preventScroll: true });
          return;
        }
        break;
      case 'enlarge': return enlarge(i, v);
      case 'more':
        return show('more', shot.name, `<div class="option-list">${btn('enlarge','放大查看','expand')}${btn('edit','创建新版本','edit')}
          ${btn('plan','创作计划','plan')}${btn('zip','下载套图','download')}</div>`);
      case 'download': return download(false, v, i);
      case 'zip': return download(true);
      case 'settings':
        await refreshProjects();
        if (root && loaded) settings();
        return;
      case 'saveSettings': return command('settings', { imageModel: $('#imageModel').value, quality: $('#quality').value, autoReview: $('#autoReview').checked });
      case 'costs':
        return show('costs', '项目用量', `<div class="form">${[['chat','对话与规划'],['image','图片生成与精修'],['review','AI 质检'],['recommend','候选图推荐'],['summary','连线摘要']].map(([key, title]) =>
          `<div class="lineprice"><span>${title}</span><b>${money(project.fees[key] || 0)}</b></div>`).join('')}
          <div class="sum"><span>已知费用合计</span><strong>${money(total())}</strong></div>
          <p class="tiny">按模型返回的用量和已知单价估算，最终以供应商账单为准。${project.fees.unpriced ? '另有 ' + project.fees.unpriced + ' 笔缺少用量或单价，未计入合计。' : ''}</p></div>`);
      case 'toggleRefs': showRefs = !showRefs; break;
      case 'retryUpload': return upload();
      case 'cancelUpload':
        delete draft.uploads;
        issue = '';
        return jumpToChat();
      case 'upload': dialog.close(); $('#files').click(); return;
      case 'editUpload': return $('#editFiles').click();
      case 'unstage':
        stagedRefs.splice(Number(v), 1);
        referenceNotice('');
        return renderEditRefs();
      case 'removeRef': {
        const inHistory = project.messages.some(message => message.refs?.some(ref => ref.id === v)) ||
          project.shots.some(item => [...item.versions, ...(item.candidates?.items || [])].some(version => version.inputs?.refs.includes(v)));
        if (!inHistory && !editPanel()) return command('detach', { ref: v });
        const strip = button.closest('.refs');
        strip.parentElement.querySelector('.confirm-ref')?.remove();
        const number = project.refs.findIndex(ref => ref.id === v) + 1;
        strip.insertAdjacentHTML('afterend', `<div class="confirm-ref" role="alert"><p>从项目移除参考图 ${number}？${inHistory ? '历史消息和版本将不再引用它，已有成图会保留。' : '移除后立即生效。'}</p>
          ${btn('cancelRemove', '取消', '', 'quiet small')}${btn('detach', '确认移除', '', 'small', `data-v="${v}"`)}</div>`);
        strip.nextElementSibling.querySelector('[data-act=cancelRemove]').focus();
        return;
      }
      case 'cancelRemove': return button.closest('.confirm-ref').remove();
      case 'reference': {
        const ref = project.refs.find(item => item.id === v);
        if (!ref) return;
        return show('reference', '参考图用途', `<div class="form"><img class="reference-preview" alt="参考图预览" src="${refUrl(v)}">
          ${field('role', '用于参考', REFERENCE_ROLES, ref.role)}<p class="tiny">更改用途后，后续对话和出图将使用新设置。移除会同步清除本项目历史消息中的这张参考图。</p></div>`,
          btn('detach','移除参考图','','quiet',`data-v="${v}" ${disabled()}`) + btn('role','保存用途','','primary',`data-v="${v}" ${disabled()}`));
      }
      case 'role': return command('role', { ref: v, role: $('#role').value });
      case 'detach': return command('detach', { ref: v });
      case 'mention': return mention();
      case 'quoteRef':
      case 'quote':
        dialog.close();
        draft.text = draft.text.replace(/@$/, '');
        draft.reference = act === 'quoteRef' ? v : null;
        draft.index = act === 'quote' ? i : null;
        pickedId = draft.source = act === 'quote' ? v || shot.current : null;
        if (act === 'quote') selected = i;
        return jumpToChat();
      case 'unquote': pickedId = draft.source = draft.index = draft.reference = null; return jumpToChat();
      case 'example': draft.text = examplePrompts[i][1]; return jumpToChat();
      case 'retryText': {
        const message = project.messages.findLast(item => item.role === 'user');
        draft.text = message.text;
        draft.index = message.index;
        draft.reference = message.reference;
        pickedId = draft.source = message.source;
        if (message.index != null) selected = message.index;
        return jumpToChat();
      }
      case 'send': {
        if (!draft.text.trim()) return $('#words')?.focus();
        const number = draft.text.match(/(?:@(?:图\s*)?|第\s*|图\s*)([1-4一二三四])(?:\s*张)?/);
        const reference = project.refs.find(ref => ref.id === draft.reference)?.id;
        const index = draft.index ?? (number && Math.max('1234'.indexOf(number[1]), '一二三四'.indexOf(number[1])));
        await command('message', { text: draft.text, reference, index: !reference && project.shots[index] ? index : null, source: draft.source });
        if (root && $('#thread')) $('#thread').scrollTop = $('#thread').scrollHeight;
        return;
      }
      case 'stop': return command('stop');
      case 'plan': return plan();
      case 'prompt': return promptEditor(i, v);
      case 'saveShot': return command('shot', { index: i, name: $('#shotName').value, prompt: $('#shotPrompt').value, ratio: $('#ratio').value });
      case 'copy':
        await navigator.clipboard.writeText($('#shotPrompt').value);
        button.textContent = '已复制';
        return;
      case 'generate': {
        const failure = shot?.error ? failedImageJob(shot) : null;
        if (failure && project.run?.action === 'edit') return edit(i, failure.instruction || '', failure.source || shot.current, failure);
        if (failure && project.run?.action === 'reroll') return reroll(i, failure.source || shot.current, failure);
        return confirmImages(v, i);
      }
      case 'run': return command('generate', { scope: v, index: i, ...confirmation, autoRecommend: $('#autoRecommend').checked, summarize: summarize(), confirm: true });
      case 'candidates': showCandidates(i); paint(); return;
      case 'inspectPick': {
        const item = shot.candidates.items.find(item => item.id === v);
        return show('inspectPick', '候选图 ' + (shot.candidates.items.indexOf(item) + 1),
          `<div class="lightbox dots"><div class="lightimage" style="--ratio:${aspect(shot, item)}">${picture(shot, item)}</div></div>`,
          btn('candidates', '返回选图', 'left', '', attr(i)) + btn('togglePick', selections.get(shot.candidates.id).ids.has(v) ? '取消勾选' : '勾选这张', 'check', 'primary', `${attr(i)} data-v="${v}"`), 'large-modal');
      }
      case 'togglePick':
      case 'pickAll':
      case 'pickNone':
      case 'usePicks': {
        const batch = shot.candidates, { ids } = selections.get(batch.id);
        if (act === 'togglePick') ids.has(v) ? ids.delete(v) : ids.add(v);
        if (act === 'pickNone') ids.clear();
        if (act === 'pickAll') batch.items.forEach(item => ids.add(item.id));
        if (act === 'usePicks') batch.recommendations.forEach(item => ids.add(item.id));
        if (dialog.dataset.kind === 'inspectPick') return showCandidates(i);
        return updateSelection(i);
      }
      case 'recommend':
        return show('recommend', 'AI 推荐候选图', `<p>${esc(modelName(config.model))} 将对比这批 ${shot.candidates.items.length} 张候选图，最多推荐 ${recommendationLimit(shot.candidates.items.length)} 张，并说明理由。</p>
          <p class="tiny">按模型实际用量计费。推荐不会改变已勾选的图片，也不会自动保留。</p>`,
          btn('candidates', '返回选图', '', '', attr(i)) + btn('runRecommend', '确认推荐', 'ai', 'primary', attr(i)));
      case 'runRecommend':
        if (await command('recommend', { index: i, batchId: shot.candidates.id, confirm: true })) showCandidates(i);
        return;
      case 'discardPicks':
        return show('discardPicks', '这批图都不加入画布？', '<p>所有候选图仍可在「我的作品」查看，本次生成用量不变。</p>',
          btn('candidates', '返回选图', '', '', attr(i)) + btn('discardBatch', '确认不保留', '', 'primary', attr(i)));
      case 'discardBatch':
      case 'keep': {
        const batchId = shot.candidates.id, choice = selections.get(batchId), discard = act === 'discardBatch';
        const saved = await command('keep', { index: i, batchId, workIds: discard ? [] : [...choice.ids], discard,
          current: discard ? undefined : choice.current, summarize: !discard && choice.summarize, confirm: true });
        if (saved && !busy() && awaiting() >= 0) showCandidates(awaiting());
        return;
      }
      case 'edge': return showEdge(i, v);
      case 'summary': {
        const count = v ? 1 : Math.min(MAX_IMAGE_COUNT, missingSummaries(project.shots).length);
        return show('summary', 'AI 总结连线', `<p>将用 ${esc(modelName(config.model))} 对比 ${count} 条连线的前后图片，生成简短的变更摘要并保存在画布上。</p>
          <p class="tiny">只分析已有图片，按对话模型实际用量计费。不会生成新图或更改采用的版本。</p>`,
          close() + btn('runSummary', '确认总结 ' + count + ' 条', 'ai', 'primary', v ? `data-v="${v}"` : ''));
      }
      case 'runSummary': return command('summary', { workId: v, confirm: true });
      case 'review':
      case 'versions': return openReport(i, act);
      case 'check': return showCheck([i]);
      case 'checkAll': return showCheck(project.shots.filter(needsReview).map(at));
      case 'runCheck': return command('review', { indexes: v.split(',').map(Number), confirm: true });
      case 'approve': return command('approve', { index: i, workId: shot.current });
      case 'pin':
        pin = !pin;
        if (dialog.open) {
          $('.review-image').innerHTML = picture(shot) + marker(shot);
          button.textContent = pin ? '隐藏标记' : '定位问题';
        }
        break;
      case 'proposal': return edit(i, project.proposal.instruction, project.proposal.source);
      case 'fix': return edit(i, currentVersion(shot).review.suggestion, shot.current);
      case 'edit': return edit(i, '', v);
      case 'reroll': return reroll(i, v);
      case 'runReroll': return command('reroll', { index: i, source: v, ...confirmation, autoRecommend: $('#autoRecommend').checked, confirm: true });
      case 'runEdit': {
        const instruction = $('#instruction');
        if (!instruction.value.trim()) {
          instruction.focus();
          return referenceNotice('请填写修改要求。', true);
        }
        return command('edit', { index: i, source: v, instruction: instruction.value,
          ...confirmation, autoRecommend: $('#autoRecommend').checked, summarize: summarize(), confirm: true });
      }
      case 'compare': compareMode = 'split'; return compare(i, v);
      case 'sideBySide':
      case 'slider': compareMode = act === 'slider' ? 'slider' : 'split'; return compare(i, compareId);
      case 'version': pin = false; return command('version', { index: i, workId: v });
      default: return;
    }
    paint();
  }

  function errorNotice(error) {
    if (!root) return;
    if (dialog.open) dialog.querySelector('.form-error').textContent = error.message;
    else toast(error.message);
  }
  function resize() {
    if (root && loaded) { full = drawer = false; paint(); }
  }
  function mount(host) {
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<link rel="stylesheet" href="agent.css"><div id="app"><div class="load-info" role="status">正在打开创作项目…</div></div>
      <input hidden type="file" id="files" accept="image/png,image/jpeg,image/webp" multiple><dialog aria-labelledby="dialogTitle"></dialog>`;
    app = $('#app');
    dialog = $('dialog');
    dialog.addEventListener('close', () => {
      if (dialog && !dialog.open) {
        stagedRefs = [];
        $('#editRefs')?.replaceChildren();
      }
    });
    mobile = host.ownerDocument.defaultView.matchMedia('(max-width:760px)');
    mobile.addEventListener('change', resize);
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-act]');
      if (button && !button.disabled) click(button, event.target).catch(errorNotice);
      if (event.target === dialog && event.target.open) {
        const box = dialog.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
      }
    });
    root.addEventListener('input', ({ target }) => {
      if (target.id === 'words') { draft.text = target.value; scheduleUiStateSave(); }
      if (target.matches('.scrubrange')) target.closest('.scrubinner').style.setProperty('--split', target.value + '%');
    });
    root.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.target.id === 'words' && !event.shiftKey && event.key === 'Enter') {
        event.preventDefault();
        if (!busy()) $('[data-act="send"]').click();
      } else if (event.target.id === 'words' && event.key === '@' && (project.shots.length || project.refs.length)) {
        event.preventDefault();
        mention();
      } else if (event.target.id === 'projectTitle' && event.key === 'Enter') {
        event.preventDefault();
        $('[data-act="saveTitle"]').click();
      } else if (event.key === 'Escape' && !dialog.open && (full || drawer)) {
        full = drawer = false;
        paint();
      }
    });
    root.addEventListener('change', ({ target }) => {
      if (target.id === 'primaryPick' || target.id === 'pickSummary') {
        const choice = selections.get(project.shots[target.dataset.i].candidates.id);
        if (target.id === 'primaryPick') choice.current = target.value;
        else choice.summarize = target.checked;
      }
      if (target.id === 'imageModel') {
        const choices = getConfig().models.find(row => row.id === target.value).qualities;
        const previous = $('#quality').value;
        $('#qualityField').innerHTML = field('quality', '生成画质', choices, choices.includes(previous) ? previous : 'high', quality);
      }
      if (target.id === 'auto') command('settings', { ...project.settings, autoReview: target.checked }).catch(errorNotice);
      if (target.id === 'files' || target.id === 'editFiles') {
        const files = Array.from(target.files);
        target.value = '';
        upload(files).catch(errorNotice);
      }
    });
    root.addEventListener('dragover', event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      if (!dialog.open || editPanel()) (dialog.open ? dialog : app).classList.add('filedrop');
    });
    root.addEventListener('dragleave', event => {
      if (root.contains(event.relatedTarget)) return;
      (dialog.open ? dialog : app).classList.remove('filedrop');
    });
    root.addEventListener('drop', event => {
      (dialog.open ? dialog : app).classList.remove('filedrop');
      if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      receiveImages(event);
    });
    root.addEventListener('paste', receiveImages);
    root.addEventListener('error', ({ target }) => {
      if (target.tagName === 'IMG') {
        target.alt = '原图已删除或暂时无法读取';
        target.classList.add('unavailable');
      }
    }, true);
    init();
  }
  function unmount() {
    epoch++;
    releasePreviews();
    mobile?.removeEventListener('change', resize);
    canvas.detach();
    dialog?.close();
    loaded = saving = syncing = preparingRefs = false;
    stagedRefs = [];
    candidateNotice = null;
    uiStateSaveQueued = false;
    uiStateRemoteSaving = false;
    uiStateRemotePending = null;
    root = app = dialog = null;
  }
  function reset() {
    unmount();
    drafts.clear();
    selections.clear();
    project = config = null;
    projects = [];
    draft = { text: '', index: null };
    layout = 'A';
    uiState = null;
    uiStateRemote = false;
    uiStateRemotePending = null;
    uiStateMessage = '';
  }
  return { mount, unmount, reset, observe };
}
