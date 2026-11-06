import { ApiError } from './errors.mjs';

export const MAX_ACTIVE_TASKS = 3;
// 比生产函数的 300 秒上限多留一段状态同步时间；超时任务不自动重新计费。
export const TASK_LIFETIME = 330_000;
const managedAnalysis = task => task.kind === 'analysis' && task.analysisMode === 'background';
const activeStates = new Set(['queued', 'running', 'saving']);
const interruptedMessage = task => task.kind === 'analysis' ? '反推任务执行超时或已中断，未能保存完整提示词，请重新提交。' : '任务执行超时或已中断。请先检查我的作品，确认结果后再重新提交。';

export function isActiveTask(task) { return activeStates.has(task.state); }
export async function readTask(bucket, owner, id) {
  const file = await bucket.get(`jobs/${owner}/${id}.json`);
  return file ? { ...(await file.json()), id } : null;
}
export async function writeTask(bucket, owner, task, options = {}) {
  const { requireFeed = false, ...storageOptions } = options;
  const saved = await bucket.put(`jobs/${owner}/${task.id}.json`, JSON.stringify(task), { ...storageOptions, httpMetadata: { contentType: 'application/json' } });
  if (saved) {
    try { await updateFeed(bucket, owner, [publicTask(task)]); }
    catch (error) { if (requireFeed) throw error; }
  }
  return saved;
}
export function publicTask(task) {
  const first = task.result?.works?.[0];
  return {
    id: task.id, kind: task.kind || 'image', notice: task.syncMessage || null, canCancel: task.kind === 'analysis' && isActiveTask(task) && Boolean(task.responseId), cleanupPending: Boolean(task.cleanupPending), ...(task.kind === 'analysis' ? { effort: task.effort } : {}), analysisId: task.kind === 'analysis' && task.state === 'done' ? task.id : null, state: task.state, started: task.started || first?.timestamp || task.completed,
    completed: task.completed || null, prompt: task.prompt || first?.prompt || '',
    model: task.model || task.result?.model || first?.model || '',
    count: task.kind === 'analysis' ? 0 : task.count || task.result?.works?.length || 1,
    outputFormat: task.outputFormat || first?.outputFormat || 'jpeg',
    workIds: (task.result?.works || []).map(work => work.id),
    error: task.state === 'failed' ? task.message || '这次任务未能完成，请检查作品后重新提交。' : null,
  };
}

const sortTasks = tasks => tasks.sort((a, b) => Number(isActiveTask(b)) - Number(isActiveTask(a)) || (b.started || 0) - (a.started || 0)).slice(0, 50);
async function updateFeed(bucket, owner, changes) {
  const key = `task-feeds/${owner}.json`;
  for (let attempt = 0; attempt < 12; attempt++) {
    const file = await bucket.get(key), previous = file ? (await file.json()).tasks : [];
    const merged = new Map(previous.map(task => [task.id, task]));
    for (const task of changes) {
      const known = merged.get(task.id);
      // 一个较慢的状态写入不能把已完成任务改回执行中。
      if (known?.completed && (!task.completed || known.completed > task.completed)) continue;
      merged.set(task.id, task);
    }
    const saved = await bucket.put(key, JSON.stringify({ tasks: sortTasks([...merged.values()]) }), {
      httpMetadata: { contentType: 'application/json' },
      onlyIf: file ? { etagMatches: file.etag } : { etagDoesNotMatch: '*' },
    });
    if (saved) return;
    await new Promise(resolve => setTimeout(resolve, 8 + Math.random() * 24));
  }
  throw new ApiError(503, 'task_feed_busy', '任务中心正在同步，请稍后再提交。');
}

async function changeSlots(bucket, owner, change, namespace = 'generation') {
  const key = `locks/${namespace}-${owner}.json`;
  for (let attempt = 0; attempt < 12; attempt++) {
    const file = await bucket.get(key);
    const value = file ? await file.json() : { slots: [] };
    const slots = (value.slots || []).filter(slot => slot.expires > Date.now());
    const next = change(slots);
    if (next === null) return;
    const saved = await bucket.put(key, JSON.stringify({ slots: next }), {
      httpMetadata: { contentType: 'application/json' },
      onlyIf: file ? { etagMatches: file.etag } : { etagDoesNotMatch: '*' },
    });
    if (saved) return;
    await new Promise(resolve => setTimeout(resolve, 8 + Math.random() * 24));
  }
  throw new ApiError(409, 'task_conflict', '任务状态正在更新，请稍后再试。');
}

export async function reserveTask(bucket, owner, requestId, { kind = 'image', lifetime = TASK_LIFETIME } = {}) {
  const analysis = kind === 'analysis', namespace = analysis ? 'analysis' : 'generation', limit = analysis ? 1 : MAX_ACTIVE_TASKS;
  const legacy = analysis ? null : await bucket.get(`locks/${owner}.json`);
  const legacyCount = legacy && (await legacy.json()).expires > Date.now() ? 1 : 0;
  const token = crypto.randomUUID();
  await changeSlots(bucket, owner, slots => {
    if (slots.some(slot => slot.requestId === requestId)) throw new ApiError(409, 'duplicate_request', '这个任务已经提交，请在任务中心查看进度。');
    if (slots.length + legacyCount >= limit) throw new ApiError(429, analysis ? 'analysis_busy' : 'task_limit', analysis ? '已有一个图片反推正在执行，请完成后再提交。' : '每个账户最多同时执行 3 个生图任务，请等其中一个完成后再提交。');
    return [...slots, { requestId, token, expires: Date.now() + lifetime }];
  }, namespace);
  const release = () => changeSlots(bucket, owner, slots => slots.some(slot => slot.token === token) ? slots.filter(slot => slot.token !== token) : null, namespace);
  release.token = token;
  return release;
}

export async function releaseAnalysisTask(bucket, owner, task) {
  await changeSlots(bucket, owner, slots => slots.some(slot => slot.requestId === task.id && slot.token === task.leaseToken) ? slots.filter(slot => !(slot.requestId === task.id && slot.token === task.leaseToken)) : null, 'analysis');
}

export async function listTasks(bucket, owner) {
  const feed = await bucket.get(`task-feeds/${owner}.json`);
  if (feed) {
    const tasks = (await feed.json()).tasks, changes = [];
    // 只核对执行中的任务，避免每次轮询重读全部历史作品与任务。
    await Promise.all(tasks.filter(isActiveTask).map(async row => {
      const task = await readTask(bucket, owner, row.id);
      if (!task) return;
      if (isActiveTask(task) && !managedAnalysis(task) && (task.expires || task.started + TASK_LIFETIME) <= Date.now()) {
        const file = await bucket.get(`jobs/${owner}/${row.id}.json`);
        const latest = file && await file.json();
        if (latest && isActiveTask(latest)) {
          const failed = { ...latest, id: row.id, state: 'failed', completed: Date.now(), code: 'task_interrupted', message: interruptedMessage(latest) };
          const saved = await writeTask(bucket, owner, failed, { onlyIf: { etagMatches: file.etag } });
          Object.assign(task, saved ? failed : await readTask(bucket, owner, row.id));
        } else if (latest) Object.assign(task, latest);
      }
      const current = publicTask(task);
      if (JSON.stringify(current) !== JSON.stringify(row)) changes.push(current);
      Object.assign(row, current);
    }));
    if (changes.length) await updateFeed(bucket, owner, changes).catch(() => {});
    return { tasks: sortTasks(tasks), maxActive: MAX_ACTIVE_TASKS };
  }
  const keys = []; let cursor;
  do {
    const page = await bucket.list({ prefix: `jobs/${owner}/`, limit: 1000, ...(cursor ? { cursor } : {}) });
    keys.push(...page.objects.map(item => item.key));
    cursor = page.truncated ? page.cursor : null;
  } while (cursor);
  const tasks = []; let index = 0;
  await Promise.all(Array.from({ length: Math.min(8, keys.length) }, async () => {
    while (index < keys.length) {
      const key = keys[index++], file = await bucket.get(key);
      if (!file) continue;
      const task = { ...(await file.json()), id: key.split('/').at(-1).replace(/\.json$/, '') };
      if (isActiveTask(task) && !managedAnalysis(task) && (task.expires || task.started + TASK_LIFETIME) <= Date.now()) {
        task.state = 'failed'; task.completed = Date.now(); task.code = 'task_interrupted';
        task.message = interruptedMessage(task);
        const updated = await writeTask(bucket, owner, task, { onlyIf: { etagMatches: file.etag } });
        // 生成进程可能刚完成，条件更新失败时读取它的最终结果。
        if (!updated) { const latest = await readTask(bucket, owner, task.id); if (latest) Object.assign(task, latest); }
      }
      tasks.push(publicTask(task));
    }
  }));
  const recent = sortTasks(tasks);
  // 第一次读取兼容已有任务；之后只读最近记录与活动的生图、反推任务。
  if (recent.length) await updateFeed(bucket, owner, recent).catch(() => {});
  return { tasks: recent, maxActive: MAX_ACTIVE_TASKS };
}
