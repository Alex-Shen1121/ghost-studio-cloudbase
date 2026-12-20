import { handleCallback } from '@vercel/queue';
import { createApplicationStorage } from '../server/storage.mjs';
import { generateAgentImage } from '../server/api.mjs';
import { processAgentJob } from '../server/agent.mjs';
import { enqueue } from '../server/agent-queue.mjs';

const bucket = createApplicationStorage();
// 队列锁必须覆盖函数最长运行时间，避免 300 秒边界触发第二个消费者。状态任务会在 330 秒后由刷新或重投收敛。
export const WORKER_MAX_DURATION_SECONDS = 300;
export const WORKER_VISIBILITY_TIMEOUT_SECONDS = 600;

export default {
  fetch: handleCallback(async message => {
    if (process.env.STORAGE_MAINTENANCE === '1') throw new Error('正在维护存储服务');
    await bucket.ready();
    await processAgentJob({
      BUCKET: bucket, SESSION_SECRET: process.env.SESSION_SECRET,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY, enqueue,
    }, message, generateAgentImage);
  }, {
    visibilityTimeoutSeconds: WORKER_VISIBILITY_TIMEOUT_SECONDS,
    retry: error => ({ afterSeconds: error.code === 'task_limit' ? 15 : 30 }),
  }),
};
