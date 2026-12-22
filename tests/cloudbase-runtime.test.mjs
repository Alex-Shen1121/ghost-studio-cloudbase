import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('CloudBase 适配入口保留健康检查、同源 API 和静态资源服务', async () => {
  const source = await readFile(new URL('../cloudbase/server.mjs', import.meta.url), 'utf8');
  assert.match(source, /\/healthz/);
  assert.match(source, /startsWith\('\/api\/'\)/);
  assert.match(source, /staticResponse/);
  assert.match(source, /process\.env\.PORT/);
  assert.match(source, /x-forwarded-proto/);
  assert.match(source, /x-forwarded-host/);
});

test('CloudBase 队列模式显式受环境变量控制', async () => {
  const source = await readFile(new URL('../server/agent-queue.mjs', import.meta.url), 'utf8');
  assert.match(source, /CLOUDBASE_INLINE_QUEUE/);
  assert.match(source, /runCloudBaseJob/);
});
