import { ApiError, safeErrorDetails } from './errors.mjs';
import { decodeReference } from './prompt-factory.mjs';
import { activeApiKey } from './provider.mjs';
import { readTask, TASK_LIFETIME } from './tasks.mjs';
import { agentConfig, askAgent, readAgentImage, validateShot } from './agent-model.mjs';
import { modelCapabilities } from '../public/image-options.mjs';
import { agentBusy, currentVersion, findVersion, MAX_AGENT_REFS, needsReview, REFERENCE_ROLES } from '../public/agent-options.mjs';

const projectKey = (owner, id) => `projects/${owner}/${id}.json`;
const uuid = () => crypto.randomUUID();
const missing = () => new ApiError(404, 'project_missing', '项目不存在或无权访问。');
const conflict = () => new ApiError(409, 'project_conflict', '项目已有更新，请核对最新内容后重试。');
const invalid = message => new ApiError(400, 'invalid_agent_request', message);
const active = job => ['blocked', 'queued', 'running'].includes(job.state);
const queuedTime = 15 * 60_000;
const now = () => Date.now();

function display(project, revision) {
  const { run, requests, ...visible } = project;
  if (run) {
    const { authVersion, ...progress } = run;
    visible.run = progress;
  }
  return { ...visible, revision };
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

function advance(project) {
  const { jobs, stopped } = project.run;
  const images = jobs.filter(job => job.kind === 'image');
  const ready = [];
  for (const job of jobs.filter(item => item.state === 'blocked')) {
    if (job.kind === 'review' && images.some(active)) continue;
    if (job.kind === 'image' && images.some(item => item.index === 0 && active(item))) continue;
    const source = project.shots[job.kind === 'image' ? 0 : job.index];
    if (stopped || !source.current) { job.state = 'skipped'; continue; }
    job.state = 'queued';
    job.expires = now() + queuedTime;
    ready.push(job);
  }
  const remaining = jobs.filter(active);
  const failed = jobs.find(job => job.state === 'failed');
  const activity = project.activity;
  activity.state = remaining.length ? (remaining.some(job => job.state === 'running') ? 'running' : 'queued') : failed ? 'failed' : 'done';
  if (remaining.length) activity.expires = Math.min(...remaining.filter(job => job.state !== 'blocked').map(job => job.expires));
  else activity.completed = now();
  activity.message = failed?.error || (stopped ? '已停止后续任务' : '');
  activity.progress = `${jobs.filter(job => job.state === 'done').length}/${jobs.length}`;
  return ready;
}

function applyResult(project, job, result) {
  const shot = project.shots[job.index];
  if (job.kind === 'chat') {
    if (result.shots && project.shots.some(item => item.current)) throw invalid('已有成图的计划不能被覆盖。请引用图片修改，或新建项目。');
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
    project.messages.push({ role: 'assistant', text: summary, time: now(), ...project.run.config });
    if (!result.reply) job.replySource = 'summary';
  } else if (job.kind === 'review') {
    const target = currentVersion(shot);
    target.review = { ...result, ...project.run.config, time: now() };
    target.accepted = false;
  } else {
    const { id, timestamp, model, qualityCode, prompt, ratio, size, parentId, mime } = result;
    shot.versions.push({ id, timestamp, model, quality: qualityCode, prompt, ratio, size, mime, parentId, instruction: job.instruction || '' });
    if (shot.current) shot.pending = id;
    else shot.current = id;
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
      if (Number.isFinite(usage.costUsd)) project.fees[job.kind] += usage.costUsd;
      else project.fees.unpriced++;
    }
    job.state = failure ? 'failed' : 'done';
    if (failure) {
      job.code = failure instanceof ApiError ? failure.code : 'agent_interrupted';
      job.error = failure instanceof ApiError ? failure.message : '任务中断。请先核对我的作品和用量，未自动重新提交。';
      if (job.kind === 'image') project.shots[job.index].error = job.error;
    }
    return true;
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
    const work = task?.result?.works?.[0];
    await finish(env, { owner, projectId: project.id, jobId: job.id }, work, work ? null :
      new ApiError(504, 'agent_interrupted', task?.message || '任务已超时，未自动重发。请先核对作品和用量。'));
  }
}

async function generateShot(env, owner, project, job, generateImage) {
  const shot = project.shots[job.index];
  // 已入队的旧精修任务没有 source，仍沿用提交时的当前版本。
  const source = job.instruction ? job.source ?? shot.current : job.index > 0 ? project.shots[0].current : null;
  const images = await Promise.all([
    ...(source ? [readAgentImage(env.BUCKET, owner, source)] : []),
    ...project.refs.map(ref => readAgentImage(env.BUCKET, owner, ref.id, true)),
  ]);
  const prompt = [
    job.instruction ? `在图 1 的基础上进行局部修改，只改指定部分，其余保持不变。\n${job.instruction}` : shot.prompt,
    source && !job.instruction ? '图 1 是已确认的主视觉，延续主体、材质、光线与风格，按上述要求重新构图。' : '',
    ...project.refs.map((ref, i) => `图 ${i + (source ? 2 : 1)} 用于参考${ref.role}。`),
  ].filter(Boolean).join('\n');
  return generateImage(env, owner, {
    requestId: job.id, model: project.settings.imageModel, quality: project.settings.quality, ratio: shot.ratio,
    mode: images.length ? 'edit' : 'generate', prompt, count: 1, parentId: source,
  }, { images, projectId: project.id, title: shot.name });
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
  if (!claimed) return;
  const { project } = claimed, job = project.run.jobs.find(item => item.id === jobId);
  if (job.state !== 'running') return dispatch(env, owner, project, claimed.ready);
  let result, failure;
  try {
    const user = await env.BUCKET.accounts.get(owner);
    if (!user || user.disabled || user.version !== project.run.authVersion) throw new ApiError(403, 'account_changed', '账户状态已变更，后续任务已暂停。');
    const key = await activeApiKey(env);
    if (!key) throw new ApiError(503, 'not_configured', '请先由超级管理员配置 API 密钥。');
    const provider = { ...env, OPENAI_API_KEY: key };
    result = job.kind === 'image' ? await generateShot(provider, owner, project, job, generateImage) : await askAgent(provider, owner, project, job);
  } catch (error) {
    if (error.code === 'task_limit') {
      // 只有在尚未取得生图名额、确定未发起模型请求时，才允许队列稍后重试。
      const waiting = await updateJob(env.BUCKET, owner, projectId, jobId, (current, item) => {
        if (item.state !== 'running') return false;
        item.state = current.run.stopped ? 'skipped' : 'queued';
        item.expires = current.activity.started + queuedTime;
        return true;
      });
      if (waiting && !waiting.project.run.stopped) throw error;
      return;
    }
    if (!(error instanceof ApiError)) console.error('Agent 执行中断', { jobId, ...safeErrorDetails(error) });
    failure = error;
  }
  await finish(env, message, result, failure);
}

function options(input, models, shots) {
  const model = models.find(item => item.id === input.imageModel);
  if (!model || !model.qualities.includes(input.quality)) throw invalid('请选择可用的生图模型和画质。');
  if (shots.some(shot => !model.ratios.includes(shot.ratio))) throw invalid('所选模型不支持计划中的画幅，请先调整画幅。');
  return { imageModel: model.id, quality: input.quality, autoReview: input.autoReview === true };
}

async function startRun(env, session, project, input) {
  const { action, index } = input, shot = project.shots[index];
  const jobs = [];
  const add = (kind, position, blocked = false, details) => {
    jobs.push({ id: uuid(), kind, index: position, ...details, state: blocked ? 'blocked' : 'queued', expires: blocked ? undefined : now() + queuedTime });
  };
  if (action === 'message') {
    if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 8000) throw invalid('请填写 1 到 8000 字的创作需求。');
    if (index != null && !shot) throw invalid('找不到引用的图片。');
    if (input.source != null && !findVersion(shot, input.source)) throw invalid('找不到这张图片的指定版本，请重新引用。');
    const source = input.source ?? shot?.current;
    const reference = input.reference == null ? null : project.refs.find(ref => ref.id === input.reference);
    if (input.reference != null && (!reference || index != null)) throw invalid('请选择一张项目内的参考图或成图。');
    project.messages.push({ role: 'user', text: input.text.trim(), time: now(), index, source, reference: reference?.id,
      refs: project.refs.map(ref => ({ ...ref })) });
    project.proposal = null;
    add('chat', index, false, { source });
  } else {
    if (input.confirm !== true) throw invalid('请先确认本次任务。');
    if (action === 'generate') {
      if (!['main', 'all', 'one'].includes(input.scope)) throw invalid('请选择本次要生成的图片。');
      const main = project.shots[0];
      if (main?.pending) throw invalid('请先选定主视觉版本。');
      if (input.scope === 'one' && (!shot || (index > 0 && !main.current))) throw invalid('请先完成主视觉。');
      project.shots.forEach((item, i) => {
        if (item.current || (input.scope === 'main' && i !== 0) || (input.scope === 'one' && i !== index)) return;
        item.error = '';
        add('image', i, i > 0 && !main.current);
      });
      if (!jobs.length) throw invalid('所选图片已经完成，未重复生成。');
      if (project.settings.autoReview && input.scope !== 'main') {
        project.shots.forEach((item, i) => {
          if (jobs.some(job => job.index === i) || (input.scope === 'all' && needsReview(item))) add('review', i, true);
        });
      }
    } else if (action === 'edit') {
      if (!findVersion(shot, input.source)) throw conflict();
      if (typeof input.instruction !== 'string' || !input.instruction.trim() || input.instruction.length > 4000) throw invalid('请填写 1 到 4000 字的修改要求。');
      shot.error = '';
      add('image', index, false, { instruction: input.instruction.trim(), source: input.source });
    } else if (action === 'review') {
      if (!Array.isArray(input.indexes) || !input.indexes.length || input.indexes.length > project.shots.length) throw invalid('请选择需要质检的图片。');
      for (const i of new Set(input.indexes)) {
        if (!Number.isInteger(i) || !project.shots[i]?.current || project.shots[i].pending) throw invalid('请先选定需要质检的成图版本。');
        add('review', i);
      }
    } else throw invalid('不支持此操作。');
  }
  const { model, effort } = await agentConfig(env);
  const label = { message: '对话与规划', generate: '生成套图', edit: '单图精修', review: '图片质检' }[action];
  project.run = { jobs, authVersion: session.user.version, config: { model, effort }, action, stopped: false };
  project.activity = { id: uuid(), kind: 'agent', projectId: project.id, started: now(), prompt: project.title + ' · ' + label,
    model: jobs[0].kind === 'image' ? project.settings.imageModel : model };
  advance(project);
  return jobs.filter(job => job.state === 'queued');
}

export async function agentRequest(env, session, id, input, getModels) {
  const owner = session.id, bucket = env.BUCKET;
  await bucket.ready();
  if (!bucket.projects.ready) throw new ApiError(503, 'agent_migration_pending', 'Agent 项目表尚未升级，普通创作可继续使用。');
  if (!id && !input) {
    const [projects, { model, effort }] = await Promise.all([bucket.projects.list(owner), agentConfig(env)]);
    return { projects, config: { model, effort } };
  }
  if (!input) {
    let record = await load(bucket, owner, id);
    if (agentBusy(record.project) && record.project.activity.expires <= now()) {
      await recover(env, owner, record.project);
      record = await load(bucket, owner, id);
    }
    return display(record.project, record.revision);
  }
  if ('model' in input || 'effort' in input || 'reasoning' in input || 'config' in input) throw invalid('对话模型和思考强度由超级管理员统一配置。');
  if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9_-]{12,80}$/.test(input.requestId)) throw invalid('缺少有效的请求标识。');
  if (input.index != null && !Number.isInteger(input.index)) throw invalid('图片编号无效。');
  if (!id) {
    const project = { id: input.requestId, title: '未命名项目', planVersion: 0, settings: options(input, await getModels(), []),
      refs: [], messages: [], shots: [], requests: [], fees: { chat: 0, image: 0, review: 0, unpriced: 0 } };
    const created = await save(bucket, owner, project);
    if (created) return display(project, created.etag);
    const existing = await load(bucket, owner, project.id);
    return display(existing.project, existing.revision);
  }
  const { project, revision } = await load(bucket, owner, id);
  if (project.requests.includes(input.requestId)) return display(project, revision);
  if (input.revision !== revision) throw conflict();
  const { action, index } = input, shot = project.shots[index];
  if (agentBusy(project) && action !== 'stop') throw new ApiError(409, 'agent_busy', '请等待当前任务结束后再操作。');
  let jobs, remove, uploaded;
  switch (action) {
    case 'stop':
      if (!agentBusy(project)) throw conflict();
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
      const { bytes, mime } = decodeReference(input.image);
      const ref = { id: uuid(), role: REFERENCE_ROLES[project.refs.length] };
      uploaded = `agent-images/${owner}/${ref.id}`;
      await bucket.put(uploaded, bytes, { httpMetadata: { contentType: mime } });
      project.refs.push(ref);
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
      }
      break;
    }
    case 'shot':
      if (!shot || shot.current) throw invalid('只能修改尚未生成的计划项。');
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
      jobs = await startRun(env, session, project, input);
  }
  project.requests.push(input.requestId);
  const saved = await save(bucket, owner, project, revision);
  if (!saved) {
    if (uploaded) await bucket.delete(uploaded);
    throw conflict();
  }
  if (remove) await bucket.delete(remove);
  if (jobs) {
    await dispatch(env, owner, project, jobs);
    const latest = await load(bucket, owner, id);
    return display(latest.project, latest.revision);
  }
  return display(project, saved.etag);
}
