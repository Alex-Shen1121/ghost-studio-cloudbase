// GPT Image 生图与编辑接口均支持最多 32000 个字符，前后端共用同一限制。
export const MAX_PROMPT_LENGTH = 32000;
export const MAX_ANALYSIS_SECTION_LENGTH = 5000;
export const PROMPT_SECTIONS = [
  ['subject', '1—Subject｜主体与核心视觉元素'],
  ['style', '2—Style｜风格与色彩语言'],
  ['shot', '3—Shot｜镜头与构图'],
  ['setting', '4—Setting｜场景元素与文案'],
  ['lighting', '5—Scene lighting｜光照与影调'],
  ['constraints', '约束与冲突优先级'],
];

export function analysisPrompt(analysis) {
  if (!analysis) return '';
  // 旧记录已有详细章节，读取时即可整理为完整提示词，无需再次调用模型。
  if (PROMPT_SECTIONS.every(([key]) => typeof analysis[key] === 'string' && analysis[key].trim())) {
    return PROMPT_SECTIONS.map(([key, title]) => `**${title}**\n\n${analysis[key].trim()}`).join('\n\n');
  }
  return typeof analysis.prompt === 'string' ? analysis.prompt : '';
}
