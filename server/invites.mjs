import { ApiError } from './errors.mjs';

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
export async function adminEntry(env) {
  if (!env.ADMIN_INVITE_CODE) return null;
  return { hash: await hash(env.ADMIN_INVITE_CODE), version: hex(await hash('admin:' + env.ADMIN_INVITE_CODE)).slice(0, 16), role: 'admin' };
}

export async function loadInvites(env) {
  if (!env.BUCKET) throw new ApiError(503, 'storage_unavailable', '邀请码存储暂时不可用。');
  return env.BUCKET.invites.snapshot();
}

export async function memberEntries(env) {
  const invites = (await loadInvites(env)).data.invites.filter(invite => invite.enabled);
  return Promise.all(invites.map(async invite => { const value = await hash(invite.code); return { id: invite.id, code: invite.code, hash: value, version: hex(value).slice(0, 16), role: 'member' }; }));
}

export async function inviteOverview(env) { return (await loadInvites(env)).data; }

export async function changeInvites(env, input, id, remove = false) {
  const label = input.label === undefined ? undefined : typeof input.label === 'string' ? input.label.trim() : null;
  if (label === null || (label?.length || 0) > 80) throw new ApiError(400, 'invalid_label', '备注不能超过 80 个字符。');
  const patch = {}, additions = [];
  if (label !== undefined) patch.label = label;
  if (id) {
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') throw new ApiError(400, 'invalid_state', '邀请码状态不正确。');
      patch.enabled = input.enabled;
    }
    if (input.code !== undefined) patch.code = validateCode(input.code, env);
  } else {
    let codes;
    if (input.count !== undefined) {
      if (input.codes !== undefined || !Number.isInteger(input.count) || input.count < 1 || input.count > 50) throw new ApiError(400, 'invalid_count', '每次可生成 1 到 50 个邀请码。');
      codes = Array.from({ length: input.count }, () => 'YJ-' + hex(crypto.getRandomValues(new Uint8Array(10))).toUpperCase());
    } else codes = splitCodes(input.codes).map(code => validateCode(code, env));
    if (!codes.length || codes.length > 50) throw new ApiError(400, 'invalid_count', '每次可添加 1 到 50 个邀请码。');
    for (const code of codes) additions.push({ id: crypto.randomUUID(), code });
  }
  return env.BUCKET.invites.change(input, id, remove, patch, additions);
}
