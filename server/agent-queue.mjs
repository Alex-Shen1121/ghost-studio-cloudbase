import { send } from '@vercel/queue';

// 队列只传三个定位标识，不传凭据、用户描述或图片。
export function enqueue(message) {
  return send('ghost-agent', message, { idempotencyKey: message.jobId });
}
