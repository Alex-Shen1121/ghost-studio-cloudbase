import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ApiError } from './errors.mjs';
import { memberEntries, withInviteMutation, boundAccounts } from './invites.mjs';

const derive = promisify(scrypt);
const KEY = 'auth/accounts.json';
const COOKIE = 'yingjian_account';
const hash = text => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(v => Buffer.from(v).toString('hex'));
const cookie = value => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${value ? 30 * 86400 : 0}`;
const response = (value, token) => {
  const headers = { 'Cache-Control': 'no-store' };
  if (token !== undefined) headers['Set-Cookie'] = cookie(token);
  return Response.json(value, { headers });
};
function username(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_]{3,32}$/.test(value.trim())) throw new ApiError(400, 'invalid_username', '用户名需为 3–32 位字母、数字或下划线。');
  return value.trim().toLowerCase();
}
function password(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) throw new ApiError(400, 'invalid_password', '密码需为 10–128 个字符。');
  return value;
}
function displayName(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 32) throw new ApiError(400, 'invalid_name', '昵称需为 1–32 个字符。');
  return value.trim();
}
export function publicAccount(user) {
  return { id: user.id, username: user.username, displayName: user.displayName, role: user.role, mustChangePassword: Boolean(user.mustChangePassword), createdAt: user.createdAt };
}
async function passwordHash(value, salt = randomBytes(16).toString('hex')) {
  const result = await derive(value, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return { salt, hash: result.toString('hex') };
}
async function passwordMatches(value, stored) {
  const derived = await passwordHash(value, stored.salt);
  return timingSafeEqual(Buffer.from(derived.hash, 'hex'), Buffer.from(stored.hash, 'hex'));
}
export async function createInitialAdministrator(name, value) {
  return { id: crypto.randomUUID(), username: username(name), displayName: '超级管理员', role: 'admin', password: await passwordHash(password(value)), version: crypto.randomUUID(), spaces: [], createdAt: Date.now(), mustChangePassword: true };
}
async function registry(env) {
  if (!env.BUCKET || !env.SESSION_SECRET) throw new ApiError(503, 'accounts_unavailable', '账号服务尚未配置。');
  const file = await env.BUCKET.get(KEY);
  if (file) return { data: await file.json(), etag: file.etag };
  const users = [];
  if (env.ADMIN_INITIAL_PASSWORD) {
    users.push(await createInitialAdministrator(env.ADMIN_USERNAME || 'admin', env.ADMIN_INITIAL_PASSWORD));
  }
  const data = { schema: 1, revision: crypto.randomUUID(), users };
  const saved = await env.BUCKET.put(KEY, JSON.stringify(data), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
  if (saved) return { data, etag: saved.etag };
  const current = await env.BUCKET.get(KEY);
  if (!current) throw new ApiError(503, 'accounts_unavailable', '账号服务暂时不可用。');
  return { data: await current.json(), etag: current.etag };
}
async function changeRegistry(env, apply) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, etag } = await registry(env);
    const result = apply(data);
    data.revision = crypto.randomUUID();
    const saved = await env.BUCKET.put(KEY, JSON.stringify(data), { onlyIf: { etagMatches: etag }, httpMetadata: { contentType: 'application/json' } });
    if (saved) return result;
  }
  throw new ApiError(409, 'account_conflict', '账号正在更新，请重试。');
}
// 旧浏览器空间只允许被一个账号认领，不改变原图路径。
function claimSpace(data, user, legacyId) {
  if (!legacyId || legacyId === user.id || user.spaces.includes(legacyId)) return;
  if (data.users.some(row => row.id === legacyId || row.spaces.includes(legacyId))) return;
  if (user.spaces.length < 20) user.spaces.push(legacyId);
}
async function limit(env, scope, count, windowMs) {
  const key = 'auth/limits/' + await hash(scope + env.SESSION_SECRET) + '.json';
  for (let attempt = 0; attempt < 6; attempt++) {
    const file = await env.BUCKET.get(key);
    const old = file ? await file.json() : null;
    const data = old?.until > Date.now() ? old : { count: 0, until: Date.now() + windowMs };
    if (data.count >= count) throw new ApiError(429, 'too_many_attempts', '尝试次数较多，请稍后再试。');
    data.count++;
    const saved = await env.BUCKET.put(key, JSON.stringify(data), { onlyIf: file ? { etagMatches: file.etag } : { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
    if (saved) return;
  }
  throw new ApiError(429, 'too_many_attempts', '请求较多，请稍后再试。');
}
async function newSession(env, user) {
  const token = randomBytes(32).toString('hex');
  await env.BUCKET.put('auth/sessions/' + await hash(token) + '.json', JSON.stringify({ userId: user.id, version: user.version, expires: Date.now() + 30 * 86400000 }), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
  return response({ authenticated: true, role: user.role, user: publicAccount(user) }, token);
}
export async function readAccountSession(request, env) {
  const token = request.headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token) || !env.BUCKET) return null;
  const key = 'auth/sessions/' + await hash(token) + '.json';
  const file = await env.BUCKET.get(key);
  if (!file) return null;
  const session = await file.json();
  if (session.expires <= Date.now()) return null;
  const { data } = await registry(env);
  const user = data.users.find(row => row.id === session.userId && row.version === session.version && !row.disabled);
  return user ? { id: user.id, role: user.role, user, spaces: [user.id, ...user.spaces], sessionKey: key } : null;
}
export async function logoutAccount(request, env) {
  const session = await readAccountSession(request, env);
  if (session) await env.BUCKET.delete(session.sessionKey);
  return response({ authenticated: false }, '');
}
export async function authenticate(request, env, input, mode, legacyId) {
  const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  await limit(env, 'auth-ip:' + ip, 100, 15 * 60000);
  const name = username(input.username), pass = password(input.password);
  await limit(env, 'auth-user:' + name, 30, 15 * 60000);
  if (mode === 'register') {
    if (name === (env.ADMIN_USERNAME || 'admin').toLowerCase() || name === 'admin') throw new ApiError(409, 'username_taken', '这个用户名已被使用。');
    const code = typeof input.inviteCode === 'string' ? input.inviteCode.trim() : '';
    if (!code || code.length > 128) throw new ApiError(400, 'invite_required', '注册需要填写有效邀请码。');
    const supplied = Buffer.from(await hash(code), 'hex');
    const user = { id: crypto.randomUUID(), username: name, displayName: displayName(input.displayName, name), role: 'member', password: await passwordHash(pass), version: crypto.randomUUID(), spaces: [], createdAt: Date.now(), mustChangePassword: false };
    await withInviteMutation(env, async () => {
      const { data } = await registry(env);
      if (data.users.some(row => row.registrationInvite?.code === code)) throw new ApiError(409, 'invite_used', '这个邀请码已被使用，请换一个邀请码。');
      const entries = await memberEntries(env);
      const invitation = entries.find(entry => timingSafeEqual(supplied, Buffer.from(entry.hash)));
      if (!invitation) throw new ApiError(403, 'invalid_code', '邀请码无效或已停用。');
      user.registrationInvite = { id: invitation.id, code: invitation.code, source: 'registration' };
      await changeRegistry(env, data => {
        if (data.users.some(row => row.username === name)) throw new ApiError(409, 'username_taken', '这个用户名已被使用。');
        if (boundAccounts(data.users, invitation).length) throw new ApiError(409, 'invite_used', '这个邀请码已被使用，请换一个邀请码。');
        claimSpace(data, user, legacyId); data.users.push(user);
      });
    });
    return newSession(env, user);
  }
  const { data } = await registry(env);
  const user = data.users.find(row => row.username === name);
  const stored = user?.password || { salt: '00000000000000000000000000000000', hash: '0'.repeat(128) };
  const valid = await passwordMatches(pass, stored);
  if (!user || !valid) throw new ApiError(401, 'invalid_credentials', '用户名或密码不正确。');
  if (user.disabled) throw new ApiError(403, 'account_disabled', '账户已停用，请联系管理员。');
  const current = await changeRegistry(env, data => {
    const row = data.users.find(row => row.id === user.id && row.version === user.version && !row.disabled);
    if (!row) throw new ApiError(401, 'invalid_credentials', '账号已更新，请重新登录。');
    claimSpace(data, row, legacyId); return row;
  });
  return newSession(env, current);
}
export async function updateAccount(env, session, input) {
  await limit(env, 'password-update:' + session.id, 20, 15 * 60000);
  if (typeof input.currentPassword !== 'string' || input.currentPassword.length > 128 || !(await passwordMatches(input.currentPassword, session.user.password))) throw new ApiError(400, 'invalid_password', '当前密码不正确。');
  const name = username(input.username || session.user.username);
  const newPassword = input.newPassword ? await passwordHash(password(input.newPassword)) : null;
  const user = await changeRegistry(env, data => {
    const user = data.users.find(row => row.id === session.id && row.version === session.user.version);
    if (!user) throw new ApiError(409, 'account_conflict', '账号已更新，请重新登录。');
    if (data.users.some(row => row.id !== user.id && row.username === name) || (user.role !== 'admin' && name === 'admin')) throw new ApiError(409, 'username_taken', '这个用户名已被使用。');
    user.username = name; user.displayName = displayName(input.displayName, user.displayName);
    if (newPassword) { user.password = newPassword; user.mustChangePassword = false; }
    user.version = crypto.randomUUID(); return user;
  });
  await env.BUCKET.delete(session.sessionKey);
  return newSession(env, user);
}

export async function setAccountEnabled(env, session, id, input) {
  if (typeof input.enabled !== 'boolean' || !Object.hasOwn(input, 'expectedStatusRevision')) throw new ApiError(400, 'invalid_state', '账户状态不正确，请刷新后重试。');
  if (Object.keys(input).some(key => !['enabled', 'expectedStatusRevision'].includes(key))) throw new ApiError(400, 'invalid_account_update', '只能启用或停用账户，不能修改账户资料与邀请码。');
  return changeRegistry(env, data => {
    const actor = data.users.find(row => row.id === session.id && row.version === session.user.version && row.role === 'admin' && !row.disabled);
    if (!actor) throw new ApiError(403, 'admin_required', '当前管理员会话已失效，请重新登录。');
    const user = data.users.find(row => row.id === id);
    if (!user) throw new ApiError(404, 'not_found', '账户不存在。');
    if (user.id === actor.id) throw new ApiError(403, 'self_status_change', '不能停用或修改自己的账户状态。');
    if ((user.statusRevision || null) !== input.expectedStatusRevision) throw new ApiError(409, 'account_state_conflict', '账户状态已更新，请刷新后重试。');
    if (!input.enabled && user.role === 'admin' && !data.users.some(row => row.id !== id && row.role === 'admin' && !row.disabled)) throw new ApiError(409, 'last_admin', '至少需要保留一个启用的超级管理员。');
    if (Boolean(user.disabled) !== !input.enabled) {
      user.disabled = !input.enabled;
      user.statusRevision = crypto.randomUUID();
      user.version = crypto.randomUUID();
    }
    return { account: { ...publicAccount(user), disabled: Boolean(user.disabled), statusRevision: user.statusRevision || null } };
  });
}
