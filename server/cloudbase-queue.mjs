import { randomUUID } from 'node:crypto';
import { createCloudBaseSql, isCloudBaseNativeConfigured } from './cloudbase-storage.mjs';
import { createApplicationStorage } from './storage.mjs';

const queueSecret = env => env.GHOST_QUEUE_SECRET || '';
const functionUrl = env => env.GHOST_CLOUDBASE_FUNCTION_URL || ((env.GHOST_CLOUDBASE_ENV_ID || env.CLOUDBASE_ENV_ID) ? `https://${env.GHOST_CLOUDBASE_ENV_ID || env.CLOUDBASE_ENV_ID}.service.tcloudbase.com` : '');

function enabled(env = process.env) {
  return isCloudBaseNativeConfigured(env) && env.GHOST_DURABLE_QUEUE !== '0';
}

async function dispatch(id, env = process.env) {
  const url = functionUrl(env), secret = queueSecret(env);
  if (!url || !secret) return false;
  const response = await fetch(`${url.replace(/\/$/, '')}/__cloudbase/agent-worker`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ghost-Queue-Secret': secret },
    body: JSON.stringify({ id }), signal: AbortSignal.timeout(15_000), redirect: 'error',
  });
  if (!response.ok) throw new Error(`Agent Worker 返回 ${response.status}`);
  return true;
}

export async function enqueueDurable(message, env = process.env) {
  const sql = createCloudBaseSql({});
  const now = Date.now();
  await sql.query(`INSERT INTO cloudbase_agent_queue(id,payload,state,attempts,available_at,created_at,updated_at)
    VALUES($1,$2::jsonb,'queued',0,$3::bigint,$3::bigint,$3::bigint)
    ON CONFLICT(id) DO NOTHING`, [message.jobId, JSON.stringify(message), now]);
  void dispatch(message.jobId, env).catch(error => console.error('CloudBase 队列投递失败', { jobId: message.jobId, message: error.message }));
  return { accepted: true, idempotencyKey: message.jobId };
}

export async function kickDurableQueue(env = process.env) {
  if (!enabled(env) || !queueSecret(env)) return;
  const sql = createCloudBaseSql({});
  const now = Date.now(), rows = await sql.query(`SELECT id FROM cloudbase_agent_queue
    WHERE (state='queued' AND available_at<=$1::bigint)
       OR (state='running' AND coalesce(locked_at,0)<=$1::bigint-600000)
    ORDER BY available_at,created_at LIMIT 5`, [now]);
  await Promise.allSettled(rows.map(row => dispatch(row.id, env)));
}

async function runCloudBaseJob(message) {
  const [{ generateAgentImage }, { processAgentJob }] = await Promise.all([import('./api.mjs'), import('./agent.mjs')]);
  const bucket = createApplicationStorage();
  await bucket.ready();
  await processAgentJob({
    BUCKET: bucket,
    SESSION_SECRET: process.env.GHOST_SESSION_SECRET || process.env.SESSION_SECRET,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    enqueue: message => enqueueDurable(message),
  }, message, generateAgentImage);
}

export async function runDurableWorker(id) {
  if (!enabled()) throw new Error('CloudBase 持久队列未配置');
  const sql = createCloudBaseSql({}), now = Date.now(), lease = randomUUID();
  const rows = await sql.query(`SELECT payload FROM cloudbase_agent_queue WHERE id=$1 AND
    ((state='queued' AND available_at<=$2::bigint) OR (state='running' AND coalesce(locked_at,0)<=$2::bigint-600000))`, [id, now]);
  const payload = rows[0]?.payload;
  if (!payload) return { accepted: false, reason: 'already_claimed' };
  const claimed = await sql.query(`UPDATE cloudbase_agent_queue SET state='running',attempts=attempts+1,locked_at=$2::bigint,lease_token=$3,updated_at=$2::bigint
    WHERE id=$1 AND (state='queued' OR (state='running' AND coalesce(locked_at,0)<=$2::bigint-600000))`, [id, now, lease]);
  if (!Number(claimed[0]?._affectedRows || 0)) return { accepted: false, reason: 'claim_lost' };
  try {
    await runCloudBaseJob(payload);
    await sql.query(`UPDATE cloudbase_agent_queue SET state='done',completed_at=$2::bigint,updated_at=$2::bigint,lease_token=NULL WHERE id=$1 AND lease_token=$3`, [id, Date.now(), lease]);
    return { accepted: true };
  } catch (error) {
    const retryAt = Date.now() + 30_000;
    await sql.query(`UPDATE cloudbase_agent_queue SET state='queued',available_at=$2::bigint,updated_at=$2::bigint,last_error=$3,lease_token=NULL WHERE id=$1 AND lease_token=$4`, [id, retryAt, String(error.message || error).slice(0, 1000), lease]);
    throw error;
  }
}
