import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { ApiError } from './errors.mjs';

const derive = promisify(scrypt);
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
async function limit(env, scope, count, windowMs) {
  if (!env.BUCKET || !env.SESSION_SECRET) throw new ApiError(503, 'accounts_unavailable', '账号服务尚未配置。');
  await env.BUCKET.accounts.limit(await hash(scope + env.SESSION_SECRET), count, windowMs, Date.now());
}
async function newSession(env, user) {
  const token = randomBytes(32).toString('hex');
  await env.BUCKET.accounts.createSession(await hash(token), user, Date.now() + 30 * 86400000);
  return response({ authenticated: true, role: user.role, user: publicAccount(user) }, token);
}
export async function readAccountSession(request, env) {
  const token = request.headers.get('cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token) || !env.BUCKET) return null;
  const key = 'auth/sessions/' + await hash(token) + '.json';
  const user = await env.BUCKET.accounts.session(await hash(token), Date.now());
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
    const user = { id: crypto.randomUUID(), username: name, displayName: displayName(input.displayName, name), role: 'member', password: await passwordHash(pass), version: crypto.randomUUID(), spaces: [], createdAt: Date.now(), mustChangePassword: false };
    const created = await env.BUCKET.accounts.register(user, code, legacyId);
    return newSession(env, created);
  }
  const user = await env.BUCKET.accounts.byUsername(name);
  const stored = user?.password || { salt: '00000000000000000000000000000000', hash: '0'.repeat(128) };
  const valid = await passwordMatches(pass, stored);
  if (!user || !valid) throw new ApiError(401, 'invalid_credentials', '用户名或密码不正确。');
  if (user.disabled) throw new ApiError(403, 'account_disabled', '账户已停用，请联系管理员。');
  const current = await env.BUCKET.accounts.login(user.id, user.version, legacyId);
  return newSession(env, current);
}
export async function updateAccount(env, session, input) {
  await limit(env, 'password-update:' + session.id, 20, 15 * 60000);
  if (typeof input.currentPassword !== 'string' || input.currentPassword.length > 128 || !(await passwordMatches(input.currentPassword, session.user.password))) throw new ApiError(400, 'invalid_password', '当前密码不正确。');
  const name = username(input.username || session.user.username);
  const newPassword = input.newPassword ? await passwordHash(password(input.newPassword)) : null;
  if (session.user.role !== 'admin' && name === 'admin') throw new ApiError(409, 'username_taken', '这个用户名已被使用。');
  const updated = { ...session.user, username: name, displayName: displayName(input.displayName, session.user.displayName), version: crypto.randomUUID() };
  if (newPassword) { updated.password = newPassword; updated.mustChangePassword = false; }
  const user = await env.BUCKET.accounts.update(session.id, session.user.version, updated);
  await env.BUCKET.delete(session.sessionKey);
  return newSession(env, user);
}

export async function setAccountEnabled(env, session, id, input) {
  if (typeof input.enabled !== 'boolean' || !Object.hasOwn(input, 'expectedStatusRevision')) throw new ApiError(400, 'invalid_state', '账户状态不正确，请刷新后重试。');
  if (Object.keys(input).some(key => !['enabled', 'expectedStatusRevision'].includes(key))) throw new ApiError(400, 'invalid_account_update', '只能启用或停用账户，不能修改账户资料与邀请码。');
  const user = await env.BUCKET.accounts.setEnabled(session, id, input);
  return { account: { ...publicAccount(user), disabled: Boolean(user.disabled), statusRevision: user.statusRevision || null } };
}
