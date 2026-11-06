import { ApiError } from './errors.mjs';

function view(post, session) {
  const { owner, space, ...publicData } = post;
  return { ...publicData, image: `/api/square/assets/${post.id}`, canUnshare: owner === session.id || session.role === 'admin' };
}
export async function listPosts(env, session, cursor) {
  const all = await env.BUCKET.posts.list(cursor), posts = all.slice(0, 24);
  return { posts: posts.map(row => view(row, session)), cursor: all.length > 24 ? posts.at(-1).id : null };
}
export async function sharedIds(env, session) { return new Set(await env.BUCKET.posts.ids(session.id)); }
export async function shareWork(env, session, record, space) {
  const old = await env.BUCKET.posts.get(record.id);
  if (old) return view(old, session);
    const post = { id: record.id, owner: session.id, space, author: session.user.displayName, sharedAt: Date.now(), title: record.title, prompt: record.prompt, style: record.style, model: record.model, size: record.size, ratio: record.ratio, quality: record.quality, qualityCode: record.qualityCode, complexity: record.complexity || null, mime: record.mime, outputFormat: record.outputFormat, frameCount: record.frameCount, frameDurationMs: record.frameDurationMs, durationMs: record.durationMs, referenceCount: record.referenceCount || 0, fileBytes: record.fileBytes ?? null };
  return view(await env.BUCKET.posts.share(post), session);
}
export async function unshareWork(env, session, id) {
  await env.BUCKET.posts.remove(id, session.id, session.role === 'admin');
  return { ok: true };
}
export async function squareAsset(env, id) {
  const post = await env.BUCKET.posts.get(id);
  if (!post) throw new ApiError(404, 'not_found', '这张图片尚未分享或已撤回。');
  const file = await env.BUCKET.get(`images/${post.space}/${id}`);
  if (!file) throw new ApiError(404, 'not_found', '图片已被删除。');
  return new Response(file.body, { headers: { 'Content-Type': file.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
