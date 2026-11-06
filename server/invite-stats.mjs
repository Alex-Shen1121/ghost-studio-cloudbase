import { loadInvites } from './invites.mjs';

async function records(env, prefix) {
  const rows = []; let cursor;
  do {
    const page = await env.BUCKET.list({ prefix, limit: 200, ...(cursor ? { cursor } : {}) });
    const data = await Promise.all(page.objects.map(async object => {
      const file = await env.BUCKET.get(object.key);
      return file ? { key: object.key, value: await file.json() } : null;
    }));
    rows.push(...data.filter(Boolean));
    cursor = page.truncated ? page.cursor : null;
  } while (cursor);
  return rows;
}

export async function inviteStatistics(env) {
  const [{ data }, accountFile] = await Promise.all([loadInvites(env), env.BUCKET.get('auth/accounts.json')]);
  const accounts = accountFile ? (await accountFile.json()).users.filter(user => user.role === 'member') : [];
  const users = await Promise.all(accounts.map(async user => {
    let imageCount = 0;
    for (const space of new Set([user.id, ...(user.spaces || [])])) {
      const [usage, jobs] = await Promise.all([records(env, `usage/${space}/`), records(env, `jobs/${space}/`)]);
      const counted = new Set();
      for (const row of usage) {
        if (!Number.isInteger(row.value.count) || row.value.count < 0) continue;
        imageCount += row.value.count; counted.add(row.key.split('/').at(-1));
      }
      // 旧版本尚无用量账本，使用已完成任务的结果；同一请求只统计一次。
      for (const row of jobs) {
        if (!counted.has(row.key.split('/').at(-1)) && row.value.state === 'done' && Array.isArray(row.value.result?.works)) imageCount += row.value.result.works.length;
      }
    }
    return { id: user.id, username: user.username, displayName: user.displayName, createdAt: user.createdAt, imageCount, invite: user.registrationInvite || null };
  }));
  const groups = data.invites.map(invite => ({ ...invite, users: [], imageCount: 0 }));
  const archived = [], unassigned = [];
  for (const user of users) {
    if (!user.invite?.id) { unassigned.push(user); continue; }
    let group = groups.find(row => row.id === user.invite.id) || archived.find(row => row.id === user.invite.id);
    if (!group) {
      group = { id: user.invite.id, code: user.invite.code, label: '邀请码已删除', deleted: true, enabled: false, users: [], imageCount: 0 };
      archived.push(group);
    }
    group.users.push(user); group.imageCount += user.imageCount;
  }
  return { ...data, invites: groups, archived, unassigned, totalUsers: users.length, totalImages: users.reduce((total, row) => total + row.imageCount, 0) };
}
