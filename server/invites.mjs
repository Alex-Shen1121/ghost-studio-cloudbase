import { ApiError } from './errors.mjs';

const REGISTRY_KEY = 'settings/invites.json';
const hex = bytes => [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
const hash = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

function splitCodes(value) {
  if (typeof value !== 'string') throw new ApiError(400, 'invalid_invite', '请输入邀请码。');
  return [...new Set(value.split(/[,，\r\n]+/).map(code => code.trim()).filter(Boolean))];
}
function validateCode(code, env) {
  if (typeof code !== 'string' || !code.trim() || code.length > 128 || /[,，\r\n]/.test(code)) throw new ApiError(400, 'invalid_invite', '邀请码需为 1 到 128 个字符，不能包含逗号或换行。');
  if (code.trim() === env.ADMIN_INVITE_CODE) throw new ApiError(400, 'reserved_invite', '这个邀请码已被系统保留。');
  return code.trim();
}
function initialCodes(env) {
  const codes = splitCodes(env.INVITE_CODE || '');
  if (codes.some(code => code.length > 128)) throw new ApiError(503, 'invalid_access_config', '邀请码配置格式不正确，请联系管理员。');
  return codes.filter(code => code !== env.ADMIN_INVITE_CODE);
}

export async function adminEntry(env) {
  if (!env.ADMIN_INVITE_CODE) return null;
  return { hash: await hash(env.ADMIN_INVITE_CODE), version: hex(await hash('admin:' + env.ADMIN_INVITE_CODE)).slice(0, 16), role: 'admin' };
}

export async function loadInvites(env) {
  if (!env.BUCKET) throw new ApiError(503, 'storage_unavailable', '邀请码存储暂时不可用。');
  let stored = await env.BUCKET.get(REGISTRY_KEY);
  if (!stored) {
    const now = Date.now();
    const data = { schema: 1, revision: crypto.randomUUID(), updatedAt: now, invites: initialCodes(env).map(code => ({ id: crypto.randomUUID(), code, label: '原有邀请码', enabled: true, createdAt: now })) };
    const saved = await env.BUCKET.put(REGISTRY_KEY, JSON.stringify(data), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
    if (saved) return { data, etag: saved.etag };
    stored = await env.BUCKET.get(REGISTRY_KEY);
  }
  if (!stored) throw new ApiError(503, 'storage_unavailable', '邀请码存储暂时不可用。');
  const data = await stored.json();
  if (data.schema !== 1 || !Array.isArray(data.invites)) throw new ApiError(503, 'invalid_access_config', '邀请码数据无法读取，请联系管理员。');
  return { data, etag: stored.etag };
}

export async function memberEntries(env) {
  const invites = (await loadInvites(env)).data.invites.filter(invite => invite.enabled);
  return Promise.all(invites.map(async invite => { const value = await hash(invite.code); return { id: invite.id, code: invite.code, hash: value, version: hex(value).slice(0, 16), role: 'member' }; }));
}

// 注册与邀请码编辑共用短期互斥锁，避免注册校验后邀请码同时被修改或停用。
export async function withInviteMutation(env, operation) {
  const key = 'locks/invite-registration.json';
  if (!env.BUCKET) throw new ApiError(503, 'storage_unavailable', '邀请码存储暂时不可用。');
  for (let attempt = 0; attempt < 16; attempt++) {
    const previous = await env.BUCKET.get(key);
    const lock = previous ? await previous.json() : null;
    if (!lock || lock.expires <= Date.now()) {
      const saved = await env.BUCKET.put(key, JSON.stringify({ expires: Date.now() + 120000 }), { onlyIf: previous ? { etagMatches: previous.etag } : { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
      if (saved) {
        try { return await operation(); }
        finally { await env.BUCKET.put(key, JSON.stringify({ expires: 0 }), { onlyIf: { etagMatches: saved.etag }, httpMetadata: { contentType: 'application/json' } }).catch(() => {}); }
      }
    }
    await new Promise(resolve => setTimeout(resolve, 75 + attempt * 15));
  }
  throw new ApiError(409, 'invite_busy', '邀请码正在处理，请稍后重试。');
}

export function boundAccounts(users, invite) {
  return users.filter(user => user.registrationInvite?.id === invite.id || user.registrationInvite?.code === invite.code);
}

export async function inviteOverview(env) {
  const [{ data }, file] = await Promise.all([loadInvites(env), env.BUCKET.get('auth/accounts.json')]);
  const users = file ? (await file.json()).users : [];
  return { ...data, invites: data.invites.map(invite => ({ ...invite, boundAccounts: boundAccounts(users, invite).map(user => ({ id: user.id, username: user.username, displayName: user.displayName })) })) };
}

export function changeInvites(env, input, id, remove = false) {
  return withInviteMutation(env, () => updateInvites(env, input, id, remove));
}

async function updateInvites(env, input, id, remove) {
  const { data, etag } = await loadInvites(env);
  if (input.revision !== data.revision) throw new ApiError(409, 'invite_conflict', '邀请码已在另一处更新，请刷新后重试。');
  const accountFile = await env.BUCKET.get('auth/accounts.json');
  const users = accountFile ? (await accountFile.json()).users : [];
  const usedCodes = new Set(users.map(user => user.registrationInvite?.code).filter(Boolean));
  const label = input.label === undefined ? undefined : typeof input.label === 'string' ? input.label.trim() : null;
  if (label === null || (label?.length || 0) > 80) throw new ApiError(400, 'invalid_label', '备注不能超过 80 个字符。');
  const createdIds = [];
  if (id) {
    const record = data.invites.find(invite => invite.id === id);
    if (!record) throw new ApiError(404, 'not_found', '邀请码不存在。');
    if (remove) data.invites = data.invites.filter(invite => invite.id !== id);
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') throw new ApiError(400, 'invalid_state', '邀请码状态不正确。');
      record.enabled = input.enabled;
    }
    if (input.code !== undefined) {
      const code = validateCode(input.code, env);
      if (code !== record.code && boundAccounts(users, record).length) throw new ApiError(409, 'invite_bound', '邀请码已绑定账户，不能修改。');
      if (code !== record.code && usedCodes.has(code)) throw new ApiError(409, 'invite_used', '这个邀请码已被使用，请换一个邀请码。');
      if (data.invites.some(invite => invite.id !== id && invite.code === code)) throw new ApiError(409, 'duplicate_invite', '这个邀请码已经存在。');
      record.code = code;
    }
    if (label !== undefined) record.label = label;
  } else {
    let codes;
    if (input.count !== undefined) {
      if (input.codes !== undefined || !Number.isInteger(input.count) || input.count < 1 || input.count > 50) throw new ApiError(400, 'invalid_count', '每次可以生成 1 到 50 个邀请码。');
      const existing = new Set([...data.invites.map(invite => invite.code), ...usedCodes]);
      codes = [];
      while (codes.length < input.count) {
        const code = 'YJ-' + hex(crypto.getRandomValues(new Uint8Array(10))).toUpperCase();
        if (!existing.has(code) && code !== env.ADMIN_INVITE_CODE) { existing.add(code); codes.push(code); }
      }
    } else {
      codes = splitCodes(input.codes).map(code => validateCode(code, env));
      if (!codes.length || codes.length > 50) throw new ApiError(400, 'invalid_count', '每次可以添加 1 到 50 个邀请码。');
      if (codes.some(code => data.invites.some(invite => invite.code === code))) throw new ApiError(409, 'duplicate_invite', '其中的邀请码已经存在，请检查后重试。');
      if (codes.some(code => usedCodes.has(code))) throw new ApiError(409, 'invite_used', '其中的邀请码已经绑定账户，请换一个邀请码。');
    }
    for (const code of codes) {
      const record = { id: crypto.randomUUID(), code, label: label || '', enabled: true, createdAt: Date.now() };
      data.invites.push(record); createdIds.push(record.id);
    }
  }
  data.revision = crypto.randomUUID(); data.updatedAt = Date.now();
  const saved = await env.BUCKET.put(REGISTRY_KEY, JSON.stringify(data), { onlyIf: { etagMatches: etag }, httpMetadata: { contentType: 'application/json' } });
  if (!saved) throw new ApiError(409, 'invite_conflict', '邀请码已在另一处更新，请刷新后重试。');
  return { ...data, createdIds };
}
