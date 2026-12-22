import { enqueue } from '../server/agent-queue.mjs';
import { waitUntil as vercelWaitUntil } from '@vercel/functions';
import { handleApi } from '../server/api.mjs';
import { createApplicationStorage } from '../server/storage.mjs';
import { kickDurableQueue } from '../server/cloudbase-queue.mjs';

const bucket = createApplicationStorage();

export async function handleRequest(request, { waitUntil = vercelWaitUntil } = {}) {
    void kickDurableQueue().catch(error => console.error('CloudBase 队列恢复扫描失败', { message: error.message }));
    if (process.env.STORAGE_MAINTENANCE === '1') return Response.json({ error: { code: 'storage_maintenance', message: '正在升级存储，请稍后再试。' } }, { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
    try { await bucket.ready(); }
    catch (error) { return Response.json({ error: { code: error.code || 'storage_unavailable', message: error.message } }, { status: 503, headers: { 'Cache-Control': 'no-store' } }); }
    return handleApi(request, {
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      SESSION_SECRET: process.env.GHOST_SESSION_SECRET || process.env.SESSION_SECRET,
      BUCKET: bucket,
      waitUntil, enqueue,
    });
}

export default {
  async fetch(request) { return handleRequest(request); },
};
