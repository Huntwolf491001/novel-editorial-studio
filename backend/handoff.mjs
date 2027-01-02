/**
 * Seamless Cross-Engine Handoff Summary Engine.
 * When Antigravity runs out of quota (or when switching back/forth between
 * Antigravity, DeepSeek API, and Gemini Editor Webview), DeepSeek distills a
 * sharp《编审无缝交接工作总结》so the incoming engine continues without losing context.
 */

import { readBookConfig, readBookFile } from './core.mjs';
import { callDeepseekApi } from './deepseek.mjs';
import { diffParagraphs } from './diff.mjs';
import { buildSmartContextForChapter } from './memory.mjs';

const ENGINE_LABELS = {
  antigravity: '反重力 (Antigravity CLI)',
  deepseek: 'DeepSeek API 编审',
  gemini_web: 'Gemini 网页编审窗',
};

function clip(str, max = 380) {
  const s = String(str || '').trim();
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function summarizeRecentMessages(messages = [], limit = 14) {
  const valid = (messages || [])
    .filter((m) => m && typeof m.text === 'string' && m.text.trim())
    .slice(-limit);
  if (valid.length === 0) return '（近期无对话记录）';
  return valid
    .map((m) => {
      const role = m.role === 'user' ? '监制' : '编审';
      return `- [${role}] ${clip(m.text.replace(/\s+/g, ' '), 420)}`;
    })
    .join('\n');
}

function summarizeEditorContext(editorContext) {
  if (!editorContext || !editorContext.relPath) return '（当前未打开具体章节文件）';
  const lines = [
    `- 当前打开文件：\`${editorContext.relPath}\`（章节：${editorContext.chapterKey || '-'}，${editorContext.isFinal ? 'FINAL 定稿' : editorContext.isDoc ? '活文档' : '草稿'}）`,
  ];
  const base = String(editorContext.baselineContent || '').trim();
  const cur = String(editorContext.content || '').trim();
  if (base && cur && base !== cur) {
    const diff = diffParagraphs(base, cur);
    const changed = diff.hunks.filter((h) => h.type !== 'equal');
    lines.push(`- 监制手动修改：共 ${changed.length} 处变化（字数差 ${diff.summary.charDelta >= 0 ? '+' : ''}${diff.summary.charDelta}）`);
    changed.slice(0, 6).forEach((h, i) => {
      if (h.type === 'modified') {
        lines.push(`  ${i + 1}. 改：「${clip(h.oldText, 90)}」→「${clip(h.newText, 90)}」`);
      } else if (h.type === 'added') {
        lines.push(`  ${i + 1}. 增：「${clip(h.newText, 90)}」`);
      } else if (h.type === 'removed') {
        lines.push(`  ${i + 1}. 删：「${clip(h.oldText, 90)}」`);
      }
    });
  } else if (cur) {
    lines.push(`- 文本首尾预览：${clip(cur, 180)} … ${cur.length > 200 ? clip(cur.slice(-140), 140) : ''}`);
  }
  return lines.join('\n');
}

function readOutlineSafe(repoPath, book, chapterKey) {
  if (!repoPath || !book || !chapterKey || !/^[a-zA-Z0-9_-]{1,80}$/.test(chapterKey)) return '';
  try {
    return clip(readBookFile(repoPath, book, `outlines/${chapterKey}.md`).content, 1200);
  } catch {
    return '';
  }
}

function buildDeterministicBrief({
  bookTitle,
  chapterKey,
  fromLabel,
  toLabel,
  recentMessages,
  editorContext,
  smartCtx,
  outline,
  interruptedTask,
}) {
  const parts = [
    `## 编审无缝交接工作总结（${fromLabel} → ${toLabel}）`,
    `- 书目：《${bookTitle || '未命名'}》 · 当前章节：${chapterKey || '未指定'}`,
    interruptedTask
      ? `- 中断任务：\`${interruptedTask.kind}\`（原因：${clip(interruptedTask.error, 120)}）`
      : `- 交接原因：手动切换编审引擎`,
    '',
    `### 1. 编辑区状态`,
    summarizeEditorContext(editorContext),
  ];

  if (outline) {
    parts.push('', `### 2. 本章细纲`, outline);
  }
  if (smartCtx?.memoryBlock) {
    parts.push('', `### 3. 长篇连续性记忆`, clip(smartCtx.memoryBlock, 1100));
  } else if (smartCtx?.bibleBlock) {
    parts.push('', `### 3. 故事圣经摘要`, clip(smartCtx.bibleBlock, 900));
  }

  parts.push(
    '',
    `### 4. 近期对话锚点`,
    summarizeRecentMessages(recentMessages, 8),
    '',
    `### 5. 下一棒指令`,
    interruptedTask
      ? `请直接承接中断的「${interruptedTask.kind}」任务，保持既有文风与防吃书口径继续执行。`
      : `请接管后续审校、修改补丁与连续性维护工作，优先尊重监制最新编辑区改动。`
  );

  return parts.join('\n').trim();
}

export async function generateHandoffBrief({
  repoPath,
  book,
  chapterKey = '',
  fromEngine = 'antigravity',
  toEngine = 'gemini_web',
  recentMessages = [],
  webTranscript = null,
  editorContext = null,
  interruptedTask = null,
  deepseekConfig = null,
  callDeepseek = callDeepseekApi,
}) {
  const fromLabel = ENGINE_LABELS[fromEngine] || fromEngine;
  const toLabel = ENGINE_LABELS[toEngine] || toEngine;

  let bookTitle = book;
  try {
    const cfg = readBookConfig(repoPath, book);
    if (cfg?.title) bookTitle = cfg.title;
  } catch {
    // ignore
  }

  const effectiveMsgs =
    fromEngine === 'gemini_web' && Array.isArray(webTranscript) && webTranscript.length > 0
      ? webTranscript
      : Array.isArray(recentMessages)
      ? recentMessages
      : [];

  const outline = readOutlineSafe(repoPath, book, chapterKey);
  const queryText = `${outline}\n${editorContext?.content?.slice(0, 1500) || ''}\n${effectiveMsgs.slice(-3).map((m) => m.text).join(' ').slice(0, 800)}`;
  let smartCtx = null;
  try {
    smartCtx = buildSmartContextForChapter({
      repoPath,
      slug: book,
      chapterKey,
      queryText,
      chapterOutline: outline,
      maxBibleChars: 1600,
      maxVoiceChars: 1000,
      maxMemoryChars: 1600,
      maxRecentChapters: 6,
    });
  } catch {
    smartCtx = null;
  }

  const fallbackBrief = () =>
    buildDeterministicBrief({
      bookTitle,
      chapterKey,
      fromLabel,
      toLabel,
      recentMessages: effectiveMsgs,
      editorContext,
      smartCtx,
      outline,
      interruptedTask,
    });

  const apiKey = String(deepseekConfig?.apiKey || '').trim();
  if (!apiKey) {
    const brief = fallbackBrief();
    return {
      brief,
      usedDeepseek: false,
      fallbackReason: '未配置 DeepSeek API Key，已使用本地结构化摘要生成交接包。',
      charCount: brief.length,
      createdAt: new Date().toISOString(),
    };
  }

  const prompt = [
    `你是小说编审工作台的「交接秘书」。现在需要将《${bookTitle}》（当前章节：${chapterKey || '未指定'}）的编审上下文，从【${fromLabel}】无缝交接给【${toLabel}】。`,
    `请根据以下真实材料，提炼一份 **600–1100 字** 的精炼《编审无缝交接工作总结》，不要寒暄，不要编造未出现的剧情！`,
    '',
    `必须严格包含以下 5 个小节：`,
    `1. **当前进度锚点**（正在处理哪一章、处于起草/精修/终审哪一步、是否有中断任务）`,
    `2. **已达成共识与监制偏好**（文风要求、去 AI 味偏好、已否决的方向）`,
    `3. **硬状态与防吃书红线**（当前时间线、伤势、道具、信息边界、不可违背的伏笔）`,
    `4. **编辑区最新人工改动**（概括监制亲手改了什么及其意图；无改动则写“暂无”）`,
    `5. **待续下一棒任务**（明确下一位编审马上要做什么）`,
    '',
    interruptedTask ? `【刚刚中断的任务】\n类型：${interruptedTask.kind}\n原因：${interruptedTask.error}` : '',
    `【编辑区状态】\n${summarizeEditorContext(editorContext)}`,
    outline ? `【本章细纲】\n${outline}` : '',
    smartCtx?.memoryBlock ? `【结构化记忆】\n${clip(smartCtx.memoryBlock, 1600)}` : '',
    smartCtx?.bibleBlock ? `【故事圣经摘要】\n${clip(smartCtx.bibleBlock, 1200)}` : '',
    `【近期对话记录（${fromLabel}）】\n${summarizeRecentMessages(effectiveMsgs, 14)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const res = await callDeepseek({
      apiKey,
      baseUrl: deepseekConfig.baseUrl || 'https://api.deepseek.com',
      model: deepseekConfig.model || 'deepseek-chat',
      reasoningEffort: deepseekConfig.reasoningEffort ?? '',
      prompt,
      temperature: 0.2,
      maxTokens: 1600,
      timeoutMs: 60000,
    });
    const brief = String(res.text || '').trim();
    if (!brief) throw new Error('DeepSeek 返回空摘要');
    return {
      brief,
      usedDeepseek: true,
      model: res.model,
      charCount: brief.length,
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    const brief = fallbackBrief();
    return {
      brief,
      usedDeepseek: false,
      fallbackReason: `DeepSeek 总结失败（${err?.message || err}），已自动降级为本地结构化摘要。`,
      charCount: brief.length,
      createdAt: new Date().toISOString(),
    };
  }
}

export function buildEditorWebOnboardingPrompt({ brief, bookTitle = '', nextTaskPrompt = '' }) {
  const parts = [
    `你现在接管《${bookTitle || '当前小说'}》的【资深文学编审】岗位（与执笔窗口物理隔离，专门负责去 AI 味精修、客观终审、错题学习与连续性维护）。`,
    '',
    `以下是上一任编审的工作交接总结，请完整吸收并保持口径一致：`,
    '---',
    String(brief || '').trim(),
    '---',
    '',
    `【后续审稿统一输出协议（非常重要）】`,
    `- 审校初稿时，正文会被编号为 [P01]、[P02]……请**不要复述全文**，只针对确实需要修改的段落输出 XML 补丁：`,
    `  \`<PATCH p="7" cat="P2" reason="去掉塑料书面动词">改后段落内容</PATCH>\``,
    `- 删除段落加 \`op="delete"\`，在某段后插入加 \`op="insert_after"\`。`,
    `- 终审确认无客观问题时输出 \`<VERDICT>PASS</VERDICT>\`；有客观问题输出 \`<VERDICT>NEEDS_FIX</VERDICT>\` 并附少量 \`<PATCH>\`。`,
  ];

  if (nextTaskPrompt && nextTaskPrompt.trim()) {
    parts.push('', `【请立即执行本次交接后的第一项任务】`, nextTaskPrompt.trim());
  } else {
    parts.push('', `请用 1–2 句话确认你已收到交接并随时准备开始审校。`);
  }

  return parts.join('\n');
}
