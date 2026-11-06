import { ApiError } from './errors.mjs';

const KEY = 'settings/square.json';
async function read(env) {
  const file = await env.BUCKET.get(KEY);
  return file ? { data: await file.json(), etag: file.etag } : { data: { posts: [] }, etag: null };
}
async function change(env, apply) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, etag } = await read(env);
    const result = apply(data.posts);
    const saved = await env.BUCKET.put(KEY, JSON.stringify(data), { onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
    if (saved) return result;
  }
  throw new ApiError(409, 'share_conflict', '广场正在更新，请稍后重试。');
}
function view(post, session) {
  const { owner, space, ...publicData } = post;
  return { ...publicData, image: `/api/square/assets/${post.id}`, canUnshare: owner === session.id || session.role === 'admin' };
}
export async function listPosts(env, session, cursor) {
  const { data } = await read(env);
  const all = data.posts.sort((a, b) => b.sharedAt - a.sharedAt || b.id.localeCompare(a.id));
  const offset = cursor ? all.findIndex(row => row.id === cursor) + 1 : 0;
  const posts = all.slice(offset, offset + 24);
  return { posts: posts.map(row => view(row, session)), cursor: offset + posts.length < all.length ? posts.at(-1)?.id : null };
}
export async function sharedIds(env, session) {
  return new Set((await read(env)).data.posts.filter(row => row.owner === session.id).map(row => row.id));
}
export async function shareWork(env, session, record, space) {
  return change(env, posts => {
    const old = posts.find(row => row.id === record.id);
    if (old) return view(old, session);
    const post = { id: record.id, owner: session.id, space, author: session.user.displayName, sharedAt: Date.now(), title: record.title, prompt: record.prompt, style: record.style, model: record.model, size: record.size, ratio: record.ratio, quality: record.quality, qualityCode: record.qualityCode, complexity: record.complexity || null, mime: record.mime, outputFormat: record.outputFormat, frameCount: record.frameCount, frameDurationMs: record.frameDurationMs, durationMs: record.durationMs, referenceCount: record.referenceCount || 0, fileBytes: record.fileBytes ?? null };
    posts.push(post); return view(post, session);
  });
}
export async function unshareWork(env, session, id) {
  return change(env, posts => {
    const index = posts.findIndex(row => row.id === id);
    if (index < 0) return { ok: true };
    if (posts[index].owner !== session.id && session.role !== 'admin') throw new ApiError(403, 'not_owner', '只能撤回自己分享的图片。');
    posts.splice(index, 1); return { ok: true };
  });
}
export async function squareAsset(env, id) {
  const post = (await read(env)).data.posts.find(row => row.id === id);
  if (!post) throw new ApiError(404, 'not_found', '这张图片尚未分享或已撤回。');
  const file = await env.BUCKET.get(`images/${post.space}/${id}`);
  if (!file) throw new ApiError(404, 'not_found', '图片已被删除。');
  return new Response(file.body, { headers: { 'Content-Type': file.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
