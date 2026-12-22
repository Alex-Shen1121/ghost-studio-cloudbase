import { send } from '@vercel/queue';
import { enqueueDurable } from './cloudbase-queue.mjs';

// 队列只传三个定位标识，不传凭据、用户描述或图片。
export function enqueue(message) {
  if (process.env.GHOST_DURABLE_QUEUE === '1') return enqueueDurable(message);
  if (process.env.CLOUDBASE_INLINE_QUEUE === '1') return enqueueCloudBaseJob(message);
  return send('ghost-agent', message, { idempotencyKey: message.jobId });
}

async function runCloudBaseJob(message) {
  const [{ createApplicationStorage }, { generateAgentImage }, { processAgentJob }] = await Promise.all([
    import('./storage.mjs'), import('./api.mjs'), import('./agent.mjs'),
  ]);
  const bucket = createApplicationStorage();
  await bucket.ready();
  await processAgentJob({
    BUCKET: bucket,
    SESSION_SECRET: process.env.GHOST_SESSION_SECRET || process.env.SESSION_SECRET,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    enqueue,
  }, message, generateAgentImage);
}

function enqueueCloudBaseJob(message) {
  // shortcut: 当前版本使用进程内异步执行，实例重启会丢失未开始的任务，接入持久队列后移除此开关。
  const execution = runCloudBaseJob(message).catch(error => {
    console.error('CloudBase Agent 任务执行失败', { jobId: message.jobId, code: error.code, message: error.message });
  });
  return Promise.resolve({ accepted: true, idempotencyKey: message.jobId, execution });
}
