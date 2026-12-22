import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');

test('首屏只保留基础样式，功能模块与样式按路由加载', async () => {
  const html = await read('public/index.html');
  const app = await read('public/app.js');
  const staticImports = app.split('/* Ghost Studio', 1)[0];

  for (const file of ['factory.css', 'account-history.css', 'optimizer.css', 'studio-modes.css']) {
    assert.doesNotMatch(html, new RegExp(`rel=["']stylesheet["'][^>]+href=["']${file}`));
  }
  for (const module of ['./agent-studio.mjs', './admin.js', './prompt-factory.js', './prompt-optimizer.mjs', './bulk-actions.mjs']) {
    assert.doesNotMatch(staticImports, new RegExp(`from ["']${module.replace('.', '\\.')}`));
    assert.match(app, new RegExp(`import\\(["']${module.replace('.', '\\.')}`));
  }
  assert.match(app, /function ensureStyles\(/);
  assert.match(app, /if\(route==='factory'\)ensureStyles\(featureStyles\.factory\)/);
  assert.match(app, /if\(route==='admin-accounts'\)ensureStyles\(featureStyles\.accounts\)/);
});

test('api/index.js 保留 Vercel 适配入口和服务端环境契约', async () => {
  const source = await read('api/index.js');
  assert.match(source, /export default \{\s*async fetch\(request\)/s);
  assert.match(source, /if \(process\.env\.STORAGE_MAINTENANCE === '1'\)/);
  assert.match(source, /await bucket\.ready\(\)/);
  assert.match(source, /return handleApi\(request, \{[\s\S]*OPENAI_API_KEY: process\.env\.OPENAI_API_KEY,[\s\S]*SESSION_SECRET: process\.env\.(?:SESSION_SECRET|GHOST_SESSION_SECRET)[\s\S]*BUCKET: bucket,[\s\S]*waitUntil, enqueue,/);
});

test('Agent 队列适配器只向处理器传递约定的消息对象', async () => {
  const source = await read('api/agent-worker.js');
  assert.match(source, /export default \{\s*fetch: handleCallback\(async message =>/s);
  assert.match(source, /await processAgentJob\(\{[\s\S]*\}, message, generateAgentImage\)/);
  assert.match(source, /visibilityTimeoutSeconds: WORKER_VISIBILITY_TIMEOUT_SECONDS/);
  assert.match(source, /retry: error => \(\{ afterSeconds: error\.code === 'task_limit' \? 15 : 30 \}\)/);
});

test('Vercel 声明了 Agent 队列触发器和两个服务端函数', async () => {
  const config = JSON.parse(await read('vercel.json'));
  assert.equal(config.functions['api/index.js'].maxDuration, 300);
  assert.equal(config.functions['api/agent-worker.js'].maxDuration, 300);
  assert.deepEqual(config.functions['api/agent-worker.js'].experimentalTriggers, [{ type: 'queue/v2beta', topic: 'ghost-agent' }]);
});

async function unusedPort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function waitForPreview(url, child) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('本地预览进程提前退出');
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('本地预览入口未在限定时间内启动');
}

test('design-preview.mjs 可在本地提供不依赖外网的页面入口', async t => {
  const source = await read('scripts/design-preview.mjs');
  assert.match(source, /createServer\(/);
  assert.match(source, /resolve\(import\.meta\.dirname,'\.\.\/public'\)/);
  assert.match(source, /server\.listen\(port,'127\.0\.0\.1'/);

  const port = await unusedPort();
  const child = spawn(process.execPath, ['scripts/design-preview.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PREVIEW_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill('SIGTERM'));
  child.stdout.resume();
  child.stderr.resume();
  const response = await waitForPreview(`http://127.0.0.1:${port}/`, child);
  const body = await response.text();
  assert.match(body, /Ghost Studio/);
});
