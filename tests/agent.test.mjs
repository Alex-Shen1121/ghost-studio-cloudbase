import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleApi, generateAgentImage } from '../server/api.mjs';
import { processAgentJob } from '../server/agent.mjs';
import { AGENT_IMAGE_BYTE_BUDGET, loadAgentImages } from '../server/agent-model.mjs';
import { reserveTask } from '../server/tasks.mjs';
import { databaseEnvironment, closeTestDatabases } from './database-fixture.mjs';
import { createAgentAdmin } from '../public/optimizer-admin.mjs';
import { createTaskCenter, taskCost, taskLabel, taskStage } from '../public/tasks.mjs';
import { defaultImageOptions, estimateShots, missingSummaries, recommendationLimit, shotStatus } from '../public/agent-options.mjs';
import { analysisCost, analysisEfforts } from '../public/factory-options.mjs';
import { optimizerLimits } from '../public/optimizer-options.mjs';
import { canvasNodes, positionShots, positionVersions } from '../public/agent-canvas.mjs';
import { modelCapabilities } from '../public/image-options.mjs';

afterEach(closeTestDatabases);
const uuid = () => crypto.randomUUID();
const photo = (await readFile(new URL('../public/assets/architecture.jpg', import.meta.url))).toString('base64');
const imageModel = 'gpt-image-2.6-flare';
const settings = { imageModel, quality: 'high', autoReview: false };
const plan = { action: 'plan', reply: '先生成主图，再完成衍生图。', title: '花器组图', shots:
  ['主视觉', '材质特写', '生活场景', '主题海报'].map(name => ({ name, ratio: '4:5', prompt: '展示白瓷花器的' + name })) };
const review = { summary: '标题需要修正', checks: [{ label: '文字', passed: false, detail: '标题缺字' }],
  suggestion: '只补齐标题', region: { x: 5, y: 10, width: 40, height: 20 } };
const usage = { input_tokens: 80, output_tokens: 120, input_tokens_details: { text_tokens: 72, image_tokens: 8 } };

async function setup(t) {
  const queue = [], calls = [];
  const env = await databaseEnvironment({ enqueue: async message => { queue.push(message); } });
  const mock = { plan, review, models: [imageModel, 'gpt-image-1.5', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.2-sol', 'unknown'], image: () => Response.json({ data: [{ b64_json: photo }], usage }) };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer ' + env.OPENAI_API_KEY);
    if (url.endsWith('/models')) return Response.json({ data: mock.models.map(id => ({ id })) });
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    if (url.endsWith('/responses')) {
      const output = mock[body.text.format.name.slice('agent_'.length)];
      if (mock.response) return Response.json(mock.response);
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(output) }] }], usage });
    }
    return mock.image(body);
  });
  const request = (path, body, cookie, method = body ? 'POST' : 'GET') => handleApi(new Request('https://example.test/api/' + path, {
    method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body),
  }), env);
  const login = async (path, credentials) => {
    const response = await request('auth/' + path, credentials);
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const admin = await login('login', { username: 'admin', password: env.ADMIN_INITIAL_PASSWORD });
  const member = await login('register', { username: 'artist', password: 'test-artist-123', inviteCode: env.INVITE_CODE });
  async function api(path, body, cookie = member, method, status = 200) {
    const response = await request(path, body, cookie, method);
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data).slice(0, 350));
    return data;
  }
  const create = overrides => api('agent', { ...settings, ...overrides, requestId: uuid() });
  const command = (p, action, args = {}, status) => api('agent/' + p.id, { action, revision: p.revision, requestId: uuid(), ...args }, member, 'POST', status);
  const work = (job = queue.shift()) => processAgentJob(env, job, generateAgentImage);
  const read = p => api('agent/' + p.id);
  const send = async (p, text = '为白瓷花器做四张图') => {
    await command(p, 'message', { text });
    await work();
    return read(p);
  };
  return { queue, calls, mock, env, admin, member, api, request, create, command, work, read, send };
}

test('Agent 视觉图片串行读取并受总字节预算约束', async () => {
  const bytes = Buffer.alloc(1024, 1), active = { value: 0 }, peak = { value: 0 };
  const bucket = { get: async () => {
    active.value++; peak.value = Math.max(peak.value, active.value);
    await new Promise(resolve => setImmediate(resolve)); active.value--;
    return { size: bytes.length, httpMetadata: { contentType: 'image/jpeg' }, body: new Response(bytes).body };
  } };
  const images = await loadAgentImages(bucket, 'owner', [['底图', 'one', false], ['参考图', 'two', true], ['参考图', 'three', true]], { maxBytes: 4096 });
  assert.equal(peak.value, 1);
  assert.equal(images.length, 3);
  assert.ok(images.every(image => image.startsWith('data:image/jpeg;base64,')));
  await assert.rejects(loadAgentImages(bucket, 'owner', [['参考图', 'large', true]], { maxBytes: 512 }), error => error.code === 'agent_images_too_large');
  await assert.rejects(loadAgentImages(bucket, 'owner', Array.from({ length: 2 }, (_, index) => ['参考图', String(index), true]), { maxBytes: AGENT_IMAGE_BYTE_BUDGET, maxPayloadBytes: 100 }), error => error.code === 'references_too_large');
});

test('新 Agent 项目优先选择 Sunburst，目录中没有时继续使用可用模型',()=>{
  const sunburst='gpt-image-2.6-sunburst';
  const models=[imageModel,sunburst].map(modelCapabilities);
  assert.equal(defaultImageOptions(models,imageModel).imageModel,sunburst);
  assert.equal(defaultImageOptions(models.slice(0,1),sunburst).imageModel,imageModel);
});

test('后台只允许管理员从密钥目录保存 Agent 配置，任务用提交时的配置', async t => {
  const { api, admin, member, create, command, calls, work, read, queue } = await setup(t);
  await api('admin/agent', undefined, member, 'GET', 403);
  const config = await api('admin/agent', undefined, admin);
  assert.deepEqual(config, { model: 'gpt-6.2-sol', effort: 'medium', revision: null, models: ['gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.2-sol'] });
  assert.deepEqual((await api('agent')).config, { model: 'gpt-6.2-sol', effort: 'medium' });
  const update = { model: 'gpt-6.1-sol', effort: 'xhigh', revision: null };
  await api('admin/agent', update, member, 'PUT', 403);
  await api('admin/agent', { ...update, model: 'gpt-6-astra' }, admin, 'PUT', 400);
  await api('admin/agent', { ...update, effort: 'none' }, admin, 'PUT', 400);
  const project = await create();
  await command(project, 'message', { model: 'gpt-6-astra', text: '一张图' }, 400);
  await command(project, 'message', { effort: 'max', text: '一张图' }, 400);
  const request = { text: '先讨论画面', requestId: uuid() };
  await command(project, 'message', request);
  await command(project, 'message', request);
  assert.equal(queue.length, 1);
  assert.deepEqual(Object.keys(queue[0]).sort(), ['jobId', 'owner', 'projectId']);
  await api('admin/agent', update, admin, 'PUT');
  await api('admin/agent', update, admin, 'PUT', 409);
  assert.equal((await api('admin/prompt-optimizer', undefined, admin)).revision, null);
  assert.equal((await api('admin/prompt-factory', undefined, admin)).effort, 'max');
  const job = queue.shift();
  await Promise.all([work(job), work(job)]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.model, config.model);
  assert.equal(calls[0].body.reasoning.effort, config.effort);
  assert.equal(calls[0].body.store, false);
  const p = await read(project);
  assert.equal(JSON.stringify(p).includes('authVersion'), false);
  assert.equal(p.shots.length, 4);
  await command(p, 'message', { text: '换成蓝调' });
  await work();
  assert.equal(calls[1].body.model, update.model);
  assert.equal(calls[1].body.reasoning.effort, update.effort);
  assert.equal((await api('budget')).imageCount, 0);
  assert.ok((await api('budget')).spentUsd > 0);
});

test('Agent project.ui 状态按账户和项目隔离，版本冲突与图片内容均被拒绝，旧项目可补写状态', async t => {
  const { env, api, admin, member, create } = await setup(t);
  let project = await create();
  const owner = (await api('session')).user.id;
  const state = { layout: 'B', draft: { text: '保留草稿', source: 'work-id' }, canvas: { zoom: 1.2, offsets: [['work-id', { x: 20, y: 30 }]] } };
  const saved = await api('agent/' + project.id, { action: 'state', revision: project.revision, value: state });
  assert.equal(saved.project.ui.layout, 'B');
  assert.equal(saved.state.draft.text, '保留草稿');
  assert.notEqual(saved.revision, project.revision);
  project = await api('agent/' + project.id);
  assert.equal(project.ui.canvas.offsets[0][0], 'work-id');
  await api('agent/' + project.id, { action: 'state', revision: 'stale-revision', value: state }, member, 'POST', 409);
  await api('agent/' + project.id, { action: 'state', revision: project.revision, value: { draft: { image: 'data:image/png;base64,敏感内容' } } }, member, 'POST', 400);
  await api('agent/' + project.id, { action: 'state', revision: project.revision, value: state }, admin, 'POST', 404);

  const key = `projects/${owner}/${project.id}.json`, file = await env.BUCKET.get(key), legacy = await file.json();
  legacy.ui = { layout: 'B', draft: { image: 'data:image/png;base64,旧敏感内容' } };
  assert.ok(await env.BUCKET.put(key, JSON.stringify(legacy), { onlyIf: { etagMatches: file.etag } }));
  project = await api('agent/' + project.id);
  assert.deepEqual(project.ui, { version: 1 });
  const migrated = await api('agent/' + project.id, { action: 'state', revision: project.revision, state: { layout: 'C' } });
  assert.equal(migrated.project.ui.layout, 'C');

  const accountState = await api('agent/state', { revision: null, state: { draft: { text: '账户草稿' } } }, member, 'POST');
  assert.equal((await api('agent/state')).state.draft.text, '账户草稿');
  await api('agent/state', { revision: null, state: { draft: { text: '覆盖' } } }, member, 'POST', 409);
  assert.equal(accountState.state.draft.text, '账户草稿');
});

test('Agent 生图记录 attempt、血缘和费用授权，并把血缘写入作品', async t => {
  const { api, create, send, command, work, read } = await setup(t);
  let project = await send(await create());
  project = await command(project, 'generate', { scope: 'main', confirm: true });
  await work();
  project = await read(project);
  const job = project.run.jobs.find(item => item.kind === 'image');
  assert.equal(job.attempts.length, 1);
  assert.equal(job.attempts[0].status, 'succeeded');
  assert.equal(project.attempts.find(item => item.jobId === job.id).id, job.attempts[0].id);
  assert.equal(project.lineage.some(item => item.jobId === job.id), true);
  assert.equal(project.feeAuthorizations.find(item => item.requestId === job.id).attemptId, job.attempts[0].id);
  const works = (await api('works')).works;
  assert.equal(works[0].lineage.jobId, job.id);
  assert.equal(works[0].lineage.feeAuthorizationId, job.feeAuthorizationId);
});

test('项目、参考图、会话和版本按账户隔离，编辑计划带版本条件，主图确认后再扩图', async t => {
  const { create, request, api, admin, member, read, command, calls, queue, work } = await setup(t);
  let p = await create({ autoReview: true });
  const beforeAttach = p, attachment = { requestId: uuid(), image: 'data:image/jpeg;base64,' + photo };
  p = await command(p, 'attach', attachment);
  assert.equal((await read(p)).refs[0].requestId, attachment.requestId);
  const replay = await command(beforeAttach, 'attach', attachment);
  assert.equal(replay.revision, p.revision);
  assert.deepEqual(replay.refs, p.refs);
  p = await command(p, 'role', { ref: p.refs[0].id, role: '色彩' });
  const path = 'agent/refs/' + p.refs[0].id;
  assert.equal((await request(path, undefined, admin)).status, 404);
  assert.equal((await request(path, undefined, member)).headers.get('Content-Type'), 'image/jpeg');
  await api('agent/' + p.id, undefined, admin, 'GET', 404);
  assert.equal((await api('agent', undefined, admin)).projects.length, 0);
  const before = p;
  await command(p, 'message', { text: '引用素材', reference: uuid() }, 400);
  await command(p, 'message', { text: '参考色彩做四张图', reference: p.refs[0].id });
  await work();
  p = await read(p);
  assert.equal(JSON.parse(calls[0].body.input[0].content[0].text).messages[0].reference, 1);
  assert.equal(calls[0].body.input[0].content.at(-1).type, 'input_image');
  await command(before, 'rename', { title: '旧状态' }, 409);
  p = await command(p, 'shot', { name: '封面', ratio: '1:1', prompt: '白瓷与日光', index: 0 });
  assert.equal(p.planVersion, 2);
  await command(p, 'generate', { scope: 'main' }, 400);
  await command(p, 'generate', { scope: 'one', index: 1, confirm: true }, 400);
  p = await command(p, 'generate', { scope: 'main', confirm: true });
  assert.equal(queue.length, 1);
  assert.equal((await api('tasks')).tasks[0].kind, 'agent');
  await work();
  assert.equal(queue.length, 0);
  p = await read(p);
  assert.equal(p.activity.state, 'done');
  assert.ok(p.shots[0].current);
  assert.equal(calls[1].body.size, '1024x1024');
  assert.match(calls[1].body.prompt, /色彩/);
  assert.equal(calls[1].body.images.length, 1);
  p = await command(p, 'generate', { scope: 'all', confirm: true });
  assert.equal(queue.length, 3);
  await Promise.all(queue.splice(0).map(work));
  assert.equal(queue.length, 4);
  assert.equal(calls[2].body.images.length, 2);
  assert.ok(calls.slice(2).every(call => call.url.endsWith('/images/edits')));
  await Promise.all(queue.splice(0).map(work));
  p = await read(p);
  assert.equal(p.activity.state, 'done');
  assert.equal(shotStatus(p.shots[1]), '待处理');
  assert.deepEqual(p.shots[1].versions[0].review.region, review.region);
  assert.equal((await api('budget')).imageCount, 4);
  const works = (await api('works')).works;
  assert.equal(works.filter(item => item.parentId === p.shots[0].current).length, 3);
  assert.equal((await api('works', undefined, admin)).works.length, 0);
  assert.equal((await api('square')).posts.length, 0);
  assert.equal(p.fees.chat + p.fees.image + p.fees.review, (await api('budget')).spentUsd);
  p = await command(p, 'detach', { ref: p.refs[0].id });
  assert.equal((await request(path, undefined, member)).status, 404);
  assert.equal(p.messages[0].refs.length, 0);
});

test('重复投递不重出图，单项失败单独重试，微调只新增候选版本，可采用和回退', async t => {
  const { mock, create, send, command, read, work, calls, queue, api } = await setup(t);
  let p = await send(await create());
  p = await command(p, 'generate', { scope: 'all', confirm: true });
  assert.equal(queue.length, 1);
  const main = queue.shift();
  await Promise.all([work(main), work(main)]);
  assert.equal(queue.length, 3);
  const normal = mock.image;
  mock.image = body => body.prompt.includes('特写') ? Response.json({ error: {} }, { status: 429 }) : normal();
  await Promise.all(queue.splice(0).map(work));
  p = await read(p);
  assert.equal(p.activity.state, 'failed');
  assert.ok(p.shots[1].error);
  assert.equal(p.shots.filter(item => item.current).length, 3);
  mock.image = normal;
  await command(p, 'generate', { scope: 'one', index: 1, confirm: true });
  assert.equal(queue.length, 1);
  await work();
  p = await read(p);
  const first = p.shots[1].current;
  mock.plan = { action: 'edit', target: 2, instruction: '把色温调暖', reply: '只改第二张的色温。' };
  await command(p, 'message', { index: 1, text: '更温暖' });
  await work();
  p = await read(p);
  assert.equal(p.proposal.source, first);
  assert.match(calls.at(-1).body.input[0].content.at(-1).image_url, /^data:image/);
  await command(p, 'edit', { ...p.proposal, confirm: true });
  await work();
  p = await read(p);
  assert.equal(p.shots[1].current, first);
  const second = p.shots[1].pending;
  assert.ok(second && second !== first);
  assert.equal(p.shots[1].versions[1].parentId, first);
  assert.equal(p.shots[0].current, p.shots[0].versions[0].id);
  p = await command(p, 'version', { index: 1, workId: second });
  p = await command(p, 'version', { index: 1, workId: first });
  assert.equal(p.shots[1].current, first);
  assert.equal(p.shots[1].versions.length, 2);
  await command(p, 'review', { indexes: [1], confirm: true });
  await work();
  p = await read(p);
  assert.equal(shotStatus(p.shots[1]), '待处理');
  p = await command(p, 'approve', { index: 1, workId: first });
  assert.equal(shotStatus(p.shots[1]), '已通过');
  assert.equal((await api('budget')).imageCount, 5);
  assert.equal(queue.length, 0);
});

test('从历史版本对话和精修，助手与生图收到同一张底图，保留当前版本和全部分支', async t => {
  const { mock, create, send, command, read, work, calls, queue, api } = await setup(t);
  let p = await send(await create());
  await command(p, 'generate', { scope: 'main', confirm: true });
  await work();
  p = await read(p);
  const first = p.shots[0].current;
  const another = (await readFile(new URL('../public/assets/still-life.jpg', import.meta.url))).toString('base64');
  mock.image = () => Response.json({ data: [{ b64_json: another }], usage });
  await command(p, 'edit', { index: 0, source: first, instruction: '背景换成餐厅', confirm: true });
  await work();
  p = await read(p);
  const second = p.shots[0].pending;
  p = await command(p, 'version', { index: 0, workId: second });

  await command(p, 'message', { text: '无目标', source: first }, 400);
  await command(p, 'message', { text: '其他图片', index: 1, source: first }, 400);
  await command(p, 'message', { text: '不存在的版本', index: 0, source: uuid() }, 400);
  await command(p, 'edit', { index: 1, source: first, instruction: '改图', confirm: true }, 409);
  assert.equal(queue.length, 0);
  mock.plan = { action: 'edit', target: 1, instruction: '背景换成书房', reply: '请确认修改。' };
  await command(p, 'message', { index: 0, source: first, text: '从第一版改成书房' });
  await work();
  p = await read(p);
  assert.equal(p.messages.at(-2).source, first);
  assert.equal(p.proposal.source, first);
  const content = calls.at(-1).body.input[0].content;
  const context = JSON.parse(content[0].text);
  assert.equal(context.messages.at(-1).version, 1);
  assert.equal(context.plan[0].lastEdit, '');
  assert.ok(content.at(-1).image_url.endsWith(photo));
  const args = { ...p.proposal, confirm: true, requestId: uuid() };
  await command(p, 'edit', args);
  await command(p, 'edit', args);
  assert.equal(queue.length, 1);
  await work();
  p = await read(p);
  assert.ok(calls.at(-1).body.images[0].image_url.endsWith(photo));
  const third = p.shots[0].pending;
  assert.equal(p.shots[0].current, second);
  assert.deepEqual(p.shots[0].versions.map(v => v.parentId), [null, first, first]);
  assert.equal(p.proposal, null);
  await command(p, 'edit', { index: 0, source: third, instruction: '增加台灯', confirm: true });
  await work();
  p = await read(p);
  assert.equal(p.shots[0].current, second);
  assert.equal(p.shots[0].versions[3].parentId, third);
  assert.equal(p.shots[0].pending, p.shots[0].versions[3].id);
  assert.equal((await api('budget')).imageCount, 4);
  assert.equal(queue.length, 0);
});

test('名额不足只退回排队，停止后续任务后重复消息不再调用上游', async t => {
  const { env, create, send, command, work, read, queue, calls } = await setup(t);
  let p = await send(await create());
  p = await command(p, 'generate', { scope: 'all', confirm: true });
  const job = queue.shift();
  const releases = await Promise.all([1, 2, 3].map(() => reserveTask(env.BUCKET, job.owner, uuid())));
  await assert.rejects(work(job), { code: 'task_limit' });
  assert.equal(calls.length, 1);
  await Promise.all(releases.map(release => release()));
  await work(job);
  assert.equal(queue.length, 3);
  p = await command(await read(p), 'stop');
  await Promise.all(queue.splice(0).map(work));
  assert.equal(calls.length, 2);
  assert.equal(p.run.jobs.filter(job => job.state === 'skipped').length, 3);
  assert.equal(p.activity.state, 'done');
  assert.equal(p.shots.filter(shot => shot.current).length, 1);
});

test('后台视图和普通生图名额互相独立，未知价格不伪造估算', async () => {
  const calls = [];
  const panel = createAgentAdmin({ esc: String, toast() {}, icon: () => '', rerender() {},
    request: async (path, options) => {
      calls.push({ path, options });
      return { model: 'gpt-6-luna', effort: 'medium', revision: null, models: ['gpt-6-luna', 'gpt-6.1-sol'] };
    } });
  await panel.ensureLoaded();
  assert.match(panel.html(), /Agent 对话思考强度/);
  panel.input({ name: 'effort', value: 'none' });
  panel.input({ name: 'model', value: 'gpt-6.1-sol' });
  await panel.submit();
  assert.equal(calls[1].path, 'admin/agent');
  assert.equal(JSON.parse(calls[1].options.body).effort, 'medium');
  const center = createTaskCenter({ onChange() {}, onFinished() {}, schedule() {}, request: async () => ({ tasks: [{ kind: 'agent', state: 'running' }, { kind: 'image', state: 'running' }] }) });
  await center.start();
  assert.equal(center.snapshot().activeCount, 1);
  assert.equal(center.snapshot().agentActiveCount, 1);
  assert.equal(center.snapshot().totalActiveCount, 2);
  assert.equal(estimateShots(plan.shots, modelCapabilities('gpt-image-unknown'), 'high'), null);
  assert.ok(estimateShots(plan.shots, modelCapabilities(imageModel), 'high') > 0);
});

test('任务快照兼容旧字段并展示阶段、费用状态和候选到达通知', async () => {
  let rows = [
    { id: 'agent-plan', kind: 'agent', state: 'queued', phase: 'planning', progress: '0/8', workIds: [] },
    { id: 'agent-main', kind: 'agent', state: 'running', phase: 'main_visual', costUsd: 0.012, workIds: [] },
    { id: 'agent-derivative', kind: 'agent', state: 'running', phase: 'derivatives', billingState: 'in_flight', workIds: [] },
    { id: 'image-failed', kind: 'image', state: 'failed', workIds: [], error: '模拟失败' },
  ];
  const arrivals = [];
  const center = createTaskCenter({
    request: async () => ({ tasks: structuredClone(rows), maxActive: 3 }),
    onCandidate: async tasks => arrivals.push(...tasks),
    schedule() {},
    cancel() {},
  });
  await center.start();
  const first = center.snapshot().tasks;
  assert.equal(taskStage(first[0]), '计划');
  assert.equal(taskLabel(first[0]), '排队中 · 计划');
  assert.equal(taskLabel(first[1]), '正在创作 · 主视觉');
  assert.equal(taskCost(first[1]).state, 'known');
  assert.equal(first[1].costLabel, '$0.012');
  assert.match(first[2].costLabel, /计费处理中/);
  assert.match(first[3].notice, /费用未知/);

  rows = [{ ...rows[2], candidateCount: 3 }];
  await center.refresh();
  assert.equal(arrivals.length, 1);
  assert.match(arrivals[0].candidateNotice, /3 张候选图已到达/);
  assert.equal(center.snapshot().tasks[0].candidateCount, 3);
});

test('计划校验失败保留原内容，错误参考图、越权参数和重复提交不触发生成', async t => {
  const { api, command, create, send, read, work, mock, queue, calls } = await setup(t);
  let p = await create();
  await command(p, 'attach', { image: 'data:image/png;base64,ZGF0YQ==' }, 400);
  await command(p, 'settings', { ...settings, quality: 'bad' }, 400);
  await command(p, 'settings', { ...settings, imageModel: 'gpt-6-luna' }, 400);
  mock.plan = { action: 'reply', reply: '希望呈现什么画面？' };
  p = await send(p, '做一张图');
  assert.equal(p.shots.length, 0);
  assert.equal(p.messages[1].text, mock.plan.reply);
  mock.plan = plan;
  p = await send(p);
  const previous = p.shots;
  mock.plan = { ...plan, shots: [{ ...plan.shots[0], ratio: 'auto' }] };
  p = await send(p, '换种构图');
  assert.equal(p.activity.state, 'failed');
  assert.deepEqual(p.shots, previous);
  await command(p, 'settings', { ...settings, imageModel: 'gpt-image-1.5' }, 400);
  await command(p, 'generate', { confirm: true, scope: 'main' });
  await work();
  p = await read(p);
  await command(p, 'generate', { confirm: true, scope: 'main' }, 400);
  await command(p, 'edit', { confirm: true, index: 0, source: uuid(), instruction: '换背景' }, 409);
  mock.plan = { action: 'edit', target: 3, reply: '修改第三张', instruction: '修改第三张颜色' };
  await command(p, 'message', { text: '只改主图', index: 0 });
  await work();
  p = await read(p);
  assert.equal(p.activity.state, 'failed');
  assert.equal(p.proposal, null);
  assert.equal(queue.length, 0);
  assert.equal(calls.filter(call => call.url.includes('/images/')).length, 1);
  assert.equal((await api('budget')).imageCount, 1);
});

test('主视觉失败、停用账户、队列投递失败均阻止后续付费调用', async t => {
  const { api, command, create, send, read, work, mock, queue, calls, env, admin } = await setup(t);
  let p = await send(await create({ autoReview: true }));
  const normal = mock.image;
  mock.image = () => { throw new Error('模拟网络中断'); };
  await command(p, 'generate', { scope: 'all', confirm: true });
  const first = queue.shift();
  await work(first);
  await work(first);
  p = await read(p);
  assert.equal(p.activity.state, 'failed');
  assert.equal(p.run.jobs.filter(job => job.state === 'skipped').length, 7);
  assert.equal(queue.length, 0);
  assert.equal(calls.length, 2);
  mock.image = normal;
  const enqueue = env.enqueue;
  t.mock.method(console, 'error', () => {});
  env.enqueue = async () => { throw new Error('模拟队列故障'); };
  p = await command(p, 'generate', { scope: 'main', confirm: true });
  assert.match(p.activity.message, /队列投递未确认/);
  assert.equal(p.activity.state, 'failed');
  env.enqueue = enqueue;
  await command(p, 'generate', { scope: 'all', confirm: true });
  const owner = queue[0].owner;
  await api('admin/accounts/' + owner, { enabled: false, expectedStatusRevision: null }, admin, 'PATCH');
  await work();
  assert.equal(queue.length, 0);
  assert.equal(calls.length, 2);
  await api('agent/' + p.id, undefined, undefined, 'GET', 401);
  const stored = await (await env.BUCKET.get(`projects/${owner}/${p.id}.json`)).json();
  assert.match(stored.activity.message, /账户状态/);
});

test('超时只回查已有图片，重复投递和刷新不会重建付费请求', async t => {
  const { command, create, send, read, work, queue, calls, env, api } = await setup(t);
  let p = await send(await create());
  await command(p, 'generate', { scope: 'main', confirm: true });
  const job = queue.shift();
  const before = await (await env.BUCKET.get(`projects/${job.owner}/${p.id}.json`)).json();
  await work(job);
  const original = (await read(p)).shots[0].current;
  before.activity.expires = Date.now() - 1;
  before.run.jobs[0].expires = before.activity.expires;
  before.run.jobs[0].state = 'running';
  await env.BUCKET.put(`projects/${job.owner}/${p.id}.json`, JSON.stringify(before));
  assert.equal((await api('tasks')).tasks.find(task => task.kind === 'agent').state, 'failed');
  p = await read(p);
  await work(job);
  assert.equal(p.activity.state, 'done');
  assert.equal(p.shots[0].current, original);
  assert.equal((await read(p)).shots[0].versions.length, 1);
  assert.equal((await api('budget')).imageCount, 1);
  assert.equal(calls.length, 2);
});

test('Worker 重投遇到已过期运行任务只收敛失败状态，不重复调用上游', async t => {
  const { create, send, command, read, queue, calls, env } = await setup(t);
  let project = await send(await create());
  project = await command(project, 'generate', { scope: 'main', confirm: true });
  const message = queue.shift(), path = `projects/${message.owner}/${project.id}.json`, stored = await (await env.BUCKET.get(path)).json();
  stored.run.jobs[0].state = 'running';
  stored.run.jobs[0].expires = Date.now() - 1;
  stored.activity.expires = stored.run.jobs[0].expires;
  await env.BUCKET.put(path, JSON.stringify(stored));
  const before = calls.length;
  await processAgentJob(env, message, generateAgentImage);
  project = await read(project);
  assert.equal(calls.length, before);
  assert.equal(project.run.jobs[0].state, 'failed');
  assert.match(project.run.jobs[0].error, /超时/);
  await processAgentJob(env, message, generateAgentImage);
  assert.equal((await read(project)).run.jobs[0].state, 'failed');
});

test('画布自适应桌面、手机与横屏，混合画幅完整落入可视区域', () => {
  const shots = ['4:5', '1:1', '16:9', '9:16'].map(ratio => ({ ratio }));
  for (const [width, height] of [[986, 620], [356, 470], [308, 306], [710, 235]]) {
    for (const count of [1, 2, 3, 4]) {
      const items = positionShots(shots.slice(0, count), width, height);
      assert.equal(items.length, count);
      for (const [index, item] of items.entries()) {
        const [a, b] = shots[index].ratio.split(':').map(Number);
        assert.ok(Math.abs(item.width / item.height - a / b) < 1e-6);
        assert.ok(item.x - item.width / 2 >= 0 && item.x + item.width / 2 <= width);
        assert.ok(item.y - item.height / 2 >= 20 && item.y + item.height / 2 <= height);
      }
    }
  }
});

test('画布按来源展开多代分支和套图，旧主图的衍生图保持原连线，混合画幅不重叠', () => {
  const shots = [
    { ratio: '4:5', current: 'v3', pending: 'v4', versions: [
      { id: 'v1' }, { id: 'v2', parentId: 'v1' }, { id: 'v3', parentId: 'v2' }, { id: 'v4', parentId: 'v1' },
    ] },
    { ratio: '16:9', current: 'detail', versions: [{ id: 'detail', parentId: 'v2' }] },
    { ratio: '9:16', versions: [] },
  ];
  const nodes = canvasNodes(shots);
  assert.deepEqual(nodes.map(n => n.key), ['v1', 'v2', 'v3', 'v4', 'detail', 'plan-2']);
  assert.deepEqual(nodes.map(n => n.parentId), [undefined, 'v1', 'v2', 'v1', 'v2', 'v3']);
  for (const [width, height] of [[1200, 740], [358, 420], [740, 198]]) {
    for (const group of [nodes.slice(0, 3), nodes.slice(0, 4), nodes]) {
      const items = positionVersions(group, width, height);
      const [first, second, third, fourth] = items;
      assert.ok(first.x < second.x && second.x < third.x);
      if (!fourth) assert.equal(first.y, third.y);
      else {
        assert.equal(fourth.x, second.x);
        assert.ok(fourth.y > second.y);
      }
      for (const [i, item] of items.entries()) {
        const [a, b] = group[i].ratio.split(':').map(Number);
        assert.ok(Math.abs(item.width / item.height - a / b) < 1e-6);
        assert.ok(item.x - item.width / 2 >= 0 && item.x + item.width / 2 <= width);
        assert.ok(item.y - item.height / 2 >= 0 && item.y + item.height / 2 <= height);
        for (const prev of items.slice(0, i)) assert.ok(Math.abs(prev.x - item.x) > (prev.width + item.width) / 2 ||
          Math.abs(prev.y - item.y) > (prev.height + item.height) / 2);
      }
    }
  }
});

test('刷新目录后新 GPT 仅按密钥实际返回出现在三个后台入口，不改变当前模型', async t => {
  const { admin, api, mock, calls, create, send } = await setup(t);
  const routes = ['admin/agent', 'admin/prompt-factory', 'admin/prompt-optimizer'];
  mock.models = mock.models.filter(id => id !== 'gpt-6.2-sol');
  const before = await Promise.all(routes.map(path => api(path, undefined, admin)));
  const additions = ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.3-astra'];
  mock.models.push(...additions, 'gpt-6.3-astra-healthcare', 'gpt-6.4-unknown');
  for (const [i, path] of routes.entries()) {
    const after = await api(path, undefined, admin);
    assert.deepEqual([...after.models].sort(), [...before[i].models, ...additions].sort());
    assert.equal(after.effort, before[i].effort);
    assert.equal(after.model, before[i].model);
    await api(path, { model: 'gpt-6.3-astra', effort: 'none', revision: null }, admin, 'PUT', 400);
    const saved = await api(path, { model: additions[2 - i], effort: 'high', revision: null }, admin, 'PUT');
    assert.equal(saved.model, additions[2 - i]);
  }
  await send(await create());
  assert.equal(calls[0].body.model, 'gpt-6.3-astra');
  assert.equal(calls[0].body.reasoning.effort, 'high');
  assert.equal(calls[0].body.text.format.strict, true);
  mock.models = ['gpt-6.2-sol'];
  const final = await api('admin/agent', undefined, admin);
  assert.deepEqual(final.models, ['gpt-6.2-sol']);
  assert.equal(final.model, 'gpt-6.3-astra');
  await api('admin/agent', { model: 'gpt-6.3-astra', effort: 'medium', revision: final.revision }, admin, 'PUT', 400);
});

test('新 GPT 的思考强度、上下文、缓存和长输入计价与对应型号匹配', () => {
  for (const model of ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.3-astra', 'gpt-6.3-astra-2026-12-11']) {
    assert.deepEqual(analysisEfforts(model), ['low', 'medium', 'high', 'xhigh', 'max']);
    assert.deepEqual(optimizerLimits(model), { context: 1050000, output: 128000 });
    const factor = model.endsWith('sol') ? 1 : 4;
    const counts = { input_tokens: 10000, output_tokens: 1000,
      input_tokens_details: { cached_tokens: 2000, cache_write_tokens: 3000, cache_write_tokens_details: { ttl_12h_tokens: 1000 } } };
    assert.equal(analysisCost(model, counts), (5000 * 2 + 2000 * .1 + 2000 * 2.5 + 1000 * 5 + 1000 * 10) * factor / 1e6);
    assert.equal(analysisCost(model, { input_tokens: 272000, output_tokens: 1000 }), (272000 * 2 + 1000 * 10) * factor / 1e6);
    assert.equal(analysisCost(model, { input_tokens: 272001, output_tokens: 1000 }), (272001 * 4 + 1000 * 15) * factor / 1e6);
  }
  assert.deepEqual(analysisEfforts('gpt-6.3-astra-healthcare'), []);
  assert.equal(analysisCost('gpt-6.3-astra', null), null);
});

test('追问后补充咖啡机宣传海报，完整计划或修改建议不因附带说明为空而丢失', async t => {
  const { mock, create, send, command, work, read, calls, api, queue, admin } = await setup(t);
  const saved = await api('admin/agent', { model: 'gpt-6-luna', effort: 'medium', revision: null }, admin, 'PUT');
  mock.plan = { action: 'reply', reply: '活动主题还没写完，请补充。', shots: [], title: '', target: 0, instruction: '' };
  let project = await send(await create(), '设计一张竖版活动海报，留出醒目的标题区域和底部信息区。活动主题是');
  assert.equal(project.shots.length, 0);
  mock.plan = { ...mock.plan, action: 'plan', reply: '', title: '咖啡机宣传海报',
    shots: [{ name: '主视觉', ratio: '4:5', prompt: '竖版咖啡机宣传海报，留出醒目的标题区域和底部信息区。' }] };
  project = await send(project, '咖啡机宣传海报');
  assert.equal(project.activity.state, 'done', project.activity.message);
  assert.equal(project.shots.length, 1);
  assert.equal(project.shots[0].prompt, mock.plan.shots[0].prompt);
  assert.equal(project.messages.at(-1).role, 'assistant');
  assert.match(project.messages.at(-1).text, /1 张/);
  assert.equal(calls[1].body.text.format.schema.properties.reply.minLength, 1);
  assert.equal(calls[1].body.model, 'gpt-6-luna');
  assert.equal(project.run.jobs[0].replySource, 'summary');
  await api('admin/agent', { model: 'gpt-6.2-sol', effort: 'medium', revision: saved.revision }, admin, 'PUT');
  assert.equal((await api('agent')).config.model, 'gpt-6.2-sol');
  assert.equal((await read(project)).run.config.model, 'gpt-6-luna');
  assert.equal(queue.length, 0);
  assert.equal((await api('budget')).imageCount, 0);
  await command(project, 'generate', { scope: 'main', confirm: true });
  await work();
  project = await read(project);
  const original = project.shots[0].current;
  mock.plan = { action: 'edit', target: 1, instruction: '只把背景改成咖啡色', reply: '  ', shots: [], title: '' };
  project = await send(project, '背景改成咖啡色');
  assert.equal(project.activity.state, 'done');
  assert.equal(project.proposal.source, original);
  assert.equal(project.shots[0].current, original);
  assert.equal((await api('budget')).imageCount, 1);
  assert.equal(queue.length, 0);
});

test('不完整响应、坏 JSON、空回复和空计划分别提示，不覆盖原计划或自动重发', async t => {
  const { mock, create, send, queue, calls } = await setup(t);
  let p = await send(await create());
  const original = p.shots;
  for (const [reply, code] of [
    [{ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }, 'agent_incomplete'],
    [{ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{' }] }] }, 'agent_invalid_json'],
    [{ action: 'reply', reply: '' }, 'agent_empty_reply'],
    [{ action: 'plan', reply: '准备好了', shots: [] }, 'agent_empty_plan'],
  ]) {
    mock.response = reply.status ? { ...reply, usage } : null;
    mock.plan = reply;
    const before = calls.length;
    p = await send(p, '只改画面颜色');
    assert.equal(p.activity.state, 'failed');
    assert.equal(p.run.jobs[0].code, code);
    assert.deepEqual(p.shots, original);
    assert.equal(queue.length, 0);
    assert.equal(calls.length, before + 1);
  }
});

test('每节点 1–10 张，主图先选再衍生，AI 推荐不超过实际候选的三分之一，保留和费用各算一次', async t => {
  const { mock, create, send, command, work, read, queue, calls, api } = await setup(t);
  assert.deepEqual(Array.from({ length: 11 }, (_, n) => recommendationLimit(n)), [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3]);
  const generate = { scope: 'all', confirm: true, summarize: true };
  let p = await send(await create());
  for (const count of [0, 11, 1.2, '4', null]) await command(p, 'generate', { ...generate, count }, 400);
  await command(p, 'generate', { ...generate, counts: [2, 3] }, 400);
  await command(p, 'generate', { ...generate, counts: [1, 11, 1, 1] }, 400);
  assert.equal(queue.length, 0);
  mock.image = body => Response.json({ data: Array.from({ length: body.n }, () => ({ b64_json: photo })), usage });
  const outputs = p.shots.map(shot => ({ model: imageModel, quality: 'high', ratio: shot.ratio }));
  outputs[1] = { model: imageModel, quality: 'medium', ratio: '21:9', size: '2016x864', complexity: 'low' };
  await command(p, 'generate', { ...generate, counts: [10, 3, 2, 1], outputs, autoRecommend: false });
  assert.equal(queue.length, 1);
  const job = queue.shift();
  await work(job);
  await work(job);
  assert.equal(calls.at(-1).body.n, 10);
  assert.equal(queue.length, 0);
  p = await read(p);
  const batch = p.shots[0].candidates, ids = batch.items.map(item => item.id);
  assert.equal(ids.length, 10);
  assert.equal(shotStatus(p.shots[0]), '待选图');
  assert.equal(p.shots[0].versions.length, 0);
  assert.equal(p.shots[1].plannedCount, 3);
  assert.deepEqual(p.shots[1].plannedOutput, outputs[1]);
  assert.equal(canvasNodes(p.shots)[1].ratio, '21:9');
  assert.equal((await api('budget')).imageCount, 10);
  await command(p, 'generate', generate, 400);
  const target = { index: 0, batchId: batch.id, confirm: true };
  await command(p, 'recommend', { ...target, batchId: uuid() }, 409);
  await command(p, 'recommend', { ...target, confirm: false }, 400);
  mock.recommend = { items: [8, 2, 10].map(number => ({ number, note: '主体清楚' })) };
  const req = { ...target, requestId: uuid() };
  await command(p, 'recommend', req);
  await command(p, 'recommend', req);
  assert.equal(queue.length, 1);
  await work();
  p = await read(p);
  const recommendation = calls.at(-1).body;
  assert.equal(recommendation.text.format.schema.properties.items.maxItems, 3);
  assert.equal(recommendation.input[0].content.filter(row => row.type === 'input_image').length, 10);
  assert.deepEqual(p.shots[0].candidates.recommendations.map(item => item.id), [ids[7], ids[1], ids[9]]);
  assert.equal(p.shots[0].versions.length, 0);
  assert.ok(p.fees.recommend > 0);
  await command(p, 'recommend', target, 400);
  for (const workIds of [[], [ids[0], ids[0]], [uuid()]]) await command(p, 'keep', { ...target, workIds }, 400);
  await command(p, 'keep', { ...target, workIds: [ids[0]], current: ids[2] }, 400);
  p = await command(p, 'keep', { ...target, workIds: [ids[0], ids[2]], current: ids[2] });
  assert.equal(p.shots[0].candidates, undefined);
  assert.equal(p.shots[0].current, ids[2]);
  assert.equal(p.shots[0].versions.length, 2);
  assert.equal((await api('works')).works.length, 10);
  await command(p, 'keep', { ...target, workIds: [ids[0]] }, 409);
  await command(p, 'generate', { ...generate, counts: [1, 3, 2, 1] });
  assert.equal(queue.length, 3);
  await Promise.all(queue.splice(0).map(work));
  assert.equal(queue.length, 2);
  mock.recommend = { items: [{ number: 2, note: '纹理最清晰' }] };
  mock.summary = { items: [{ number: 1, note: '改为海报构图' }] };
  await Promise.all(queue.splice(0).map(work));
  p = await read(p);
  assert.equal(p.shots[1].candidates.recommendations[0].id, p.shots[1].candidates.items[1].id);
  assert.equal(p.shots[1].plannedOutput, undefined);
  assert.ok(p.shots[1].candidates.items.every(item => item.size === '2016x864' && item.complexity === 'low' && item.quality === 'medium'));
  assert.equal(p.shots[2].candidates.recommendations, undefined);
  assert.equal(p.shots[3].versions[0].changeSummary, '改为海报构图');
  assert.equal(p.shots[3].versions[0].parentId, ids[2]);
  assert.equal(p.shots[2].candidates.items.length, 2);
  assert.equal(p.shots[1].candidates.items.length, 3);
  await command(p, 'recommend', { index: 2, batchId: p.shots[2].candidates.id, confirm: true }, 400);
  assert.equal(queue.length, 0);
  assert.equal((await api('budget')).imageCount, 16);
});

test('精修候选按实际张数推荐，违规结果不写入，手动选留后只对所选分支总结', async t => {
  const { mock, create, send, command, work, read, queue, calls, api } = await setup(t);
  let p = await send(await create());
  await command(p, 'generate', { scope: 'main', confirm: true });
  await work();
  p = await read(p);
  const source = p.shots[0].current;
  const edit = { index: 0, instruction: '换一个角度', source, confirm: true, summarize: true };
  mock.image = () => Response.json({ data: Array(3).fill({ b64_json: photo }), usage });
  await command(p, 'edit', { ...edit, count: 11 }, 400);
  await command(p, 'edit', { ...edit, count: 10 });
  await work();
  assert.equal(calls.at(-1).body.n, 10);
  assert.equal(queue.length, 1);
  p = await read(p);
  const batch = p.shots[0].candidates, target = { index: 0, batchId: batch.id, confirm: true };
  assert.equal(batch.requested, 10);
  assert.equal(batch.items.length, 3);
  await command(p, 'edit', edit, 409);
  for (const [attempt, numbers] of [[1, 2], [4]].entries()) {
    mock.recommend = { items: numbers.map(number => ({ number, note: '画面清楚' })) };
    if (attempt) await command(p, 'recommend', target);
    await work();
    p = await read(p);
    assert.equal(calls.at(-1).body.text.format.schema.properties.items.maxItems, 1);
    assert.equal(p.activity.state, 'failed');
    assert.equal(p.shots[0].candidates.recommendations, undefined);
    assert.equal(queue.length, 0);
  }
  const workIds = [batch.items[0].id, batch.items[2].id];
  await command(p, 'keep', { ...target, workIds, summarize: true });
  mock.summary = { items: [{ number: 2, note: '背景换成餐厅' }, { number: 1, note: '画面改为俯拍' }] };
  await work();
  p = await read(p);
  assert.equal(calls.at(-1).body.input[0].content.filter(row => row.type === 'input_image').length, 3);
  assert.equal(p.shots[0].current, source);
  assert.deepEqual(p.shots[0].versions.slice(1).map(v => [v.parentId, v.changeSummary]), [[source, '画面改为俯拍'], [source, '背景换成餐厅']]);
  assert.equal(p.shots[0].pending, null);
  assert.ok(p.fees.summary > 0);
  assert.equal((await api('budget')).imageCount, 4);
});

test('历史连线一次去重读取原图，按编号回填，不重复总结或改变采用版本', async t => {
  const { mock, create, send, command, work, read, queue, calls, api } = await setup(t);
  let p = await send(await create());
  await command(p, 'generate', { scope: 'main', confirm: true });
  await work();
  p = await read(p);
  for (const instruction of ['去除色块', '换成餐厅']) {
    await command(p, 'edit', { index: 0, source: p.shots[0].current, instruction, confirm: true });
    await work();
    p = await read(p);
    p = await command(p, 'version', { index: 0, workId: p.shots[0].pending });
  }
  const active = p.shots[0].current;
  assert.equal(missingSummaries(p.shots).length, 2);
  await command(p, 'summary', { workId: uuid(), confirm: true }, 400);
  const args = { confirm: true, requestId: uuid() };
  await command(p, 'summary', args);
  await command(p, 'summary', args);
  assert.equal(queue.length, 1);
  mock.summary = { items: [{ number: 1, note: '去掉上下色块' }, { number: 2, note: '背景换成餐厅' }] };
  await work();
  const input = calls.at(-1).body.input[0].content;
  assert.equal(input.filter(item => item.type === 'input_image').length, 3);
  assert.deepEqual(JSON.parse(input[0].text).changes, [{ number: 1, from: 1, to: 2 }, { number: 2, from: 2, to: 3 }]);
  p = await read(p);
  assert.equal(missingSummaries(p.shots).length, 0);
  assert.equal(p.shots[0].current, active);
  assert.equal(p.shots[0].versions[2].changeSummary, '背景换成餐厅');
  await command(p, 'summary', { confirm: true }, 400);
  assert.equal((await api('budget')).imageCount, 3);
  assert.equal(queue.length, 0);
});

for(const failThird of [false,true])test('Sunburst 十张海报同时上传，按生成顺序选图，'+(failThird?'第三张超时仍保留后七张':'乱序完成不漏图'),async t=>{
  const {mock,env,work,create,send,command,read,calls,api,queue}=await setup(t);
  const model='gpt-image-2.6-sunburst';
  mock.models.push(model);
  mock.plan={...plan,shots:[{name:'主图',ratio:'3:1',prompt:'保留文字和背景'}]};
  const output={model,quality:'max',size:'3840x1280',ratio:'3:1',complexity:'high'};
  const poster=Buffer.alloc(892445);poster[0]=255;poster[1]=216;
  mock.image=body=>Response.json({data:Array.from({length:body.n},(_,i)=>{poster[2]=i;return {b64_json:poster.toString('base64')};}),usage});
  mock.recommend={items:[{number:1,note:'构图清楚'}]};
  const project=await send(await create({imageModel:model}));
  const upload=env.BUCKET.put.bind(env.BUCKET),finished=[];
  let peak=0,uploading=0;
  t.mock.method(env.BUCKET,'put',async(key,bytes,options)=>{
    if(!key.startsWith('images/'))return upload(key,bytes,options);
    const index=bytes[2];
    peak=Math.max(peak,++uploading);
    if(index===0)await new Promise(resolve=>setImmediate(resolve));
    else await Promise.resolve();
    uploading--;finished.push(index);
    if(failThird&&index===2)throw Object.assign(new Error('模拟第三张保存超时'),{code:'image_save_timeout'});
    return upload(key,bytes,options);
  });
  t.mock.method(console,'error',()=>{});
  const run=await command(project,'generate',{scope:'main',counts:[10],outputs:[output],confirm:true});
  assert.equal(run.run.jobs[0].count,10);
  await work();
  const saved=await read(project),batch=saved.shots[0].candidates;
  assert.equal(peak,10);
  assert.equal(finished.length,10);
  assert.notEqual(finished[0],0);
  assert.equal(batch.requested,10);
  assert.equal(batch.returned,10);
  const recorded=(await api('works')).works;
  assert.deepEqual(recorded.map(w=>w.batchIndex),[0,1,2,3,4,5,6,7,8,9].filter(i=>!failThird||i!==2));
  assert.deepEqual(batch.items.map(item=>item.id),recorded.map(w=>w.id));
  assert.equal(queue.length,1);
  await work();
  assert.equal((await read(project)).shots[0].candidates.recommendations.length,1);
  const generated=calls.filter(c=>c.url.includes('/images/'));
  assert.equal(generated.length,1);assert.equal(generated[0].body.n,10);
  assert.equal((await api('budget')).imageCount,10);
});

test('部分图片保存失败和超时恢复均保留整批已保存候选，不自动追加生图或重复用量', async t => {
  const { create, send, command, work, read, mock, queue, calls, env, api } = await setup(t);
  const original = await send(await create());
  mock.image = () => Response.json({ data: [{ b64_json: photo }, { b64_json: photo }, { b64_json: '损坏的数据' }], usage });
  t.mock.method(console, 'error', () => {});
  await command(original, 'generate', { scope: 'main', count: 3, confirm: true });
  const job = queue.shift(), path = `projects/${job.owner}/${original.id}.json`;
  const before = await (await env.BUCKET.get(path)).json();
  await work(job);
  let p = await read(original);
  const saved = p.shots[0].candidates;
  assert.equal(saved.requested, 3);
  assert.equal(saved.items.length, 2);
  assert.equal(p.shots[0].versions.length, 0);
  before.activity.expires = before.run.jobs[0].expires = Date.now() - 100;
  before.run.jobs[0].state = 'running';
  await env.BUCKET.put(path, JSON.stringify(before));
  p = await read(original);
  assert.deepEqual(p.shots[0].candidates, saved);
  await work(job);
  await command(p, 'recommend', { index: 0, batchId: saved.id, confirm: true }, 400);
  p = await command(p, 'keep', { index: 0, batchId: saved.id, workIds: [], discard: true, confirm: true });
  assert.equal(p.shots[0].candidates, undefined);
  assert.equal(p.shots[0].versions.length, 0);
  assert.equal((await api('works')).works.length, 2);
  assert.equal((await api('budget')).imageCount, 3);
  assert.equal(queue.length, 0);
  assert.equal(calls.filter(c => c.url.includes('/images/')).length, 1);
});

test('单张修改自动总结，分析失败不影响成图，重复投递不重复调用，手动补齐只看指定连线', async t => {
  const { create, send, command, work, read, mock, queue, calls, api } = await setup(t);
  let p = await send(await create());
  await command(p, 'generate', { scope: 'main', count: 1, summarize: true, confirm: true });
  await work();
  assert.equal(queue.length, 0);
  p = await read(p);
  const source = p.shots[0].current;
  await command(p, 'edit', { source, index: 0, count: 1, instruction: '恢复桌面纹理', summarize: true, confirm: true });
  await work();
  const task = queue.shift();
  mock.summary = { items: [] };
  await work(task);
  await work(task);
  p = await read(p);
  assert.equal(p.activity.state, 'failed');
  assert.equal(p.shots[0].versions.length, 2);
  assert.equal(p.shots[0].current, source);
  assert.equal(p.shots[0].error, '');
  assert.equal(missingSummaries(p.shots).length, 1);
  const workId = p.shots[0].pending;
  mock.summary = { items: [{ number: 1, note: '恢复桌面纹理' }] };
  await command(p, 'summary', { workId, confirm: true });
  await work();
  p = await read(p);
  assert.equal(p.shots[0].versions[1].changeSummary, '恢复桌面纹理');
  assert.equal(p.shots[0].pending, workId);
  assert.equal(p.shots[0].current, source);
  assert.equal(calls.filter(call => call.body.text?.format.name === 'agent_summary').length, 2);
  assert.equal((await api('budget')).imageCount, 2);
});

test('多张主图只质检用户采用的版本，未选中和丢弃整批时不花费额外用量', async t => {
  const { mock, create, send, command, read, work, queue, calls, api } = await setup(t);
  const alternative = (await readFile(new URL('../public/assets/still-life.jpg', import.meta.url))).toString('base64');
  mock.image = () => Response.json({ data: [{ b64_json: photo }, { b64_json: alternative }], usage });
  let p = await send(await create({ autoReview: true }));
  await command(p, 'generate', { scope: 'all', counts: [2, 1, 1, 1], confirm: true });
  await work();
  assert.equal(queue.length, 0);
  p = await read(p);
  const batch = p.shots[0].candidates;
  const target = { index: 0, batchId: batch.id, confirm: true };
  await command(p, 'keep', { ...target, workIds: [], discard: 'false' }, 400);
  const workIds = batch.items.map(item => item.id);
  await command(p, 'keep', { ...target, workIds, current: workIds[1], summarize: true });
  assert.equal(queue.length, 1);
  await work();
  p = await read(p);
  assert.equal(p.shots[0].versions[0].review, undefined);
  assert.equal(p.shots[0].versions[1].review.summary, review.summary);
  assert.ok(calls.at(-1).body.input[0].content.at(-1).image_url.endsWith(alternative));
  assert.equal(missingSummaries(p.shots).length, 0);
  assert.equal((await api('budget')).imageCount, 2);
  await command(p, 'generate', { scope: 'one', index: 1, count: 2, confirm: true });
  await work();
  p = await read(p);
  assert.ok(calls.at(-1).body.images[0].image_url.endsWith(alternative));
  await command(p, 'keep', { index: 1, batchId: p.shots[1].candidates.id, workIds: [], discard: true, summarize: true, confirm: true });
  assert.equal(queue.length, 0);
  assert.equal(calls.filter(call => call.body.text?.format.name === 'agent_review').length, 1);
  assert.equal((await api('budget')).imageCount, 4);
});

test('同词抽卡只改变 n，文生图不带入成图，连续抽卡保持原始输入和实际分支', async t => {
  const { mock, create, send, command, work, read, queue, calls } = await setup(t);
  let p = await send(await create());
  await command(p, 'generate', { scope: 'main', confirm: true });
  await work();
  p = await read(p);
  const first = p.shots[0].current;
  const initial = calls.at(-1);
  p = await command(p, 'settings', { ...settings, quality: 'low' });
  p = await command(p, 'attach', { image: 'data:image/jpeg;base64,' + photo });
  const args = { source: first, index: 0, count: 10, confirm: true };
  await command(p, 'reroll', { ...args, confirm: false }, 400);
  await command(p, 'reroll', { ...args, count: 11 }, 400);
  await command(p, 'reroll', { ...args, source: uuid() }, 409);
  assert.equal(queue.length, 0);
  mock.image = body => Response.json({ data: Array(body.n).fill({ b64_json: photo }), usage });
  const input = { ...args, requestId: uuid(), prompt: '不能替换保存的提示词', instruction: '不能附加新描述' };
  await command(p, 'reroll', input);
  await command(p, 'reroll', input);
  assert.equal(queue.length, 1);
  await work();
  assert.equal(calls.length, 3);
  assert.equal(calls.at(-1).url, initial.url);
  assert.deepEqual(calls.at(-1).body, { ...initial.body, n: 10 });
  assert.equal(queue.length, 1);
  mock.recommend = { items: [2, 8, 9].map(number => ({ number, note: '构图自然' })) };
  const recommendJob = queue.shift();
  await work(recommendJob);
  await work(recommendJob);
  assert.equal(calls.filter(call => call.body.text?.format.name === 'agent_recommend').length, 1);
  p = await read(p);
  assert.equal(p.shots[0].current, first);
  const batch = p.shots[0].candidates;
  assert.equal(batch.items.length, 10);
  assert.equal(batch.recommendations.length, 3);
  assert.equal(p.shots[0].versions.length, 1);
  assert.ok(batch.items.every(v => v.prompt === initial.body.prompt && v.parentId === first && v.inputs.source === null));
  const second = batch.items[5].id;
  p = await command(p, 'keep', { index: 0, batchId: batch.id, workIds: [second], confirm: true });
  await command(p, 'reroll', { ...args, count: 1, source: second });
  await work();
  p = await read(p);
  assert.deepEqual(calls.at(-1).body, initial.body);
  assert.equal(p.shots[0].candidates.items[0].parentId, second);
  assert.equal(p.shots[0].candidates.items[0].inputs.source, null);
  assert.equal(queue.length, 0);
});

test('图生图重抽复用原始底图、参考图、模型和质量，不追加修改或更换参考图', async t => {
  const { mock, create, send, command, work, read, calls, queue } = await setup(t);
  const other = (await readFile(new URL('../public/assets/still-life.jpg', import.meta.url))).toString('base64');
  let p = await send(await create());
  await command(p, 'generate', { scope: 'main', confirm: true });
  await work();
  p = await read(p);
  const first = p.shots[0].current;
  p = await command(p, 'attach', { image: 'data:image/jpeg;base64,' + other });
  mock.image = body => Response.json({ data: Array(body.n).fill({ b64_json: other }), usage });
  await command(p, 'edit', { index: 0, source: first, instruction: '背景改成餐厅', confirm: true });
  await work();
  p = await read(p);
  const second = p.shots[0].pending, initial = calls.at(-1);
  p = await command(p, 'version', { index: 0, workId: second });
  p = await command(p, 'attach', { image: 'data:image/jpeg;base64,' + photo });
  p = await command(p, 'settings', { ...settings, quality: 'low', imageModel: 'gpt-image-2.6-flare' });
  await command(p, 'reroll', { index: 0, source: second, count: 3, autoRecommend: false, confirm: true });
  await work();
  p = await read(p);
  assert.equal(calls.at(-1).url, initial.url);
  assert.ok(calls.at(-1).url.endsWith('/images/edits'));
  assert.equal(calls.at(-1).body.prompt, initial.body.prompt);
  assert.ok(JSON.stringify(calls.at(-1).body) === JSON.stringify({ ...initial.body, n: 3 }));
  assert.equal(calls.at(-1).body.images.length, 2);
  assert.ok(calls.at(-1).body.images[0].image_url.endsWith(photo));
  const batch = p.shots[0].candidates;
  assert.equal(batch.items[0].inputs.source, first);
  assert.equal(batch.items[0].parentId, second);
  p = await command(p, 'detach', { ref: p.refs[0].id });
  assert.equal(p.shots[0].candidates.items[0].inputs.removed, true);
  assert.deepEqual(p.shots[0].versions[1].inputs.refs, []);
  assert.equal(queue.length, 0);
});

test('多图主视觉生成后自动推荐，按保存张数限额，重复投递与刷新不再次推荐', async t => {
  const { mock, create, send, command, read, work, queue, calls, api } = await setup(t);
  let p = await send(await create());
  mock.image = () => Response.json({ data: Array(8).fill({ b64_json: photo }), usage });
  mock.recommend = { items: [{ number: 2, note: '用色自然' }, { number: 7, note: '纹理清楚' }] };
  await command(p, 'generate', { scope: 'all', counts: [10, 5, 3, 1], confirm: true });
  const imageJob = queue.shift();
  await work(imageJob);
  await work(imageJob);
  p = await read(p);
  assert.equal(queue.length, 1);
  assert.equal(p.run.jobs[1].kind, 'recommend');
  assert.equal(p.shots[0].candidates.items.length, 8);
  assert.equal(p.shots[0].current, undefined);
  const recommend = queue.shift();
  await work(recommend);
  await work(recommend);
  p = await read(p);
  assert.equal(p.activity.state, 'done');
  assert.equal(calls.at(-1).body.text.format.schema.properties.items.maxItems, 2);
  assert.equal(calls.at(-1).body.input[0].content.filter(row => row.type === 'input_image').length, 8);
  const batch = p.shots[0].candidates;
  assert.deepEqual(batch.recommendations.map(item => item.id), [batch.items[1].id, batch.items[6].id]);
  assert.equal(p.shots[0].versions.length, 0);
  assert.ok(p.fees.recommend > 0);
  await read(p);
  await command(p, 'recommend', { index: 0, batchId: batch.id, confirm: true }, 400);
  assert.equal(calls.filter(call => call.body.text?.format.name === 'agent_recommend').length, 1);
  assert.equal((await api('budget')).imageCount, 8);
  assert.equal(queue.length, 0);
});

test('多节点各自自动推荐，失败或停止时保留已生成候选，不自动重试付费请求', async t => {
  const { mock, create, send, command, read, work, queue, calls } = await setup(t);
  let p = await send(await create());
  mock.image = body => Response.json({ data: Array(body.n).fill({ b64_json: photo }), usage });
  mock.recommend = { items: [{ number: 1, note: '构图完整' }] };
  await command(p, 'generate', { scope: 'all', counts: [1, 3, 6, 2], confirm: true });
  await work();
  const [first, second, third] = queue.splice(0);
  await work(first);
  assert.equal(queue.length, 1);
  await work();
  await work(second);
  assert.equal(queue.length, 1);
  p = await command(await read(p), 'stop');
  await Promise.all([work(third), work()]);
  p = await read(p);
  assert.equal(p.shots[1].candidates.recommendations.length, 1);
  assert.equal(p.shots[2].candidates.items.length, 6);
  assert.equal(p.shots[2].candidates.recommendations, undefined);
  assert.equal(p.run.jobs.find(item => item.kind === 'recommend' && item.index === 2).state, 'skipped');
  assert.equal(calls.filter(call => call.body.text?.format.name === 'agent_recommend').length, 1);
  assert.equal(queue.length, 0);
});

test('Agent 逐节点确认生图参数，入队前拒绝错误组合，工作线程按确认尺寸和模型出图', async t => {
  const { create, send, command, read, work, calls, queue, api } = await setup(t);
  let p = await send(await create());
  const outputs = [
    { model: imageModel, quality: 'xhigh', ratio: '16:9', size: '3840x2160', complexity: 'low' },
    { model: 'gpt-image-1.5', quality: 'medium', ratio: '1:1', size: '1024x1024' },
    { model: imageModel, quality: 'low', ratio: 'custom', size: '1600x1200', complexity: 'medium' },
    { model: imageModel, quality: 'high', ratio: '2:3', size: '1344x2016', complexity: 'high' },
  ];
  const generate = { scope: 'all', confirm: true };
  for (const invalid of [
    { model: 'unknown-model' }, { model: 'gpt-6.2-sol' }, { size: '1024x1024' }, { ratio: 'auto' }, { quality: 'highest' },
    { complexity: 'xhigh' }, { ratio: 'custom', size: '1001x1024' }, { ratio: 'custom', size: '3824x3824' },
    { ...outputs[1], complexity: 'high' }, { ...outputs[1], ratio: 'custom' },
  ]) {
    await command(p, 'generate', { ...generate, outputs: [{ ...outputs[0], ...invalid }, ...outputs.slice(1)] }, 400);
  }
  await command(p, 'generate', { ...generate, outputs: [outputs[0]] }, 400);
  await command(p, 'generate', { ...generate, outputs: [outputs[0], null, ...outputs.slice(2)] }, 400);
  assert.equal(queue.length, 0);
  assert.equal((await read(p)).revision, p.revision);
  const queued = await command(p, 'generate', { ...generate, outputs });
  assert.deepEqual(queued.run.jobs.map(j => j.output), outputs);
  assert.deepEqual(canvasNodes(queued.shots, queued.run.jobs).map(node => node.ratio), ['16:9', '1:1', '4:3', '2:3']);
  await work();
  while (queue.length) await work();
  p = await read(p);
  assert.equal(p.activity.state, 'done');
  assert.deepEqual(p.settings, settings);
  const requests = calls.filter(c => c.url.includes('/images/')).map(c => c.body);
  assert.equal(requests.length, 4);
  outputs.forEach((expected, i) => {
    const { model, quality, size, complexity } = expected, payload = requests[i];
    assert.deepEqual([payload.model, payload.size, payload.quality, payload.complexity], [model, size, quality, complexity]);
    const v = p.shots[i].versions[0];
    assert.deepEqual([v.model, v.size, v.quality, v.complexity], [model, size, quality, complexity ?? null]);
  });
  assert.equal(p.shots[2].versions[0].customSize, true);
  assert.deepEqual(canvasNodes(p.shots).map(node => node.ratio), ['16:9', '1:1', '4:3', '2:3']);
  assert.equal((await api('budget')).imageCount, 4);
});

test('修改和抽卡继承所选历史版本，切换画幅只作用于本批，原提示词和底图不变', async t => {
  const { create, send, command, read, work, calls, queue } = await setup(t);
  let p = await send(await create());
  const first = { model: imageModel, quality: 'max', ratio: 'custom', size: '1600x1200', complexity: 'low' };
  await command(p, 'generate', { scope: 'main', confirm: true, outputs: [first, null, null, null] });
  await work();
  p = await read(p);
  const v1 = p.shots[0].versions[0];
  await command(p, 'edit', { source: v1.id, index: 0, instruction: '调暖', confirm: true });
  await work();
  const editPayload = calls.at(-1).body;
  assert.deepEqual([editPayload.size, editPayload.quality, editPayload.complexity], [first.size, first.quality, first.complexity]);
  p = await read(p);
  const v2 = p.shots[0].versions[1];
  const overrides = { model: 'gpt-image-1.5', quality: 'medium', ratio: '2:3', size: '1024x1536' };
  const reroll = { source: v2.id, index: 0, count: 2, confirm: true };
  await command(p, 'reroll', { ...reroll, outputs: [{ ...overrides, complexity: 'low' }, null, null, null] }, 400);
  assert.equal(queue.length, 0);
  await command(p, 'reroll', { ...reroll, outputs: [overrides, null, null, null] });
  await work();
  const payload = calls.at(-1).body;
  assert.equal(payload.prompt, editPayload.prompt);
  assert.ok(payload.images[0].image_url === editPayload.images[0].image_url);
  assert.deepEqual([payload.model, payload.size, payload.quality, payload.complexity, payload.n], [overrides.model, overrides.size, overrides.quality, undefined, 2]);
  p = await read(p);
  const batch = p.shots[0].candidates, third = batch.items[0];
  assert.equal(third.ratio, '2:3');
  assert.equal(canvasNodes(p.shots).find(n => n.batch).ratio, '2:3');
  p = await command(p, 'keep', { batchId: batch.id, index: 0, workIds: [third.id], current: third.id, confirm: true });
  assert.deepEqual(p.shots[0].versions.slice(0, 2), [v1, v2]);
  assert.deepEqual(canvasNodes(p.shots).filter(n => n.index === 0).map(n => n.ratio), ['4:3', '4:3', '2:3']);
  const landscape = { model: imageModel, ratio: '16:9', quality: 'low', size: '2048x1152', complexity: 'medium' };
  await command(p, 'edit', { source: v1.id, index: 0, instruction: '换背景', outputs: [landscape, null, null, null], confirm: true });
  await work();
  p = await read(p);
  assert.equal(p.shots[0].versions[3].size, landscape.size);
  assert.equal(p.shots[0].versions[3].parentId, v1.id);
  assert.equal(p.shots[0].current, third.id);
  assert.equal(p.shots[0].versions[3].complexity, 'medium');
});

test('Agent 参考图直传按账户、项目、请求和文件核对，只登记一次，无需服务端重新写入图片', async t => {
  const { env, create, read, request, api, admin, member, command, queue } = await setup(t);
  const p = await create(), other = await create(), requestId = uuid(), bytes = Buffer.from(photo, 'base64');
  const start = { requestId, preferDirect: true, image: 'data:image/jpeg;base64,' + photo };
  const uploads = [];
  env.BUCKET.signReferenceUpload = async (key, mime, size) => {
    uploads.push({ key, mime, size });
    return { url: 'https://example.test/', fields: { key } };
  };
  await api('agent/' + p.id, { ...start, revision: p.revision, action: 'attach' }, admin, 'POST', 404);
  await command(p, 'attach', { ...start, image: 'not an image' }, 400);
  assert.equal(uploads.length, 0);
  const grant = await command(p, 'attach', start);
  assert.equal(uploads.length, 1);
  const { key, size, mime } = uploads[0];
  assert.match(key, /^agent-images\/[\w-]+\/[\w-]+$/);
  assert.equal(mime, 'image/jpeg');
  assert.equal(size, bytes.length);
  assert.equal(grant.upload.fields.key, key);
  assert.equal((await read(p)).revision, p.revision);
  assert.deepEqual((await read(p)).refs, []);
  const finish = { requestId, checksum: grant.checksum };
  const missing = await command(p, 'attach', finish, 404);
  assert.equal(missing.error.code, 'reference_not_received');
  await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: mime } });
  await command(other, 'attach', finish, 404);
  await command(p, 'attach', { ...finish, requestId: uuid() }, 404);
  await command(p, 'attach', { ...finish, checksum: '../invalid' }, 400);
  const put = t.mock.method(env.BUCKET, 'put');
  const done = await command(p, 'attach', finish);
  assert.equal(done.refs.length, 1);
  assert.equal(done.refs[0].requestId, requestId);
  assert.ok(key.endsWith('/' + done.refs[0].id));
  assert.equal((await command(p, 'attach', finish)).revision, done.revision);
  assert.equal((await command(p, 'attach', start)).revision, done.revision);
  assert.equal(put.mock.calls.filter(c => c.arguments[0].startsWith('agent-images/')).length, 0);
  const file = await request('agent/refs/' + done.refs[0].id, undefined, member);
  assert.equal(file.status, 200);
  assert.ok(Buffer.from(await file.arrayBuffer()).equals(bytes));
  assert.equal(queue.length, 0);
});

test('Agent 直传确认拒绝内容变化，未收到图片可沿用原请求通过服务端保存', async t => {
  const { env, create, read, command } = await setup(t);
  const p = await create(), body = { requestId: uuid(), image: 'data:image/jpeg;base64,' + photo };
  let location;
  env.BUCKET.signReferenceUpload = async key => {
    location = key;
    return { url: 'https://example.test/', fields: { key } };
  };
  const { checksum } = await command(p, 'attach', { ...body, preferDirect: true });
  assert.match(checksum, /^[a-f0-9]{64}$/);
  const bad = Buffer.from(photo, 'base64');
  bad[30] ^= 1;
  await env.BUCKET.put(location, bad, { httpMetadata: { contentType: 'image/jpeg' } });
  await command(p, 'attach', { checksum, requestId: body.requestId }, 400);
  assert.equal((await read(p)).revision, p.revision);
  assert.equal((await command(p, 'attach', body)).refs.length, 1);
});
