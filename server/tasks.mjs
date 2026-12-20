import { ApiError } from './errors.mjs';

export const MAX_ACTIVE_TASKS = 3;
// 队列锁必须覆盖函数最长运行时间，避免 300 秒边界触发第二个消费者；状态任务会在 330 秒后由刷新或重投收敛。
export const WORKER_MAX_DURATION_SECONDS = 300;
export const WORKER_VISIBILITY_TIMEOUT_SECONDS = 600;
// Worker 最长运行 300 秒，任务状态多保留 30 秒供刷新或重投恢复；超时任务不自动重新计费。
export const TASK_LIFETIME = 330_000;
const managedAnalysis = task => task.kind === 'analysis' && task.analysisMode === 'background';
// submitting 和 unknown 代表提交结果没有确认，必须继续阻止新反推，不能按失败自动重提。
const activeStates = new Set(['queued', 'running', 'saving', 'submitting', 'unknown']);
const interruptedMessage = task => task.kind === 'analysis' ? '反推任务执行超时或已中断，未能保存完整提示词，请重新提交。' : '任务执行超时或已中断。请先检查我的作品，确认结果后再重新提交。';

export function isActiveTask(task) { return activeStates.has(task.state); }
export async function readTask(bucket, owner, id) {
  const file = await bucket.get(`jobs/${owner}/${id}.json`);
  return file ? { ...(await file.json()), id } : null;
}
export async function writeTask(bucket, owner, task, options = {}) {
  const { requireFeed, ...storageOptions } = options;
  return bucket.put(`jobs/${owner}/${task.id}.json`, JSON.stringify(task), { ...storageOptions, httpMetadata: { contentType: 'application/json' } });
}
export function publicTask(task) {
  const first = task.result?.works?.[0];
  return {
    ...(task.projectId ? { projectId: task.projectId, progress: task.progress } : {}),
    id: task.id, kind: task.kind || 'image', notice: task.syncMessage || null, canCancel: task.kind === 'analysis' && isActiveTask(task) && Boolean(task.responseId), cleanupPending: Boolean(task.cleanupPending), ...(task.kind === 'analysis' ? { effort: task.effort } : {}), analysisId: task.kind === 'analysis' && task.state === 'done' ? task.id : null, state: task.state, started: task.started || first?.timestamp || task.completed,
    completed: task.completed || null, prompt: task.prompt || first?.prompt || '',
    model: task.model || task.result?.model || first?.model || '',
    count: ['agent', 'analysis'].includes(task.kind) ? 0 : task.count || task.result?.works?.length || 1,
    outputFormat: task.outputFormat || first?.outputFormat || 'jpeg',
    workIds: (task.result?.works || []).map(work => work.id),
    error: ['failed', 'unknown'].includes(task.state) ? task.message || (task.state === 'unknown' ? '任务状态暂未确认，请先核对用量后再操作。' : '这次任务未能完成，请检查作品后重新提交。') : null,
  };
}

export async function reserveTask(bucket, owner, requestId, { kind = 'image', lifetime = TASK_LIFETIME } = {}) {
  const token = await bucket.tasks.reserve(owner, requestId, kind, lifetime);
  const release = () => bucket.tasks.release(owner, kind, token);
  release.token = token;
  return release;
}

export async function releaseAnalysisTask(bucket, owner, task) {
  await bucket.tasks.release(owner, 'analysis', task.leaseToken, task.id);
}

export async function listTasks(bucket, owner) {
  const rows = await bucket.tasks.recent(owner);
  const tasks = await Promise.all(rows.map(async row => {
    let task = { ...row.data, id: row.id };
    if (task.kind === 'agent') {
      if (task.state === 'unknown') return { ...publicTask(task), revision: row.etag };
      if (isActiveTask(task) && task.expires <= Date.now()) return publicTask({ ...task, state: 'failed', message: '任务已超时，请进入项目核对结果。' });
      return { ...publicTask(task), revision: row.etag };
    }
    if (isActiveTask(task) && !managedAnalysis(task) && (task.expires || task.started + TASK_LIFETIME) <= Date.now()) {
      const failed = { ...task, state: 'failed', completed: Date.now(), code: 'task_interrupted', message: interruptedMessage(task) };
      const saved = await writeTask(bucket, owner, failed, { onlyIf: { etagMatches: row.etag } });
      task = saved ? failed : await readTask(bucket, owner, row.id) || task;
    }
    return publicTask(task);
  }));
  tasks.sort((a, b) => Number(isActiveTask(b)) - Number(isActiveTask(a)) || (b.started || 0) - (a.started || 0));
  return { tasks, maxActive: MAX_ACTIVE_TASKS };
}
