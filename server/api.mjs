import { MAX_PROMPT_LENGTH } from '../public/prompt-format.mjs';
import { ApiError, safeErrorDetails } from './errors.mjs';
import { changeInvites, inviteOverview } from './invites.mjs';
import { activeApiKey, providerInfo, saveProvider } from './provider.mjs';
import { DEFAULT_IMAGE_MODEL, modelCapabilities, ratioOf, countError } from '../public/image-options.mjs';
import { readAccountSession, authenticate, logoutAccount, updateAccount, publicAccount, setAccountEnabled } from './accounts.mjs';
import { listPosts, shareWork, unshareWork, squareAsset, sharedIds } from './square.mjs';
import { budgetInfo, saveBudget, probeBilling, recordUsage } from './budget.mjs';
import { accountStatistics, retainWorkHistory } from './account-stats.mjs';
import { accountHistory, accountImage } from './account-history.mjs';
import { compareWorks } from '../public/work-selection.mjs';
import { MAX_REFERENCE_IMAGES, MAX_REFERENCE_PAYLOAD, GIF_DEFAULTS, supportsGif } from '../public/media-options.mjs';
import { factoryAdmin, factoryOverview, submitAnalysis, getAnalysis, analysisAsset, analysisTasks, cancelAnalysis } from './prompt-factory.mjs';
import { optimizerAdmin, optimizePrompt } from './prompt-optimizer.mjs';
import { agentAdmin } from './agent-model.mjs';
import { imageOutput } from './image-output.mjs';
import { agentRequest } from './agent.mjs';
import { gifInfo } from './gif.mjs';
import { reserveTask, readTask, writeTask, publicTask, listTasks, TASK_LIFETIME } from './tasks.mjs';
import { openaiHeaders, openaiUrl } from './openai-client.mjs';
export { ApiError } from './errors.mjs';

const MAX_BODY = 4 * 1024 * 1024;
const MAX_IMAGE = 3 * 1024 * 1024;
const MAX_WORKS_PAGE = 100;
const DEFAULT_WORKS_PAGE = MAX_WORKS_PAGE;
const MAX_LEGACY_FILE_BYTES = 8 * 1024 * 1024;
const ID = /^[a-zA-Z0-9_-]{12,80}$/;
const CURSOR_ID = /^[a-zA-Z0-9_-]{1,100}$/;
const QUALITY_NAMES = { low: '快速', medium: '标准', high: '精细', xhigh: '极精细', max: '最高' };
let modelCache = null;
const SESSION_COOKIE = 'yingjian_session';
const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;


function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

export const capabilities = modelCapabilities;

function configured(env) {
  if (!env.BUCKET) throw new ApiError(503, 'storage_unavailable', '作品存储尚未就绪，请稍后再试。');
}

async function legacySpace(request, env) {
  if (!env.SESSION_SECRET) return null;
  const raw = request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith(SESSION_COOKIE + '='))?.slice(SESSION_COOKIE.length + 1);
  if (!raw) return null;
  const [id, expires, version, signature, extra] = raw.split('.');
  if (extra || !ID.test(id || '') || !/^\d{1,16}$/.test(expires || '') || !/^[a-f0-9]{16}$/.test(version || '') || !/^[a-f0-9]{64}$/.test(signature || '')) return null;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('HMAC', key, Uint8Array.from(signature.match(/../g), v => parseInt(v, 16)), new TextEncoder().encode(`${id}.${expires}.${version}`));
  return valid ? id : null;
}

async function bodyJSON(request) {
  if (!request.headers.get('content-type')?.includes('application/json')) throw new ApiError(415, 'invalid_content_type', '请求格式不正确。');
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw new ApiError(413, 'body_too_large', '图片过大，请压缩后再试。');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'empty_body', '请求内容不能为空。');
  const chunks = []; let size = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); throw new ApiError(413, 'body_too_large', '图片过大，请压缩后再试。'); }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { const value = JSON.parse(new TextDecoder().decode(bytes)); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value; }
  catch { throw new ApiError(400, 'invalid_json', '请求内容无法读取。'); }
}

function upstreamError(status, code, format) {
  if (status === 401) return new ApiError(502, 'invalid_api_key', 'OpenAI 密钥验证失败，请联系管理员更新。');
  if (['insufficient_quota', 'credit_balance_exhausted'].includes(code) || status === 402) return new ApiError(402, 'insufficient_quota', 'OpenAI 账户额度不足，请联系管理员充值或调整预算。');
  if (code === 'moderation_blocked' || code === 'content_policy_violation') return new ApiError(400, 'content_blocked', '这次图片请求未通过内容检查，请调整描述或参考图。');
  if (status === 403) return new ApiError(403, 'model_access_denied', format === 'gif' ? '当前密钥无法使用此模型的 GIF 生成功能，请检查模型权限与 GIF 预览访问权限。' : '当前账号暂不能调用所选图像模型，请检查模型权限或组织验证。');
  if (status === 429) return new ApiError(429, 'rate_limited', '模型当前请求较多，请稍后重试。');
  if (status === 404) return new ApiError(400, 'model_unavailable', '所选模型当前不可用，请刷新模型列表后重试。');
  if (status === 400 || status === 422) return new ApiError(400, 'invalid_image_request', format === 'gif' ? '模型未接受这组 GIF 参数，请减少帧数或生成数量，并检查 GIF 预览权限和参考图。' : '模型未接受这组图片参数，请检查图片格式、比例或改用其他画质。');
  return new ApiError(502, 'upstream_error', 'OpenAI 暂时未能完成请求，请稍后重试。');
}

async function upstream(env, path, body, timeout = 240_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(openaiUrl(path, env), {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: controller.signal,
      headers: openaiHeaders(env.OPENAI_API_KEY, env, body === undefined ? {} : { 'Content-Type': 'application/json' }),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw upstreamError(response.status, data.error?.code, body?.output_format);
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error.name === 'AbortError') throw new ApiError(504, 'upstream_timeout', '生成等待超时。请先检查作品库，避免立即重复提交。');
    throw new ApiError(502, 'connection_failed', '暂时无法连接图片服务，请稍后再试。');
  } finally { clearTimeout(timer); }
}

async function availableModels(env, refresh = false) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.OPENAI_API_KEY || ''));
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (!refresh && modelCache?.fingerprint === fingerprint && Date.now() - modelCache.at < 300_000) return modelCache.models;
  const data = await upstream(env, '/models', undefined, 20_000);
  const models = (data.data || []).map(row => row.id).filter(id => /^gpt-image-/.test(id) || id === 'chatgpt-image-latest').sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(capabilities);
  modelCache = { fingerprint, at: Date.now(), models };
  return models;
}

function validateImage(data, mask = false) {
  if (typeof data !== 'string' || data.length > MAX_IMAGE * 1.38) throw new ApiError(413, 'image_too_large', '图片过大，请缩小后再试。');
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);
  if (!match || (mask && match[1] !== 'png')) throw new ApiError(400, 'invalid_image', mask ? '选区需要带透明通道的 PNG 图片。' : '请使用 PNG、JPEG 或 WebP 图片。');
  let bytes;
  try { bytes = Buffer.from(match[2], 'base64'); } catch { throw new ApiError(400, 'invalid_image', '图片内容无法读取，请重新选择 PNG、JPEG 或 WebP 图片。'); }
  const valid = match[1] === 'png'
    ? bytes.length >= 8 && Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    : match[1] === 'jpeg'
      ? bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP';
  if (!valid) throw new ApiError(400, 'invalid_image', mask ? '选区需要带透明通道的 PNG 图片。' : '图片内容与声明格式不一致，请使用 PNG、JPEG 或 WebP 图片。');
  return data;
}

export function imagePayload(input, model, owner) {
  if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > MAX_PROMPT_LENGTH) throw new ApiError(400, 'invalid_prompt', `请填写 1 到 ${MAX_PROMPT_LENGTH} 字的图片描述。`);
  if (countError(input.count)) throw new ApiError(400, 'invalid_count', countError(input.count));
  const outputFormat = input.outputFormat ?? 'jpeg', gif = outputFormat === 'gif';
  if (!['jpeg', 'gif'].includes(outputFormat) || (gif && !supportsGif(model.id))) throw new ApiError(400, 'invalid_format', '所选模型不支持这个输出格式，GIF 需要 GPT Image 2.6。');
  const { size, complexity } = imageOutput(input, model, gif);
  if (!['generate', 'edit'].includes(input.mode)) throw new ApiError(400, 'invalid_mode', '请选择生图或编辑模式。');
  if (input.images !== undefined && (!Array.isArray(input.images) || input.images.length > MAX_REFERENCE_IMAGES || input.image !== undefined)) throw new ApiError(400, 'invalid_references', `参考图格式不正确，最多支持 ${MAX_REFERENCE_IMAGES} 张。`);
  const images = input.images ?? (input.image ? [input.image] : []);
  if (input.mode === 'edit' && !images.length) throw new ApiError(400, 'missing_image', '请先选择要编辑的图片。');
  if (input.mask && !images.length) throw new ApiError(400, 'missing_image', '局部编辑需要原图。');
  if (gif && input.mask) throw new ApiError(400, 'gif_mask_unsupported', 'GIF 不支持涂选区域，请使用整图与静态参考图生成。');
  if (!gif && (input.frameCount !== undefined || input.frameDurationMs !== undefined)) throw new ApiError(400, 'invalid_animation', '帧数和每帧时长只适用于 GIF 动图。');
  const references = images.map(image => ({ image_url: validateImage(image) }));
  const mask = input.mask ? { image_url: validateImage(input.mask, true) } : null;
  if (references.reduce((sum, row) => sum + row.image_url.length, mask?.image_url.length || 0) > MAX_REFERENCE_PAYLOAD) throw new ApiError(413, 'references_too_large', '参考图总大小过大，请减少图片或压缩后重试。');
  const payload = { model: model.id, prompt: input.prompt.trim(), n: input.count, size, quality: input.quality, output_format: outputFormat, safety_identifier: owner };
  if (gif) { payload.frame_count = input.frameCount ?? GIF_DEFAULTS.frameCount; payload.frame_duration_ms = Math.round((input.frameDurationMs ?? GIF_DEFAULTS.frameDurationMs) / 10) * 10; }
  else payload.output_compression = 90;
  if (complexity) payload.complexity = complexity;
  if (references.length) payload.images = references;
  if (mask) payload.mask = mask;
  return payload;
}

async function getJSON(bucket, key) { const obj = await bucket.get(key); return obj ? obj.json() : null; }
async function putJSON(bucket, key, data, options = {}) { return bucket.put(key, JSON.stringify(data), { ...options, httpMetadata: { contentType: 'application/json' } }); }

async function lease(bucket, key, requestId) {
  const existing = await bucket.get(key);
  if (existing) {
    const content = await existing.json();
    if (content.expires > Date.now()) throw new ApiError(409, 'generation_busy', '你有一项生成正在进行，请完成后再试。');
  }
  const lock = await putJSON(bucket, key, { requestId, expires: Date.now() + 600_000 }, { onlyIf: existing ? { etagMatches: existing.etag } : { etagDoesNotMatch: '*' } });
  if (!lock) throw new ApiError(409, 'generation_busy', '你有一项生成正在进行，请完成后再试。');
  return async () => { await putJSON(bucket, key, { expires: 0 }, { onlyIf: { etagMatches: lock.etag } }); };
}

function dateText(time) { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(time)); }
function decodeImage(data, format) {
  if (typeof data !== 'string' || data.length > (format === 'gif' ? 128 : 24) * 1024 * 1024) throw new ApiError(502, 'invalid_output', '生成结果格式不正确。');
  let bytes;
  try { bytes = Buffer.from(atob(data), 'latin1'); } catch { throw new ApiError(502, 'invalid_output', '生成结果无法读取。'); }
  const mime = ['GIF87a', 'GIF89a'].includes(String.fromCharCode(...bytes.slice(0, 6))) ? 'image/gif' : bytes[0] === 255 && bytes[1] === 216 ? 'image/jpeg' : bytes[0] === 137 && bytes[1] === 80 ? 'image/png' : bytes[0] === 82 && bytes[1] === 73 ? 'image/webp' : null;
  if (!mime) throw new ApiError(502, 'invalid_output', '生成结果不是支持的图片。');
  if ((format === 'gif') !== (mime === 'image/gif')) throw new ApiError(502, 'invalid_output', '模型返回的图片格式与请求不一致。');
  let animation = null;
  if (mime === 'image/gif') { try { animation = gifInfo(bytes); } catch { throw new ApiError(502, 'invalid_output', '模型返回的 GIF 数据不完整。'); } }
  return { bytes, mime, animation };
}

async function generate(request, env, owner, background = false) {
  return submitGeneration(env, owner, await bodyJSON(request), background);
}

export async function generateAgentImage(env, owner, input, agent) {
  const result = await submitGeneration(env, owner, input, false, agent);
  return result.works;
}

async function submitGeneration(env, owner, input, background, agent) {
  if (!ID.test(input.requestId || '')) throw new ApiError(400, 'invalid_request_id', '请求标识不正确，请刷新页面后重试。');
  const previous = await readTask(env.BUCKET, owner, input.requestId);
  if (previous) {
    if (background) return json({ task: publicTask(previous) }, 200);
    if (previous.state === 'done') return agent ? previous.result : json(previous.result);
    throw new ApiError(409, 'duplicate_request', '这个请求已提交，请在任务中心查看进度。');
  }
  if (background && typeof env.waitUntil !== 'function') throw new ApiError(503, 'tasks_unavailable', '任务服务尚未就绪，请稍后再试。');
  const models = await availableModels(env);
  const selected = models.find(model => model.id === input.model);
  if (!selected) throw new ApiError(400, 'model_unavailable', '这个模型不在当前账号的可用图像模型列表中。');
  // Agent 的图片来自私有 OSS，不重复经过浏览器请求体的大小限制。
  const payload = imagePayload(agent ? { ...input, mode: 'generate' } : input, selected, owner);
  if (agent?.images.length) payload.images = agent.images.map(image_url => ({ image_url }));
  const release = await reserveTask(env.BUCKET, owner, input.requestId);
  const startedAt = Date.now();
  const task = { id: input.requestId, state: 'queued', started: startedAt, expires: startedAt + TASK_LIFETIME, prompt: input.prompt.trim(), model: input.model, count: input.count, outputFormat: payload.output_format, ...(agent ? { projectId: agent.projectId, title: agent.title } : {}) };
  try {
    const created = await writeTask(env.BUCKET, owner, task, { onlyIf: { etagDoesNotMatch: '*' }, requireFeed: true });
    if (!created) throw new ApiError(409, 'duplicate_request', '这个任务已经提交，请在任务中心查看进度。');
  } catch (error) {
    if (error.code !== 'duplicate_request') await writeTask(env.BUCKET, owner, { ...task, state: 'failed', completed: Date.now(), message: '任务尚未开始，未调用生图服务。请稍后再提交。' }).catch(() => {});
    await release().catch(() => {}); throw error;
  }
  const execution = executeGeneration(env, owner, input, payload, task, release);
  if (background) {
    env.waitUntil(execution.catch(() => {}));
    return json({ task: publicTask(task) }, 202);
  }
  return agent ? execution : json(await execution);
}

async function executeGeneration(env, owner, input, payload, task, release) {
  const startedAt = task.started, works = [], unregistered = new Set();
  let stage = 'generate';
  let saveStarted, longestUploadMs = 0, metadataMs = 0;
  const cleanupUnregistered = async () => {
    await Promise.all([...unregistered].map(async key => {
      try { await env.BUCKET.delete(key); }
      catch (error) {
        try { console.warn('未登记图片清理失败', { taskId: task.id, stage: 'cleanup_unregistered', key, ...safeErrorDetails(error), requestId: input.requestId }); } catch {}
      }
    }));
    unregistered.clear();
  };
  try {
    task.state = 'running';
    await writeTask(env.BUCKET, owner, task);
    const data = await upstream(env, payload.images ? '/images/edits' : '/images/generations', payload);
    if (!Array.isArray(data.data) || !data.data.length) throw new ApiError(502, 'empty_output', '模型没有返回图片，请调整描述后再试。');
    await recordUsage(env, owner, input.requestId, input.model, data.usage || null, data.data.length, startedAt);
    task.state = 'saving';
    stage = 'save_task';
    await writeTask(env.BUCKET, owner, task);
    saveStarted = Date.now();
    const outputs = data.data.slice(0, input.count);
    const uploadKeys = new Map();
    async function upload(result, index) {
      const { bytes, mime, animation } = decodeImage(result.b64_json, payload.output_format);
      const id = crypto.randomUUID();
      const timestamp = saveStarted;
      const resultSize = animation ? `${animation.width}x${animation.height}` : data.size || payload.size;
      const record = { id, batchId: input.requestId, batchIndex: index, batchCount: Math.min(data.data.length, input.count), title: task.title || input.prompt.trim().slice(0, 16) + (input.count > 1 ? ` · ${index + 1}` : ''), prompt: input.prompt.trim(), image: `/api/assets/${id}`, ratio: animation ? ratioOf(resultSize) : input.ratio === 'custom' ? ratioOf(payload.size) : input.ratio, customSize: !animation && input.ratio === 'custom', quality: QUALITY_NAMES[input.quality], qualityCode: input.quality, style: '不限定', model: input.model, created: dateText(timestamp), timestamp, favorite: false, sample: false, live: true, mime, fileBytes: bytes.byteLength, complexity: payload.complexity || null, size: resultSize, outputFormat: payload.output_format, referenceCount: payload.images?.length || 0, ...(animation ? { frameCount: animation.frameCount, durationMs: animation.durationMs, requestedFrameCount: payload.frame_count, frameDurationMs: payload.frame_duration_ms } : {}), parentId: input.parentId || null };
      const key = `images/${owner}/${id}`;
      uploadKeys.set(index, key);
      const beforeUpload = Date.now();
      try {
        await env.BUCKET.put(key, bytes, { deadline: startedAt + 280000, httpMetadata: { contentType: mime, cacheControl: 'private, max-age=3600' } });
        unregistered.add(key);
      } finally {
        longestUploadMs = Math.max(longestUploadMs, Date.now() - beforeUpload);
      }
      return { record, key };
    }
    // 只并行上传同一次模型响应的静态图（最多 10 张）。GIF 单张可能很大，仍逐张处理。
    const pending = new Map(), limit = payload.output_format === 'gif' ? 1 : outputs.length;
    let next = 0, failure;
    while (next < outputs.length || pending.size) {
      while (next < outputs.length && pending.size < limit) {
        const index = next++;
        pending.set(index, upload(outputs[index], index).then(({ record, key }) => ({ index, record, key }), error => ({ index, error })));
      }
      // 哪张先传完就先登记哪张。单张出错不取消其余上传，作品记录仍逐条写入。
      const { index, record, key, error } = await Promise.race(pending.values());
      pending.delete(index);
      if (error) { const failedKey = uploadKeys.get(index); if (failedKey) unregistered.add(failedKey); failure ??= { error, stage: error.code === 'invalid_output' ? 'decode' : 'upload' }; continue; }
      const beforeRecord = Date.now();
      try {
        await putJSON(env.BUCKET, `works/${owner}/${record.id}.json`, record);
        works.push(record);
        unregistered.delete(key);
      } catch (error) { failure ??= { error, stage: 'save_work' }; }
      metadataMs += Date.now() - beforeRecord;
    }
    works.sort((a, b) => a.batchIndex - b.batchIndex);
    if (failure) { stage = failure.stage; throw failure.error; }
    const result = { works, usage: data.usage || null, model: input.model };
    stage = 'complete_task';
    const completed = Date.now();
    await writeTask(env.BUCKET, owner, { ...task, state: 'done', result, completed });
    // 上传和登记会交叠，不累加多张图片的耗时估算总等待时间。
    console.info('成图保存耗时', { taskId: task.id, saved: works.length, saveMs: completed - saveStarted, longestUploadMs, metadataMs, finishMs: Date.now() - completed });
    return result;
  } catch (error) {
    const saving = task.state === 'saving';
    if (saving) {
      await cleanupUnregistered();
      console.error('图片结果保存失败', { taskId: task.id, stage, requested: input.count, saved: works.length, elapsedMs: Date.now() - startedAt, saveMs: saveStarted && Date.now() - saveStarted, longestUploadMs, metadataMs, ...safeErrorDetails(error), requestId: input.requestId });
    }
    await writeTask(env.BUCKET, owner, { ...task, state: 'failed', result: { works }, code: error.code || (saving ? 'image_save_failed' : 'internal_error'), message: error instanceof ApiError ? error.message : saving ? '模型已返回结果，但图片保存失败。请先检查我的作品，避免重复生成。' : '任务暂时未能完成，请检查作品后再试。', completed: Date.now() }).catch(() => {});
    throw error;
  } finally { await release().catch(() => {}); }
}

async function ownWork(env, session, id) {
  for (const space of session.spaces) {
    const key = `works/${space}/${id}.json`, file = await env.BUCKET.get(key);
    if (file) return { record: await file.json(), key, space, etag: file.etag };
  }
  return null;
}
async function boundedBodySize(body, limit) {
  const reader = body?.getReader?.();
  if (!reader) return null;
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return size;
      size += chunk.value.byteLength;
      if (size > limit) { await reader.cancel(); return null; }
    }
  } finally { reader.releaseLock?.(); }
}
async function enrichBytes(env, record, space, key, etag) {
  if (Number.isFinite(record.fileBytes)) return;
  const image = await env.BUCKET.get(`images/${space}/${record.id}`);
  if (!image) return;
  if (Number.isFinite(image.size)) { record.fileBytes = image.size; await image.body?.cancel(); }
  else record.fileBytes = await boundedBodySize(image.body, MAX_LEGACY_FILE_BYTES);
  if (!Number.isFinite(record.fileBytes)) return;
  await putJSON(env.BUCKET, key, record, { onlyIf: { etagMatches: etag } });
}
function worksLimit(value) {
  if (value === null || value === '') return DEFAULT_WORKS_PAGE;
  if (!/^\d+$/.test(value) || Number(value) < 1) throw new ApiError(400, 'invalid_page', '分页参数不正确。');
  return Math.min(Number(value), MAX_WORKS_PAGE);
}
function decodeWorksCursor(value, spaces) {
  if (!value) return null;
  try {
    if (value.length > 700 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
    const cursor = JSON.parse(Buffer.from(value, 'base64url').toString());
    if (cursor.v !== 1 || !Number.isFinite(cursor.time) || !Number.isInteger(cursor.batchIndex) || !CURSOR_ID.test(cursor.id || '') || !/^[A-Za-z0-9_-]{1,100}$/.test(cursor.space || '') || !spaces.includes(cursor.space)) throw new Error();
    return cursor;
  } catch { throw new ApiError(400, 'invalid_cursor', '分页位置已失效，请重新加载作品。'); }
}
function encodeWorksCursor(row) {
  const record = row.data;
  const time = Number(record.timestamp), batchIndex = Number(record.batchIndex);
  return Buffer.from(JSON.stringify({ v: 1, time: Number.isFinite(time) ? time : 0, batchIndex: Number.isInteger(batchIndex) ? batchIndex : 0, id: record.id, space: row.space })).toString('base64url');
}

export async function handleApi(request, env) {
  const suppliedRequestId = request.headers.get('x-request-id');
  const requestId = REQUEST_ID.test(suppliedRequestId || '') ? suppliedRequestId : crypto.randomUUID();
  try {
    const response = await (async () => {
    const url = new URL(request.url);
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      const origin = request.headers.get('origin');
      const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();
      const referer = request.headers.get('referer');
      let refererOrigin = null;
      try { refererOrigin = referer ? new URL(referer).origin : null; } catch { refererOrigin = ''; }
      if ((origin && origin !== url.origin) || (!origin && referer && refererOrigin !== url.origin) || fetchSite === 'cross-site') throw new ApiError(403, 'origin_denied', '请从本站页面发起操作。');
    }
    if (url.pathname === '/api/unlock') throw new ApiError(410, 'account_required', '网站已升级为账号登录，请使用邀请码注册。');
    if (['/api/auth/register', '/api/auth/login'].includes(url.pathname) && request.method === 'POST') {
      return await authenticate(request, env, await bodyJSON(request), url.pathname.endsWith('register') ? 'register' : 'login', await legacySpace(request, env));
    }
    if (url.pathname === '/api/session' && request.method === 'DELETE') return await logoutAccount(request, env);
    const session = await readAccountSession(request, env);
    if (url.pathname === '/api/session' && request.method === 'GET') return json({ authenticated: Boolean(session), role: session?.role || null, user: session ? publicAccount(session.user) : null });
    if (!session) throw new ApiError(401, 'account_required', '请先登录账号。');
    if (url.pathname === '/api/account' && request.method === 'PUT') return await updateAccount(env, session, await bodyJSON(request));
    if (url.pathname === '/api/budget' && request.method === 'GET') return json(await budgetInfo(env));
    if (url.pathname === '/api/square' && request.method === 'GET') return json(await listPosts(env, session, url.searchParams.get('cursor')));
    const sharedAsset = /^\/api\/square\/assets\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
    if (sharedAsset && request.method === 'GET') return await squareAsset(env, sharedAsset[1]);
    const sharedPost = /^\/api\/square\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
    if (sharedPost && request.method === 'DELETE') return json(await unshareWork(env, session, sharedPost[1]));
    if (url.pathname.startsWith('/api/admin/')) {
      if (session.role !== 'admin') throw new ApiError(403, 'admin_required', '只有超级管理员可以使用后台设置。');
      if (url.pathname === '/api/admin/agent' && ['GET', 'PUT'].includes(request.method)) return json(await agentAdmin(env, request.method === 'PUT' ? await bodyJSON(request) : undefined));
      if (url.pathname === '/api/admin/prompt-optimizer' && ['GET', 'PUT'].includes(request.method)) return json(await optimizerAdmin(env, request.method === 'PUT' ? await bodyJSON(request) : undefined));
      if (url.pathname === '/api/admin/prompt-factory' && ['GET', 'PUT'].includes(request.method)) return json(await factoryAdmin(env, request.method === 'PUT' ? await bodyJSON(request) : undefined));
      if (url.pathname === '/api/admin/budget' && request.method === 'GET') return json(await budgetInfo(env));
      if (url.pathname === '/api/admin/accounts' && request.method === 'GET') return json(await accountStatistics(env));
      const history = /^\/api\/admin\/accounts\/([a-zA-Z0-9_-]{12,80})\/history$/.exec(url.pathname);
      if (history && request.method === 'GET') return json(await accountHistory(env, history[1], url.searchParams.get('cursor')));
      const accountAsset = /^\/api\/admin\/accounts\/([a-zA-Z0-9_-]{12,80})\/images\/([a-zA-Z0-9_-]{1,400})$/.exec(url.pathname);
      if (accountAsset && request.method === 'GET') return await accountImage(env, accountAsset[1], accountAsset[2]);
      const account = /^\/api\/admin\/accounts\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
      if (account && request.method === 'PATCH') return json(await setAccountEnabled(env, session, account[1], await bodyJSON(request)));
      if (account && request.method === 'DELETE') throw new ApiError(405, 'account_deletion_forbidden', '账户不能删除，只能启用或停用。');
      if (/^\/api\/admin\/accounts\/[^/]+\/invite$/.test(url.pathname)) throw new ApiError(405, 'invite_binding_immutable', '邀请码绑定后不能修改。');
      if (url.pathname === '/api/admin/budget' && request.method === 'PUT') return json(await saveBudget(env, await bodyJSON(request)));
      if (url.pathname === '/api/admin/billing-probe' && request.method === 'POST') return json(await probeBilling(env));
      if (url.pathname === '/api/admin/provider' && request.method === 'GET') return json(await providerInfo(env));
      if (url.pathname === '/api/admin/provider' && request.method === 'PUT') {
        return json(await saveProvider(env, await bodyJSON(request), async key => {
          let models;
          try { models = await availableModels({ ...env, OPENAI_API_KEY: key }, true); }
          catch (error) { if (error.code === 'invalid_api_key') throw new ApiError(400, 'invalid_api_key', '密钥验证失败，请检查复制是否完整。'); throw error; }
          if (!models.length) throw new ApiError(400, 'no_image_models', '这个密钥没有返回可用的 GPT Image 模型。');
          return models.length;
        }));
      }
      if (url.pathname === '/api/admin/invites' && request.method === 'GET') return json(await inviteOverview(env));
      if (url.pathname === '/api/admin/invites' && request.method === 'POST') { const changed = await changeInvites(env, await bodyJSON(request)); return json({ ...await inviteOverview(env), createdIds: changed.createdIds }); }
      const invitation = /^\/api\/admin\/invites\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
      if (invitation && ['PATCH', 'DELETE'].includes(request.method)) { await changeInvites(env, await bodyJSON(request), invitation[1], request.method === 'DELETE'); return json(await inviteOverview(env)); }
      throw new ApiError(404, 'not_found', '没有找到这个管理接口。');
    }
    configured(env);
    const owner = session.id;
    const agent = /^\/api\/agent(?:\/(state|[a-zA-Z0-9_-]{12,80}))?$/.exec(url.pathname);
    if (agent && ['GET', 'POST'].includes(request.method)) {
      const getModels = async () => {
        const key = await activeApiKey(env);
        if (!key) throw new ApiError(503, 'not_configured', '请先由超级管理员配置 API 密钥。');
        return availableModels({ ...env, OPENAI_API_KEY: key });
      };
      const timing = {};
      const response = json(await agentRequest(env, session, agent[1], request.method === 'POST' ? await bodyJSON(request) : null, getModels, timing));
      if (timing.project_save !== undefined) {
        response.headers.set('Server-Timing', Object.entries(timing).map(([name, ms]) => `${name};dur=${ms}`).join(', '));
      }
      return response;
    }
    const reference = /^\/api\/agent\/refs\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
    if (reference && request.method === 'GET') {
      const file = await env.BUCKET.get(`agent-images/${owner}/${reference[1]}`);
      if (!file) throw new ApiError(404, 'not_found', '参考图不存在或无权访问。');
      return new Response(file.body, { headers: { 'Content-Type': file.httpMetadata.contentType, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    if (url.pathname === '/api/prompt-optimizer' && request.method === 'POST') return json(await optimizePrompt(env, owner, await bodyJSON(request), request.signal));
    if (url.pathname === '/api/prompt-factory' && request.method === 'GET') return json(await factoryOverview(env, owner));
    if (url.pathname === '/api/prompt-factory' && request.method === 'POST') {
      const timing = {};
      const result = await submitAnalysis(env, owner, await bodyJSON(request), timing);
      if (result.upload) return json(result);
      const response = json({ task: result.task }, result.reused ? 200 : 202);
      if (!result.reused) response.headers.set('Server-Timing', Object.entries(timing).map(([name, ms]) => `${name};dur=${ms}`).join(', '));
      return response;
    }
    const factoryAsset = /^\/api\/prompt-factory\/assets\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
    if (factoryAsset && request.method === 'GET') return await analysisAsset(env, owner, factoryAsset[1]);
    const factoryCancel = /^\/api\/prompt-factory\/([a-zA-Z0-9_-]{12,80})\/cancel$/.exec(url.pathname);
    if (factoryCancel && request.method === 'POST') return json(await cancelAnalysis(env, owner, factoryCancel[1]));
    const factoryResult = /^\/api\/prompt-factory\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
    if (factoryResult && request.method === 'GET') return json(await getAnalysis(env, owner, factoryResult[1]));
    if (url.pathname === '/api/config' || url.pathname === '/api/images' || (url.pathname === '/api/tasks' && request.method === 'POST')) {
      const key = await activeApiKey(env);
      if (!key) throw new ApiError(503, 'not_configured', '图片服务尚未配置，请联系管理员。');
      env = { ...env, OPENAI_API_KEY: key };
    }
    if (url.pathname === '/api/config' && request.method === 'GET') {
      const models = await availableModels(env, url.searchParams.get('refresh') === '1');
      const defaultModel = models.find(m => m.id === DEFAULT_IMAGE_MODEL) || models.find(m => m.id === 'gpt-image-2.6-flare') || models[0];
      return json({ enabled: true, role: session.role, user: publicAccount(session.user), models, defaultModel: defaultModel?.id, qualityNames: QUALITY_NAMES });
    }
    if (url.pathname === '/api/tasks' && request.method === 'GET') return json(await analysisTasks(env, owner));
    if (url.pathname === '/api/tasks' && request.method === 'POST') return await generate(request, env, owner, true);
    if (url.pathname === '/api/images' && request.method === 'POST') return await generate(request, env, owner);
    if (url.pathname === '/api/works' && request.method === 'GET') {
      const limit = worksLimit(url.searchParams.get('limit')), cursor = decodeWorksCursor(url.searchParams.get('cursor'), session.spaces);
      const [rows, shared] = await Promise.all([env.BUCKET.works.list(session.spaces, { cursor, limit }), sharedIds(env, session)]);
      const page = rows.slice(0, limit).sort((a, b) => compareWorks(a.data, b.data) || a.space.localeCompare(b.space));
      const works = (await Promise.all(page.map(async ({ data: record, space, etag }) => {
        await enrichBytes(env, record, space, `works/${space}/${record.id}.json`, etag);
        return { ...record, shared: shared.has(record.id) };
      }))).sort(compareWorks);
      return json({ works, cursor: rows.length > limit && page.length ? encodeWorksCursor(page.at(-1)) : null });
    }
    const asset = /^\/api\/assets\/([a-zA-Z0-9_-]{12,80})$/.exec(url.pathname);
    if (asset && request.method === 'GET') {
      const work = await ownWork(env, session, asset[1]);
      const file = work && await env.BUCKET.get(`images/${work.space}/${asset[1]}`);
      if (!file) throw new ApiError(404, 'not_found', '图片不存在或你没有访问权限。');
      return new Response(file.body, { headers: { 'Content-Type': file.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    const workMatch = /^\/api\/works\/([a-zA-Z0-9_-]{12,80})(\/share)?$/.exec(url.pathname);
    if (workMatch && ['PATCH', 'DELETE', 'POST'].includes(request.method)) {
      const release = await lease(env.BUCKET, `locks/work-${workMatch[1]}.json`, crypto.randomUUID());
      try {
        const work = await ownWork(env, session, workMatch[1]);
        if (!work) throw new ApiError(404, 'not_found', '作品不存在或你没有访问权限。');
        const { record, key, space, etag } = work;
        if (workMatch[2] && request.method === 'POST') {
          await enrichBytes(env, record, space, key, etag);
          return json({ post: await shareWork(env, session, record, space) });
        }
        if (workMatch[2]) throw new ApiError(405, 'method_not_allowed', '不支持此操作。');
        if (request.method === 'DELETE') {
          await retainWorkHistory(env, space, record);
          await unshareWork(env, session, record.id);
          await env.BUCKET.delete([key, `images/${space}/${record.id}`]);
          return json({ ok: true });
        }
        const data = await bodyJSON(request);
        if (typeof data.favorite !== 'boolean') throw new ApiError(400, 'invalid_favorite', '收藏状态不正确。');
        record.favorite = data.favorite;
        await putJSON(env.BUCKET, key, record);
        return json({ work: record });
      } finally { await release(); }
    }
    throw new ApiError(404, 'not_found', '没有找到这个接口。');
    })();
    response.headers.set('X-Request-Id', requestId);
    return response;
  } catch (error) {
    // 不返回上游原始报错、请求头或堆栈，避免泄漏密钥。
    const response = json({ error: { code: error instanceof ApiError ? error.code : 'internal_error', message: error instanceof ApiError ? error.message : '服务暂时不可用，请稍后再试。', requestId } }, error instanceof ApiError ? error.status : 500);
    response.headers.set('X-Request-Id', requestId);
    return response;
  }
}
