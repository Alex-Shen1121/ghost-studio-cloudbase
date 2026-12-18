export const activeTask = task => ['queued', 'running', 'saving'].includes(task.state);
export const taskLabel = task => task.kind === 'agent' && activeTask(task) ? '正在创作' : task.kind === 'analysis' && task.state === 'running' ? '正在反推' : ({ queued: '已提交', running: '正在生成', saving: '正在保存', done: '已完成', failed: '未完成' })[task.state] || '正在同步';

export function createTaskCenter({ request, onChange, onFinished, schedule = setTimeout, cancel = clearTimeout, visible = () => globalThis.document?.visibilityState !== 'hidden' }) {
  let tasks = [], error = '', loading = false, epoch = 0, timer, enabled = false, initialized = false;
  let inFlight = null, openedAt = Date.now(), failures = 0;
  const snapshot = () => ({ tasks, error, loading, activeCount: tasks.filter(task => activeTask(task) && !['agent', 'analysis'].includes(task.kind)).length, analysisActiveCount: tasks.filter(task => activeTask(task) && task.kind === 'analysis').length, agentActiveCount: tasks.filter(task => activeTask(task) && task.kind === 'agent').length, totalActiveCount: tasks.filter(activeTask).length, maxActive: 3 });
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
        const previous = new Map(tasks.map(task => [task.id, task]));
        // 保留本次读取期间刚提交的任务，下一次轮询再由服务器确认。
        const ids = new Set(result.tasks.map(task => task.id));
        tasks = [...result.tasks, ...tasks.filter(task => task.local && !ids.has(task.id))];
        error = ''; failures = 0;
        const finished = initialized ? tasks.filter(task => !activeTask(task) && (activeTask(previous.get(task.id) || {}) || (!previous.has(task.id) && task.started >= openedAt))) : [];
        initialized = true;
        emit();
        if (finished.length) await onFinished(finished);
      } catch (failure) { if (epoch === currentEpoch) { error = failure.message; failures = Math.min(failures + 1, 3); } }
      finally {
        if (epoch === currentEpoch) { loading = false; inFlight = null; emit(); plan(); }
      }
    })();
    return inFlight;
  }
  return {
    snapshot, refresh,
    start() { enabled = true; openedAt = Date.now(); return refresh(); },
    add(task) { tasks = [{ ...task, local: true }, ...tasks.filter(row => row.id !== task.id)]; initialized = true; emit(); plan(); },
    stop() { epoch++; enabled = false; cancel(timer); tasks = []; error = ''; loading = false; initialized = false; inFlight = null; failures = 0; },
  };
}
