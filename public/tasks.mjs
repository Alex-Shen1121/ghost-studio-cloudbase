const ACTIVE_STATES = new Set(['queued', 'submitting', 'unknown', 'running', 'saving']);

export const activeTask = task => ACTIVE_STATES.has(task?.state);

const phaseAliases = new Map([
  ['queue', '排队'], ['queued', '排队'], ['pending', '排队'], ['submitted', '排队'], ['排队', '排队'], ['排队中', '排队'],
  ['plan', '计划'], ['planning', '计划'], ['proposal', '计划'], ['chat', '计划'], ['规划', '计划'], ['对话与规划', '计划'],
  ['main', '主视觉'], ['mainvisual', '主视觉'], ['hero', '主视觉'], ['primary', '主视觉'], ['主视觉', '主视觉'],
  ['derivative', '衍生图'], ['derivatives', '衍生图'], ['detail', '衍生图'], ['secondary', '衍生图'], ['child', '衍生图'], ['衍生图', '衍生图'], ['派生图', '衍生图'],
  ['recommend', '推荐'], ['recommendation', '推荐'], ['candidate', '推荐'], ['候选', '推荐'], ['推荐', '推荐'],
  ['review', '质检'], ['quality', '质检'], ['qualitycheck', '质检'], ['qa', '质检'], ['质检', '质检'],
  ['save', '保存'], ['saving', '保存'], ['persist', '保存'], ['persisting', '保存'], ['保存', '保存'],
  ['failed', '失败'], ['failure', '失败'], ['error', '失败'], ['失败', '失败'],
  ['done', '完成'], ['complete', '完成'], ['completed', '完成'], ['完成', '完成'],
]);

const phaseFields = ['phase', 'stage', 'step', 'progressStage', 'jobPhase'];

function phaseValue(value) {
  if (value && typeof value === 'object') value = value.key ?? value.id ?? value.name ?? value.label;
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase().replace(/[\s_-]+/g, '');
  return phaseAliases.get(key) || phaseAliases.get(value.trim()) || null;
}

function explicitPhase(task) {
  for (const field of phaseFields) {
    const value = phaseValue(task?.[field]);
    if (value) return value;
  }
  const progress = task?.progress;
  return phaseValue(progress?.phase ?? progress?.stage ?? progress?.step);
}

export function taskStage(task = {}) {
  if (task.state === 'failed') return '失败';
  if (task.state === 'saving') return '保存';
  return explicitPhase(task) || ({ queued: '排队', submitting: '排队', unknown: '状态待确认' })[task.state] || null;
}

export const taskPhase = taskStage;

const stateLabels = {
  queued: '已提交', submitting: '正在提交', unknown: '状态待确认', running: '正在生成',
  saving: '正在保存', done: '已完成', failed: '未完成', stopped: '已停止',
};

export const taskLabel = task => {
  const state = task?.state;
  const stage = taskStage(task);
  const explicit = explicitPhase(task);
  const base = stateLabels[state] || '正在同步';
  if (state === 'failed') return stage === '失败' ? '未完成 · 失败' : '未完成 · ' + (stage || '失败');
  if (task?.kind === 'agent' && activeTask(task)) {
    if (state === 'queued') return stage && stage !== '排队' ? '排队中 · ' + stage : '排队中';
    if (state === 'submitting') return '正在提交';
    if (state === 'unknown') return '状态待确认';
    if (state === 'saving') return '正在保存';
    return stage ? '正在创作 · ' + stage : '正在创作';
  }
  if (task?.kind === 'analysis' && state === 'running') {
    return stage && !['排队', '保存'].includes(stage) ? '正在反推 · ' + stage : '正在反推';
  }
  return stage && (!['保存', '完成', '状态待确认'].includes(stage) && (stage !== '排队' || explicit)) ? base + ' · ' + stage : base;
};

function finiteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim() || !/^-?(?:\d+\.?\d*|\.\d+)$/.test(value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function firstNumber(values) {
  for (const value of values) {
    const number = finiteNumber(value);
    if (number != null) return number;
  }
  return null;
}

function currencyOf(task) {
  const value = task?.currency || task?.costCurrency || task?.billing?.currency || task?.cost?.currency || 'USD';
  return typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : 'USD';
}

export function formatTaskCost(amount, currency = 'USD') {
  if (!Number.isFinite(amount)) return '费用未知';
  const code = String(currency || 'USD').toUpperCase();
  const symbol = ({ USD: '$', CNY: '¥', RMB: '¥', EUR: '€', GBP: '£', JPY: '¥' })[code];
  const value = amount > 0 && amount < .001 ? '< ' + (symbol || code + ' ') + '0.001' : (symbol || code + ' ') + amount.toFixed(amount < .1 ? 3 : 2);
  return value;
}

function billingPending(task) {
  const status = String(task?.billingState ?? task?.billingStatus ?? task?.billing?.state ?? task?.billing?.status ?? '').toLowerCase();
  return task?.billingPending === true || task?.costPending === true || task?.usagePending === true ||
    ['pending', 'in_flight', 'in-flight', 'processing', 'unsettled'].includes(status);
}

function billingUnknown(task) {
  const status = String(task?.costStatus ?? task?.billingState ?? task?.billingStatus ?? task?.billing?.state ?? task?.billing?.status ?? '').toLowerCase();
  return ['unknown', 'unpriced', 'unavailable'].includes(status);
}

export function taskCost(task = {}) {
  const cost = task.cost && typeof task.cost === 'object' ? task.cost : {};
  const billing = task.billing && typeof task.billing === 'object' ? task.billing : {};
  const usage = task.usage && typeof task.usage === 'object' ? task.usage : {};
  const amount = firstNumber([
    task.costUsd, task.chargedUsd, task.spentUsd, task.actualCostUsd, task.feeUsd,
    task.amountUsd, task.priceUsd, cost.amountUsd, cost.amount, billing.amountUsd, billing.amount,
    usage.costUsd, usage.amountUsd, usage.cost, typeof task.cost === 'number' || typeof task.cost === 'string' ? task.cost : null,
  ]);
  const estimate = firstNumber([
    task.estimatedCostUsd, task.costEstimateUsd, task.estimatedFeeUsd, task.estimateUsd,
    cost.estimatedUsd, cost.estimateUsd, billing.estimatedUsd,
  ]);
  const currency = currencyOf(task);
  const pending = billingPending(task);
  if (amount != null) return {
    state: 'known', amount, currency, pending,
    label: formatTaskCost(amount, currency) + (pending ? ' · 计费处理中' : ''),
  };
  if (estimate != null) return {
    state: 'estimated', amount: null, estimate, currency, pending,
    label: '预计 ' + formatTaskCost(estimate, currency) + '，最终按用量结算',
  };
  if (billingUnknown(task)) return {
    state: 'unknown', amount: null, currency, pending: false, label: '费用未知，价格待核对',
  };
  if (pending || ['running', 'saving'].includes(task.state)) return {
    state: 'in-flight', amount: null, currency, pending: true, label: '计费处理中，费用待确认',
  };
  return {
    state: 'unknown', amount: null, currency, pending: false,
    label: ['done', 'failed', 'stopped'].includes(task.state) ? '费用未知，价格待核对' : '费用待确认',
  };
}

function candidateCount(task) {
  const candidates = task?.candidates;
  return firstNumber([
    task?.candidateCount, task?.returnedCandidates, task?.candidatesReturned,
    Array.isArray(candidates) ? candidates.length : candidates?.returned ?? candidates?.count ?? candidates?.items?.length,
  ]);
}

function candidateNotice(task) {
  if (typeof task?.candidateNotice === 'string' && task.candidateNotice.trim()) return task.candidateNotice.trim();
  const count = candidateCount(task);
  return count > 0 ? `${count} 张候选图已到达，请选择要保留的图片` : '';
}

function progressValue(value) {
  if (value == null || typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value !== 'object') return null;
  const current = finiteNumber(value.current ?? value.completed ?? value.done);
  const total = finiteNumber(value.total ?? value.count ?? value.target);
  return current != null && total != null ? `${current}/${total}` : null;
}

function normalizeTask(task = {}) {
  const value = task && typeof task === 'object' ? task : {};
  const state = typeof value.state === 'string' && value.state ? value.state : 'unknown';
  const cost = taskCost({ ...value, state });
  const candidate = candidateNotice(value);
  const originalNotice = typeof value.notice === 'string' ? value.notice.trim() : '';
  const noticeParts = [originalNotice, candidate, cost.label].filter(Boolean);
  const notice = [...new Set(noticeParts)].join(' · ');
  return {
    ...value,
    state,
    kind: value.kind || 'image',
    workIds: Array.isArray(value.workIds) ? value.workIds : [],
    count: Number.isFinite(Number(value.count)) ? Number(value.count) : 1,
    progress: progressValue(value.progress),
    phase: value.phase ?? value.stage ?? null,
    phaseLabel: taskStage({ ...value, state }),
    costInfo: cost,
    costState: cost.state,
    costLabel: cost.label,
    candidateCount: candidateCount(value) ?? 0,
    candidateNotice: candidate,
    notice,
  };
}

export const normalizeTaskSnapshot = normalizeTask;

export function createTaskCenter({ request, onChange = () => {}, onFinished = async () => {}, onCandidate = async () => {}, schedule = setTimeout, cancel = clearTimeout, visible = () => globalThis.document?.visibilityState !== 'hidden' }) {
  let tasks = [], error = '', loading = false, epoch = 0, timer, enabled = false, initialized = false;
  let inFlight = null, openedAt = Date.now(), failures = 0, maxActive = 3, candidateArrivals = [];
  const snapshot = () => ({ tasks, error, loading, activeCount: tasks.filter(task => activeTask(task) && !['agent', 'analysis'].includes(task.kind)).length, analysisActiveCount: tasks.filter(task => activeTask(task) && task.kind === 'analysis').length, agentActiveCount: tasks.filter(task => activeTask(task) && task.kind === 'agent').length, totalActiveCount: tasks.filter(activeTask).length, maxActive, candidateArrivals });
  const emit = () => onChange(snapshot());
  function plan() {
    cancel(timer);
    if (enabled && visible() && tasks.some(activeTask)) timer = schedule(() => refresh(), Math.min(5000 * 2 ** failures, 30000));
  }
  async function refresh() {
    if (!enabled) return;
    if (!visible()) { cancel(timer); return; }
    if (inFlight) return inFlight;
    const currentEpoch = epoch;
    loading = true; emit();
    inFlight = (async () => {
      try {
        const result = await request('tasks');
        if (epoch !== currentEpoch) return;
        const rows = Array.isArray(result?.tasks) ? result.tasks : [];
        const previous = new Map(tasks.map(task => [task.id, task]));
        const normalized = rows.map(normalizeTask);
        const arrivals = normalized.filter(task => {
          const before = previous.get(task.id);
          return task.candidateCount > 0 && (!before || task.candidateCount > (before.candidateCount || 0));
        });
        const ids = new Set(normalized.map(task => task.id));
        tasks = [...normalized, ...tasks.filter(task => task.local && !ids.has(task.id))];
        if (Number.isFinite(Number(result?.maxActive)) && Number(result.maxActive) > 0) maxActive = Number(result.maxActive);
        candidateArrivals = arrivals;
        for (const task of arrivals) task.candidateNotice = `${task.candidateCount} 张候选图已到达，请选择要保留的图片`;
        error = ''; failures = 0;
        const finished = initialized ? tasks.filter(task => !activeTask(task) && (activeTask(previous.get(task.id) || {}) || (!previous.has(task.id) && task.started >= openedAt))) : [];
        initialized = true;
        emit();
        if (arrivals.length) await onCandidate(arrivals);
        if (finished.length) await onFinished(finished);
      } catch (failure) {
        if (epoch === currentEpoch) { error = failure?.message || '任务同步失败，请稍后重试。'; failures = Math.min(failures + 1, 3); }
      } finally {
        if (epoch === currentEpoch) { loading = false; inFlight = null; emit(); plan(); }
      }
    })();
    return inFlight;
  }
  return {
    snapshot, refresh,
    start() { enabled = true; openedAt = Date.now(); return refresh(); },
    add(task) { tasks = [normalizeTask({ ...task, local: true }), ...tasks.filter(row => row.id !== task.id)]; initialized = true; emit(); plan(); },
    stop() { epoch++; enabled = false; cancel(timer); tasks = []; error = ''; loading = false; initialized = false; inFlight = null; failures = 0; maxActive = 3; candidateArrivals = []; },
  };
}
