import { readFile, mkdir, copyFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

await mkdir(new URL('../public/vendor/', import.meta.url), { recursive: true });
await copyFile(new URL('../node_modules/fflate/esm/browser.js', import.meta.url), new URL('../public/vendor/fflate.mjs', import.meta.url));
await copyFile(new URL('../node_modules/fflate/LICENSE', import.meta.url), new URL('../public/vendor/fflate.LICENSE', import.meta.url));
await copyFile(new URL('../node_modules/@vercel/analytics/dist/index.mjs', import.meta.url), new URL('../public/vendor/analytics.mjs', import.meta.url));
await copyFile(new URL('../node_modules/@vercel/analytics/LICENSE', import.meta.url), new URL('../public/vendor/analytics.LICENSE', import.meta.url));
execFileSync(process.execPath, ['--check', 'public/analytics.mjs'], { stdio: 'inherit' });
execFileSync(process.execPath, ['--check', 'public/image-dimensions.mjs'], { stdio: 'inherit' });

for (const file of ['api/agent-worker.js', 'server/agent.mjs', 'server/image-output.mjs', 'server/agent-model.mjs', 'server/agent-queue.mjs', 'scripts/migrate-agent-projects.mjs', 'public/agent-options.mjs', 'public/agent-studio.mjs', 'public/agent-parameters.mjs', 'public/agent-canvas.mjs', 'public/workspace-draft.mjs', 'public/image-feedback.mjs', 'server/schema.mjs', 'scripts/migrate-business-tables.mjs', 'scripts/optimizer-smoke.mjs', 'server/prompt-optimizer.mjs', 'public/prompt-optimizer.mjs', 'public/optimizer-options.mjs', 'public/optimizer-admin.mjs', 'server/database.mjs', 'public/prompt-format.mjs', 'public/account-history.js', 'server/account-history.mjs', 'public/prompt-factory.js', 'public/factory-admin.mjs', 'public/factory-options.mjs', 'server/prompt-factory.mjs', 'public/tasks.mjs', 'public/bulk-actions.mjs', 'public/changelog.mjs', 'server/tasks.mjs', 'public/app.js', 'public/media-options.mjs', 'server/gif.mjs', 'public/work-selection.mjs', 'server/account-stats.mjs', 'public/community.js', 'public/pricing.mjs', 'server/accounts.mjs', 'server/square.mjs', 'server/budget.mjs', 'public/admin.js', 'public/account-admin.js', 'public/image-options.mjs', 'public/select-menu.mjs', 'server/invites.mjs', 'server/errors.mjs', 'server/provider.mjs', 'server/api.mjs', 'server/storage.mjs', 'api/index.js', 'server/oss.mjs', 'scripts/verify-oss.mjs', 'scripts/initialize-database.mjs']) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
if (!html.includes('Ghost Studio')) throw new Error('首页校验失败');
console.log('构建检查通过：静态页面与 Vercel 服务端入口均已就绪。');

if (process.env.OSS_VERIFY_BUILD === '1') execFileSync(process.execPath, ['scripts/verify-oss.mjs'], { stdio: 'inherit' });
