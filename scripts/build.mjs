import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

for (const file of ['public/app.js', 'public/media-options.mjs', 'server/gif.mjs', 'public/work-selection.mjs', 'server/account-stats.mjs', 'public/community.js', 'public/pricing.mjs', 'server/accounts.mjs', 'server/square.mjs', 'server/budget.mjs', 'public/admin.js', 'public/account-admin.js', 'public/image-options.mjs', 'public/select-menu.mjs', 'server/invites.mjs', 'server/errors.mjs', 'server/provider.mjs', 'server/api.mjs', 'server/storage.mjs', 'api/index.js']) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
if (!html.includes('映间')) throw new Error('首页校验失败');
console.log('构建检查通过：静态页面与 Vercel 服务端入口均已就绪。');
