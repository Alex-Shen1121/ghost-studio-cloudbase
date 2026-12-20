import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceRun, compileRun } from '../server/agent.mjs';

function project(jobs, stopped = false) {
  return { shots: [{ current: null, versions: [] }, { current: null, versions: [] }], activity: { started: 1 }, run: { jobs, stopped } };
}

test('旧版 jobs 可编译为拓扑运行图，独立节点同轮入队', () => {
  const value = project([
    { id: 'main', kind: 'image', index: 0, state: 'queued' },
    { id: 'detail', kind: 'image', index: 1, state: 'blocked' },
    { id: 'audit', kind: 'custom', state: 'blocked' },
  ]);
  const run = compileRun(value);
  assert.equal(run.version, 2);
  assert.deepEqual(run.order, ['main', 'detail', 'audit']);
  assert.deepEqual(run.jobs.find(job => job.id === 'detail').dependsOn, ['main']);
  assert.deepEqual(advanceRun(value).map(job => job.id), ['audit']);
  value.run.jobs.find(job => job.id === 'main').state = 'done';
  value.shots[0].current = 'main-work';
  assert.deepEqual(advanceRun(value).map(job => job.id), ['detail']);
});

test('旧版 nodes 或 graph.nodes 可作为 jobs 的兼容来源，并保留运行图顺序', () => {
  const fromNodes = compileRun({ nodes: [{ id: 'legacy-node', kind: 'custom', state: 'blocked' }] });
  assert.deepEqual(fromNodes.jobs.map(job => job.id), ['legacy-node']);
  const value = { shots: [], activity: { started: 1 }, run: { jobs: [], graph: { nodes: [{ id: 'legacy-graph', kind: 'custom', state: 'blocked' }] } } };
  const ready = advanceRun(value);
  assert.deepEqual(ready.map(job => job.id), ['legacy-graph']);
  assert.deepEqual(value.run.graph.order, ['legacy-graph']);
});

test('依赖失败只跳过下游，停止运行不会产生新的队列节点', () => {
  const value = project([
    { id: 'main', kind: 'image', index: 0, state: 'failed', error: '上游失败' },
    { id: 'detail', kind: 'image', index: 1, state: 'blocked' },
    { id: 'independent', kind: 'custom', state: 'blocked' },
  ]);
  assert.deepEqual(advanceRun(value).map(job => job.id), ['independent']);
  assert.equal(value.run.jobs.find(job => job.id === 'detail').state, 'skipped');
  value.run.jobs.find(job => job.id === 'independent').state = 'blocked';
  value.run.stopped = true;
  assert.deepEqual(advanceRun(value), []);
  assert.equal(value.run.jobs.find(job => job.id === 'independent').state, 'skipped');
});

test('运行图拒绝循环依赖，避免工作线程互相等待', () => {
  assert.throws(() => compileRun([
    { id: 'a', kind: 'custom', state: 'blocked', dependsOn: ['b'] },
    { id: 'b', kind: 'custom', state: 'blocked', dependsOn: ['a'] },
  ]), /循环/);
});
