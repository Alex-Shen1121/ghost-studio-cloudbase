import { handleCallback } from '@vercel/queue';
import { createApplicationStorage } from '../server/storage.mjs';
import { generateAgentImage } from '../server/api.mjs';
import { processAgentJob } from '../server/agent.mjs';
import { enqueue } from '../server/agent-queue.mjs';
import { WORKER_MAX_DURATION_SECONDS, WORKER_VISIBILITY_TIMEOUT_SECONDS } from '../server/tasks.mjs';

export { WORKER_MAX_DURATION_SECONDS, WORKER_VISIBILITY_TIMEOUT_SECONDS } from '../server/tasks.mjs';

const bucket = createApplicationStorage();

export default {
  fetch: handleCallback(async message => {
    if (process.env.STORAGE_MAINTENANCE === '1') throw new Error('正在维护存储服务');
    await bucket.ready();
    await processAgentJob({
      BUCKET: bucket, SESSION_SECRET: process.env.GHOST_SESSION_SECRET || process.env.SESSION_SECRET,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY, enqueue,
    }, message, generateAgentImage);
  }, {
    visibilityTimeoutSeconds: WORKER_VISIBILITY_TIMEOUT_SECONDS,
    retry: error => ({ afterSeconds: error.code === 'task_limit' ? 15 : 30 }),
  }),
};
