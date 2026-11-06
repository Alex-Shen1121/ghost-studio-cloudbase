export async function retainWorkHistory(env, space, work) {
  if (work.sample) return;
  await env.BUCKET.put(`history/${space}/${work.id}.json`, JSON.stringify({ id: work.id, model: work.model || null, batchId: work.batchId || null }), { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'application/json' } });
}

export async function accountStatistics(env) {
  const accounts = (await env.BUCKET.statistics.accounts()).map(row => {
    row.createdAt = Number(row.createdAt);
    row.modelCounts.sort((a, b) => (b.model || '').localeCompare(a.model || '', 'en', { numeric: true }));
    return { ...row, imageCount: row.modelCounts.reduce((sum, model) => sum + model.imageCount, 0) };
  });
  accounts.sort((a, b) => b.imageCount - a.imageCount || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  return { accounts, totalAccounts: accounts.length, activeAccounts: accounts.filter(user => !user.disabled).length, totalImages: accounts.reduce((sum, user) => sum + user.imageCount, 0) };
}
