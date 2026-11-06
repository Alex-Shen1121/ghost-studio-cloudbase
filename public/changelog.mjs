// 日期对应实际发布日，同一天的更新按最新在前排列。
export const releases = [
  { date: '2026-11-06', entries: [
    { title: '把更多空间留给画面', items: ['桌面工作台调整为提示词 20%、参数 20%、预览 60%，1000 像素宽度也可同时查看三栏。', '提示词栏固定，仅文本输入框可上下滚动；多张参考图改为横向浏览。', '移除提示词栏底部的私密创作说明。', '移除画面风格选项，生成时不再额外追加风格提示词。'] },
    { title: '创作工作台，全新三栏', items: ['提示词、参数设置、图片预览各有自己的位置，主要导航移到顶部。', '一次生成多张图片时，预览右侧显示本次全部图片，可滚动、点击切换；单张结果保持简洁。', '右上角新增常驻任务中心，一个账户最多同时执行 3 个生图任务，提交后可以继续创作，刷新后可找回任务进度。', '我的作品支持多选，可批量收藏、取消收藏、打包下载和删除。', '修复刷新页面时短暂显示登录页的问题，保留有效登录状态。', '新增完整更新日志，移除使用帮助入口。'] },
    { title: 'GIF 动图与多张参考图', items: ['GPT Image 2.6 支持生成 GIF，可设置帧数、每帧时长。', '参考图支持一次添加多张，最多 16 张，也可通过拖放、粘贴添加。', '不支持 GIF 的模型不再显示静态图片 / GIF 切换。'] },
    { title: '账号、分享与管理', items: ['支持用户名和密码登录，注册必须使用尚未绑定的邀请码；每个邀请码仅能绑定一个账户。', '邀请码停用或删除不影响已注册账户；管理员可启用、停用账户，并按模型查看各账户的生成数量。', '新增分享广场，可主动分享图片和提示词，也可撤回分享。', '超级管理员可在后台设置 API Key、配置或批量生成邀请码、校准共享预算余额。', '作品保留文件大小、生成模型与批次记录；生成数量支持手动输入。'] },
    { title: '画幅与正式访问', items: ['常用画面比例增加用途说明，少用比例收纳到更多选项。', '分辨率按 1080P、2K、4K 配合实际像素展示，支持的模型可自定义尺寸。', '选择器根据可用空间向上或向下展开，预览区域适配浏览器高度。', '上线 image.codingshen.top，接入 GitHub 与 Vercel 自动部署。'] },
  ] },
  { date: '2026-11-05', entries: [
    { title: '映间，从一个想法开始', items: ['建立私人图片创作空间，完成文字生图、图片编辑和作品库的界面设计。', '加入灵感模板、参考图上传、局部涂选、作品收藏与下载。'] },
  ] },
];

export function changelogHTML(esc) {
  return `<div class="release-page"><p class="release-intro">每一次调整，都记录在这里。</p>${releases.map((release, index) => `<section class="release-day" aria-labelledby="release-${index}"><div class="release-date"><h2 id="release-${index}"><time datetime="${release.date}">${release.date.replaceAll('-', '.')}</time></h2>${index === 0 ? '<span>最近更新</span>' : ''}</div><div class="release-entries">${release.entries.map(entry => `<article><h3>${esc(entry.title)}</h3><ul>${entry.items.map(item => `<li>${esc(item)}</li>`).join('')}</ul></article>`).join('')}</div></section>`).join('')}</div>`;
}
