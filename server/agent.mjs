import { createHash, createHmac } from 'node:crypto';
import { ApiError, safeErrorDetails } from './errors.mjs';
import { decodeReference } from './prompt-factory.mjs';
import { activeApiKey } from './provider.mjs';
import { readTask, TASK_LIFETIME } from './tasks.mjs';
import { agentConfig, askAgent, loadAgentImages, validateShot } from './agent-model.mjs';
import { countError, MAX_IMAGE_COUNT, modelCapabilities } from '../public/image-options.mjs';
import { MAX_REFERENCE_PAYLOAD } from '../public/media-options.mjs';
import { imageOutput } from './image-output.mjs';
import { currentVersion, findVersion, MAX_AGENT_REFS, missingSummaries, needsReview, outputDefaults, recommendationLimit, REFERENCE_ROLES } from '../public/agent-options.mjs';

const projectKey = (owner, id) => `projects/${owner}/${id}.json`;
const uuid = () => crypto.randomUUID();
const missing = () => new ApiError(404, 'project_missing', '项目不存在或无权访问。');
const conflict = () => new ApiError(409, 'project_conflict', '项目已有更新，请核对最新内容后重试。');
const invalid = message => new ApiError(400, 'invalid_agent_request', message);
const active = job => ['blocked', 'queued', 'running', 'unknown'].includes(job.state);
const runBusy = project => ['queued', 'running', 'saving', 'submitting', 'unknown'].includes(project?.activity?.state);
const queuedTime = 15 * 60_000;
const now = () => Date.now();

// 旧项目只保存 jobs。图节点沿用同一组对象，写入 graph 只增加依赖和版本信息，避免要求一次性迁移。
function runJobs(run) {
  if (Array.isArray(run?.jobs) && run.jobs.length) return run.jobs;
  if (Array.isArray(run?.nodes) && run.nodes.length) return run.nodes;
  return Array.isArray(run?.graph?.nodes) ? run.graph.nodes : [];
}

function graphView(nodes) {
  return nodes.map(node => ({ id: node.id, dependsOn: [...(node.dependsOn || [])] }));
}

/**
 * 将旧版平面 jobs 编译为带依赖的运行图。传入项目、run 或 jobs 数组均可。
 * 依赖只在没有显式声明时推断，方便未来节点类型继续扩展。
 */
export function compileRun(value, options = {}) {
  const project = value && !Array.isArray(value) && (value.run || value.shots || value.activity) ? value : null;
  const run = project ? (project.run || { jobs: [] }) : Array.isArray(value) ? { jobs: value } : value || { jobs: [] };
  const source = runJobs(run);
  const nodes = source.map(item => ({ ...item, nodeId: item.nodeId || item.id, attempts: item.attempts || [] }));
  const images = new Map(nodes.filter(node => node.kind === 'image').map(node => [node.index, node]));
  for (const node of nodes) {
    if (Array.isArray(node.dependsOn)) {
      node.dependsOn = [...new Set(node.dependsOn)];
      continue;
    }
    const dependencies = [];
    if (node.kind === 'image' && node.index > 0 && images.get(0) && options.mainRequired !== false) dependencies.push(images.get(0).id);
    if (['recommend', 'review'].includes(node.kind) && images.get(node.index)) dependencies.push(images.get(node.index).id);
    if (node.kind === 'summary') dependencies.push(...nodes.filter(item => item.kind === 'image').map(item => item.id));
    node.dependsOn = [...new Set(dependencies)];
  }
  const byId = new Map(nodes.map(node => [node.id, node])), order = [], visiting = new Set(), visited = new Set();
  const visit = node => {
    if (visiting.has(node.id)) throw invalid('任务依赖存在循环。');
    if (visited.has(node.id)) return;
    visiting.add(node.id);
    for (const dependency of node.dependsOn || []) {
      const parent = byId.get(dependency);
      if (!parent) throw invalid('任务依赖节点不存在。');
      visit(parent);
    }
    visiting.delete(node.id); visited.add(node.id); order.push(node.id);
  };
  nodes.forEach(visit);
  const result = { ...run, version: Math.max(2, Number(run.version) || 0), jobs: nodes, order, graph: { version: 1, order, nodes: graphView(nodes) } };
  if (project) project.run = result;
  return result;
}

function dependencyState(project, node) {
  const nodes = runJobs(project.run), byId = new Map(nodes.map(item => [item.id, item]));
  const dependencies = (node.dependsOn || []).map(id => byId.get(id)).filter(Boolean);
  if (dependencies.some(item => ['failed', 'unknown', 'skipped'].includes(item.state))) return 'failed';
  if (dependencies.some(item => item.state !== 'done')) return 'waiting';
  return 'ready';
}

/** 推进运行图，只返回本轮需要投递的节点。已停止或依赖失败的节点绝不入队。 */
export function advanceRun(project) {
  project.shots ||= [];
  if (!project.run) project.run = { jobs: [] };
  const run = compileRun(project);
  const jobs = runJobs(run), stopped = Boolean(run.stopped), ready = [];
  const images = jobs.filter(job => job.kind === 'image');
  if (stopped) for (const job of jobs) {
    if (['blocked', 'queued'].includes(job.state)) { job.state = 'skipped'; job.skipReason = 'run_stopped'; }
  }
  for (const job of jobs.filter(item => item.state === 'blocked')) {
    const dependency = dependencyState(project, job);
    if (dependency === 'failed') {
      job.state = 'skipped';
      job.skipReason = 'dependency_failed';
      continue;
    }
    if (dependency !== 'ready') continue;
    // 推荐只等待本节点的成图。批次可能只保存了部分结果，按实际张数决定是否调用模型。
    if (job.kind === 'recommend') {
      if (images.some(item => item.index === job.index && active(item))) continue;
      const batch = project.shots[job.index]?.candidates;
      if (!batch || !recommendationLimit(batch.items.length)) { job.state = 'skipped'; continue; }
    } else if (job.kind === 'summary') {
      if (images.some(active)) continue;
      job.targets = job.targets || images.filter(image => image.state === 'done' && image.count === 1)
        .map(image => project.shots[image.index].versions.at(-1)).filter(version => version?.parentId).map(version => version.id);
      if (!job.targets.length) { job.state = 'skipped'; continue; }
    } else {
      if (job.kind === 'review' && images.some(active)) continue;
      if (job.kind === 'image' && images.some(item => item.index === 0 && active(item) && item.id !== job.id)) continue;
      if (!['image', 'review', 'chat'].includes(job.kind)) {
        // 未知节点只由依赖图控制，给后端扩展保留独立并行 seam。
      } else {
        const shot = project.shots[job.kind === 'image' ? 0 : job.index];
        if (!shot?.current && !['image', 'chat'].includes(job.kind)) { job.state = 'skipped'; continue; }
      }
    }
    if (stopped) { job.state = 'skipped'; job.skipReason = 'run_stopped'; continue; }
    job.state = 'queued';
    job.expires = now() + queuedTime;
    ready.push(job);
  }
  const remaining = jobs.filter(active);
  const failed = jobs.find(job => !job.superseded && job.state === 'failed');
  const unknown = jobs.find(job => !job.superseded && job.state === 'unknown');
  const activity = project.activity ||= { started: now() };
  activity.state = remaining.length ? (remaining.some(job => job.state === 'running') ? 'running' : unknown ? 'unknown' : 'queued') : failed ? 'failed' : 'done';
  if (remaining.length) {
    const expiries = remaining.filter(job => job.state !== 'blocked' && Number.isFinite(job.expires)).map(job => job.expires);
    if (expiries.length) activity.expires = Math.min(...expiries);
  } else activity.completed = now();
  activity.message = failed?.error || unknown?.error || (stopped ? '已停止后续任务' : '');
  activity.progress = `${jobs.filter(job => job.state === 'done').length}/${jobs.length}`;
  run.jobs = jobs;
  run.graph = { version: 1, order: run.order || jobs.map(job => job.id), nodes: graphView(jobs) };
  return ready;
}

function display(project, revision) {
  const { run, requests, ...visible } = project;
  if (visible.ui !== undefined) visible.ui = storedUiState(visible.ui);
  if (run) {
    const { authVersion, ...progress } = run;
    visible.run = progress;
  }
  return { ...visible, revision };
}

const UI_STATE_LIMIT = 128 * 1024;
const forbiddenUiKey = key => /(?:dataurl|base64|bytes|blob|binary|filecontent|imagecontent|^(?:image|photo|thumbnail)$)/i.test(key);
function validateUiState(value) {
  if (value === undefined) return {};
  const walk = (item, key = '') => {
    if (forbiddenUiKey(key) || (typeof item === 'string' && /^data:image\//i.test(item))) throw invalid('草稿只能保存文本、编号和布局信息，不能保存图片内容。');
    if (item === null || ['string', 'number', 'boolean'].includes(typeof item)) return item;
    if (Array.isArray(item)) return item.map(child => walk(child));
    if (typeof item !== 'object') throw invalid('草稿数据格式不正确。');
    return Object.fromEntries(Object.entries(item).map(([name, child]) => [name, walk(child, name)]));
  };
  const result = walk(value);
  if (Buffer.byteLength(JSON.stringify(result)) > UI_STATE_LIMIT) throw invalid('草稿内容过大，请精简后再保存。');
  return result;
}
function storedUiState(value) {
  try {
    const result = validateUiState(value);
    return result && typeof result === 'object' && !Array.isArray(result) ? result : { version: 1 };
  } catch {
    return { version: 1 };
  }
}
function uiStateValue(input) {
  if (input.value !== undefined) return validateUiState(input.value);
  if (input.state !== undefined) return validateUiState(input.state);
  const value = {};
  if (input.draft !== undefined) value.draft = input.draft;
  if (input.candidates !== undefined) value.candidates = input.candidates;
  if (input.layout !== undefined) value.layout = input.layout;
  return validateUiState(value);
}
async function saveUiState(env, owner, id, input) {
  const value = { version: 1, ...uiStateValue(input), updatedAt: now() };
  if (id) {
    const { project, revision } = await load(env.BUCKET, owner, id);
    if (input.revision !== revision) throw conflict();
    project.ui = value;
    const saved = await save(env.BUCKET, owner, project, revision);
    if (!saved) throw conflict();
    return { state: project.ui, revision: saved.etag, project: display(project, saved.etag) };
  }
  const key = `settings/agent-state-${owner}.json`, file = await env.BUCKET.get(key), current = file ? await file.json() : null;
  if ((input.revision || null) !== (file?.etag || null)) throw conflict();
  const saved = await env.BUCKET.put(key, JSON.stringify(value), {
    onlyIf: file ? { etagMatches: file.etag } : { etagDoesNotMatch: '*' },
    httpMetadata: { contentType: 'application/json' },
  });
  if (!saved) throw conflict();
  return { state: value, revision: saved.etag, previous: storedUiState(current) };
}
async function readUiState(env, owner) {
  const file = await env.BUCKET.get(`settings/agent-state-${owner}.json`);
  return { state: file ? storedUiState(await file.json()) : { version: 1 }, revision: file?.etag || null };
}
async function load(bucket, owner, id) {
  const file = await bucket.get(projectKey(owner, id));
  if (!file) throw missing();
  return { project: await file.json(), revision: file.etag };
}
async function save(bucket, owner, project, revision) {
  project.updated = now();
  return bucket.put(projectKey(owner, project.id), JSON.stringify(project), {
    onlyIf: revision ? { etagMatches: revision } : { etagDoesNotMatch: '*' },
  });
}

const uncertainAgentError = error => ['agent_connection', 'agent_timeout', 'agent_response_unknown'].includes(error?.code);
const attemptStatus = (status, error) => error ? (uncertainAgentError(error) ? 'unknown' : 'failed') : status;
const attemptRecord = (project, job) => ({
  id: uuid(), requestId: job.id, runId: project.run?.id || project.activity?.id || project.id,
  nodeId: job.nodeId || job.id, jobId: job.id, provider: job.kind === 'image' ? 'openai.images' : 'openai.responses',
  status: 'submitting', upstreamResponseId: null, startedAt: now(), completedAt: null,
  retryCount: Number(job.retryCount) || 0, retries: Number(job.retryCount) || 0,
});

function lineageFor(project, job, output = {}) {
  return {
    version: 1, runId: project.run?.id || project.activity?.id || project.id,
    nodeId: job.nodeId || job.id, jobId: job.id, requestId: job.id,
    model: job.output?.model || project.run?.config?.model || project.settings?.imageModel || null,
    planVersion: project.planVersion ?? null, sourceVersion: job.source || null,
    inputSnapshot: job.inputSnapshot || { index: job.index ?? null, source: job.source || null, instruction: job.instruction || null },
    output: { ids: Array.isArray(output) ? output.map(item => item.id).filter(Boolean) : [] },
    // 以运行起点作为稳定时间，旧队列重投没有 started 时也不会重写血缘。
    createdAt: project.activity?.started || job.started || 0,
  };
}

function feeAuthorization(project, job, usage) {
  const attempt = job.attempts?.at(-1) || { id: job.id, runId: project.run?.id || project.id, nodeId: job.nodeId || job.id, provider: 'openai' }, costUsd = Number.isFinite(usage?.costUsd) ? usage.costUsd : null;
  if (!usage) return null;
  const id = `fee-${attempt.id}`;
  project.feeAuthorizations ||= [];
  if (!project.feeAuthorizations.some(item => item.id === id)) project.feeAuthorizations.push({
    id, requestId: job.id, runId: attempt.runId, nodeId: attempt.nodeId, attemptId: attempt.id,
    provider: attempt.provider, status: costUsd === null ? 'unpriced' : 'authorized', costUsd, authorizedAt: now(), chargeEventId: usage.chargeEventId || null,
  });
  return id;
}

async function persistWorkLineage(bucket, owner, project, job, result) {
  if (!Array.isArray(result)) return;
  await Promise.all(result.filter(work => work?.id).map(async work => {
    const key = `works/${owner}/${work.id}.json`, file = await bucket.get(key);
    if (!file) return;
    const record = await file.json();
    if (record.lineage) return;
    const lineage = lineageFor(project, job, [work]);
    const feeAuthorizationId = job.feeAuthorizationId || null;
    await bucket.put(key, JSON.stringify({ ...record, lineage: { ...lineage, feeAuthorizationId } }), { onlyIf: { etagMatches: file.etag } });
  }));
}
async function persistWorkAdoption(bucket, owner, workIds, adoption) {
  await Promise.all(workIds.map(async id => {
    const key = `works/${owner}/${id}.json`, file = await bucket.get(key);
    if (!file) return;
    const record = await file.json();
    if (record.adoption) return;
    await bucket.put(key, JSON.stringify({ ...record, adoption }), { onlyIf: { etagMatches: file.etag } });
  }));
}

// 同一项目的子图和质检可能同时完成。只在版本冲突时重放状态合并，网络和模型调用在循环外。
async function updateJob(bucket, owner, projectId, jobId, change) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const { project, revision } = await load(bucket, owner, projectId);
    const job = project.run?.jobs.find(item => item.id === jobId);
    if (!job || !change(project, job)) return null;
    const ready = advance(project);
    const saved = await save(bucket, owner, project, revision);
    if (saved) return { project, ready };
  }
  throw conflict();
}

const advance = advanceRun;

function applyResult(project, job, result) {
  const shot = project.shots[job.index];
  if (job.kind === 'chat') {
    if (result.shots && project.shots.some(item => item.current || item.candidates)) throw invalid('已有成图的计划不能被覆盖。请引用图片修改，或新建项目。');
    if (result.proposal) {
      const target = project.shots[result.proposal.index];
      if (!target?.current || (job.index != null && result.proposal.index !== job.index)) throw invalid('未能定位要修改的图片，请使用 @ 引用目标成图。');
      project.proposal = { ...result.proposal, source: job.source ?? target.current };
    } else project.proposal = null;
    if (result.shots) {
      project.shots = result.shots.map(item => ({ ...item, versions: [] }));
      project.planVersion++;
      if (result.title && project.title === '未命名项目') project.title = result.title;
    }
    // 有效计划或修改建议可独立展示。仅附带说明为空时由服务端概括，不重发模型请求。
    const summary = result.reply || (result.shots ? `已整理 ${result.shots.length} 张图片的创作计划，请确认画面和比例。` : '已整理修改建议，请确认修改范围。');
    project.messages.push({ role: 'assistant', text: summary, time: now(), ...project.run.config,
      lineage: lineageFor(project, job) });
    if (!result.reply) job.replySource = 'summary';
  } else if (job.kind === 'recommend') {
    shot.candidates.recommendations = result;
    job.lineage = lineageFor(project, job);
  } else if (job.kind === 'summary') {
    for (const version of project.shots.flatMap(item => item.versions)) {
      if (result.has(version.id)) version.changeSummary = result.get(version.id);
    }
    job.lineage = lineageFor(project, job);
  } else if (job.kind === 'review') {
    const target = currentVersion(shot);
    target.review = { ...result, ...project.run.config, time: now() };
    target.accepted = false;
    job.lineage = lineageFor(project, job, [target]);
  } else {
    const original = (project.run.action === 'reroll' || job.action === 'reroll') ? findVersion(shot, job.source) : null;
    const refs = original?.inputs?.refs ?? project.refs.map(ref => ref.id);
    // 画布连线指向抽卡起点。实际传给生图服务的底图单独保留，连续抽卡也沿用同一输入。
    const lineage = lineageFor(project, job, result);
    const previousLineage = new Map((shot.candidates?.id === job.id ? shot.candidates.items : []).map(item => [item.id, item.lineage]));
    const items = result.map(({ id, timestamp, model, qualityCode, prompt, ratio, size, customSize, complexity, parentId, mime, lineage: itemLineage }) =>
      ({ id, timestamp, model, quality: qualityCode, prompt, ratio, size, customSize, complexity, mime, parentId: original?.id ?? parentId,
        inputs: { source: parentId, refs, ...(original?.inputs?.removed ? { removed: true } : {}) },
        instruction: job.instruction || original?.instruction || '', lineage: itemLineage || previousLineage.get(id) || lineage,
        ...(original ? { reroll: true } : {}) }));
    if (job.count > 1 || original) {
      shot.candidates = { id: job.id, requested: job.count, returned: result[0].batchCount, items, autoReview: job.autoReview === true };
    } else {
      shot.versions.push(items[0]);
      if (shot.current) shot.pending = items[0].id;
      else shot.current = items[0].id;
    }
    shot.error = '';
    if (job.instruction) project.proposal = null;
  }
}

async function finish(env, message, result, error) {
  const { owner, projectId, jobId } = message;
  const usage = await (await env.BUCKET.get(`usage/${owner}/${jobId}.json`))?.json();
  const saved = await updateJob(env.BUCKET, owner, projectId, jobId, (project, job) => {
    if (!['queued', 'running'].includes(job.state)) return false;
    let failure = error;
    if (!failure) {
      try { applyResult(project, job, result); }
      catch (cause) { failure = cause; }
    }
    if (usage) {
      const candidateFeeId = `fee-${job.attempts?.at(-1)?.id || job.id}`;
      if (!candidateFeeId || !project.feeAuthorizations?.some(item => item.id === candidateFeeId)) {
        if (Number.isFinite(usage.costUsd)) project.fees[job.kind] = (project.fees[job.kind] || 0) + usage.costUsd;
        else project.fees.unpriced++;
        job.feeAuthorizationId = feeAuthorization(project, job, usage);
      } else job.feeAuthorizationId = candidateFeeId;
    }
    job.state = failure ? 'failed' : 'done';
    const attempt = job.attempts?.at(-1);
    if (attempt && !['succeeded', 'failed', 'unknown'].includes(attempt.status)) {
      attempt.status = failure ? attemptStatus('failed', failure) : 'succeeded';
      attempt.completedAt = now();
      attempt.upstreamResponseId ||= usage?.upstreamResponseId || null;
      const mirror = project.attempts?.find(item => item.id === attempt.id);
      if (mirror) Object.assign(mirror, attempt);
    }
    job.lineage ||= lineageFor(project, job, result);
    if (job.feeAuthorizationId) job.lineage.feeAuthorizationId = job.feeAuthorizationId;
    project.lineage ||= [];
    if (job.lineage && !project.lineage.some(item => item.jobId === job.id)) project.lineage.push(structuredClone(job.lineage));
    if (failure) {
      job.code = failure instanceof ApiError ? failure.code : 'agent_interrupted';
      job.error = failure instanceof ApiError ? failure.message : '任务中断。请先核对我的作品和用量，未自动重新提交。';
      if (job.kind === 'image') project.shots[job.index].error = job.error;
    }
    return true;
  });
  if (saved?.project && result) await persistWorkLineage(env.BUCKET, owner, saved.project, saved.project.run.jobs.find(item => item.id === jobId), result).catch(error => {
    console.warn('作品血缘登记失败', { jobId, ...safeErrorDetails(error) });
  });
  if (saved?.ready.length) await dispatch(env, owner, saved.project, saved.ready);
}

async function dispatch(env, owner, project, jobs) {
  await Promise.all(jobs.map(async job => {
    const message = { owner, projectId: project.id, jobId: job.id };
    try { await env.enqueue(message); }
    catch (error) {
      console.error('Agent 队列投递未确认', { jobId: job.id, ...safeErrorDetails(error) });
      // 投递未确认时不能再发另一笔请求。已被消费者领取的任务由消费者收尾。
      const saved = await updateJob(env.BUCKET, owner, project.id, job.id, (current, item) => {
        if (item.state !== 'queued') return false;
        item.state = 'failed';
        item.error = '队列投递未确认，未启动此项。请检查 Vercel 队列配置。';
        if (item.kind === 'image') current.shots[item.index].error = item.error;
        return true;
      });
      if (saved?.ready.length) await dispatch(env, owner, saved.project, saved.ready);
    }
  }));
}

async function recover(env, owner, project) {
  for (const job of project.run.jobs.filter(item => active(item) && item.expires <= now())) {
    const task = job.kind === 'image' && await readTask(env.BUCKET, owner, job.id);
    const works = task?.result?.works;
    await finish(env, { owner, projectId: project.id, jobId: job.id }, works, works?.length ? null :
      new ApiError(504, 'agent_interrupted', task?.message || '任务已超时，未自动重发。请先核对作品和用量。'));
  }
}

async function generateShot(env, owner, project, job, generateImage) {
  const shot = project.shots[job.index];
  const original = (project.run.action === 'reroll' || job.action === 'reroll') ? findVersion(shot, job.source) : null;
  // 已入队的旧精修任务没有 source，仍沿用提交时的当前版本。
  const source = original ? (original.inputs ? original.inputs.source : original.parentId) :
    job.instruction ? job.source ?? shot.current : job.index > 0 ? project.shots[0].current : null;
  const refs = original?.inputs?.refs ?? project.refs.map(ref => ref.id);
  const photos = [
    ...(source ? [['底图', source, false]] : []),
    ...refs.map(id => ['参考图', id, true]),
  ];
  const images = await loadAgentImages(env.BUCKET, owner, photos, { maxPayloadBytes: MAX_REFERENCE_PAYLOAD });
  const prompt = original ? original.prompt : [
    job.instruction ? `在图 1 的基础上进行局部修改，只改指定部分，其余保持不变。\n${job.instruction}` : shot.prompt,
    source && !job.instruction ? '图 1 是已确认的主视觉，延续主体、材质、光线与风格，按上述要求重新构图。' : '',
    ...project.refs.map((ref, i) => `图 ${i + (source ? 2 : 1)} 用于参考${ref.role}。`),
  ].filter(Boolean).join('\n');
  // 升级前已入队的任务还没有输出参数快照。
  return generateImage(env, owner, {
    requestId: job.id, ...(job.output ?? outputDefaults(shot, project.settings, original)),
    mode: images.length ? 'edit' : 'generate', prompt, count: job.count ?? 1, parentId: source,
  }, { images, projectId: project.id, title: shot.name, runId: project.run.id || project.activity?.id,
    nodeId: job.nodeId || job.id, jobId: job.id, attempt: job.attempts?.find(item => item.id === job.currentAttemptId), inputSnapshot: job.inputSnapshot });
}

export async function processAgentJob(env, message, generateImage) {
  const { owner, projectId, jobId } = message;
  const claimed = await updateJob(env.BUCKET, owner, projectId, jobId, (project, job) => {
    if (job.state !== 'queued') return false;
    if (job.expires <= now()) {
      job.state = 'failed';
      job.error = '排队已超时，未调用模型。';
    } else {
      job.state = 'running';
      job.started = now();
      job.expires = job.started + TASK_LIFETIME;
    }
    return true;
  });
  if (!claimed) {
    // 队列锁到期后的重投只负责收敛超时状态，不再次调用模型。正常执行中的消息不会进入这里。
    const current = await load(env.BUCKET, owner, projectId);
    const job = current.project.run?.jobs.find(item => item.id === jobId);
    if (job && active(job) && Number.isFinite(job.expires) && job.expires <= now()) await recover(env, owner, current.project);
    return;
  }
  let { project } = claimed, job = project.run.jobs.find(item => item.id === jobId);
  if (job.state !== 'running') return dispatch(env, owner, project, claimed.ready);
  const attempt = attemptRecord(project, job);
  const attempted = await updateJob(env.BUCKET, owner, projectId, jobId, (current, item) => {
    if (item.state !== 'running') return false;
    item.attempts ||= [];
    item.attempts.push(attempt);
    current.attempts ||= [];
    current.attempts.push(attempt);
    item.currentAttemptId = attempt.id;
    return true;
  });
  if (!attempted) return;
  project = attempted.project;
  job = project.run.jobs.find(item => item.id === jobId);
  let result, failure;
  try {
    const user = await env.BUCKET.accounts.get(owner);
    if (!user || user.disabled || user.version !== project.run.authVersion) throw new ApiError(403, 'account_changed', '账户状态已变更，后续任务已暂停。');
    const key = await activeApiKey(env);
    if (!key) throw new ApiError(503, 'not_configured', '请先由超级管理员配置 API 密钥。');
    const provider = { ...env, OPENAI_API_KEY: key };
    result = job.kind === 'image' ? await generateShot(provider, owner, project, job, generateImage) : await askAgent(provider, owner, project, job, { attempt });
  } catch (error) {
    if (error.code === 'task_limit') {
      // 只有在尚未取得生图名额、确定未发起模型请求时，才允许队列稍后重试。
      const waiting = await updateJob(env.BUCKET, owner, projectId, jobId, (current, item) => {
        if (item.state !== 'running') return false;
        const currentAttempt = item.attempts?.find(row => row.id === attempt.id);
        if (currentAttempt) { currentAttempt.status = 'cancelled'; currentAttempt.completedAt = now(); const mirror = current.attempts?.find(row => row.id === attempt.id); if (mirror) Object.assign(mirror, currentAttempt); }
        item.retryCount = (item.retryCount || 0) + 1;
        item.state = current.run.stopped ? 'skipped' : 'queued';
        item.expires = current.activity.started + queuedTime;
        return true;
      });
      if (waiting && !waiting.project.run.stopped) throw error;
      return;
    }
    if (!(error instanceof ApiError)) console.error('Agent 执行中断', { jobId, ...safeErrorDetails(error) });
    if (job.kind !== 'image' && uncertainAgentError(error)) {
      const uncertainUsage = await (await env.BUCKET.get(`usage/${owner}/${jobId}.json`))?.json();
      const unknown = await updateJob(env.BUCKET, owner, projectId, jobId, (current, item) => {
        if (item.state !== 'running') return false;
        const currentAttempt = item.attempts?.find(row => row.id === attempt.id);
        if (currentAttempt) { currentAttempt.status = 'unknown'; currentAttempt.completedAt = now(); currentAttempt.error = error.code; const mirror = current.attempts?.find(row => row.id === attempt.id); if (mirror) Object.assign(mirror, currentAttempt); }
        if (uncertainUsage || uncertainAgentError(error)) {
          current.feeAuthorizations ||= [];
          const feeId = `fee-${attempt.id}`;
          if (!current.feeAuthorizations.some(row => row.id === feeId)) current.feeAuthorizations.push({ id: feeId, requestId: jobId, runId: attempt.runId, nodeId: attempt.nodeId, attemptId: attempt.id, provider: attempt.provider, status: 'pending', costUsd: Number.isFinite(uncertainUsage?.costUsd) ? uncertainUsage.costUsd : null, authorizedAt: now(), chargeEventId: null });
          item.feeAuthorizationId = feeId;
        }
        item.state = 'unknown'; item.error = 'Agent 响应状态暂未确认，已停止自动重试，请先核对上游用量。'; item.code = 'agent_response_unknown';
        return true;
      });
      if (unknown?.ready.length) await dispatch(env, owner, unknown.project, unknown.ready);
      return;
    }
    // 批次中途保存失败时，只展示已经入库的候选，不再请求上游补图。
    if (job.kind === 'image' && job.count > 1) result = (await readTask(env.BUCKET, owner, job.id))?.result?.works;
    if (!result?.length) failure = error;
  }
  await finish(env, { ...message, attemptId: attempt.id }, result, failure);
}

function options(input, models, shots) {
  const model = models.find(item => item.id === input.imageModel);
  if (!model || !model.qualities.includes(input.quality)) throw invalid('请选择可用的生图模型和画质。');
  if (shots.some(shot => !model.ratios.includes(shot.ratio))) throw invalid('所选模型不支持计划中的画幅，请先调整画幅。');
  return { imageModel: model.id, quality: input.quality, autoReview: input.autoReview === true };
}

async function startRun(env, session, project, input, getModels) {
  const { action, index } = input, shot = project.shots[index];
  let jobs = [];
  const add = (kind, position, blocked = false, details) => {
    const job = { id: uuid(), kind, index: position, ...details, state: blocked ? 'blocked' : 'queued', expires: blocked ? undefined : now() + queuedTime };
    job.inputSnapshot = { index: position ?? null, source: job.source || null, instruction: job.instruction || null,
      output: job.output ? { ...job.output } : null, targets: job.targets ? [...job.targets] : null };
    jobs.push(job);
    return job;
  };
  if (action === 'message') {
    if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 8000) throw invalid('请填写 1 到 8000 字的创作需求。');
    if (index != null && !shot) throw invalid('找不到引用的图片。');
    if (input.source != null && !findVersion(shot, input.source)) throw invalid('找不到这张图片的指定版本，请重新引用。');
    const source = input.source ?? shot?.current;
    const reference = input.reference == null ? null : project.refs.find(ref => ref.id === input.reference);
    if (input.reference != null && (!reference || index != null)) throw invalid('请选择一张项目内的参考图或成图。');
    project.messages.push({ role: 'user', text: input.text.trim(), time: now(), index, source, reference: reference?.id,
      refs: project.refs.map(({ id, role }) => ({ id, role })) });
    project.proposal = null;
    add('chat', index, false, { source });
  } else {
    if (input.confirm !== true) throw invalid('请先确认本次任务。');
    if (action === 'rerun') {
      const previous = project.run;
      if (!previous?.jobs?.length) throw invalid('没有可以局部重跑的任务。');
      if ((input.jobIds !== undefined && !Array.isArray(input.jobIds)) || (input.nodeIds !== undefined && !Array.isArray(input.nodeIds)) || (input.indexes !== undefined && !Array.isArray(input.indexes))) throw invalid('局部重跑节点格式不正确。');
      const requested = [...new Set([...(input.jobIds || []), ...(input.nodeIds || [])])];
      const indexes = Array.isArray(input.indexes) ? new Set(input.indexes) : null;
      let selected = previous.jobs.filter(job => (requested.length ? requested.includes(job.id) || requested.includes(job.nodeId) : indexes?.has(job.index)) && ['failed', 'skipped'].includes(job.state) && !job.superseded);
      if (!selected.length) throw invalid('请选择已失败或已跳过的节点。');
      const byId = new Map(previous.jobs.map(job => [job.id, job]));
      const chosen = new Set(selected.map(job => job.id));
      let changed = true;
      while (changed) {
        changed = false;
        for (const job of previous.jobs.filter(item => chosen.has(item.id))) for (const dependency of job.dependsOn || []) {
          const parent = byId.get(dependency);
          if (parent && ['failed', 'skipped'].includes(parent.state) && !parent.superseded && !chosen.has(parent.id)) { chosen.add(parent.id); changed = true; }
        }
      }
      selected = previous.jobs.filter(job => chosen.has(job.id));
      if (selected.some(job => job.attempts?.some(attempt => attempt.status === 'unknown'))) throw invalid('提交状态未知的节点禁止自动重跑，请先核对上游用量。');
      const replacements = new Map();
      const retryJobs = selected.map(old => {
        const next = { ...old, action: old.action || previous.action, id: uuid(), nodeId: uuid(), state: 'blocked', expires: undefined, retryOf: old.id,
          superseded: false, retryCount: (old.retryCount || 0) + 1, attempts: [], currentAttemptId: null,
          inputSnapshot: structuredClone(old.inputSnapshot || {}) };
        replacements.set(old.id, next.id);
        old.superseded = true;
        return next;
      });
      retryJobs.forEach(job => { job.dependsOn = (job.dependsOn || []).map(id => replacements.get(id)).filter(Boolean); });
      jobs = [...previous.jobs, ...retryJobs];
      project.run.stopped = false;
    } else {
    const models = ['generate', 'edit', 'reroll'].includes(action) ? await getModels() : [];
    if (input.outputs !== undefined && (!Array.isArray(input.outputs) || input.outputs.length !== project.shots.length)) {
      throw invalid('请按创作计划设置每张图的输出参数。');
    }
    const outputFor = (i, version) => {
      const values = input.outputs === undefined ? outputDefaults(project.shots[i], project.settings, version) : input.outputs[i];
      const model = models.find(item => item.id === values?.model);
      if (!model) throw invalid(`第 ${i + 1} 张的生图模型不可用，请重新选择。`);
      return imageOutput(values, model);
    };
    if (action === 'generate') {
      if (!['main', 'all', 'one'].includes(input.scope)) throw invalid('请选择本次要生成的图片。');
      const counts = input.counts === undefined ? project.shots.map(() => input.count === undefined ? 1 : input.count) : input.counts;
      if (!Array.isArray(counts) || counts.length !== project.shots.length || counts.some(countError)) throw invalid('每个节点请选择 1–10 张图片。');
      const main = project.shots[0];
      if (main?.pending || main?.candidates) throw invalid('请先选定主视觉版本。');
      if (input.scope === 'one' && (!shot || (index > 0 && !main.current))) throw invalid('请先完成主视觉。');
      const autoReview = project.settings.autoReview && input.scope !== 'main';
      project.shots.forEach((item, i) => {
        if (item.current || item.candidates || (input.scope === 'main' && i !== 0) || (input.scope === 'one' && i !== index)) return;
        const output = outputFor(i);
        // 多张主图须先选定底图，衍生图的数量留到下一次确认，不提前计费。
        if (i > 0 && !main.current && counts[0] > 1) {
          item.plannedCount = counts[i];
          item.plannedOutput = output;
          return;
        }
        delete item.plannedCount;
        delete item.plannedOutput;
        item.error = '';
        add('image', i, i > 0 && !main.current, { count: counts[i], autoReview, output });
      });
      if (!jobs.length) throw invalid('所选图片已经完成，未重复生成。');
      if (autoReview) {
        project.shots.forEach((item, i) => {
          if (jobs.some(job => job.index === i && job.count === 1) || (input.scope === 'all' && needsReview(item))) add('review', i, true);
        });
      }
    } else if (action === 'edit' || action === 'reroll') {
      const original = findVersion(shot, input.source);
      if (!original) throw conflict();
      if (shot.candidates) throw invalid('请先处理这个节点的候选图。');
      const count = input.count === undefined ? 1 : input.count;
      if (countError(count)) throw invalid(countError(count));
      if (action === 'edit' && (typeof input.instruction !== 'string' || !input.instruction.trim() || input.instruction.length > 4000)) throw invalid('请填写 1 到 4000 字的修改要求。');
      shot.error = '';
      add('image', index, false, { source: original.id, count, output: outputFor(index, original),
        ...(action === 'edit' ? { instruction: input.instruction.trim() } : {}) });
    } else if (action === 'recommend' || action === 'keep') {
      const batch = shot?.candidates;
      if (!batch || batch.id !== input.batchId) throw conflict();
      if (action === 'recommend') {
        if (batch.recommendations) throw invalid('这一批已有推荐结果。');
        if (!recommendationLimit(batch.items.length)) throw invalid('至少需要 3 张候选图才能推荐。');
        add('recommend', index);
      } else {
        const ids = input.workIds;
        if (!Array.isArray(ids) || ids.length > batch.items.length || new Set(ids).size !== ids.length ||
          (!ids.length && input.discard !== true)) throw invalid('请勾选要保留的候选图。');
        const kept = batch.items.filter(item => ids.includes(item.id));
        if (kept.length !== ids.length || (input.current != null && input.current !== shot.current && !ids.includes(input.current))) {
          throw invalid('只能采用已勾选的候选图或原有的当前版本。');
        }
        delete shot.candidates;
        if (!kept.length) return [];
        const adoptedAt = now();
        kept.forEach(item => { item.adoption = { relation: 'selected', requestId: input.requestId, adoptedAt }; });
        project.adoptions ||= [];
        project.adoptions.push({ requestId: input.requestId, batchId: batch.id, workIds: kept.map(item => item.id), adoptedAt });
        shot.versions.push(...kept);
        shot.current = input.current ?? shot.current ?? ids[0];
        shot.pending = null;
        if (batch.autoReview) add('review', index);
        if (input.summarize === true && kept[0].parentId) add('summary', index, false, { targets: kept.map(item => item.id) });
        if (!jobs.length) return [];
      }
    } else if (action === 'summary') {
      const missing = missingSummaries(project.shots);
      const targets = missing.filter(item => input.workId === undefined || item.id === input.workId).slice(0, MAX_IMAGE_COUNT).map(item => item.id);
      if (!targets.length) throw invalid('没有待总结的连线。');
      add('summary', null, false, { targets });
    } else if (action === 'review') {
      if (!Array.isArray(input.indexes) || !input.indexes.length || input.indexes.length > project.shots.length) throw invalid('请选择需要质检的图片。');
      for (const i of new Set(input.indexes)) {
        if (!Number.isInteger(i) || !project.shots[i]?.current || project.shots[i].pending) throw invalid('请先选定需要质检的成图版本。');
        add('review', i);
      }
    } else throw invalid('不支持此操作。');
    if (input.autoRecommend !== false) {
      for (const image of jobs.filter(job => job.kind === 'image' && recommendationLimit(job.count))) {
        add('recommend', image.index, true);
      }
    }
    if (action !== 'reroll' && input.summarize === true && jobs.some(job => job.kind === 'image' && job.count === 1 && (job.source || job.index > 0))) {
      add('summary', null, true);
    }
    }
  }
  const { model, effort } = await agentConfig(env);
  const label = { message: '对话与规划', generate: '生成套图', edit: '单图精修', review: '图片质检',
    reroll: '同词抽卡', rerun: '局部重跑', recommend: '候选图推荐', keep: '处理保留的图片', summary: '总结画面变化' }[action];
  const runId = uuid();
  project.run = { id: runId, jobs, authVersion: session.user.version, config: { model, effort }, action, stopped: false, version: 2 };
  project.activity = { id: runId, kind: 'agent', projectId: project.id, started: now(), prompt: project.title + ' · ' + label,
    model: jobs[0].output?.model ?? model };
  compileRun(project);
  advanceRun(project);
  return jobs.filter(job => job.state === 'queued');
}

export async function agentRequest(env, session, id, input, getModels, timing = {}) {
  const owner = session.id, bucket = env.BUCKET;
  await bucket.ready();
  if (!bucket.projects.ready) throw new ApiError(503, 'agent_migration_pending', 'Agent 项目表尚未升级，普通创作可继续使用。');
  if (id === 'state') return input ? saveUiState(env, owner, null, input) : readUiState(env, owner);
  if (!id && !input) {
    const [projects, { model, effort }] = await Promise.all([bucket.projects.list(owner), agentConfig(env)]);
    return { projects, config: { model, effort } };
  }
  if (!input) {
    let record = await load(bucket, owner, id);
    if (runBusy(record.project) && record.project.activity.expires <= now()) {
      await recover(env, owner, record.project);
      record = await load(bucket, owner, id);
    }
    return display(record.project, record.revision);
  }
  if ('model' in input || 'effort' in input || 'reasoning' in input || 'config' in input) throw invalid('对话模型和思考强度由超级管理员统一配置。');
  if (['state', 'draft', 'layout'].includes(input.action) || input.scope === 'account') return saveUiState(env, owner, id, input);
  if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9_-]{12,80}$/.test(input.requestId)) throw invalid('缺少有效的请求标识。');
  if (input.index != null && !Number.isInteger(input.index)) throw invalid('图片编号无效。');
  if (!id) {
    const project = { id: input.requestId, title: '未命名项目', planVersion: 0, settings: options(input, await getModels(), []),
      refs: [], messages: [], shots: [], requests: [], attempts: [], lineage: [], adoptions: [], fees: { chat: 0, image: 0, review: 0, unpriced: 0 }, feeAuthorizations: [], ui: { version: 1 } };
    const created = await save(bucket, owner, project);
    if (created) return display(project, created.etag);
    const existing = await load(bucket, owner, project.id);
    return display(existing.project, existing.revision);
  }
  const { project, revision } = await load(bucket, owner, id);
  if (project.requests.includes(input.requestId)) return display(project, revision);
  if (input.revision !== revision) throw conflict();
  const { action, index } = input, shot = project.shots[index];
  if (runBusy(project) && action !== 'stop') throw new ApiError(409, 'agent_busy', '请等待当前任务结束后再操作。');
  let jobs, remove, uploaded, adopted;
  switch (action) {
    case 'stop':
      if (!runBusy(project)) throw conflict();
      project.run.stopped = true;
      for (const job of project.run.jobs) {
        if (['blocked', 'queued'].includes(job.state)) job.state = 'skipped';
      }
      advance(project);
      break;
    case 'rename':
      if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 48) throw invalid('请填写 1 到 48 字的项目名。');
      project.title = input.title.trim();
      break;
    case 'settings':
      project.settings = options(input, await getModels(), project.shots);
      break;
    case 'attach': {
      if (project.refs.length >= MAX_AGENT_REFS) throw invalid(`最多保留 ${MAX_AGENT_REFS} 张参考图。`);
      // 直传地址绑定到本次校验过的文件。确认时从登录账户和请求重新计算，不接受客户端指定存储路径。
      const digest = (mime, bytes) => createHash('sha256').update(mime).update('\n').update(bytes).digest('hex');
      const refId = hash => createHmac('sha256', env.SESSION_SECRET)
        .update(JSON.stringify(['agent-reference', owner, id, input.requestId, hash])).digest('hex');
      const prefix = `agent-images/${owner}/`;
      let reference;
      if (input.checksum !== undefined) {
        if (typeof input.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(input.checksum)) throw invalid('参考图校验信息无效。');
        reference = refId(input.checksum);
        const start = now();
        const file = await bucket.get(prefix + reference);
        if (!file) throw new ApiError(404, 'reference_not_received', '存储端未收到直传图片。');
        const bytes = Buffer.from(await new Response(file.body).arrayBuffer());
        if (digest(file.httpMetadata.contentType, bytes) !== input.checksum) throw invalid('参考图校验失败，请重新选择图片。');
        timing.oss_verify = now() - start;
      } else {
        const { bytes, mime } = decodeReference(input.image);
        if (input.preferDirect === true && bucket.signReferenceUpload && bytes.length >= 64 * 1024 && bytes.length <= 512 * 1024) {
          const checksum = digest(mime, bytes);
          const upload = await bucket.signReferenceUpload(prefix + refId(checksum), mime, bytes.length);
          return { upload, checksum };
        }
        reference = uuid();
        uploaded = prefix + reference;
        const start = now();
        await bucket.put(uploaded, bytes, { httpMetadata: { contentType: mime } });
        timing.oss_write = now() - start;
      }
      project.refs.push({ id: reference, role: REFERENCE_ROLES[project.refs.length], requestId: input.requestId });
      break;
    }
    case 'role':
    case 'detach': {
      const reference = project.refs.find(item => item.id === input.ref);
      if (!reference) throw invalid('找不到这张参考图。');
      if (action === 'role') {
        if (!REFERENCE_ROLES.includes(input.role)) throw invalid('请选择参考图用途。');
        reference.role = input.role;
      } else {
        remove = `agent-images/${owner}/${reference.id}`;
        project.refs = project.refs.filter(item => item !== reference);
        for (const item of project.messages) {
          if (item.refs) item.refs = item.refs.filter(ref => ref.id !== reference.id);
          if (item.reference === reference.id) delete item.reference;
        }
        for (const item of project.shots) {
          for (const version of [...item.versions, ...(item.candidates?.items || [])]) {
            if (version.inputs?.refs.includes(reference.id)) {
              version.inputs.refs = version.inputs.refs.filter(id => id !== reference.id);
              version.inputs.removed = true;
            }
          }
        }
      }
      break;
    }
    case 'shot':
      if (!shot || shot.current || shot.candidates) throw invalid('只能修改尚未生成的计划项。');
      if (shot.ratio !== input.ratio) delete shot.plannedOutput;
      Object.assign(shot, validateShot(input, modelCapabilities(project.settings.imageModel).ratios), { error: '' });
      project.planVersion++;
      break;
    case 'version':
      if (!findVersion(shot, input.workId)) throw invalid('找不到这个版本。');
      shot.current = input.workId;
      shot.pending = null;
      shot.error = '';
      project.proposal = null;
      break;
    case 'approve': {
      const version = currentVersion(shot);
      if (!version?.review || version.id !== input.workId) throw conflict();
      version.accepted = true;
      break;
    }
    default:
      jobs = await startRun(env, session, project, input, getModels);
  }
  if (!adopted && action === 'keep') adopted = project.adoptions?.findLast?.(item => item.requestId === input.requestId)?.workIds || project.adoptions?.filter(item => item.requestId === input.requestId).at(-1)?.workIds;
  project.requests.push(input.requestId);
  const start = now();
  const saved = await save(bucket, owner, project, revision);
  if (action === 'attach') timing.project_save = now() - start;
  if (!saved) {
    if (uploaded) await bucket.delete(uploaded);
    throw conflict();
  }
  if (remove) await bucket.delete(remove);
  if (adopted?.length) await persistWorkAdoption(bucket, owner, adopted, { relation: 'selected', requestId: input.requestId, adoptedAt: now() }).catch(error => {
    console.warn('作品采用关系登记失败', { projectId: id, ...safeErrorDetails(error) });
  });
  if (jobs) {
    await dispatch(env, owner, project, jobs);
    const latest = await load(bucket, owner, id);
    return display(latest.project, latest.revision);
  }
  return display(project, saved.etag);
}
