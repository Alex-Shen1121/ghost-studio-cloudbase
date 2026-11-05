import { ApiError } from './errors.mjs';
import { activeApiKey } from './provider.mjs';
import { usageCost, PRICING_DATE, PRICING_SOURCE } from '../public/pricing.mjs';

const KEY = 'settings/budget.json';
async function read(env, key) { const file = await env.BUCKET.get(key); return file ? { data: await file.json(), etag: file.etag } : { data: null, etag: null }; }
async function ledger(env) {
  const entries = []; let cursor;
  do {
    const page = await env.BUCKET.list({ prefix: 'usage/', limit: 200, ...(cursor ? { cursor } : {}) });
    entries.push(...(await Promise.all(page.objects.map(row => read(env, row.key)))).map(row => row.data).filter(Boolean));
    cursor = page.truncated ? page.cursor : null;
  } while (cursor);
  return entries;
}
export async function recordUsage(env, owner, requestId, model, usage, count, startedAt) {
  const data = { model, usage, count, startedAt, timestamp: Date.now(), costUsd: usageCost(model, usage), pricingDate: PRICING_DATE };
  await env.BUCKET.put(`usage/${owner}/${requestId}.json`, JSON.stringify(data), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
}
export async function budgetInfo(env) {
  const [{ data }, { data: probe }, entries] = await Promise.all([read(env, KEY), read(env, 'settings/billing-probe.json'), ledger(env)]);
  const after = data ? entries.filter(row => row.startedAt >= data.asOf) : entries;
  const spentUsd = after.reduce((sum, row) => sum + (row.costUsd || 0), 0);
  const unpriced = after.filter(row => row.costUsd === null).length;
  return { configured: Boolean(data), revision: data?.revision || null, balanceUsd: data?.balanceUsd ?? null, asOf: data?.asOf || null, expiresAt: data?.expiresAt || null, expired: Boolean(data?.expiresAt && Date.now() >= data.expiresAt), remainingUsd: data ? Math.max(0, data.balanceUsd - spentUsd) : null, spentUsd, unpriced, imageCount: entries.reduce((sum, row) => sum + row.count, 0), probe, pricingDate: PRICING_DATE, pricingSource: PRICING_SOURCE, source: 'manual' };
}
export async function saveBudget(env, input) {
  if (typeof input.balanceUsd !== 'number' || !Number.isFinite(input.balanceUsd) || input.balanceUsd < 0 || input.balanceUsd > 10000000) throw new ApiError(400, 'invalid_budget', '请填写有效的美元余额。');
  const expiresAt = input.expiresAt ? Date.parse(input.expiresAt) : null;
  if (input.expiresAt && (!Number.isFinite(expiresAt) || expiresAt <= Date.now())) throw new ApiError(400, 'invalid_expiry', '请选择未来的额度到期时间，或留空。');
  const previous = await read(env, KEY);
  if ((previous.data?.revision || null) !== input.revision) throw new ApiError(409, 'budget_conflict', '余额已被更新，请刷新后重试。');
  const data = { balanceUsd: input.balanceUsd, asOf: Date.now(), expiresAt, revision: crypto.randomUUID() };
  const saved = await env.BUCKET.put(KEY, JSON.stringify(data), { onlyIf: previous.etag ? { etagMatches: previous.etag } : { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
  if (!saved) throw new ApiError(409, 'budget_conflict', '余额已被更新，请刷新后重试。');
  return budgetInfo(env);
}
export async function probeBilling(env) {
  const key = await activeApiKey(env);
  if (!key) throw new ApiError(503, 'not_configured', '请先配置图像服务密钥。');
  let result;
  try {
    const response = await fetch('https://api.openai.com/v1/organization/costs?start_time=' + Math.floor((Date.now() - 86400000) / 1000) + '&limit=1', { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(20000), redirect: 'error' });
    await response.body?.cancel();
    result = { checkedAt: Date.now(), status: response.status, costsAccess: response.ok, balanceAvailable: false, message: response.ok ? '可读取历史费用，但费用接口不提供剩余余额。请从 OpenAI 账单页校准余额。' : '当前图像密钥无法读取组织账单。请从 OpenAI 账单页校准余额。' };
  } catch { result = { checkedAt: Date.now(), status: null, costsAccess: false, balanceAvailable: false, message: '账单查询连接失败，可以稍后重试或手动校准余额。' }; }
  await env.BUCKET.put('settings/billing-probe.json', JSON.stringify(result), { httpMetadata: { contentType: 'application/json' } });
  return result;
}
