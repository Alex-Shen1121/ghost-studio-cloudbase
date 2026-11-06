import { waitUntil } from '@vercel/functions';
import { handleApi } from '../server/api.mjs';
import { createApplicationStorage } from '../server/storage.mjs';

const bucket = createApplicationStorage();

export default {
  async fetch(request) {
    if (process.env.STORAGE_MAINTENANCE === '1') return Response.json({ error: { code: 'storage_maintenance', message: '正在升级存储，请稍后再试。' } }, { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
    try { await bucket.ready(); }
    catch (error) { return Response.json({ error: { code: error.code || 'storage_unavailable', message: error.message } }, { status: 503, headers: { 'Cache-Control': 'no-store' } }); }
    return handleApi(request, {
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      INVITE_CODE: process.env.INVITE_CODE,
      ADMIN_INVITE_CODE: process.env.ADMIN_INVITE_CODE,
      ADMIN_INITIAL_PASSWORD: process.env.ADMIN_INITIAL_PASSWORD,
      ADMIN_USERNAME: process.env.ADMIN_USERNAME,
      SESSION_SECRET: process.env.SESSION_SECRET,
      BUCKET: bucket,
      waitUntil,
    });
  },
};
