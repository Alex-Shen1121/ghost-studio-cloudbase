import { MAX_PROMPT_LENGTH } from '../public/prompt-format.mjs';
import { ApiError } from './errors.mjs';

const SAFE_ID = /^[a-zA-Z0-9_-]{1,100}$/;
const HISTORY_PAGE_SIZE = 24;
const text = (value, max = 2000) => typeof value === 'string' ? value.slice(0, max) : '';
async function targetAccount(env, id) {
  const user = await env.BUCKET.accounts.get(id);
  if (!user) throw new ApiError(404, 'account_not_found', '这个账户不存在。');
  return { user, spaces: [...new Set([user.id, ...(user.spaces || [])])].filter(space => SAFE_ID.test(space)) };
}
async function records(bucket, prefix) {
  const keys = []; let cursor;
  do {
    const page = await bucket.list({ prefix, limit: 200, ...(cursor ? { cursor } : {}) });
    keys.push(...page.objects.map(row => row.key)); cursor = page.truncated ? page.cursor : null;
  } while (cursor);
  const rows = []; let index = 0;
  await Promise.all(Array.from({ length: Math.min(8, keys.length) }, async () => {
    while (index < keys.length) { const key = keys[index++], file = await bucket.get(key); if (file) rows.push(await file.json()); }
  }));
  return rows;
}
const recordKey = (space, id) => Buffer.from(JSON.stringify([space, id])).toString('base64url');
function publicRecord(accountId, row) {
  const { record, space, deleted } = row, key = recordKey(space, record.id);
  return {
    key, id: record.id, deleted, image: deleted ? null : `/api/admin/accounts/${accountId}/images/${key}`,
    title: text(record.title, 160) || text(record.prompt, 40) || '历史生成图片', prompt: text(record.prompt, MAX_PROMPT_LENGTH), model: text(record.model, 160) || null,
    timestamp: Number.isFinite(record.timestamp) ? record.timestamp : null, created: text(record.created, 80),
    size: text(record.size, 40), ratio: text(record.ratio, 40), quality: text(record.quality, 40), qualityCode: text(record.qualityCode, 20), complexity: text(record.complexity, 20),
    mime: text(record.mime, 40), fileBytes: Number.isFinite(record.fileBytes) && record.fileBytes >= 0 ? record.fileBytes : null,
    batchId: text(record.batchId, 100), batchIndex: Number.isInteger(record.batchIndex) ? record.batchIndex : null,
    batchCount: Number.isInteger(record.batchCount) ? record.batchCount : null,
    frameCount: Number.isInteger(record.frameCount) ? record.frameCount : null, durationMs: Number.isFinite(record.durationMs) ? record.durationMs : null,
  };
}
function decodeCursor(value) {
  if (!value) return null;
  try {
    if (value.length > 700 || !/^[a-zA-Z0-9_-]+$/.test(value)) throw new Error();
    const cursor = JSON.parse(Buffer.from(value, 'base64url').toString());
    if (!Number.isFinite(cursor.time) || typeof cursor.key !== 'string' || cursor.key.length > 400) throw new Error();
    let sortKey = cursor.key;
    if (!sortKey.includes('/')) {
      const decoded = JSON.parse(Buffer.from(sortKey, 'base64url').toString());
      if (!Array.isArray(decoded) || decoded.length !== 2 || !SAFE_ID.test(decoded[0]) || !SAFE_ID.test(decoded[1])) throw new Error();
      sortKey = `${decoded[0]}/${decoded[1]}`;
    }
    if (!/^[a-zA-Z0-9_-]{1,100}\/[a-zA-Z0-9_-]{1,100}$/.test(sortKey)) throw new Error();
    return { ...cursor, sortKey };
  } catch { throw new ApiError(400, 'invalid_cursor', '分页位置无效，请刷新记录。'); }
}
const encodeCursor = (time, sortKey) => Buffer.from(JSON.stringify({ time, key: sortKey })).toString('base64url');
export async function accountHistory(env, accountId, cursorValue) {
  const cursor = decodeCursor(cursorValue), { user, spaces } = await targetAccount(env, accountId), all = new Map();
  if (env.BUCKET.history?.list) {
    const page = await env.BUCKET.history.list(spaces, { cursor, limit: HISTORY_PAGE_SIZE });
    const rows = page.rows.slice(0, HISTORY_PAGE_SIZE);
    const works = rows.map(row => publicRecord(accountId, { space: row.space, deleted: row.deleted, record: { ...row.data, id: row.id } }));
    const last = rows.at(-1);
    return {
      account: { id: user.id, username: user.username, displayName: user.displayName, disabled: Boolean(user.disabled) },
      works, total: page.total, deletedCount: page.deletedCount,
      cursor: page.truncated && last ? encodeCursor(last.timestamp, last.sortKey) : null,
    };
  }
  // 仅兼容没有业务表分页接口的旧对象存储夹具，生产路径由上面的单查询分页处理。
  for (const space of spaces) {
    const [history, jobs, works] = await Promise.all(['history', 'jobs', 'works'].map(kind => records(env.BUCKET, `${kind}/${space}/`)));
    const add = (record, deleted) => {
      if (!record || record.sample || typeof record.id !== 'string' || !SAFE_ID.test(record.id)) return;
      const key = recordKey(space, record.id), known = all.get(key);
      all.set(key, { space, deleted, record: { ...known?.record, ...record } });
    };
    for (const record of history) add(record, true);
    for (const job of jobs) {
      if (job.kind === 'analysis' || !Array.isArray(job.result?.works)) continue;
      for (const record of job.result.works) add({ prompt: job.prompt, model: job.model || job.result.model, timestamp: job.completed || job.started, ...record }, true);
    }
    // 仍在作品库中的记录覆盖任务快照；已删除的原图不通过管理接口恢复。
    for (const record of works) add(record, false);
  }
  const rows = [...all.values()].map(row => ({ ...publicRecord(accountId, row), sortKey: `${row.space}/${row.record.id}` }));
  rows.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0) || a.sortKey.localeCompare(b.sortKey));
  const filtered = cursor ? rows.filter(row => (row.timestamp || 0) < cursor.time || ((row.timestamp || 0) === cursor.time && row.sortKey.localeCompare(cursor.sortKey) > 0)) : rows;
  const page = filtered.slice(0, HISTORY_PAGE_SIZE), last = page.at(-1);
  const works = page.map(({ sortKey, ...row }) => row);
  return {
    account: { id: user.id, username: user.username, displayName: user.displayName, disabled: Boolean(user.disabled) },
    works, total: rows.length, deletedCount: rows.filter(row => row.deleted).length,
    cursor: filtered.length > works.length ? encodeCursor(last.timestamp || 0, last.sortKey) : null,
  };
}
export async function accountImage(env, accountId, key) {
  const { spaces } = await targetAccount(env, accountId); let space, id;
  try {
    if (key.length > 400 || !/^[a-zA-Z0-9_-]+$/.test(key)) throw new Error();
    [space, id] = JSON.parse(Buffer.from(key, 'base64url').toString());
    if (typeof space !== 'string' || typeof id !== 'string' || !SAFE_ID.test(space) || !SAFE_ID.test(id) || !spaces.includes(space)) throw new Error();
  } catch { throw new ApiError(404, 'not_found', '图片不存在或不属于这个账户。'); }
  const record = await env.BUCKET.get(`works/${space}/${id}.json`);
  if (!record || (await record.json()).sample) throw new ApiError(404, 'not_found', '原图已删除或不存在。');
  const file = await env.BUCKET.get(`images/${space}/${id}`);
  if (!file) throw new ApiError(404, 'not_found', '原图已删除或不存在。');
  const mime = file.httpMetadata?.contentType;
  return new Response(file.body, { headers: { 'Content-Type': ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime) ? mime : 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
