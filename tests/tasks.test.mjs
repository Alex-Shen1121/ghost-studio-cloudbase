import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reserveTask, listTasks, TASK_LIFETIME, WORKER_MAX_DURATION_SECONDS, WORKER_VISIBILITY_TIMEOUT_SECONDS } from '../server/tasks.mjs';
import { createTaskCenter } from '../public/tasks.mjs';
import { processSelected, downloadName, downloadArchive } from '../public/bulk-actions.mjs';
import { unzipSync } from 'fflate';

import { databaseEnvironment, closeTestDatabases } from './database-fixture.mjs';
afterEach(closeTestDatabases);

async function taskBucket() { const env=await databaseEnvironment();const admin=(await env.BUCKET.accounts.all())[0];return {bucket:env.BUCKET,owner:admin.id}; }

test('Worker 可见性锁覆盖 Vercel 函数时限，避免 300 秒边界重复消费', async () => {
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url)));
  assert.equal(vercel.functions['api/agent-worker.js'].maxDuration, WORKER_MAX_DURATION_SECONDS);
  assert.equal(WORKER_VISIBILITY_TIMEOUT_SECONDS, 600);
  assert.ok(WORKER_VISIBILITY_TIMEOUT_SECONDS > WORKER_MAX_DURATION_SECONDS);
  assert.ok(TASK_LIFETIME > WORKER_MAX_DURATION_SECONDS * 1000);
});

test('跨实例争抢只允许三个名额，释放旧令牌不会误删新任务', async () => {
  const {bucket,owner} = await taskBucket();
  const outcomes = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => reserveTask(bucket, owner, 'request-' + i)));
  const admitted = outcomes.filter(row => row.status === 'fulfilled');
  assert.equal(admitted.length, 3);
  assert.ok(outcomes.filter(row => row.status === 'rejected').every(row => row.reason.code === 'task_limit'));
  await admitted[0].value();
  const releaseNew = await reserveTask(bucket, owner, 'new-request');
  await admitted[0].value();
  await assert.rejects(reserveTask(bucket, owner, 'fourth-request'), error => error.code === 'task_limit');
  await releaseNew();
});

test('旧版执行锁计入并发，过期任务标记中断，不产生新的付费请求', async () => {
  const {bucket,owner} = await taskBucket();
  await bucket.put(`locks/${owner}.json`, JSON.stringify({ expires: Date.now() + 60000 }));
  await reserveTask(bucket, owner, 'one'); await reserveTask(bucket, owner, 'two');
  await assert.rejects(reserveTask(bucket, owner, 'three'), error => error.code === 'task_limit');
  await bucket.put(`jobs/${owner}/stale-job.json`, JSON.stringify({ state: 'running', started: Date.now() - TASK_LIFETIME - 1000, model: 'gpt-image-2.6-flare' }));
  const result = await listTasks(bucket, owner);
  assert.equal(result.tasks[0].state, 'failed');assert.match(result.tasks[0].error, /超时或已中断/);
  assert.deepEqual((await listTasks(bucket, 'other')).tasks, []);
});

test('任务轮询恢复活动任务，完成通知只触发一次，退出后不写入旧账户状态', async () => {
  const finished = [], scheduled = []; let tasks = [{ id: 'task-a', state: 'running', started: Date.now(), workIds: [] }], held;
  const center = createTaskCenter({ request: async () => held ? held : { tasks: structuredClone(tasks) }, onChange: () => {}, onFinished: async rows => finished.push(...rows), schedule: fn => { scheduled.push(fn); return 1; }, cancel: () => {} });
  await center.start();assert.equal(center.snapshot().activeCount, 1);assert.equal(finished.length, 0);
  tasks[0] = { ...tasks[0], state: 'done', workIds: ['work-a'] };
  await center.refresh();await center.refresh();assert.equal(finished.length, 1);assert.equal(center.snapshot().activeCount, 0);
  let release;held = new Promise(resolve => release = resolve);const pending = center.refresh();center.stop();release({ tasks });await pending;
  assert.equal(center.snapshot().tasks.length, 0);
});

test('轮询期间新提交的任务不会被较早的列表响应抹掉', async () => {
  let release;const request = () => new Promise(resolve => release = resolve);
  const center = createTaskCenter({ request, onChange: () => {}, onFinished: async () => {}, schedule: () => 1, cancel: () => {} });
  const pending = center.start();center.add({ id: 'new-task', state: 'running', started: Date.now(), workIds: [] });
  release({ tasks: [] });await pending;assert.equal(center.snapshot().activeCount, 1);center.stop();
});

test('空闲和完成后停止轮询，隐藏页面暂停，返回页面只同步一次', async () => {
  let tasks = [], calls = 0, shown = true, nextId = 0;
  const timers = new Map(), finished = [];
  const center = createTaskCenter({
    request: async () => { calls++; return { tasks: structuredClone(tasks) }; },
    onChange: () => {}, onFinished: async rows => finished.push(...rows), visible: () => shown,
    schedule: (fn, delay) => { const id = ++nextId; timers.set(id, { fn, delay }); return id; },
    cancel: id => timers.delete(id),
  });
  await center.start(); assert.equal(calls, 1); assert.equal(timers.size, 0);
  tasks = [{ id: 'active', state: 'running', started: Date.now(), workIds: [] }];
  center.add(tasks[0]); assert.equal(timers.size, 1); assert.equal([...timers.values()][0].delay, 5000);
  shown = false; await center.refresh(); assert.equal(calls, 1); assert.equal(timers.size, 0);
  shown = true; await center.refresh(); assert.equal(calls, 2); assert.equal(timers.size, 1);
  tasks[0].state = 'done'; await center.refresh(); assert.equal(finished.length, 1); assert.equal(timers.size, 0);
  center.stop();
});

test('执行中的任务遇到网络故障逐步降低查询频率，恢复后回到正常间隔', async () => {
  let fail = false, delay;
  const center = createTaskCenter({
    request: async () => { if (fail) throw new Error('连接失败'); return { tasks: [{ id: 'active', state: 'running', workIds: [] }] }; },
    onChange: () => {}, onFinished: async () => {}, schedule: (_fn, ms) => { delay = ms; return 1; }, cancel: () => {},
  });
  await center.start(); assert.equal(delay, 5000);
  fail = true; await center.refresh(); assert.equal(delay, 10000);
  await center.refresh(); assert.equal(delay, 20000);
  await center.refresh(); assert.equal(delay, 30000);
  fail = false; await center.refresh(); assert.equal(delay, 5000);
  center.stop();
});

test('批量操作限制并发并保留逐项失败，ZIP 包含全部原图且名称不冲突', async t => {
  let active = 0, peak = 0;
  const results = await processSelected([1, 2, 3, 4, 5], async item => { active++;peak = Math.max(active, peak);await new Promise(resolve => setTimeout(resolve, 5));active--;if (item === 3) throw new Error('单项失败');return item * 2; });
  assert.equal(peak, 3);assert.equal(results.filter(row => row.ok).length, 4);assert.equal(results[2].item, 3);assert.equal(results[2].ok, false);
  const works = [{ title: '重复/标题', image: '/first', mime: 'image/jpeg', fileBytes: 3 }, { title: '重复/标题', image: '/second', mime: 'image/gif', fileBytes: 3 }];
  t.mock.method(globalThis, 'fetch', async url => new Response(new Uint8Array(url === '/first' ? [1, 2, 3] : [4, 5, 6])));
  const zip = unzipSync(new Uint8Array(await (await downloadArchive(works)).arrayBuffer()));
  assert.deepEqual(Object.keys(zip), works.map(downloadName));
  assert.deepEqual([...zip[downloadName(works[1], 1)]], [4, 5, 6]);
  assert.ok(Object.keys(zip).every(name => !name.includes('/')));
});
