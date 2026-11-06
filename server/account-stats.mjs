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

export async function retainWorkHistory(env, space, work) {
  if (work.sample) return;
  await env.BUCKET.put(`history/${space}/${work.id}.json`, JSON.stringify({ id: work.id, model: work.model || null, batchId: work.batchId || null }), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
}

async function accountCounts(env, user) {
  const counts = new Map();
  const add = (model, count) => {
    const key = typeof model === 'string' && model.trim() ? model : null;
    counts.set(key, (counts.get(key) || 0) + count);
  };
  for (const space of new Set([user.id, ...(user.spaces || [])])) {
    const [usage, jobs, works, history] = await Promise.all(['usage', 'jobs', 'works', 'history'].map(kind => records(env, `${kind}/${space}/`)));
    const jobMap = new Map(jobs.map(row => [row.key.split('/').at(-1), row.value]));
    const countedRequests = new Set(), countedWorks = new Set();
    for (const row of usage) {
      if (!Number.isInteger(row.value.count) || row.value.count < 0) continue;
      const request = row.key.split('/').at(-1);
      const job = jobMap.get(request);
      const knownModels = [...new Set((job?.result?.works || []).map(work => work.model).filter(Boolean))];
      add(row.value.model || job?.result?.model || (knownModels.length === 1 ? knownModels[0] : null), row.value.count);
      countedRequests.add(request);
    }
    // 完成任务保留结果元数据，删除作品后仍可统计；与用量账本按请求去重。
    for (const row of jobs) {
      if (row.value.state !== 'done' || !Array.isArray(row.value.result?.works)) continue;
      for (const work of row.value.result.works) countedWorks.add(work.id);
      const request = row.key.split('/').at(-1);
      if (countedRequests.has(request)) continue;
      for (const work of row.value.result.works) add(work.model || row.value.result.model, 1);
      countedRequests.add(request);
    }
    // 兼容早期只有作品元数据的账户空间，缺失的模型明确留空，不推测。
    const remainingWorks = new Map([...history, ...works].map(row => [row.value.id, row.value]));
    for (const work of remainingWorks.values()) {
      if (work.sample || countedWorks.has(work.id) || (work.batchId && countedRequests.has(work.batchId + '.json'))) continue;
      add(work.model, 1);
    }
  }
  const modelCounts = [...counts].filter(([, count]) => count > 0).map(([model, imageCount]) => ({ model, imageCount })).sort((a, b) => (b.model || '').localeCompare(a.model || '', 'en', { numeric: true }));
  return { modelCounts, imageCount: modelCounts.reduce((total, row) => total + row.imageCount, 0) };
}

export async function accountStatistics(env) {
  const file = await env.BUCKET.get('auth/accounts.json');
  const users = file ? (await file.json()).users : [];
  const accounts = await Promise.all(users.map(async user => ({
    id: user.id, username: user.username, displayName: user.displayName, role: user.role,
    disabled: Boolean(user.disabled), statusRevision: user.statusRevision || null, createdAt: user.createdAt,
    ...await accountCounts(env, user),
  })));
  accounts.sort((a, b) => b.imageCount - a.imageCount || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return { accounts, totalAccounts: accounts.length, activeAccounts: accounts.filter(user => !user.disabled).length, totalImages: accounts.reduce((sum, user) => sum + user.imageCount, 0) };
}
