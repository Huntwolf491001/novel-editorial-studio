/**
 * Automated Antigravity ⇄ Gemini Relay & Objective Review Engine (v3.0).
 * - Dialog storage persisted cleanly in per-book `dialogs/<slug>.json`.
 * - Supports editorial capsules (Templates A / A2 / B / C / E split-half / F mode2).
 * - Supports web mode direct fill, hard-guardrail checklists, story_bible patch suggestion,
 *   and expression_log rule distillation.
 */

import fs from 'node:fs';
import { isQuotaExhaustedError, runAgyPrompt } from './agy.mjs';
import {
  computeNextChapterKey,
  detectNewChapterIntent,
  extractChapterNumberFromText,
  getNextDraftVersionPath,
  resolveDraftTargetChapterKey,
} from './chapters.mjs';
import { readVolumeConfig, saveVolumeConfig } from './volumes.mjs';
import { callDeepseekApi } from './deepseek.mjs';
import { runChoreLlm, shouldUseDeepseekForChore } from './chore-router.mjs';
import {
  appendStyleLearning,
  computeNextFinalSeq,
  finalizeChapter,
  getPromptContext,
  listBookFiles,
  logFix,
  normalizeNovelText,
  parseExpressionLog,
  readBookConfig,
  readBookFile,
  resolveBookFile,
  runPrescan,
  saveBookFile,
} from './core.mjs';
import { computeInlineDiff, diffParagraphs } from './diff.mjs';
import { countCjkChars, extractTailSentences } from './format.mjs';
import { runGeminiWriter } from './gemini.mjs';
import { buildEditorWebOnboardingPrompt, generateHandoffBrief } from './handoff.mjs';
import { retrieveKnowledgeContext } from './knowledge.mjs';
import { buildSmartContextForChapter, mergeMemoryUpdate } from './memory.mjs';
import { buildLocalWriterPrompt, numberParagraphs, parsePatchResponse } from './patch.mjs';
import {
  DEFAULT_GUARDRAILS,
  createSnapshot,
  loadBookDialogs,
  loadState,
  updateBookDialogs,
  updateState,
} from './state.mjs';

function extractTag(text, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = String(text || '').match(re);
  return m ? m[1].trim() : '';
}

function extractPromptBlock(raw) {
  const tagged = extractTag(raw, 'WRITER_PROMPT');
  if (tagged) return tagged;
  const blocks = [...String(raw || '').matchAll(/```(?:markdown|md|text)?\r?\n([\s\S]*?)```/gi)];
  if (blocks.length > 0) {
    blocks.sort((a, b) => b[1].length - a[1].length);
    return blocks[0][1].trim();
  }
  return String(raw || '').trim();
}

function extractRevisedText(raw, fallback) {
  const tagged = extractTag(raw, 'REVISED_TEXT');
  if (tagged) return normalizeNovelText(tagged, { trailingNewline: false });
  const textBlock = String(raw || '').match(/```(?:text|txt)\r?\n([\s\S]*?)```/i);
  if (textBlock) return normalizeNovelText(textBlock[1], { trailingNewline: false });
  return fallback;
}

function parseJsonArrayTag(raw, tag) {
  const str = extractTag(raw, tag);
  if (!str) return [];
  const cleaned = str.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseJsonObjectTag(raw, tag) {
  const str = extractTag(raw, tag);
  if (!str) return null;
  const cleaned = str.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function clipText(str, maxChars = 420) {
  const s = String(str || '').trim();
  return s.length > maxChars ? s.slice(0, maxChars) + '…' : s;
}

function buildParagraphDiffSummary(beforeText, afterText, maxHunks = 15) {
  const before = String(beforeText || '').replace(/^\uFEFF/, '').trim();
  const after = String(afterText || '').replace(/^\uFEFF/, '').trim();
  if (!before || before === after) {
    return { count: 0, summary: null, markdown: '' };
  }
  const diff = diffParagraphs(before, after);
  const changed = diff.hunks.filter((h) => h.type !== 'equal');
  if (changed.length === 0) {
    return { count: 0, summary: diff.summary, markdown: '' };
  }
  const lines = [];
  changed.slice(0, maxHunks).forEach((h, idx) => {
    const n = idx + 1;
    if (h.type === 'modified') {
      lines.push(`【改动 #${n}】\n- 原段：${clipText(h.oldText, 420)}\n- 改为：${clipText(h.newText, 420)}`);
    } else if (h.type === 'added') {
      lines.push(`【新增 #${n}】\n- 增段：${clipText(h.newText, 420)}`);
    } else if (h.type === 'removed') {
      lines.push(`【删减 #${n}】\n- 删段：${clipText(h.oldText, 420)}`);
    }
  });
  if (changed.length > maxHunks) {
    lines.push(`…（另有 ${changed.length - maxHunks} 处改动未逐条展开）`);
  }
  return { count: changed.length, summary: diff.summary, markdown: lines.join('\n\n') };
}

function buildLiveEditorContextBlock(editorContext, { includePatchProtocol = false } = {}) {
  if (!editorContext || !editorContext.enabled || !editorContext.relPath) return '';
  const content = String(editorContext.content || '');
  const baseline = typeof editorContext.baselineContent === 'string' ? editorContext.baselineContent : '';
  const chars = countCjkChars(content);
  const kindLabel = editorContext.isFinal ? 'FINAL 定稿' : editorContext.isDoc ? '单书活文档' : '草稿';
  const diff = buildParagraphDiffSummary(baseline, content, 15);

  const parts = [
    `【当前编辑区实时上下文】`,
    `- 当前打开：\`${editorContext.relPath}\`（${kindLabel}，章节标识：${editorContext.chapterKey || '-'}，约 ${chars} 汉字，${editorContext.dirty ? '有未保存修改' : '已保存'}）`,
  ];

  if (diff.count > 0) {
    parts.push(
      `- 相对打开本文件时的基准版，监制共修改了 **${diff.count} 处**：\n\n${diff.markdown}`,
      `- 请优先结合上述改动理解监制意图；如果监制询问改动影响或伏笔调整，请指出需要同步修改的 \`story_bible.md\` / \`character_voices.md\` 记忆点与受影响的后续章节，并在回复末尾可选附上 \`<BIBLE_PATCH>...</BIBLE_PATCH>\` 供一键应用。`
    );
  }

  if (content.trim()) {
    if (includePatchProtocol && content.length <= 14000) {
      const { numberedText } = numberParagraphs(content);
      parts.push(
        [
          `【修改提议输出协议（重要）】`,
          `- 如果监制要求你修改、润色、重写、扩写或删减当前打开的文章，请**不要直接复述未改动的段落**，而是输出 XML 补丁，编辑区会自动高亮每一处改动供监制逐条选择「接受 / 保持原样 / 手改」：`,
          `  \`<PATCH p="7" cat="修改类别" reason="简短原因">改后完整段落</PATCH>\`（删除加 \`op="delete"\`，在某段后新增段落加 \`op="insert_after"\`；若整章大改也可用 \`<REVISED_TEXT>完整正文</REVISED_TEXT>\`）。`,
          `- 如果监制只是提问、查设定或讨论剧情，正常回答即可，不要输出 \`<PATCH>\`。`,
        ].join('\n'),
        `【当前编辑区全文（已按段编号）】\n${numberedText}`
      );
    } else if (content.length <= 7500) {
      parts.push(`【当前编辑区全文】\n\`\`\`text\n${content.trim()}\n\`\`\``);
    } else {
      parts.push(
        `【当前编辑区首尾节选（全文 ${content.length} 字符，所有修改段落已在上方 Diff 中列出）】\n\`\`\`text\n${content.slice(0, 2000).trim()}\n\n…（中间省略）…\n\n${content.slice(-2000).trim()}\n\`\`\``
      );
    }
  }

  return parts.join('\n\n');
}

function getRecentExpressionLogSnippet(repoPath, slug, limit = 10) {
  try {
    const parsed = parseExpressionLog(repoPath, slug);
    if (!parsed.rows || parsed.rows.length === 0) return '';
    const recent = parsed.rows.slice(-limit);
    return recent
      .map((r) => `- [${r.chapter}/${r.category}] 「${clipText(r.orig, 80)}」→「${clipText(r.revised, 80)}」（${clipText(r.why, 60)}）`)
      .join('\n');
  } catch {
    return '';
  }
}

function pickBenchmarkSamples(samples = [], maxTotalChars = 1100) {
  if (!Array.isArray(samples) || samples.length === 0) return [];
  const chosen = [];
  const latest = samples[samples.length - 1];
  if (latest?.text) chosen.push(latest);
  const first = samples[0];
  if (samples.length > 1 && first && first !== latest && first.text) {
    const total = (latest.text?.length || 0) + first.text.length;
    if (total <= maxTotalChars) chosen.unshift(first);
  }
  return chosen;
}

function formatSamplesBlock(samples = []) {
  if (!samples || samples.length === 0) return '';
  return samples
    .map((s) => `### ${s.title}\n\`\`\`text\n${clipText(s.text, 650)}\n\`\`\``)
    .join('\n\n');
}

function readDocSnippet(repoPath, slug, name, maxChars = 2600) {
  try {
    const f = readBookFile(repoPath, slug, name);
    const s = f.content.trim();
    return s.length > maxChars ? s.slice(0, maxChars) + '\n…（已截断）' : s;
  } catch {
    return '';
  }
}

const CHAPTER_KEY_RE = /^[a-zA-Z0-9_-]{1,80}$/;

function readChapterOutline(repoPath, slug, chapterKey, maxChars = 2400) {
  if (!CHAPTER_KEY_RE.test(String(chapterKey || ''))) return '';
  const text = readDocSnippet(repoPath, slug, `outlines/${chapterKey}.md`, maxChars);
  // ignore untouched template (only headings / empty bullet labels)
  const meaningful = text
    .split('\n')
    .map((l) => l.replace(/^#+\s.*$/, '').replace(/^[-*]\s*[^：:]{1,12}[：:]\s*$/, '').trim())
    .filter(Boolean);
  return meaningful.length > 0 ? text : '';
}

function saveChapterPrompt(repoPath, slug, chapterKey, { writerPrompt, templateMode, userRequest }) {
  if (!CHAPTER_KEY_RE.test(String(chapterKey || '')) || !String(writerPrompt || '').trim()) return null;
  try {
    const header = [
      `<!-- 自动保存：${new Date().toLocaleString('zh-CN')} · 模板 ${templateMode || 'auto'} -->`,
      `# ${chapterKey} 执笔 Prompt`,
      '',
      `> 监制需求：${String(userRequest || '').replace(/\s+/g, ' ').slice(0, 300)}`,
      '',
    ].join('\n');
    return saveBookFile(repoPath, slug, `prompts/${chapterKey}.md`, `${header}\n${writerPrompt.trim()}\n`, { normalize: false });
  } catch {
    return null;
  }
}

function enrichHunksWithNotes(diffResult, editNotes = []) {
  const hunks = diffResult.hunks.map((h, idx) => {
    if (h.type === 'equal') {
      return { ...h, id: `h_${idx}`, reason: '', category: '', decision: 'equal', customText: h.newText };
    }
    const matched = editNotes.find((n) => {
      if (!n) return false;
      const o = String(n.orig || '').trim();
      const r = String(n.revised || '').trim();
      if (o && h.oldText && (h.oldText.includes(o) || o.includes(h.oldText.slice(0, 12)))) return true;
      if (r && h.newText && (h.newText.includes(r) || r.includes(h.newText.slice(0, 12)))) return true;
      return false;
    });
    return {
      ...h,
      id: `h_${idx}`,
      category: matched?.category || (h.type === 'modified' ? '客观修改' : h.type === 'added' ? '补充' : '删减'),
      reason: matched?.reason || matched?.why || '反重力审校建议修改',
      decision: 'pending',
      customText: h.newText || h.oldText,
    };
  });
  return { summary: diffResult.summary, hunks };
}

function getAgyOrchestratorOpts(state) {
  return {
    effort: state?.agyEffort || '',
    orchestrator: {
      planner: state?.orchestratorPlanner || '',
      executor: state?.orchestratorExecutor || '',
    },
  };
}

function watchFileLive(absPath, baselineText, onChange, intervalMs = 350) {
  let lastSeen = String(baselineText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let stopped = false;

  const checkNow = () => {
    if (stopped) return;
    try {
      if (!fs.existsSync(absPath)) return;
      const cur = fs.readFileSync(absPath, 'utf-8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
      if (cur !== lastSeen && cur.trim().length > 0) {
        lastSeen = cur;
        const d = diffParagraphs(baselineText, cur);
        const editCount = d.summary.modified + d.summary.added + d.summary.removed;
        onChange(cur, editCount);
      }
    } catch {
      // ignore transient read errors while writer flushes file
    }
  };

  const timer = setInterval(checkNow, intervalMs);
  return {
    checkNow,
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
    },
  };
}

function makeMsg(role, text, meta = {}) {
  return {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    role,
    text,
    at: new Date().toISOString(),
    meta,
  };
}

function getActiveDialogFromDisk(book, lane) {
  const bd = loadBookDialogs(book);
  const key = lane === 'gemini' ? 'activeGeminiId' : 'activeAntigravityId';
  return bd[lane].find((x) => x.id === bd[key]) || bd[lane][0];
}

export function createRelayOrchestrator({
  broadcast = () => {},
  queueBridgePrompt = () => {},
  agyRunner = runAgyPrompt,
  geminiRunner = runGeminiWriter,
  deepseekRunner = callDeepseekApi,
} = {}) {
  let activeRun = null;
  let lastInterruptedTask = null;
  let pendingEditorWebBrief = '';
  let lastStatus = {
    running: false,
    stage: 'idle', // idle | antigravity_prompting | gemini_writing | waiting_gemini_web | waiting_editor_web | antigravity_auditing | antigravity_verifying | error | done
    message: '就绪',
    book: '',
    chapterKey: '',
    updatedAt: null,
  };

  function getDeepseekConfig(state) {
    return {
      apiKey: state?.deepseekApiKey || '',
      baseUrl: state?.deepseekBaseUrl || 'https://api.deepseek.com',
      model: state?.deepseekModel || 'deepseek-chat',
      reasoningEffort: state?.deepseekReasoningEffort ?? '',
    };
  }

  function handleAgyFailure(err, taskInfo) {
    if (err?.code === 'QUOTA_EXHAUSTED' || isQuotaExhaustedError(err)) {
      const state = loadState();
      lastInterruptedTask = {
        ...taskInfo,
        error: err?.message || String(err),
        failedAt: new Date().toISOString(),
      };
      broadcast('agy-quota-exhausted', {
        book: taskInfo.book,
        chapterKey: taskInfo.chapterKey || '',
        taskKind: taskInfo.kind,
        error: lastInterruptedTask.error,
        hasDeepseekApiKey: Boolean(state.deepseekApiKey && state.deepseekApiKey.trim()),
        defaultTarget: state.quotaFallbackTarget === 'deepseek' ? 'deepseek' : 'gemini_web',
        autoHandoff: state.autoHandoffOnQuota !== false,
      });
      return true;
    }
    return false;
  }

  function buildPatchAuditPrompt({
    chapterKey,
    rawRelPath,
    normalizedRaw,
    auditOutline,
    auditSmartCtx,
    promptCtx,
    auditKb,
    auditAnchors,
    recentExpr,
    scan,
  }) {
    const { numberedText } = numberParagraphs(normalizedRaw);
    return [
      `你是资深中文文学编辑。请对 ${chapterKey} 初稿（\`${rawRelPath}\`）做去 AI 味精修与客观问题审查。`,
      `【省额度段落补丁协议（极其重要）】`,
      `- 下方正文已按自然段编号为 [P01]、[P02]……`,
      `- **严禁复述整章正文！**只针对确实存在 AI 味、塑料书面动词、逻辑穿帮或硬护栏问题的段落，输出精简 XML 补丁：`,
      `  \`<PATCH p="7" cat="P2" reason="去掉塑料书面动词">改后完整段落</PATCH>\``,
      `- 如需删除某段，加 \`op="delete"\`；如需在某段后新增一段，加 \`op="insert_after"\`。`,
      `- 开头简短给出分级：\`<GRADE>L0/L1/L2/L3/L4</GRADE>\` 与一句总评。`,
      '',
      auditOutline ? `【本章细纲】\n${auditOutline}` : '',
      auditSmartCtx?.memoryBlock ? `【结构化长篇记忆（防吃书核对）】\n${auditSmartCtx.memoryBlock}` : '',
      auditSmartCtx?.bibleBlock ? `【故事圣经关键护栏】\n${auditSmartCtx.bibleBlock}` : '',
      auditSmartCtx?.voicesBlock ? `【出场角色声纹】\n${auditSmartCtx.voicesBlock}` : '',
      promptCtx?.auditChecklistBlock ? `【外挂包审稿反穿帮红线】\n${promptCtx.auditChecklistBlock}` : '',
      auditKb?.promptBlock || '',
      auditAnchors ? `【监制文风锚点】\n${auditAnchors}` : '',
      recentExpr ? `【近期错题偏好】\n${recentExpr}` : '',
      `【prescan.py 预检摘要】\n${scan.markdown}`,
      `【编号初稿正文（${rawRelPath}）】\n${numberedText}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  function buildVerifyPatchPrompt({
    chapterKey,
    savedRelPath,
    normalizedUser,
    uncheckedGuardrails,
    scan,
    userEdits,
    verifySmartCtx,
    promptCtx,
    existingFinalSamples,
  }) {
    const { numberedText } = numberParagraphs(normalizedUser);
    return [
      `你是中文小说终审编辑。监制已亲手审校完 ${chapterKey}（${savedRelPath}），现在执行「完成审查」客观核查。`,
      `【极其重要】尊重监制的有意文风与表达！只修正客观错误：错别字、漏标点、硬护栏冲突、明确吃书与红灯 P3/P5/P6。没有客观问题必须直接判 PASS！`,
      uncheckedGuardrails.length > 0 ? `【监制尚未勾选的硬护栏（请重点核对）】\n${uncheckedGuardrails.join('\n')}` : '',
      `【prescan.py 预检摘要】\n${scan.markdown}`,
      userEdits.count > 0 ? `【监制亲手修改逐段对照（共 ${userEdits.count} 处）】\n${userEdits.markdown}` : '',
      verifySmartCtx?.memoryBlock ? `【结构化长篇记忆】\n${verifySmartCtx.memoryBlock}` : '',
      verifySmartCtx?.bibleBlock ? `【故事圣经关键护栏】\n${verifySmartCtx.bibleBlock}` : '',
      verifySmartCtx?.voicesBlock ? `【出场角色声纹】\n${verifySmartCtx.voicesBlock}` : '',
      promptCtx?.auditChecklistBlock ? `【外挂包审稿反穿帮红线】\n${promptCtx.auditChecklistBlock}` : '',
      `【待核查正文（已编号，勿复述全文）】\n${numberedText}`,
      [
        `【严格输出格式】`,
        `- 无客观问题：\`<VERDICT>PASS</VERDICT>\``,
        `- 有客观问题：\`<VERDICT>NEEDS_FIX</VERDICT>\` + 仅针对出错段落输出 \`<PATCH p="7" cat="客观类别" reason="原因">改后段落</PATCH>\``,
        `- 错题学习（最多 8 条）：\`<LEARNED_FIXES>[{"category":"P2","orig":"...","revised":"...","why":"..."}]</LEARNED_FIXES>\``,
        `- 正向文风规则（最多 3 条）：\`<STYLE_INSIGHTS>["..."]</STYLE_INSIGHTS>\``,
        `- 可选亮眼微样段：\`<STYLE_SAMPLE>{"title":"亮点名","text":"原文"}</STYLE_SAMPLE>\``,
        `- 若判 PASS，附结构化记忆增量：\`<MEMORY_UPDATE>{...}</MEMORY_UPDATE>\``,
        `- 若判 PASS，提供 3–4 个章名建议${existingFinalSamples.length ? `（参考近期定稿：${existingFinalSamples.join('、')}）` : ''}：\`<TITLE_SUGGESTIONS>["章名1","章名2","章名3"]</TITLE_SUGGESTIONS>\``,
      ].join('\n'),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  function safeAutoSnapshot(slug, relPath, content, note, source) {
    try {
      if (!slug || !relPath || !String(content || '').trim()) return;
      createSnapshot(slug, relPath, content, note, { source });
    } catch {
      // Never let snapshot errors break relay workflows
    }
  }

  function setStatus(patch) {
    lastStatus = {
      ...lastStatus,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    broadcast('relay-state', lastStatus);
  }

  const makeToolStepHandler = (book, chapterKey, model) => (toolName) => {
    setStatus({
      message: `反重力（${model || '默认'}）正在执行 ${toolName}…`,
      book,
      chapterKey,
    });
  };

  function appendChat(book, lane, msg) {
    let dialogId = '';
    const updatedDialogs = updateBookDialogs(book, (bd) => {
      const key = lane === 'gemini' ? 'activeGeminiId' : 'activeAntigravityId';
      const dlg = bd[lane].find((x) => x.id === bd[key]) || bd[lane][0];
      dlg.messages.push(msg);
      if (dlg.messages.length > 120) dlg.messages = dlg.messages.slice(-120);
      dlg.updatedAt = new Date().toISOString();
      dialogId = dlg.id;
      return bd;
    });
    broadcast('chat-message', { book, lane, dialogId, message: msg });
    broadcast('dialogs-updated', { book, dialogs: updatedDialogs });
  }

  function saveSessionId(book, key, value) {
    if (!value) return;
    const lane = key === 'geminiWriterSessionId' ? 'gemini' : 'antigravity';
    updateBookDialogs(book, (bd) => {
      const activeKey = lane === 'gemini' ? 'activeGeminiId' : 'activeAntigravityId';
      const dlg = bd[lane].find((x) => x.id === bd[activeKey]) || bd[lane][0];
      if (lane === 'gemini') dlg.sessionId = value;
      else dlg.agySessionId = value;
      dlg.updatedAt = new Date().toISOString();
      return bd;
    });
  }

  function consumeCarryover(book, lane, prompt) {
    let prefix = '';
    updateBookDialogs(book, (bd) => {
      const activeKey = lane === 'gemini' ? 'activeGeminiId' : 'activeAntigravityId';
      const dlg = bd[lane].find((x) => x.id === bd[activeKey]) || bd[lane][0];
      if (dlg.carryoverContext && !dlg.carryoverInjected) {
        prefix = dlg.carryoverContext;
        dlg.carryoverInjected = true;
        dlg.updatedAt = new Date().toISOString();
      }
      return bd;
    });
    return prefix ? `${prefix}\n\n${prompt}` : prompt;
  }

  function getActiveSessionInfo(book, lane) {
    const dlg = getActiveDialogFromDisk(book, lane);
    return {
      sessionId: lane === 'gemini' ? dlg.sessionId || '' : dlg.agySessionId || '',
      messages: dlg.messages || [],
      dialogId: dlg.id,
    };
  }

  function getStatus() {
    return {
      ...lastStatus,
      hasPausedWebRelay: Boolean(activeRun && lastStatus.stage === 'waiting_gemini_web'),
      pendingWriterPrompt: activeRun?.writerPrompt || '',
      hasPausedEditorWebRelay: Boolean(activeRun && lastStatus.stage === 'waiting_editor_web'),
      editorWebTaskKind: activeRun?.editorWebPending?.kind || '',
      pendingEditorPrompt: activeRun?.editorWebPending?.prompt || '',
      pendingPromptConfirm: activeRun?.pendingPromptConfirm || null,
      interruptedTask: lastInterruptedTask
        ? {
            kind: lastInterruptedTask.kind,
            book: lastInterruptedTask.book,
            chapterKey: lastInterruptedTask.chapterKey || '',
            error: lastInterruptedTask.error,
            failedAt: lastInterruptedTask.failedAt,
          }
        : null,
    };
  }

  function getInterruptedTask() {
    return lastInterruptedTask;
  }

  function abortRun() {
    if (activeRun?.abortController) {
      activeRun.abortController.abort();
    }
    activeRun = null;
    setStatus({ running: false, stage: 'idle', message: '已停止当前接力' });
    return { ok: true };
  }

  async function continueFromGeminiDraft({ book, chapterKey, draftText, abortController, quotaMode, prevRawRelPath = null }) {
    const state = loadState();
    const repoPath = state.repoPath;
    const effectiveQuota = quotaMode || activeRun?.quotaMode || state.quotaMode || 'mode1';
    const normalizedRaw = normalizeNovelText(draftText, { trailingNewline: false });
    const filesNow = listBookFiles(repoPath, book);
    const rawRelPath = prevRawRelPath || getNextDraftVersionPath(filesNow, chapterKey, 'raw');
    if (!prevRawRelPath) {
      saveBookFile(repoPath, book, rawRelPath, normalizedRaw, { normalize: false });
    }

    setStatus({
      running: true,
      stage: 'antigravity_auditing',
      message: effectiveQuota === 'mode2'
        ? '已收到 Gemini 初稿，正在跑预检并生成省额度修改单（模式二·模板F）…'
        : '已收到 Gemini 初稿，正在运行 prescan.py 并交回反重力审查…',
      book,
      chapterKey,
    });

    const bookConfig = readBookConfig(repoPath, book);
    const promptCtx = getPromptContext(repoPath, book, bookConfig);
    const recentExpr = getRecentExpressionLogSnippet(repoPath, book, 10);
    const auditAnchors = promptCtx.anchorsText ? clipText(promptCtx.anchorsText, 1400) : '';
    const auditOutline = readChapterOutline(repoPath, book, chapterKey, 1400);
    const auditSmartCtx = buildSmartContextForChapter({
      repoPath,
      slug: book,
      chapterKey,
      queryText: `${auditOutline}\n${normalizedRaw.slice(0, 3500)}`,
      chapterOutline: auditOutline,
      maxBibleChars: 2400,
      maxVoiceChars: 1800,
      maxMemoryChars: 1800,
    });
    const auditKb = retrieveKnowledgeContext({
      repoPath,
      bookSlug: book,
      queryText: `${chapterKey}\n${normalizedRaw.slice(0, 2000)}`,
      maxChars: 2200,
      maxChunks: 5,
    });

    const scan = await runPrescan({
      repoPath,
      slug: book,
      relPath: rawRelPath,
      historyRelPaths: 'auto',
      sceneNames: auditSmartCtx.detectedCharacterNames,
    });

    // Mode 2: Revision order outsourced back to Gemini (saves 70-80% editorial quota)
    if (effectiveQuota === 'mode2' && !activeRun?.awaitingMode2V2) {
      const orderInstruction = [
        `你是资深中文文学编辑。当前处于「模式二：省额度修改单外包」（模板 F）。`,
        `请只基于预检结果与监制文风锚点，输出 300–500 字正向《精简修改单》（不要直接输出整章改稿！），交给执笔 Gemini 自出二稿。`,
        '',
        auditKb.promptBlock ? `${auditKb.promptBlock}\n` : '',
        auditAnchors ? `【监制文风锚点】\n${auditAnchors}\n` : '',
        recentExpr ? `【近期错题偏好】\n${recentExpr}\n` : '',
        `【prescan.py 预检摘要】`,
        scan.markdown,
        '',
        `【待改初稿（${rawRelPath}）】`,
        '```text',
        normalizedRaw,
        '```',
        '',
        `【严格输出格式】`,
        `1. 先简要给出 L0–L4 分级。`,
        `2. 把发给 Gemini 的完整正向修改单放进 <REVISION_ORDER>...</REVISION_ORDER> 标签内。`,
      ].join('\n');

      const agInfo = getActiveSessionInfo(book, 'antigravity');
      const streamId = `stream_ag_${Date.now()}`;
      const agRes = await agyRunner({
        prompt: consumeCarryover(book, 'antigravity', orderInstruction),
        cwd: repoPath,
        model: state.agyModel,
        ...getAgyOrchestratorOpts(state),
        customPath: state.agyPath,
        resumeSessionId: agInfo.sessionId,
        allowTools: false,
        signal: abortController?.signal,
        onToolStep: makeToolStepHandler(book, chapterKey, state.agyModel),
        onChunk: (text) => broadcast('chat-chunk', { book, lane: 'antigravity', id: streamId, text }),
      });
      saveSessionId(book, 'agySessionId', agRes.sessionId);

      const revisionOrder = extractTag(agRes.text, 'REVISION_ORDER') || agRes.text.trim();
      const orderPrompt = [
        `请根据以下修改单对本章初稿做定点修订，直接输出完整修订后正文（段间严格空一行，不要附带说明）：`,
        '',
        revisionOrder,
        '',
        `【待修订初稿】`,
        '```text',
        normalizedRaw,
        '```',
      ].join('\n');

      appendChat(book, 'antigravity', makeMsg('assistant', agRes.text, { kind: 'revision_order', revisionOrder }));
      appendChat(book, 'gemini', makeMsg('user', orderPrompt, { kind: 'forwarded_prompt', from: 'antigravity', mode: 'mode2' }));

      if (activeRun) {
        activeRun.awaitingMode2V2 = true;
        activeRun.writerPrompt = orderPrompt;
        activeRun.rawRelPath = rawRelPath;
      }

      if (state.geminiMode === 'web') {
        queueBridgePrompt(orderPrompt, { book, chapterKey, mode: 'mode2' });
        broadcast('gemini-web-fill', { prompt: orderPrompt, autoSend: Boolean(state.autoRelay) });
        setStatus({
          running: true,
          stage: 'waiting_gemini_web',
          message: state.autoRelay ? '已自动发往 Gemini 网页版，等待生成完毕自动回传…' : '模式二修改单已填入网页版队列，请在 Gemini 生成二稿后抓取回传！',
          book,
          chapterKey,
        });
        return { ok: true, paused: true, stage: 'waiting_gemini_web', revisionOrder, rawRelPath };
      }

      setStatus({
        running: true,
        stage: 'gemini_writing',
        message: 'Gemini 正在按修改单生成二稿（模式二）…',
        book,
        chapterKey,
      });

      const gmInfo = getActiveSessionInfo(book, 'gemini');
      const gmStreamId = `stream_gm_m2_${Date.now()}`;
      const gmRes = await geminiRunner({
        mode: state.geminiMode || 'agy_clean',
        prompt: orderPrompt,
        apiKey: state.geminiApiKey,
        geminiModel: state.geminiModel,
        agyPath: state.agyPath,
        agyModel: state.geminiAgyModel || state.agyModel,
        resumeSessionId: gmInfo.sessionId,
        history: gmInfo.messages.slice(-4).map((m) => ({ role: m.role === 'user' ? 'user' : 'model', text: m.text })),
        signal: abortController?.signal,
        onChunk: (text) => broadcast('chat-chunk', { book, lane: 'gemini', id: gmStreamId, text }),
      });
      if (gmRes.sessionId) saveSessionId(book, 'geminiWriterSessionId', gmRes.sessionId);
      const v2Text = normalizeNovelText(gmRes.text, { trailingNewline: false });
      appendChat(book, 'gemini', makeMsg('assistant', v2Text, { kind: 'draft_v2', model: gmRes.model }));

      const filesAfter = listBookFiles(repoPath, book);
      const v2RelPath = getNextDraftVersionPath(filesAfter, chapterKey);
      saveBookFile(repoPath, book, v2RelPath, v2Text, { normalize: true });

      const finalScan = await runPrescan({
        repoPath,
        slug: book,
        relPath: v2RelPath,
        beforeRelPath: rawRelPath,
        historyRelPaths: 'auto',
      });
      const diff = enrichHunksWithNotes(diffParagraphs(normalizedRaw, v2Text), []);

      broadcast('editor-load', {
        book,
        chapterKey,
        relPath: v2RelPath,
        prevRelPath: rawRelPath,
        beforeContent: normalizedRaw,
        content: v2Text,
        prescan: finalScan,
        initialDiff: diff,
      });

      activeRun = null;
      setStatus({
        running: false,
        stage: 'done',
        message: `模式二二稿完成并已预检，已载入编辑区（${v2RelPath}）`,
        book,
        chapterKey,
      });

      return {
        ok: true,
        mode: 'mode2',
        rawRelPath,
        revisedRelPath: v2RelPath,
        revisionOrder,
        content: v2Text,
        prescan: finalScan,
        diff,
      };
    }

    // Mode 1: Direct in-place file editing (default, saves output quota & live preview)
    const editorEngine = state.editorEngine || 'antigravity';
    const useDirectFileEdit = state.directFileEdit !== false;
    const filesAfterRaw = listBookFiles(repoPath, book);
    const v1RelPath = getNextDraftVersionPath(filesAfterRaw, chapterKey);
    const v1AbsPath = resolveBookFile(repoPath, book, v1RelPath).absPath;
    saveBookFile(repoPath, book, v1RelPath, normalizedRaw, { normalize: false });

    // Non-Antigravity Editor Engines (DeepSeek API or Gemini Editor Webview) use compact XML <PATCH> protocol
    if (editorEngine === 'deepseek' || editorEngine === 'gemini_web') {
      const patchPrompt = buildPatchAuditPrompt({
        chapterKey,
        rawRelPath,
        normalizedRaw,
        auditOutline,
        auditSmartCtx,
        promptCtx,
        auditKb,
        auditAnchors,
        recentExpr,
        scan,
      });

      if (editorEngine === 'gemini_web') {
        const fullWebPrompt = pendingEditorWebBrief
          ? buildEditorWebOnboardingPrompt({
              brief: pendingEditorWebBrief,
              bookTitle: bookConfig?.title || book,
              nextTaskPrompt: patchPrompt,
            })
          : patchPrompt;
        const openFresh = Boolean(pendingEditorWebBrief);
        pendingEditorWebBrief = '';

        activeRun = activeRun || { id: `ew_${Date.now()}`, abortController, book, chapterKey };
        activeRun.editorWebPending = {
          kind: 'audit',
          book,
          chapterKey,
          rawRelPath,
          v1RelPath,
          normalizedRaw,
          scan,
          prompt: fullWebPrompt,
        };
        appendChat(book, 'antigravity', makeMsg('user', `【自动送审】${chapterKey} 初稿已编号发往 Gemini 编审网页（补丁模式）`, { kind: 'audit_request', engine: 'gemini_web' }));
        broadcast('editor-web-fill', {
          prompt: fullWebPrompt,
          autoSend: Boolean(state.autoRelay),
          openFreshChat: openFresh,
          kind: 'audit',
        });
        setStatus({
          running: true,
          stage: 'waiting_editor_web',
          message: state.autoRelay
            ? '已将编号初稿发往 Gemini 编审网页，等待补丁回复并自动合入编辑区…'
            : '编号初稿已填入 Gemini 编审网页，生成后点「② 抓回」自动合入补丁！',
          book,
          chapterKey,
        });
        return { ok: true, paused: true, stage: 'waiting_editor_web', rawRelPath, v1RelPath };
      }

      // DeepSeek API editor audit
      const dsStreamId = `stream_ds_${Date.now()}`;
      setStatus({
        running: true,
        stage: 'antigravity_auditing',
        message: `DeepSeek（${state.deepseekModel || 'deepseek-chat'}）正在以补丁模式精修 ${chapterKey}…`,
        book,
        chapterKey,
      });
      const dsRes = await deepseekRunner({
        ...getDeepseekConfig(state),
        prompt: consumeCarryover(book, 'antigravity', patchPrompt),
        temperature: 0.35,
        maxTokens: 3200,
        signal: abortController?.signal,
        onChunk: (text) => broadcast('chat-chunk', { book, lane: 'antigravity', id: dsStreamId, text }),
      });
      const patched = parsePatchResponse(dsRes.text, normalizedRaw);
      const auditedText = patched.patchedText;
      safeAutoSnapshot(book, v1RelPath, normalizedRaw, '初稿审校前（Gemini原稿）', 'ai_before');
      safeAutoSnapshot(book, v1RelPath, auditedText, 'DeepSeek初稿审校后', 'ai_after');
      saveBookFile(repoPath, book, v1RelPath, auditedText, { normalize: true });
      const finalScan = await runPrescan({ repoPath, slug: book, relPath: v1RelPath, beforeRelPath: rawRelPath, historyRelPaths: 'auto' });
      const diff = enrichHunksWithNotes(diffParagraphs(normalizedRaw, auditedText), patched.editNotes);
      appendChat(
        book,
        'antigravity',
        makeMsg('assistant', dsRes.text, {
          kind: 'audit',
          engine: 'deepseek',
          model: dsRes.model,
          rawRelPath,
          revisedRelPath: v1RelPath,
          prescanSummary: finalScan.markdown,
          editCount: diff.summary.modified + diff.summary.added + diff.summary.removed,
          patchMode: patched.mode,
        })
      );
      broadcast('editor-load', {
        book,
        chapterKey,
        relPath: v1RelPath,
        prevRelPath: rawRelPath,
        beforeContent: normalizedRaw,
        content: auditedText,
        prescan: finalScan,
        initialDiff: diff,
        liveEditing: false,
      });
      activeRun = null;
      setStatus({
        running: false,
        stage: 'done',
        message: `DeepSeek 精修完成（${patched.appliedCount} 处补丁），已载入编辑区（${v1RelPath}）`,
        book,
        chapterKey,
      });
      return { ok: true, engine: 'deepseek', rawRelPath, revisedRelPath: v1RelPath, content: auditedText, prescan: finalScan, diff };
    }

    const agInfo = getActiveSessionInfo(book, 'antigravity');
    const streamId = `stream_ag_${Date.now()}`;
    let agRes = null;
    let auditedText = normalizedRaw;

    if (useDirectFileEdit) {
      // Immediately put Gemini's output into the center editor so user watches live edits
      broadcast('editor-load', {
        book,
        chapterKey,
        relPath: v1RelPath,
        prevRelPath: rawRelPath,
        content: normalizedRaw,
        prescan: scan,
        liveEditing: true,
      });

      const watcher = watchFileLive(v1AbsPath, normalizedRaw, (cur, editCount) => {
        broadcast('editor-live-patch', {
          book,
          chapterKey,
          relPath: v1RelPath,
          content: cur,
          editCount,
          stage: 'auditing',
        });
      });

      const directAuditPrompt = [
        `你是资深中文文学编辑。Gemini 的 ${chapterKey} 初稿已直接写入目标文件：\`books/${book}/${v1RelPath}\`。`,
        `【省额度原地精修模式】`,
        `- 请直接使用文件编辑工具原地修改 \`books/${book}/${v1RelPath}\`（只改确实有问题或 AI 味明显的段落，不要修改任何其他文件）。`,
        `- **严禁在最终回复中复述整章正文**！只需简短输出 L0–L4 分级结论，以及可选的 \`<EDIT_NOTES>[{"orig":"原句片段","revised":"改后片段","category":"P2","reason":"简短原因"}]</EDIT_NOTES>\`。`,
        '',
        auditOutline ? `【本章细纲（核对情节是否偏离）】\n${auditOutline}\n` : '',
        auditSmartCtx.memoryBlock ? `【结构化长篇记忆（核对时空/伤势/道具/伏笔不吃书）】\n${auditSmartCtx.memoryBlock}\n` : '',
        auditSmartCtx.bibleBlock ? `【故事圣经关键护栏】\n${auditSmartCtx.bibleBlock}\n` : '',
        auditSmartCtx.voicesBlock ? `【出场角色声纹】\n${auditSmartCtx.voicesBlock}\n` : '',
        promptCtx.auditChecklistBlock ? `【外挂包审稿反穿帮红线与文风防写歪对照（仅限审校参考，勿泄露进正文）】\n${promptCtx.auditChecklistBlock}\n` : '',
        auditKb.promptBlock ? `${auditKb.promptBlock}\n` : '',
        auditAnchors ? `【监制文风锚点（精修时主动对齐）】\n${auditAnchors}\n` : '',
        recentExpr ? `【近期错题学习记录（优先按此口径去 AI 味）】\n${recentExpr}\n` : '',
        `【prescan.py 预检摘要】`,
        scan.markdown,
      ]
        .filter(Boolean)
        .join('\n');

      try {
        const baseToolStep = makeToolStepHandler(book, chapterKey, state.agyModel);
        agRes = await agyRunner({
          prompt: consumeCarryover(book, 'antigravity', directAuditPrompt),
          cwd: repoPath,
          model: state.agyModel,
          ...getAgyOrchestratorOpts(state),
          customPath: state.agyPath,
          resumeSessionId: agInfo.sessionId,
          allowTools: true,
          signal: abortController?.signal,
          onToolStep: (toolName, info) => {
            watcher.checkNow();
            baseToolStep(toolName, info);
          },
          onChunk: (text) => {
            broadcast('chat-chunk', { book, lane: 'antigravity', id: streamId, text });
          },
        });
      } finally {
        watcher.stop();
      }

      try {
        const diskAfter = readBookFile(repoPath, book, v1RelPath).content;
        if (diskAfter.trim() && diskAfter.trim() !== normalizedRaw.trim()) {
          auditedText = normalizeNovelText(diskAfter, { trailingNewline: false });
          safeAutoSnapshot(book, v1RelPath, normalizedRaw, '反重力初稿审校前（Gemini原稿）', 'ai_before');
          safeAutoSnapshot(book, v1RelPath, auditedText, '反重力初稿审校后', 'ai_after');
          saveBookFile(repoPath, book, v1RelPath, auditedText, { normalize: false });
        } else {
          // Graceful fallback if runner emitted <REVISED_TEXT> instead of editing file
          auditedText = extractRevisedText(agRes.text, normalizedRaw);
          saveBookFile(repoPath, book, v1RelPath, auditedText, { normalize: true });
        }
      } catch {
        auditedText = extractRevisedText(agRes.text, normalizedRaw);
        saveBookFile(repoPath, book, v1RelPath, auditedText, { normalize: true });
      }
    } else {
      const auditPrompt = [
        `你是资深中文文学编辑。请对照本项目 AGENTS.md、docs/SOP.md v1.2 及监制个人文风偏好，对刚由 Gemini 产出的 ${chapterKey} 初稿做预检与 L0–L4 审校精修。`,
        '',
        auditOutline ? `【本章细纲（核对情节是否偏离）】\n${auditOutline}\n` : '',
        auditSmartCtx.memoryBlock ? `【结构化长篇记忆（核对时空/伤势/道具/伏笔不吃书）】\n${auditSmartCtx.memoryBlock}\n` : '',
        auditSmartCtx.bibleBlock ? `【故事圣经关键护栏】\n${auditSmartCtx.bibleBlock}\n` : '',
        auditSmartCtx.voicesBlock ? `【出场角色声纹】\n${auditSmartCtx.voicesBlock}\n` : '',
        promptCtx.auditChecklistBlock ? `【外挂包审稿反穿帮红线与文风防写歪对照（仅限审校参考，勿泄露进正文）】\n${promptCtx.auditChecklistBlock}\n` : '',
        auditKb.promptBlock ? `${auditKb.promptBlock}\n` : '',
        auditAnchors ? `【监制文风锚点（精修时主动对齐）】\n${auditAnchors}\n` : '',
        recentExpr ? `【近期错题学习记录（优先按此口径去 AI 味）】\n${recentExpr}\n` : '',
        `【prescan.py 预检摘要】`,
        scan.markdown,
        '',
        `【初稿正文（${rawRelPath}）】`,
        '```text',
        normalizedRaw,
        '```',
        '',
        `【严格输出格式】`,
        `1. 先用简短中文说明分级（L0–L4）与核心问题。`,
        `2. 把修改后的完整正文（段间严格空一行）放在 <REVISED_TEXT>...</REVISED_TEXT> 标签内。`,
        `3. 若做了修改，请在 <EDIT_NOTES>...</EDIT_NOTES> 中输出 JSON 数组，每项形如 {"orig":"原句片段","revised":"改后片段","category":"P2","reason":"简短原因"}。`,
      ].join('\n');

      agRes = await agyRunner({
        prompt: consumeCarryover(book, 'antigravity', auditPrompt),
        cwd: repoPath,
        model: state.agyModel,
        ...getAgyOrchestratorOpts(state),
        customPath: state.agyPath,
        resumeSessionId: agInfo.sessionId,
        allowTools: false,
        signal: abortController?.signal,
        onToolStep: makeToolStepHandler(book, chapterKey, state.agyModel),
        onChunk: (text) => {
          broadcast('chat-chunk', { book, lane: 'antigravity', id: streamId, text });
        },
      });
      auditedText = extractRevisedText(agRes.text, normalizedRaw);
      saveBookFile(repoPath, book, v1RelPath, auditedText, { normalize: true });
    }

    saveSessionId(book, 'agySessionId', agRes.sessionId);
    const editNotes = parseJsonArrayTag(agRes.text, 'EDIT_NOTES');

    const finalScan = await runPrescan({
      repoPath,
      slug: book,
      relPath: v1RelPath,
      beforeRelPath: rawRelPath,
      historyRelPaths: 'auto',
    });

    const diff = enrichHunksWithNotes(diffParagraphs(normalizedRaw, auditedText), editNotes);
    appendChat(
      book,
      'antigravity',
      makeMsg('assistant', agRes.text, {
        kind: 'audit',
        rawRelPath,
        revisedRelPath: v1RelPath,
        prescanSummary: finalScan.markdown,
        editCount: diff.summary.modified + diff.summary.added + diff.summary.removed,
        directFileEdit: useDirectFileEdit,
      })
    );

    broadcast('editor-load', {
      book,
      chapterKey,
      relPath: v1RelPath,
      prevRelPath: rawRelPath,
      beforeContent: normalizedRaw,
      content: auditedText,
      prescan: finalScan,
      initialDiff: diff,
      liveEditing: false,
    });

    activeRun = null;
    setStatus({
      running: false,
      stage: 'done',
      message: `反重力审查完成，已载入中间编辑区（${v1RelPath}）`,
      book,
      chapterKey,
    });

    return {
      ok: true,
      rawRelPath,
      revisedRelPath: v1RelPath,
      content: auditedText,
      prescan: finalScan,
      diff,
    };
  }

  function assignChapterToBestVolume(repoPath, book, chapterKey) {
    try {
      const vc = readVolumeConfig(repoPath, book);
      const normKey = String(chapterKey || '').toLowerCase();
      if (!normKey) return;

      const vols = Array.isArray(vc?.volumes) ? vc.volumes : [];
      if (vols.length === 0) {
        saveVolumeConfig(repoPath, book, {
          volumes: [{ id: 'vol_1', title: '第一卷', rangeStart: 1, rangeEnd: null, chapterKeys: [] }],
        });
        return;
      }

      if (vols.some((v) => Array.isArray(v.chapterKeys) && v.chapterKeys.some((k) => String(k).toLowerCase() === normKey))) {
        return;
      }

      const m = normKey.match(/(\d{1,5})/);
      const chNum = m ? Number(m[1]) : null;
      if (chNum !== null) {
        const coveredByRange = vols.some(
          (v) =>
            (v.rangeStart !== null || v.rangeEnd !== null) &&
            (v.rangeStart === null || chNum >= v.rangeStart) &&
            (v.rangeEnd === null || chNum <= v.rangeEnd)
        );
        if (coveredByRange) return;
      }

      let targetIdx = 0;
      if (chNum !== null) {
        const maxRangeEnd = Math.max(...vols.map((v) => (typeof v.rangeEnd === 'number' ? v.rangeEnd : -1)));
        if (maxRangeEnd >= 0 && chNum > maxRangeEnd) targetIdx = vols.length - 1;
      }
      const next = vols.map((v, idx) =>
        idx === targetIdx
          ? { ...v, chapterKeys: [...(v.chapterKeys || []), normKey] }
          : v
      );
      saveVolumeConfig(repoPath, book, { volumes: next });
    } catch {
      // ignore volume assignment failures
    }
  }

  async function forwardPromptToGemini({ book, chapterKey, writerPrompt, shouldCleanGemini, templateMode, abortController, state, repoPath, effectiveQuota }) {
    const geminiMode = state.geminiMode || 'agy_clean';
    appendChat(
      book,
      'gemini',
      makeMsg('user', writerPrompt, {
        kind: 'forwarded_prompt',
        from: 'antigravity',
        cleanChat: shouldCleanGemini,
        templateMode,
      })
    );

    if (geminiMode === 'web') {
      queueBridgePrompt(writerPrompt, { book, chapterKey, cleanChat: shouldCleanGemini, templateMode });
      broadcast('gemini-web-fill', { prompt: writerPrompt, autoSend: Boolean(state.autoRelay), cleanChat: shouldCleanGemini });
      setStatus({
        running: true,
        stage: 'waiting_gemini_web',
        message: state.autoRelay
          ? '正在自动向 Gemini 网页版发送并监听回复，生成完毕将自动转回反重力审查…'
          : 'Prompt 已填入网页版输入框，生成后点「② 抓回」即可转回反重力审查。',
        book,
        chapterKey,
      });
      return { ok: true, paused: true, stage: 'waiting_gemini_web', writerPrompt, cleanChat: shouldCleanGemini, chapterKey };
    }

    const gmInfo = getActiveSessionInfo(book, 'gemini');
    const gmStreamId = `stream_gm_${Date.now()}`;

    if (templateMode === 'E') {
      setStatus({ running: true, stage: 'gemini_writing', message: '模板 E 第 1/2 轮：正在撰写上半场（约 2,200 字）…', book, chapterKey });
      const part1Res = await geminiRunner({
        mode: geminiMode,
        prompt: consumeCarryover(book, 'gemini', writerPrompt),
        apiKey: state.geminiApiKey,
        geminiModel: state.geminiModel,
        agyPath: state.agyPath,
        agyModel: state.geminiAgyModel || state.agyModel,
        resumeSessionId: shouldCleanGemini ? '' : gmInfo.sessionId,
        history: shouldCleanGemini ? [] : gmInfo.messages.slice(-6).map((m) => ({ role: m.role === 'user' ? 'user' : 'model', text: m.text })),
        signal: abortController.signal,
        onChunk: (text) => broadcast('chat-chunk', { book, lane: 'gemini', id: gmStreamId, text }),
      });
      if (part1Res.sessionId) saveSessionId(book, 'geminiWriterSessionId', part1Res.sessionId);

      const tail = extractTailSentences(part1Res.text, 3);
      const part2Prompt = [
        `请紧接下面原文继续写出 ${chapterKey} 下半场（约 2,200 字），直接输出后续正文，不要重复接气句，不要附带说明。`,
        `【上半场末尾（勿重复）】「${tail}」`,
        `【要求】完成冲突升级、关键选择与真实代价，章尾停在具体感官/未完动作/眼前麻烦上，不做总结升华。`,
      ].join('\n\n');

      setStatus({ running: true, stage: 'gemini_writing', message: '模板 E 第 2/2 轮：正在撰写下半场（约 2,200 字）…', book, chapterKey });
      const part2StreamId = `stream_gm2_${Date.now()}`;
      const part2Res = await geminiRunner({
        mode: geminiMode,
        prompt: part2Prompt,
        apiKey: state.geminiApiKey,
        geminiModel: state.geminiModel,
        agyPath: state.agyPath,
        agyModel: state.geminiAgyModel || state.agyModel,
        resumeSessionId: part1Res.sessionId || gmInfo.sessionId,
        history: [
          { role: 'user', text: writerPrompt },
          { role: 'model', text: part1Res.text },
        ],
        signal: abortController.signal,
        onChunk: (text) => broadcast('chat-chunk', { book, lane: 'gemini', id: part2StreamId, text }),
      });
      if (part2Res.sessionId) saveSessionId(book, 'geminiWriterSessionId', part2Res.sessionId);

      const combined = normalizeNovelText(`${part1Res.text}\n\n${part2Res.text}`, { trailingNewline: false });
      appendChat(book, 'gemini', makeMsg('assistant', combined, { kind: 'draft', model: part2Res.model, templateMode: 'E' }));

      if (!state.autoRelay) {
        const combinedFiles = listBookFiles(repoPath, book);
        const rawRelPath = getNextDraftVersionPath(combinedFiles, chapterKey, 'raw');
        saveBookFile(repoPath, book, rawRelPath, combined, { normalize: true });
        assignChapterToBestVolume(repoPath, book, chapterKey);
        broadcast('editor-load', {
          book,
          chapterKey,
          relPath: rawRelPath,
          content: combined,
          prescan: null,
          liveEditing: false,
        });
        activeRun = null;
        setStatus({ running: false, stage: 'done', message: `模板 E 初稿已写入 ${rawRelPath}（自动接力已关闭）`, book, chapterKey });
        return { ok: true, writerPrompt, draftText: combined, chapterKey, rawRelPath };
      }
      return await continueFromGeminiDraft({ book, chapterKey, draftText: combined, abortController, quotaMode: effectiveQuota });
    }

    setStatus({
      running: true,
      stage: 'gemini_writing',
      message: geminiMode === 'api' ? 'Gemini API 正在撰写初稿…' : '独立干净 Gemini (agy) 正在撰写初稿…',
      book,
      chapterKey,
    });
    const gmRes = await geminiRunner({
      mode: geminiMode,
      prompt: consumeCarryover(book, 'gemini', writerPrompt),
      apiKey: state.geminiApiKey,
      geminiModel: state.geminiModel,
      agyPath: state.agyPath,
      agyModel: state.geminiAgyModel || state.agyModel,
      resumeSessionId: shouldCleanGemini ? '' : gmInfo.sessionId,
      history: shouldCleanGemini ? [] : gmInfo.messages.slice(-6).map((m) => ({ role: m.role === 'user' ? 'user' : 'model', text: m.text })),
      signal: abortController.signal,
      onChunk: (text) => broadcast('chat-chunk', { book, lane: 'gemini', id: gmStreamId, text }),
    });
    if (gmRes.sessionId) saveSessionId(book, 'geminiWriterSessionId', gmRes.sessionId);

    appendChat(book, 'gemini', makeMsg('assistant', gmRes.text, { kind: 'draft', model: gmRes.model }));

    if (!state.autoRelay) {
      const normalized = normalizeNovelText(gmRes.text, { trailingNewline: false });
      const curFiles = listBookFiles(repoPath, book);
      const rawRelPath = getNextDraftVersionPath(curFiles, chapterKey, 'raw');
      saveBookFile(repoPath, book, rawRelPath, normalized, { normalize: true });
      assignChapterToBestVolume(repoPath, book, chapterKey);
      broadcast('editor-load', {
        book,
        chapterKey,
        relPath: rawRelPath,
        content: normalized,
        prescan: null,
        liveEditing: false,
      });
      activeRun = null;
      setStatus({ running: false, stage: 'done', message: `Gemini 初稿已写入 ${rawRelPath}（自动接力已关闭）`, book, chapterKey });
      return { ok: true, writerPrompt, draftText: normalized, chapterKey, rawRelPath };
    }

    return await continueFromGeminiDraft({ book, chapterKey, draftText: gmRes.text, abortController, quotaMode: effectiveQuota });
  }

  async function confirmAndSendPrompt({ book, chapterKey, writerPrompt, cleanChat }) {
    const state = loadState();
    const pending = activeRun?.pendingPromptConfirm;
    const targetBook = book || pending?.book || state.activeBook;
    const targetChapter = chapterKey || pending?.chapterKey || 'ch_new';
    const finalPrompt = String(writerPrompt || pending?.writerPrompt || '').trim();
    if (!finalPrompt) throw new Error('确认发送的 Prompt 不能为空');
    const shouldClean = typeof cleanChat === 'boolean' ? cleanChat : Boolean(pending?.cleanChat);
    const tpl = pending?.templateMode || 'auto';
    const abortController = activeRun?.abortController || new AbortController();
    activeRun = {
      ...(activeRun || { id: `run_${Date.now()}` }),
      abortController,
      book: targetBook,
      chapterKey: targetChapter,
      writerPrompt: finalPrompt,
      pendingPromptConfirm: null,
    };
    return await forwardPromptToGemini({
      book: targetBook,
      chapterKey: targetChapter,
      writerPrompt: finalPrompt,
      shouldCleanGemini: shouldClean,
      templateMode: tpl,
      abortController,
      state,
      repoPath: state.repoPath,
      effectiveQuota: activeRun.quotaMode || state.quotaMode || 'mode1',
    });
  }

  async function startDraftRelay({
    book,
    chapterKey = 'ch_new',
    autoNewChapter = false,
    userRequest,
    cleanChat = false,
    targetWords = '4,000–5,000',
    templateMode = 'auto', // auto | A | A2 | B | C | E
    quotaMode = '',
    selectedCharacterIds = [],
    pov = '',
    hardState = '',
    infoBoundary = '',
    editorContext = null,
  }) {
    if (activeRun && lastStatus.running && lastStatus.stage !== 'waiting_gemini_web' && lastStatus.stage !== 'waiting_prompt_confirm') {
      throw new Error('当前已有正在执行的接力任务，请先等待完成或点击「停止」。');
    }
    const state = loadState();
    const repoPath = state.repoPath;
    const bookConfig = readBookConfig(repoPath, book);
    const files = listBookFiles(repoPath, book);
    const intent = detectNewChapterIntent(userRequest);
    const shouldAutoAdvance =
      Boolean(autoNewChapter) ||
      intent.isNewChapter ||
      !chapterKey ||
      chapterKey === 'auto' ||
      chapterKey === 'doc' ||
      chapterKey === 'ch_new' ||
      Boolean(editorContext?.isFinal) ||
      Boolean(editorContext?.isDoc);

    let effectiveChapterKey = chapterKey;
    if (shouldAutoAdvance) {
      const resolved = resolveDraftTargetChapterKey({
        files,
        requestedKey: chapterKey,
        userRequest,
        forceNewChapter: true,
        isCurrentFinal: Boolean(editorContext?.isFinal),
        isCurrentDoc: Boolean(editorContext?.isDoc),
      });
      effectiveChapterKey = resolved.chapterKey;
      assignChapterToBestVolume(repoPath, book, effectiveChapterKey);
    }
    chapterKey = effectiveChapterKey;

    const latestFinal = files.finals[files.finals.length - 1];
    const tailText = latestFinal ? extractTailSentences(readBookFile(repoPath, book, latestFinal.relPath).content, 3) : '';
    const promptCtx = getPromptContext(repoPath, book, bookConfig);
    const exprLog = getRecentExpressionLogSnippet(repoPath, book, 10) || readDocSnippet(repoPath, book, 'expression_log.md', 1200);
    const chosenSamples =
      promptCtx.samples && promptCtx.samples.length > 0
        ? pickBenchmarkSamples(promptCtx.samples, 1100)
        : promptCtx.coldStartSample
        ? [promptCtx.coldStartSample]
        : [];
    const samplesBlock = formatSamplesBlock(chosenSamples);
    const anchorsBlock = promptCtx.anchorsText
      ? templateMode === 'A2'
        ? clipText(promptCtx.anchorsText, 650)
        : clipText(promptCtx.anchorsText, 1800)
      : '';
    // When auto-creating a brand-new chapter, NEVER feed the previous chapter's text as live editing context
    const liveEditorBlock = shouldAutoAdvance ? '' : buildLiveEditorContextBlock(editorContext);
    const chapterOutline = readChapterOutline(repoPath, book, chapterKey, 2400);
    const smartCtx = buildSmartContextForChapter({
      repoPath,
      slug: book,
      chapterKey,
      queryText: `${userRequest}\n${hardState}\n${infoBoundary}`,
      chapterOutline,
      tailText,
      pov,
      selectedCharacterIds,
      maxBibleChars: templateMode === 'A2' ? 0 : 3400,
      maxVoiceChars: templateMode === 'A2' ? 1400 : 2400,
      maxMemoryChars: templateMode === 'A2' ? 1400 : 2400,
      maxRecentChapters: templateMode === 'A2' ? 5 : 10,
    });
    const storyBible = smartCtx.bibleBlock;
    const memoryBlock = smartCtx.memoryBlock;
    const voicesSection = smartCtx.voicesBlock;
    const kbCtx = retrieveKnowledgeContext({
      repoPath,
      bookSlug: book,
      queryText: `${userRequest}\n${chapterKey}\n${tailText}\n${pov}\n${hardState}`,
      maxChars: templateMode === 'A2' ? 1600 : 3000,
      maxChunks: templateMode === 'A2' ? 4 : 6,
    });

    const geminiMode = state.geminiMode || 'agy_clean';
    const userExplicitClean = Boolean(cleanChat) || (geminiMode !== 'web' && (templateMode === 'C' || templateMode === 'A'));
    const forceClean = geminiMode === 'web' ? Boolean(cleanChat) : userExplicitClean;
    const effectiveQuota = quotaMode || state.quotaMode || 'mode1';

    const abortController = new AbortController();
    activeRun = {
      id: `run_${Date.now()}`,
      abortController,
      book,
      chapterKey,
      userRequest,
      cleanChat: forceClean,
      templateMode,
      quotaMode: effectiveQuota,
      awaitingMode2V2: false,
      rawRelPath: null,
      writerPrompt: '',
    };

    const templateLabelMap = {
      auto: '自动',
      A: '模板A·五胶囊新开',
      A2: '模板A2·同窗续写',
      B: '模板B·局部场次重构',
      C: '模板C·干净重写防P6',
      E: '模板E·上下半场拆写',
    };

    appendChat(
      book,
      'antigravity',
      makeMsg('user', userRequest, {
        kind: 'request',
        chapterKey,
        templateMode,
        quotaMode: effectiveQuota,
      })
    );
    setStatus({
      running: true,
      stage: 'antigravity_prompting',
      message: `反重力正在按「${templateLabelMap[templateMode] || '自动'}」组装执笔 Prompt…`,
      book,
      chapterKey,
    });

    try {
      const modeInstruction =
        templateMode === 'A2'
          ? '【模板策略：A2 同窗口精简续写】省去大段前情回顾，只输出紧贴接气句的新增节拍与易漂移口径。'
          : templateMode === 'B'
          ? '【模板策略：B L2 局部场景重构】只重写指定问题场次，锁定前后衔接锚点与不可变硬事实。'
          : templateMode === 'C'
          ? '【模板策略：C Clean-Slate 干净重写（防 P6）】严禁提及任何旧稿错误或黑名单，全部用正向场景节拍与具体动作描述，并强制 <CLEAN_CHAT>true</CLEAN_CHAT>。'
          : templateMode === 'E'
          ? '【模板策略：E 上下半场拆写】本轮先写上半场（约 2,200 字，停在紧绷的中场悬念/未完动作处），不要写完结。'
          : templateMode === 'A'
          ? '【模板策略：A 五胶囊自包含新开】输出完整五胶囊自包含正向 Prompt，并强制 <CLEAN_CHAT>true</CLEAN_CHAT>。'
          : '【模板策略：自动】根据需求判断最合适的模板（新章/重写用 A/C，连推用 A2）。';

      const genreBlocksText = promptCtx.genreBlocks.map((g) => g.text).join('\n\n');
      const promptEngineerInstruction = [
        `你是中文文学编辑与 AI Prompt 工程师，负责为《${bookConfig.title}》（题材包：${(bookConfig.packs || []).join(', ')}）的 ${chapterKey} 编写发给执笔 Gemini 的 Prompt。`,
        `严格遵循仓库的 AGENTS.md、docs/SOP.md v1.2、反粉色大象（Positive Prompt Only）原则。`,
        modeInstruction,
        '',
        `【监制需求】\n${userRequest}`,
        chapterOutline ? `【本章细纲（监制确认，必须落实到 Prompt 的场景节拍中）】\n${chapterOutline}` : '',
        `【目标字数】约 ${templateMode === 'E' ? '2,200（上半场）' : targetWords} 字`,
        pov ? `【视角人物】${pov}` : '',
        hardState ? `【硬状态补充】${hardState}` : '',
        infoBoundary ? `【信息边界】${infoBoundary}` : '',
        tailText ? `【上一章定稿结尾接气（勿重复）】\n「${tailText}」` : '',
        liveEditorBlock || '',
        kbCtx.promptBlock || '',
        memoryBlock ? `【结构化长篇记忆（时空/角色状态/未回收伏笔/近章梗概）】\n${memoryBlock}` : '',
        templateMode !== 'A2' && storyBible ? `【故事圣经摘要】\n${storyBible}` : '',
        voicesSection ? `【本场出场角色声纹】\n${voicesSection}` : '',
        anchorsBlock ? `【监制正向文风锚点】\n${anchorsBlock}` : '',
        samplesBlock ? `【参考微样段（务必在 <WRITER_PROMPT> 中保留 1 段供执笔 Gemini 直接模仿语感、句长与留白，只学语感不抄情节）】\n${samplesBlock}` : '',
        templateMode !== 'A2' && genreBlocksText ? `【第二层题材约束与第三层文风配方】\n${genreBlocksText}` : '',
        templateMode === 'A2' && promptCtx.a2GuidanceBlock ? `【第二/三层同窗续写轻提醒】\n${promptCtx.a2GuidanceBlock}` : '',
        templateMode !== 'C' && exprLog ? `【近期错题偏好（转化为正向写法提醒，勿直接堆禁用黑名单）】\n${exprLog}` : '',
        '',
        `【严格输出格式】`,
        `把可直接投喂给执笔 Gemini 的完整正向 Prompt 放进 <WRITER_PROMPT>...</WRITER_PROMPT> 标签内。`,
        userExplicitClean
          ? `如需新开干净对话防 P6，请输出 <CLEAN_CHAT>true</CLEAN_CHAT>，否则输出 <CLEAN_CHAT>false</CLEAN_CHAT>。`
          : `监制未要求新开对话，请输出 <CLEAN_CHAT>false</CLEAN_CHAT>（不要擅自切换新对话）。`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const editorEngine = state.editorEngine || 'antigravity';
      const useLocalPrompt = editorEngine === 'gemini_web' || Boolean(state.localPromptAssembly);
      let writerPrompt = '';
      let shouldCleanGemini = forceClean;

      if (useLocalPrompt) {
        writerPrompt = buildLocalWriterPrompt({
          bookConfig,
          chapterKey,
          userRequest,
          templateMode,
          targetWords,
          pov,
          hardState,
          infoBoundary,
          tailText,
          chapterOutline,
          smartCtx,
          kbCtx,
          promptCtx,
          anchorsBlock,
          samplesBlock,
        });
        appendChat(
          book,
          'antigravity',
          makeMsg('assistant', `【本地五胶囊直装 · 0 额度】已生成 ${chapterKey} 正向执笔 Prompt 并自动转发执笔窗口。\n\n${writerPrompt}`, {
            kind: 'writer_prompt',
            writerPrompt,
            cleanChat: shouldCleanGemini,
            templateMode,
            forwardedToGemini: true,
            localPrompt: true,
          })
        );
      } else {
        const agInfo = getActiveSessionInfo(book, 'antigravity');
        const agStreamId = `stream_agp_${Date.now()}`;
        let agRes;
        if (editorEngine === 'deepseek') {
          agRes = await deepseekRunner({
            ...getDeepseekConfig(state),
            prompt: consumeCarryover(book, 'antigravity', promptEngineerInstruction),
            temperature: 0.45,
            maxTokens: 3200,
            signal: abortController.signal,
            onChunk: (text) => broadcast('chat-chunk', { book, lane: 'antigravity', id: agStreamId, text }),
          });
        } else {
          agRes = await agyRunner({
            prompt: consumeCarryover(book, 'antigravity', promptEngineerInstruction),
            cwd: repoPath,
            model: state.agyModel,
            ...getAgyOrchestratorOpts(state),
            customPath: state.agyPath,
            resumeSessionId: forceClean ? '' : agInfo.sessionId,
            allowTools: false,
            signal: abortController.signal,
            onToolStep: makeToolStepHandler(book, chapterKey, state.agyModel),
            onChunk: (text) => {
              broadcast('chat-chunk', { book, lane: 'antigravity', id: agStreamId, text });
            },
          });
          saveSessionId(book, 'agySessionId', agRes.sessionId);
        }

        writerPrompt = extractPromptBlock(agRes.text);
        const aiSuggestedClean = /true/i.test(extractTag(agRes.text, 'CLEAN_CHAT'));
        // Never let Antigravity's <CLEAN_CHAT>true</CLEAN_CHAT> override the user's explicit setting in Gemini Web mode.
        shouldCleanGemini = geminiMode === 'web' ? Boolean(cleanChat) : (userExplicitClean || aiSuggestedClean);

        appendChat(
          book,
          'antigravity',
          makeMsg('assistant', agRes.text, {
            kind: 'writer_prompt',
            writerPrompt,
            cleanChat: shouldCleanGemini,
            aiSuggestedClean,
            templateMode,
            forwardedToGemini: true,
          })
        );
      }

      activeRun.writerPrompt = writerPrompt;
      const savedPrompt = saveChapterPrompt(repoPath, book, chapterKey, { writerPrompt, templateMode, userRequest });
      if (savedPrompt) broadcast('file-changed', { eventType: 'change', filename: `${book}/${savedPrompt.relPath}`, at: Date.now() });

      // Optional half-auto pause so user can inspect/tweak the Prompt before sending to Gemini
      if (state.confirmPromptBeforeSend) {
        activeRun.pendingPromptConfirm = {
          book,
          chapterKey,
          writerPrompt,
          cleanChat: shouldCleanGemini,
          templateMode,
        };
        setStatus({
          running: true,
          stage: 'waiting_prompt_confirm',
          message: `已生成 ${chapterKey} 执笔 Prompt，请确认或微调后发往执笔窗口`,
          book,
          chapterKey,
        });
        return { ok: true, paused: true, stage: 'waiting_prompt_confirm', writerPrompt, cleanChat: shouldCleanGemini, chapterKey };
      }

      return await forwardPromptToGemini({
        book,
        chapterKey,
        writerPrompt,
        shouldCleanGemini,
        templateMode,
        abortController,
        state,
        repoPath,
        effectiveQuota,
      });
    } catch (err) {
      const quotaHit = handleAgyFailure(err, {
        kind: 'start_relay',
        book,
        chapterKey,
        args: { book, chapterKey, userRequest, cleanChat, targetWords, templateMode, quotaMode, selectedCharacterIds, pov, hardState, infoBoundary, editorContext },
      });
      activeRun = null;
      setStatus({
        running: false,
        stage: 'error',
        message: quotaHit ? '反重力额度已耗尽，可一键交接至 Gemini 网页编审或 DeepSeek 接管' : err?.message || String(err),
        book,
        chapterKey,
      });
      throw err;
    }
  }

  async function resumeWithGeminiDraft({ book, chapterKey, text }) {
    const state = loadState();
    const repoPath = state.repoPath;
    const targetBook = activeRun?.book || book || state.activeBook;
    const activeKey = activeRun?.chapterKey && !['auto', 'doc', 'ch_new'].includes(activeRun.chapterKey)
      ? activeRun.chapterKey
      : '';
    let targetChapter = activeKey;
    if (!targetChapter) {
      const files = listBookFiles(repoPath, targetBook);
      let currentFileContent = '';
      try {
        const matchDraft = files.drafts.find((d) => d.chapterKey === chapterKey);
        if (matchDraft) currentFileContent = readBookFile(repoPath, targetBook, matchDraft.relPath).content;
      } catch {
        // ignore
      }
      const resolved = resolveDraftTargetChapterKey({
        files,
        requestedKey: chapterKey || 'ch_new',
        draftText: text,
        currentFileContent,
      });
      targetChapter = resolved.chapterKey;
      if (resolved.isNewChapter) assignChapterToBestVolume(repoPath, targetBook, targetChapter);
    }
    const abortController = activeRun?.abortController || new AbortController();
    appendChat(targetBook, 'gemini', makeMsg('assistant', text, { kind: 'draft', model: 'gemini-web' }));
    try {
      const prevRaw = activeRun?.awaitingMode2V2 ? activeRun.rawRelPath : null;
      return await continueFromGeminiDraft({
        book: targetBook,
        chapterKey: targetChapter,
        draftText: text,
        abortController,
        prevRawRelPath: prevRaw,
      });
    } catch (err) {
      const quotaHit = handleAgyFailure(err, {
        kind: 'audit_draft',
        book: targetBook,
        chapterKey: targetChapter,
        draftText: text,
        prevRawRelPath: activeRun?.awaitingMode2V2 ? activeRun.rawRelPath : null,
      });
      activeRun = null;
      setStatus({
        running: false,
        stage: 'error',
        message: quotaHit ? '反重力额度已耗尽，可一键交接至 Gemini 网页编审或 DeepSeek 接管' : err?.message || String(err),
        book: targetBook,
        chapterKey: targetChapter,
      });
      throw err;
    }
  }

  async function submitUserReview({
    book,
    chapterKey,
    content,
    prevRelPath = null,
    targetFinalFilename,
    alsoExportDesktop = null,
    guardrailsChecked = null,
    baselineContent = null,
    deferFinalize = false,
  }) {
    const state = loadState();
    const repoPath = state.repoPath;
    const nextSeq = computeNextFinalSeq(repoPath, book);
    const existingFinalSamples = listBookFiles(repoPath, book).finals.slice(-3).map((f) => f.name);
    const finalName = targetFinalFilename || `${nextSeq.padded}.md`;
    const shouldExportDesktop = alsoExportDesktop !== null ? Boolean(alsoExportDesktop) : Boolean(state.autoExportDesktop);
    const normalizedUser = normalizeNovelText(content, { trailingNewline: false });
    const filesNow = listBookFiles(repoPath, book);
    const savedRelPath = getNextDraftVersionPath(filesNow, chapterKey);
    saveBookFile(repoPath, book, savedRelPath, normalizedUser, { normalize: false });

    const beforeRel = prevRelPath && prevRelPath !== savedRelPath ? prevRelPath : null;
    let baselineText = typeof baselineContent === 'string' && baselineContent.trim() ? baselineContent : '';
    if (!baselineText && beforeRel) {
      try {
        baselineText = readBookFile(repoPath, book, beforeRel).content;
      } catch {
        baselineText = '';
      }
    }
    const userEdits = baselineText ? buildParagraphDiffSummary(baselineText, normalizedUser, 15) : { count: 0, summary: null, markdown: '' };

    const verifySmartCtx = buildSmartContextForChapter({
      repoPath,
      slug: book,
      chapterKey,
      queryText: normalizedUser.slice(0, 3500),
      maxBibleChars: 2200,
      maxVoiceChars: 1600,
      maxMemoryChars: 2000,
    });

    const scan = await runPrescan({
      repoPath,
      slug: book,
      relPath: savedRelPath,
      beforeRelPath: beforeRel,
      historyRelPaths: 'auto',
      sceneNames: verifySmartCtx.detectedCharacterNames,
    });

    const abortController = new AbortController();
    activeRun = { id: `rev_${Date.now()}`, abortController, book, chapterKey };

    setStatus({
      running: true,
      stage: 'antigravity_verifying',
      message: '已提交反重力做客观问题终审…',
      book,
      chapterKey,
    });
    appendChat(book, 'antigravity', makeMsg('user', `请对 ${savedRelPath} 执行「完成审查」客观终审（确认无误即落入 ${finalName}）。`, { kind: 'review_submit' }));

    try {
      const editorEngine = state.editorEngine || 'antigravity';
      const useDirectReview = state.directFileEdit !== false;
      const uncheckedGuardrails = guardrailsChecked
        ? DEFAULT_GUARDRAILS.filter((g) => !guardrailsChecked[g.id]).map((g) => `- ${g.label}`)
        : [];

      const bookConfig = readBookConfig(repoPath, book);
      const promptCtx = getPromptContext(repoPath, book, bookConfig);

      // Helper for non-Antigravity review result processing
      const applyVerifyOutput = async (rawText, engineTag, parsedRevised, parsedNotes) => {
        const verdictRaw = extractTag(rawText, 'VERDICT').toUpperCase();
        const isPass =
          verdictRaw === 'PASS' ||
          (!verdictRaw.includes('NEEDS_FIX') && (!parsedRevised || parsedRevised.trim() === normalizedUser.trim()));

        const learned = parseJsonArrayTag(rawText, 'LEARNED_FIXES');
        let fixesLogged = 0;
        for (const item of learned.slice(0, 8)) {
          if (item?.orig && item?.revised && item?.why) {
            const ok = await logFix({
              repoPath,
              slug: book,
              chapter: chapterKey,
              category: item.category || 'P2',
              orig: item.orig,
              revised: item.revised,
              why: item.why,
            }).then(() => true).catch(() => false);
            if (ok) fixesLogged++;
          }
        }
        const rawInsights = parseJsonArrayTag(rawText, 'STYLE_INSIGHTS');
        const rawSample = parseJsonObjectTag(rawText, 'STYLE_SAMPLE');
        const styleRes = appendStyleLearning({
          repoPath,
          slug: book,
          chapterKey,
          insights: rawInsights.slice(0, 3),
          sample: rawSample,
        });
        const exprStatus = parseExpressionLog(repoPath, book);
        const learningSummary = {
          userEditCount: userEdits.count,
          fixesLogged,
          insightsAdded: styleRes.insightsAdded,
          sampleAdded: styleRes.sampleAdded,
          expressionTotal: exprStatus.total,
          needsDistill: exprStatus.needsDistill,
        };
        if (exprStatus.needsDistill) broadcast('distill-recommended', { book, total: exprStatus.total });
        const suggestedTitles = parseJsonArrayTag(rawText, 'TITLE_SUGGESTIONS')
          .map((t) => String(t || '').replace(/^[\d\-–—.\s《》]+/, '').replace(/[《》]+$/g, '').trim())
          .filter((t) => t.length >= 2 && t.length <= 28)
          .slice(0, 4);

        if (isPass) {
          const rawMemoryUpdate = parseJsonObjectTag(rawText, 'MEMORY_UPDATE');
          const memRes = rawMemoryUpdate ? mergeMemoryUpdate(repoPath, book, chapterKey, rawMemoryUpdate) : { updated: false };
          learningSummary.memoryUpdated = memRes.updated;
          if (deferFinalize) {
            appendChat(book, 'antigravity', makeMsg('assistant', rawText, { kind: 'verdict_pass_pending_title', engine: engineTag, nextSeq: nextSeq.padded, suggestedTitles, learningSummary }));
            broadcast('review-ready-to-finalize', { book, chapterKey, savedRelPath, content: normalizedUser, nextSeq: nextSeq.padded, suggestedTitles, defaultFilename: targetFinalFilename || `${nextSeq.padded}.md`, alsoExportDesktop: shouldExportDesktop, learningSummary });
            activeRun = null;
            setStatus({ running: false, stage: 'done', message: `终审通过！请选择或确认章名后入库 ${nextSeq.padded}`, book, chapterKey });
            return { verdict: 'PASS', deferred: true, savedRelPath, nextSeq: nextSeq.padded, suggestedTitles, learningSummary };
          }
          const fin = finalizeChapter({ repoPath, desktopExportDir: state.desktopExportDir, slug: book, sourceRelPath: savedRelPath, targetFilename: finalName, contentOverride: normalizedUser, stripLeadingTitle: true, alsoExportDesktop: shouldExportDesktop, overwriteDesktop: false });
          updateState((s) => {
            if (!s.chapterLinks[book]) s.chapterLinks[book] = {};
            s.chapterLinks[book][chapterKey] = finalName;
            return s;
          });
          appendChat(book, 'antigravity', makeMsg('assistant', rawText, { kind: 'verdict_pass', engine: engineTag, finalRelPath: fin.needsOverwriteConfirm ? '' : fin.finalRelPath, suggestedTitles, learningSummary }));
          if (fin.needsOverwriteConfirm) {
            broadcast('desktop-overwrite-confirm', { book, chapterKey, sourceRelPath: savedRelPath, targetFilename: finalName, content: normalizedUser, existingPath: fin.existingPath, diffSummary: fin.diffSummary });
          } else {
            broadcast('review-passed', { book, chapterKey, sourceRelPath: savedRelPath, finalRelPath: fin.finalRelPath, exportedPath: fin.exportedPath, cjkChars: fin.cjkChars, content: normalizedUser, learningSummary });
          }
          activeRun = null;
          setStatus({ running: false, stage: 'done', message: `终审通过，已落入 ${finalName}`, book, chapterKey });
          return { verdict: 'PASS', finalized: fin, savedRelPath, targetFinalFilename: finalName, suggestedTitles, learningSummary };
        }

        const revisedText = parsedRevised || normalizedUser;
        const diff = enrichHunksWithNotes(diffParagraphs(normalizedUser, revisedText), parsedNotes || []);
        const editCount = diff.summary.modified + diff.summary.added + diff.summary.removed;
        appendChat(book, 'antigravity', makeMsg('assistant', rawText, { kind: 'verdict_fix', engine: engineTag, editCount, learningSummary }));
        if (editCount > 0) {
          broadcast('review-revisions', { book, chapterKey, savedRelPath, targetFinalFilename: finalName, userContent: normalizedUser, revisedText, diff, prescan: scan, learningSummary });
          setStatus({ running: false, stage: 'done', message: `发现 ${editCount} 处客观修改，已在编辑区高亮等待你确认`, book, chapterKey });
        } else {
          setStatus({ running: false, stage: 'done', message: '标记需修正但未产出可定位的正文改动，请查看右侧具体说明', book, chapterKey });
        }
        activeRun = null;
        return { verdict: 'NEEDS_FIX', savedRelPath, targetFinalFilename: finalName, revisedText, diff, prescan: scan, learningSummary };
      };

      if (editorEngine === 'deepseek' || editorEngine === 'gemini_web') {
        const verifyPatchPrompt = buildVerifyPatchPrompt({
          chapterKey,
          savedRelPath,
          normalizedUser,
          uncheckedGuardrails,
          scan,
          userEdits,
          verifySmartCtx,
          promptCtx,
          existingFinalSamples,
        });

        if (editorEngine === 'gemini_web') {
          const fullWebPrompt = pendingEditorWebBrief
            ? buildEditorWebOnboardingPrompt({ brief: pendingEditorWebBrief, bookTitle: bookConfig?.title || book, nextTaskPrompt: verifyPatchPrompt })
            : verifyPatchPrompt;
          const openFresh = Boolean(pendingEditorWebBrief);
          pendingEditorWebBrief = '';
          activeRun.editorWebPending = {
            kind: 'verify',
            book,
            chapterKey,
            savedRelPath,
            normalizedUser,
            userEdits,
            scan,
            finalName,
            nextSeq,
            shouldExportDesktop,
            deferFinalize,
            targetFinalFilename,
            prompt: fullWebPrompt,
          };
          broadcast('editor-web-fill', { prompt: fullWebPrompt, autoSend: Boolean(state.autoRelay), openFreshChat: openFresh, kind: 'verify' });
          setStatus({
            running: true,
            stage: 'waiting_editor_web',
            message: state.autoRelay ? '已将终审任务发往 Gemini 编审网页，等待结论自动回传…' : '终审任务已填入 Gemini 编审网页，生成后点「② 抓回」完成终审！',
            book,
            chapterKey,
          });
          return { ok: true, paused: true, stage: 'waiting_editor_web', savedRelPath };
        }

        const dsStreamId = `stream_dsv_${Date.now()}`;
        setStatus({ running: true, stage: 'antigravity_verifying', message: `DeepSeek（${state.deepseekModel || 'deepseek-chat'}）正在执行客观终审…`, book, chapterKey });
        const dsRes = await deepseekRunner({
          ...getDeepseekConfig(state),
          prompt: consumeCarryover(book, 'antigravity', verifyPatchPrompt),
          temperature: 0.25,
          maxTokens: 3200,
          signal: abortController.signal,
          onChunk: (text) => broadcast('chat-chunk', { book, lane: 'antigravity', id: dsStreamId, text }),
        });
        const patched = parsePatchResponse(dsRes.text, normalizedUser);
        return await applyVerifyOutput(dsRes.text, 'deepseek', patched.appliedCount > 0 ? patched.patchedText : '', patched.editNotes);
      }

      const agInfo = getActiveSessionInfo(book, 'antigravity');
      const streamId = `stream_agv_${Date.now()}`;
      let agRes = null;
      let stagingRevised = '';

      if (useDirectReview) {
        const stagingRel = '.review_staging.md';
        const stagingAbs = resolveBookFile(repoPath, book, stagingRel).absPath;
        saveBookFile(repoPath, book, stagingRel, normalizedUser, { normalize: false });
        const watcher = watchFileLive(stagingAbs, normalizedUser, (cur, editCount) => {
          broadcast('editor-live-patch', {
            book,
            chapterKey,
            relPath: savedRelPath,
            content: cur,
            editCount,
            stage: 'verifying',
          });
        });
        const verifyPrompt = [
          `你是中文小说终审编辑。监制已亲手审校完 ${chapterKey}，待核查副本在：\`books/${book}/${stagingRel}\`。`,
          `【极其重要】尊重监制的有意文风与表达！只修正客观错误：错别字、漏标点、6项硬护栏冲突、明确吃书与红灯 P3/P5/P6。`,
          `【省额度原地修正】`,
          `- 若无客观问题：不要修改文件，直接输出 \`<VERDICT>PASS</VERDICT>\`。`,
          `- 若有客观问题：**直接用文件编辑工具原地修改 \`books/${book}/${stagingRel}\`**（不要修改其他文件，**严禁在回复中输出整章正文**！），并输出 \`<VERDICT>NEEDS_FIX</VERDICT>\` 与 \`<EDIT_NOTES>[{"orig":"原句","revised":"改后","category":"客观类别","reason":"简短客观原因"}]</EDIT_NOTES>\`。`,
          uncheckedGuardrails.length > 0
            ? `\n【监制尚未人工勾选的硬护栏（请重点核对）】\n${uncheckedGuardrails.join('\n')}`
            : '',
          '',
          `【prescan.py 预检摘要】`,
          scan.markdown,
          userEdits.count > 0
            ? `\n【第 5 步必做学习：监制亲手修改逐段对照（共 ${userEdits.count} 处）】\n请仔细拆解监制把原句改成了什么、体现了怎样的语感/节奏/去 AI 味偏好：\n\n${userEdits.markdown}\n`
            : '',
          '',
          `- 错题学习（最多 8 条，优先从监制修改对照提取）：<LEARNED_FIXES>[{"category":"P2","orig":"...","revised":"...","why":"..."}]</LEARNED_FIXES>。`,
          `- 正向文风规则提炼（最多 3 条）：<STYLE_INSIGHTS>["..."]</STYLE_INSIGHTS>。`,
          `- 可选标杆微样段（仅当监制改出 200–450 字亮眼段落）：<STYLE_SAMPLE>{"title":"简短亮点名","text":"段间空一行的原文"}</STYLE_SAMPLE>。`,
          verifySmartCtx.memoryBlock ? `\n【结构化长篇记忆（核对时空/伤势/道具/伏笔）】\n${verifySmartCtx.memoryBlock}\n` : '',
          verifySmartCtx.bibleBlock ? `\n【故事圣经关键护栏】\n${verifySmartCtx.bibleBlock}\n` : '',
          verifySmartCtx.voicesBlock ? `\n【出场角色声纹】\n${verifySmartCtx.voicesBlock}\n` : '',
          promptCtx.auditChecklistBlock ? `\n【外挂包审稿反穿帮红线与文风防写歪对照】\n${promptCtx.auditChecklistBlock}\n` : '',
          `- 若判 PASS，请顺便输出本章结构化记忆增量（供长篇防吃书自动归档）：<MEMORY_UPDATE>{"currentTime":"...","currentLocation":"...","activeCast":["角色A"],"characterStates":[{"name":"角色A","location":"...","status":"...","injuries":"...","inventory":"...","knows":"...","doesNotKnow":"..."}],"foreshadowing":[{"id":"F01","summary":"...","status":"open","doNotReveal":"..."}],"chapterSummary":{"title":"...","time":"...","location":"...","summary":"一句话梗概","cost":"本章代价","hook":"章尾钩子","characters":["角色A"]}}</MEMORY_UPDATE>（仅填本章实际发生变化的字段）。`,
          `- 若判 PASS，请顺便提供 3–4 个贴合本书调性的章节名建议（只写章名本身，不带序号，不写 AI 腔）${existingFinalSamples.length ? `，参考近期定稿命名：${existingFinalSamples.join('、')}` : ''}：<TITLE_SUGGESTIONS>["章名1","章名2","章名3"]</TITLE_SUGGESTIONS>。`,
        ]
          .filter(Boolean)
          .join('\n');

        try {
          const baseToolStep = makeToolStepHandler(book, chapterKey, state.agyModel);
          agRes = await agyRunner({
            prompt: consumeCarryover(book, 'antigravity', verifyPrompt),
            cwd: repoPath,
            model: state.agyModel,
            ...getAgyOrchestratorOpts(state),
            customPath: state.agyPath,
            resumeSessionId: agInfo.sessionId,
            allowTools: true,
            signal: abortController.signal,
            onToolStep: (toolName, info) => {
              watcher.checkNow();
              baseToolStep(toolName, info);
            },
            onChunk: (text) => {
              broadcast('chat-chunk', { book, lane: 'antigravity', id: streamId, text });
            },
          });
          if (fs.existsSync(stagingAbs)) {
            const after = fs.readFileSync(stagingAbs, 'utf-8').replace(/^\uFEFF/, '');
            if (after.trim() && after.trim() !== normalizedUser.trim()) {
              stagingRevised = normalizeNovelText(after, { trailingNewline: false });
            }
          }
          // Defensive fallback: if the model edited savedRelPath instead of .review_staging.md
          if (!stagingRevised) {
            try {
              const diskSaved = readBookFile(repoPath, book, savedRelPath).content.replace(/^\uFEFF/, '');
              if (diskSaved.trim() && diskSaved.trim() !== normalizedUser.trim()) {
                stagingRevised = normalizeNovelText(diskSaved, { trailingNewline: false });
                saveBookFile(repoPath, book, savedRelPath, normalizedUser, { normalize: false });
              }
            } catch {
              // ignore fallback read error
            }
          }
        } finally {
          watcher.stop();
          try {
            if (fs.existsSync(stagingAbs)) fs.unlinkSync(stagingAbs);
          } catch {
            // ignore cleanup error
          }
        }
      } else {
        const verifyPrompt = [
          `你是中文小说终审编辑。监制已亲手审校完 ${chapterKey}（${savedRelPath}），现在执行「完成审查」客观问题核查。`,
          `【极其重要】尊重监制的有意文风与表达！只修正客观错误：错别字、漏标点、6项硬护栏冲突（跨夜时间线/道具武器守恒/载具生理自洽/文书封缄/视角边界禁读心/跨章成语脱困黏连）、明确的设定吃书与红灯 P3/P5/P6。如果没有客观问题，必须直接判 PASS！`,
          uncheckedGuardrails.length > 0
            ? `\n【监制尚未人工勾选的硬护栏（请重点核对）】\n${uncheckedGuardrails.join('\n')}`
            : '',
          '',
          `【prescan.py 预检摘要】`,
          scan.markdown,
          userEdits.count > 0
            ? `\n【第 5 步必做学习：监制亲手修改逐段对照（共 ${userEdits.count} 处）】\n请仔细拆解监制把原句改成了什么、体现了怎样的语感/节奏/去 AI 味偏好：\n\n${userEdits.markdown}\n`
            : '',
          '',
          `【监制审校后全文】`,
          '```text',
          normalizedUser,
          '```',
          '',
          `【严格输出格式】`,
          `- 无客观问题：<VERDICT>PASS</VERDICT>`,
          `- 存在客观问题：<VERDICT>NEEDS_FIX</VERDICT>，并在 <REVISED_TEXT>...</REVISED_TEXT> 输出修正后全文（段间严格空一行），同时在 <EDIT_NOTES>...</EDIT_NOTES> 输出 JSON 数组 [{"orig":"原句","revised":"改后","category":"客观类别","reason":"简短客观原因"}]。`,
          `- 错题学习（最多 8 条，优先从上方「监制亲手修改逐段对照」提取）：<LEARNED_FIXES>[{"category":"P2","orig":"...","revised":"...","why":"..."}]</LEARNED_FIXES>。`,
          `- 正向文风规则提炼（最多 3 条，写具体怎么写，不堆禁止词）：<STYLE_INSIGHTS>["..."]</STYLE_INSIGHTS>。`,
          `- 可选标杆微样段（仅当监制改出明显出彩的 200–450 字连续段落时输出）：<STYLE_SAMPLE>{"title":"简短亮点名","text":"段间空一行的原文"}</STYLE_SAMPLE>。`,
          `- 若判 PASS，请顺便提供 3–4 个贴合本书调性的章节名建议（只写章名本身，不带序号）${existingFinalSamples.length ? `，参考近期定稿命名：${existingFinalSamples.join('、')}` : ''}：<TITLE_SUGGESTIONS>["章名1","章名2","章名3"]</TITLE_SUGGESTIONS>。`,
        ]
          .filter(Boolean)
          .join('\n');

        agRes = await agyRunner({
          prompt: consumeCarryover(book, 'antigravity', verifyPrompt),
          cwd: repoPath,
          model: state.agyModel,
          ...getAgyOrchestratorOpts(state),
          customPath: state.agyPath,
          resumeSessionId: agInfo.sessionId,
          allowTools: false,
          signal: abortController.signal,
          onToolStep: makeToolStepHandler(book, chapterKey, state.agyModel),
          onChunk: (text) => {
            broadcast('chat-chunk', { book, lane: 'antigravity', id: streamId, text });
          },
        });
      }
      saveSessionId(book, 'agySessionId', agRes.sessionId);

      const verdictRaw = extractTag(agRes.text, 'VERDICT').toUpperCase();
      const isPass =
        verdictRaw === 'PASS' ||
        (!verdictRaw.includes('NEEDS_FIX') && !stagingRevised && !extractTag(agRes.text, 'REVISED_TEXT'));

      const learned = parseJsonArrayTag(agRes.text, 'LEARNED_FIXES');
      let fixesLogged = 0;
      for (const item of learned.slice(0, 8)) {
        if (item?.orig && item?.revised && item?.why) {
          const ok = await logFix({
            repoPath,
            slug: book,
            chapter: chapterKey,
            category: item.category || 'P2',
            orig: item.orig,
            revised: item.revised,
            why: item.why,
          }).then(() => true).catch(() => false);
          if (ok) fixesLogged++;
        }
      }

      const rawInsights = parseJsonArrayTag(agRes.text, 'STYLE_INSIGHTS');
      const rawSample = parseJsonObjectTag(agRes.text, 'STYLE_SAMPLE');
      const styleRes = appendStyleLearning({
        repoPath,
        slug: book,
        chapterKey,
        insights: rawInsights.slice(0, 3),
        sample: rawSample,
      });

      const exprStatus = parseExpressionLog(repoPath, book);
      const learningSummary = {
        userEditCount: userEdits.count,
        fixesLogged,
        insightsAdded: styleRes.insightsAdded,
        sampleAdded: styleRes.sampleAdded,
        expressionTotal: exprStatus.total,
        needsDistill: exprStatus.needsDistill,
      };
      if (exprStatus.needsDistill) {
        broadcast('distill-recommended', { book, total: exprStatus.total });
      }

      const suggestedTitles = parseJsonArrayTag(agRes.text, 'TITLE_SUGGESTIONS')
        .map((t) => String(t || '').replace(/^[\d\-–—.\s《》]+/, '').replace(/[《》]+$/g, '').trim())
        .filter((t) => t.length >= 2 && t.length <= 28)
        .slice(0, 4);

      if (isPass) {
        const rawMemoryUpdate = parseJsonObjectTag(agRes.text, 'MEMORY_UPDATE');
        const memRes = rawMemoryUpdate
          ? mergeMemoryUpdate(repoPath, book, chapterKey, rawMemoryUpdate)
          : { updated: false };
        learningSummary.memoryUpdated = memRes.updated;
        if (deferFinalize) {
          appendChat(
            book,
            'antigravity',
            makeMsg('assistant', agRes.text, {
              kind: 'verdict_pass_pending_title',
              nextSeq: nextSeq.padded,
              suggestedTitles,
              learningSummary,
            })
          );
          broadcast('review-ready-to-finalize', {
            book,
            chapterKey,
            savedRelPath,
            content: normalizedUser,
            nextSeq: nextSeq.padded,
            suggestedTitles,
            defaultFilename: targetFinalFilename || `${nextSeq.padded}.md`,
            alsoExportDesktop: shouldExportDesktop,
            learningSummary,
          });
          activeRun = null;
          setStatus({ running: false, stage: 'done', message: `终审通过！请选择或确认章名后入库 ${nextSeq.padded}`, book, chapterKey });
          return {
            verdict: 'PASS',
            deferred: true,
            savedRelPath,
            nextSeq: nextSeq.padded,
            suggestedTitles,
            learningSummary,
          };
        }

        const fin = finalizeChapter({
          repoPath,
          desktopExportDir: state.desktopExportDir,
          slug: book,
          sourceRelPath: savedRelPath,
          targetFilename: finalName,
          contentOverride: normalizedUser,
          stripLeadingTitle: true,
          alsoExportDesktop: shouldExportDesktop,
          overwriteDesktop: false,
        });

        updateState((s) => {
          if (!s.chapterLinks[book]) s.chapterLinks[book] = {};
          s.chapterLinks[book][chapterKey] = finalName;
          return s;
        });

        appendChat(
          book,
          'antigravity',
          makeMsg('assistant', agRes.text, {
            kind: 'verdict_pass',
            finalRelPath: fin.needsOverwriteConfirm ? '' : fin.finalRelPath,
            suggestedTitles,
            learningSummary,
          })
        );

        if (fin.needsOverwriteConfirm) {
          broadcast('desktop-overwrite-confirm', {
            book,
            chapterKey,
            sourceRelPath: savedRelPath,
            targetFilename: finalName,
            content: normalizedUser,
            existingPath: fin.existingPath,
            diffSummary: fin.diffSummary,
          });
        } else {
          broadcast('review-passed', {
            book,
            chapterKey,
            sourceRelPath: savedRelPath,
            finalRelPath: fin.finalRelPath,
            exportedPath: fin.exportedPath,
            cjkChars: fin.cjkChars,
            content: normalizedUser,
            learningSummary,
          });
        }

        activeRun = null;
        setStatus({ running: false, stage: 'done', message: `终审通过，已落入 ${finalName}`, book, chapterKey });
        return { verdict: 'PASS', finalized: fin, savedRelPath, targetFinalFilename: finalName, suggestedTitles, learningSummary };
      }

      const editNotes = parseJsonArrayTag(agRes.text, 'EDIT_NOTES');
      let revisedText = stagingRevised;
      if (!revisedText) {
        const patchedFallback = parsePatchResponse(agRes.text, normalizedUser);
        if (patchedFallback.appliedCount > 0 && patchedFallback.patchedText.trim() !== normalizedUser.trim()) {
          revisedText = patchedFallback.patchedText;
        } else {
          revisedText = extractRevisedText(agRes.text, normalizedUser);
        }
      }
      if (revisedText.trim() === normalizedUser.trim() && Array.isArray(editNotes) && editNotes.length > 0) {
        let patchedByNotes = normalizedUser;
        for (const note of editNotes) {
          const orig = typeof note?.orig === 'string' ? note.orig : '';
          const rev = typeof note?.revised === 'string' ? note.revised : '';
          if (orig && rev && orig !== rev && patchedByNotes.includes(orig)) {
            const firstIdx = patchedByNotes.indexOf(orig);
            const secondIdx = patchedByNotes.indexOf(orig, firstIdx + 1);
            if (secondIdx === -1) {
              patchedByNotes = patchedByNotes.slice(0, firstIdx) + rev + patchedByNotes.slice(firstIdx + orig.length);
            }
          }
        }
        if (patchedByNotes.trim() !== normalizedUser.trim()) {
          revisedText = normalizeNovelText(patchedByNotes, { trailingNewline: false });
        }
      }
      const diff = enrichHunksWithNotes(diffParagraphs(normalizedUser, revisedText), editNotes);
      const editCount = diff.summary.modified + diff.summary.added + diff.summary.removed;

      appendChat(
        book,
        'antigravity',
        makeMsg('assistant', agRes.text, {
          kind: 'verdict_fix',
          editCount,
          learningSummary,
        })
      );

      if (editCount > 0) {
        broadcast('review-revisions', {
          book,
          chapterKey,
          savedRelPath,
          targetFinalFilename: finalName,
          userContent: normalizedUser,
          revisedText,
          diff,
          prescan: scan,
          learningSummary,
        });
        setStatus({
          running: false,
          stage: 'done',
          message: `反重力发现 ${editCount} 处客观修改，已在编辑区高亮等待你确认`,
          book,
          chapterKey,
        });
      } else {
        setStatus({
          running: false,
          stage: 'done',
          message: '反重力标记需修正但未产出可定位的正文改动，请查看右侧具体说明',
          book,
          chapterKey,
        });
      }

      activeRun = null;
      return { verdict: 'NEEDS_FIX', savedRelPath, targetFinalFilename: finalName, revisedText, diff, prescan: scan, learningSummary };
    } catch (err) {
      const quotaHit = handleAgyFailure(err, {
        kind: 'verify_review',
        book,
        chapterKey,
        args: {
          book,
          chapterKey,
          content: normalizedUser,
          prevRelPath,
          targetFinalFilename,
          alsoExportDesktop,
          guardrailsChecked,
          baselineContent,
          deferFinalize,
        },
      });
      activeRun = null;
      setStatus({
        running: false,
        stage: 'error',
        message: quotaHit ? '反重力额度已耗尽，可一键交接至双 Web 模式（Gemini 编审网页）' : err?.message || String(err),
        book,
        chapterKey,
      });
      throw err;
    }
  }

  async function sendDirectChat({ book, target = 'antigravity', message, resetSession = false, editorContext = null }) {
    const state = loadState();
    const repoPath = state.repoPath;
    const directIntent = detectNewChapterIntent(message);

    // Smart auto-route: typing "写下一章 / 写第二章" in Antigravity chat triggers new-chapter relay automatically
    if (target === 'antigravity' && directIntent.isNewChapter && !resetSession) {
      return await startDraftRelay({
        book,
        chapterKey: directIntent.explicitKey || 'ch_new',
        autoNewChapter: true,
        userRequest: message,
        cleanChat: Boolean(state.defaultCleanChat),
        editorContext,
      });
    }

    if (resetSession) {
      updateBookDialogs(book, (bd) => {
        const key = target === 'gemini' ? 'activeGeminiId' : 'activeAntigravityId';
        const dlg = bd[target].find((x) => x.id === bd[key]) || bd[target][0];
        if (target === 'gemini') dlg.sessionId = '';
        else dlg.agySessionId = '';
        return bd;
      });
    }

    // FIX: In Gemini Web mode, route direct messages straight to the embedded webview / bridge!
    if (target === 'gemini' && state.geminiMode === 'web') {
      const msgObj = makeMsg('user', message, { kind: 'direct_web' });
      appendChat(book, 'gemini', msgObj);
      queueBridgePrompt(message, { book, direct: true });
      broadcast('gemini-web-fill', { prompt: message, autoSend: false });
      setStatus({ running: false, stage: 'done', message: '已将消息填入 Gemini 网页输入框，请检查后点击发送。', book, chapterKey: '' });
      return msgObj;
    }

    // Handle direct chat routed to Gemini Editor Webview (Dual-Web mode)
    if (target === 'antigravity' && state.editorEngine === 'gemini_web') {
      let bookTitle = book;
      try {
        const cfg = readBookConfig(repoPath, book);
        if (cfg?.title) bookTitle = cfg.title;
      } catch {
        // ignore
      }
      const webLiveBlock = buildLiveEditorContextBlock(editorContext, { includePatchProtocol: true });
      const basePrompt = webLiveBlock ? `${webLiveBlock}\n\n【监制本次要求】\n${message}` : message;
      const openFresh = Boolean(pendingEditorWebBrief);
      const outPrompt = pendingEditorWebBrief
        ? buildEditorWebOnboardingPrompt({ brief: pendingEditorWebBrief, bookTitle, nextTaskPrompt: basePrompt })
        : basePrompt;
      pendingEditorWebBrief = '';

      const msgObj = makeMsg('user', message, { kind: 'direct_editor_web' });
      appendChat(book, 'antigravity', msgObj);
      activeRun = {
        id: `ed_chat_${Date.now()}`,
        abortController: new AbortController(),
        book,
        chapterKey: editorContext?.chapterKey || '',
        editorWebPending: {
          kind: 'direct',
          book,
          chapterKey: editorContext?.chapterKey || '',
          relPath: editorContext?.relPath || '',
          baseContent: editorContext?.content || '',
          prompt: outPrompt,
        },
      };
      broadcast('editor-web-fill', {
        prompt: outPrompt,
        autoSend: openFresh ? Boolean(state.autoRelay) : false,
        openFreshChat: openFresh,
        kind: 'direct',
      });
      setStatus({
        running: false,
        stage: openFresh ? 'waiting_editor_web' : 'done',
        message: openFresh
          ? '已携带交接总结与提问填入 Gemini 编审网页。'
          : '已将消息填入 Gemini 编审网页输入框，请检查后点击发送。',
        book,
        chapterKey: editorContext?.chapterKey || '',
      });
      return msgObj;
    }

    const liveBlock = target === 'antigravity' ? buildLiveEditorContextBlock(editorContext, { includePatchProtocol: true }) : '';
    const kbCtx =
      target === 'antigravity'
        ? retrieveKnowledgeContext({
            repoPath,
            bookSlug: book,
            queryText: `${message}\n${editorContext?.content?.slice(0, 800) || ''}`,
            maxChars: 2600,
            maxChunks: 6,
          })
        : { chunks: [], promptBlock: '' };
    const editorEditCount =
      liveBlock && editorContext?.baselineContent
        ? buildParagraphDiffSummary(editorContext.baselineContent, editorContext.content, 5).count
        : 0;
    const contextSections = [liveBlock, kbCtx.promptBlock].filter(Boolean);
    const promptWithContext =
      contextSections.length > 0 ? `${contextSections.join('\n\n')}\n\n【监制本次提问】\n${message}` : message;
    const finalPrompt = consumeCarryover(book, target, promptWithContext);
    const info = getActiveSessionInfo(book, target);
    appendChat(
      book,
      target,
      makeMsg('user', message, {
        kind: 'direct',
        ...(editorContext?.enabled && editorContext?.relPath
          ? { editorRelPath: editorContext.relPath, editorEditCount }
          : {}),
        ...(kbCtx.chunks.length > 0 ? { kbChunks: kbCtx.chunks.length } : {}),
      })
    );
    const abortController = new AbortController();
    activeRun = { id: `chat_${Date.now()}`, abortController, book, chapterKey: '' };

    try {
      const streamId = `stream_${target}_${Date.now()}`;
      if (target === 'gemini') {
        const mode = state.geminiMode === 'api' ? 'api' : 'agy_clean';
        setStatus({ running: true, stage: 'gemini_writing', message: 'Gemini 正在回复…', book, chapterKey: '' });
        const gmRes = await geminiRunner({
          mode,
          prompt: finalPrompt,
          apiKey: state.geminiApiKey,
          geminiModel: state.geminiModel,
          agyPath: state.agyPath,
          agyModel: state.geminiAgyModel || state.agyModel,
          resumeSessionId: resetSession ? '' : info.sessionId,
          history: resetSession ? [] : info.messages.slice(-8).map((m) => ({ role: m.role === 'user' ? 'user' : 'model', text: m.text })),
          signal: abortController.signal,
          onChunk: (text) => broadcast('chat-chunk', { book, lane: 'gemini', id: streamId, text }),
        });
        saveSessionId(book, 'geminiWriterSessionId', gmRes.sessionId);
        const msg = makeMsg('assistant', gmRes.text, { kind: 'direct', model: gmRes.model });
        appendChat(book, 'gemini', msg);
        if (countCjkChars(gmRes.text) >= 400 && (directIntent.isNewChapter || extractChapterNumberFromText(gmRes.text))) {
          const files = listBookFiles(repoPath, book);
          const resolved = resolveDraftTargetChapterKey({
            files,
            requestedKey: editorContext?.chapterKey || 'ch_new',
            draftText: gmRes.text,
            userRequest: message,
            currentFileContent: editorContext?.content || '',
            isCurrentFinal: Boolean(editorContext?.isFinal),
            isCurrentDoc: Boolean(editorContext?.isDoc),
          });
          const normalized = normalizeNovelText(gmRes.text, { trailingNewline: false });
          const rawRelPath = getNextDraftVersionPath(files, resolved.chapterKey, 'raw');
          saveBookFile(repoPath, book, rawRelPath, normalized, { normalize: true });
          assignChapterToBestVolume(repoPath, book, resolved.chapterKey);
          broadcast('editor-load', {
            book,
            chapterKey: resolved.chapterKey,
            relPath: rawRelPath,
            content: normalized,
            prescan: null,
            liveEditing: false,
          });
        }
        activeRun = null;
        setStatus({ running: false, stage: 'idle', message: '就绪', book, chapterKey: '' });
        return msg;
      }

      if (target === 'antigravity' && state.editorEngine === 'deepseek') {
        setStatus({ running: true, stage: 'antigravity_prompting', message: `DeepSeek（${state.deepseekModel || 'deepseek-chat'}）正在回复…`, book, chapterKey: '' });
        const dsRes = await deepseekRunner({
          ...getDeepseekConfig(state),
          prompt: finalPrompt,
          history: info.messages.slice(-10).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text })),
          temperature: 0.5,
          maxTokens: 3200,
          signal: abortController.signal,
          onChunk: (text) => broadcast('chat-chunk', { book, lane: 'antigravity', id: streamId, text }),
        });
        const patchText = extractTag(dsRes.text, 'BIBLE_PATCH');
        const msg = makeMsg('assistant', dsRes.text, {
          kind: 'direct',
          engine: 'deepseek',
          model: dsRes.model,
          ...(patchText ? { biblePatch: { chapterKey: editorContext?.chapterKey || 'edit', patch: patchText } } : {}),
        });
        appendChat(book, 'antigravity', msg);
        activeRun = null;
        setStatus({ running: false, stage: 'idle', message: '就绪', book, chapterKey: '' });
        return msg;
      }

      setStatus({ running: true, stage: 'antigravity_prompting', message: '反重力正在回复…', book, chapterKey: '' });
      const agRes = await agyRunner({
        prompt: finalPrompt,
        cwd: repoPath,
        model: state.agyModel,
        ...getAgyOrchestratorOpts(state),
        customPath: state.agyPath,
        resumeSessionId: resetSession ? '' : info.sessionId,
        allowTools: false,
        signal: abortController.signal,
        onToolStep: makeToolStepHandler(book, '', state.agyModel),
        onChunk: (text) => broadcast('chat-chunk', { book, lane: 'antigravity', id: streamId, text }),
      });
      saveSessionId(book, 'agySessionId', agRes.sessionId);
      const patchText = extractTag(agRes.text, 'BIBLE_PATCH');
      let proposedEditCount = 0;
      if (editorContext?.relPath && editorContext?.content && String(editorContext.content).trim()) {
        const beforeText = normalizeNovelText(editorContext.content, { trailingNewline: false });
        const patched = parsePatchResponse(agRes.text, beforeText, { minFullTextRatio: 0.6 });
        if (patched.appliedCount > 0 && patched.patchedText.trim() !== beforeText.trim()) {
          const diff = enrichHunksWithNotes(diffParagraphs(beforeText, patched.patchedText), patched.editNotes);
          const editCount = diff.summary.modified + diff.summary.added + diff.summary.removed;
          if (editCount > 0) {
            proposedEditCount = editCount;
            safeAutoSnapshot(book, editorContext.relPath, beforeText, '反重力对话改稿前', 'ai_before');
            safeAutoSnapshot(book, editorContext.relPath, patched.patchedText, '反重力对话改稿后', 'ai_after');
            broadcast('review-revisions', {
              book,
              chapterKey: editorContext.chapterKey || 'ch',
              savedRelPath: editorContext.relPath,
              sourceLabel: '反重力建议修改',
              userContent: beforeText,
              revisedText: patched.patchedText,
              diff,
            });
          }
        }
      }
      const msg = makeMsg('assistant', agRes.text, {
        kind: 'direct',
        model: state.agyModel,
        ...(proposedEditCount > 0 ? { proposedEditCount } : {}),
        ...(patchText
          ? { biblePatch: { chapterKey: editorContext?.chapterKey || 'edit', patch: patchText } }
          : {}),
      });
      appendChat(book, 'antigravity', msg);
      activeRun = null;
      setStatus({
        running: false,
        stage: 'idle',
        message: proposedEditCount > 0 ? `反重力提出 ${proposedEditCount} 处修改，已在编辑区高亮等待你确认` : '就绪',
        book,
        chapterKey: '',
      });
      return msg;
    } catch (err) {
      const quotaHit =
        target === 'antigravity'
          ? handleAgyFailure(err, {
              kind: 'direct_chat',
              book,
              chapterKey: editorContext?.chapterKey || '',
              args: { book, target, message, resetSession, editorContext },
            })
          : false;
      activeRun = null;
      setStatus({
        running: false,
        stage: 'error',
        message: quotaHit ? '反重力额度已耗尽，可一键交接至双 Web 模式' : err?.message || String(err),
        book,
        chapterKey: '',
      });
      throw err;
    }
  }

  async function analyzeEditImpact({ book, editorContext }) {
    if (!editorContext || !editorContext.relPath) {
      throw new Error('当前没有打开可排查的章节文件');
    }
    const state = loadState();
    const repoPath = state.repoPath;
    const diff = buildParagraphDiffSummary(editorContext.baselineContent, editorContext.content, 20);
    const bible = readDocSnippet(repoPath, book, 'story_bible.md', 4500);
    const finals = listBookFiles(repoPath, book).finals.map((f) => f.name);
    const chapterKey = editorContext.chapterKey || 'edit';
    const impactKb = retrieveKnowledgeContext({
      repoPath,
      bookSlug: book,
      queryText: diff.markdown || editorContext.content.slice(0, 1200),
      maxChars: 2000,
      maxChunks: 5,
    });

    const userText = `请联动分析我刚对「${editorContext.relPath}」所做的 ${diff.count} 处修改，对全书记忆、后续定稿章节和下一章剧情的影响。`;
    appendChat(book, 'antigravity', makeMsg('user', userText, { kind: 'impact_analysis', editorRelPath: editorContext.relPath, editorEditCount: diff.count }));
    setStatus({
      running: true,
      stage: 'antigravity_auditing',
      message: `正在联动排查「${editorContext.relPath}」修改对记忆与后续章节的影响…`,
      book,
      chapterKey,
    });

    const prompt = [
      `你是长篇小说连续性档案编辑。监制刚刚亲手修改了 \`${editorContext.relPath}\`（共 ${diff.count} 处段落变化），请做全书跨章联动影响排查：`,
      '',
      diff.count > 0 ? `【监制本次修改逐段 Diff】\n${diff.markdown}` : `【当前文本】\n\`\`\`text\n${clipText(editorContext.content, 5000)}\n\`\`\``,
      '',
      `【现有 story_bible.md 摘要】\n${bible || '（空）'}`,
      impactKb.promptBlock || '',
      finals.length > 0 ? `【本书已有 FINAL 定稿章节列表】\n${finals.join('\n')}` : '',
      '',
      `【请简洁直白地输出以下 4 项】`,
      `1. **改动确认**：用 1–2 句概括本次改动的核心意图。`,
      `2. **需同步的记忆点**：列出 story_bible.md / character_voices.md 里必须同步修改的条目。`,
      `3. **受影响的后续章节**：列出具体文件名及需要去排查的关键词（无影响则直说“暂无明显冲突”）。`,
      `4. **下一章承接建议**：说明下一章剧情或伏笔该如何接住这次改动。`,
      `最后把可直接追加到 story_bible.md 的增量记录放在 <BIBLE_PATCH>...</BIBLE_PATCH> 标签内。`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const abortController = new AbortController();
    activeRun = { id: `imp_${Date.now()}`, abortController, book, chapterKey };

    if (state.editorEngine === 'gemini_web') {
      let bookTitle = book;
      try {
        const cfg = readBookConfig(repoPath, book);
        if (cfg?.title) bookTitle = cfg.title;
      } catch {
        // ignore
      }
      const openFresh = Boolean(pendingEditorWebBrief);
      const fullPrompt = pendingEditorWebBrief
        ? buildEditorWebOnboardingPrompt({ brief: pendingEditorWebBrief, bookTitle, nextTaskPrompt: prompt })
        : prompt;
      pendingEditorWebBrief = '';
      activeRun.editorWebPending = { kind: 'impact', book, chapterKey, editCount: diff.count, prompt: fullPrompt };
      broadcast('editor-web-fill', {
        prompt: fullPrompt,
        autoSend: Boolean(state.autoRelay),
        openFreshChat: openFresh,
        kind: 'impact',
      });
      setStatus({
        running: true,
        stage: 'waiting_editor_web',
        message: '已将改章影响排查发往 Gemini 编审网页，等待分析结果…',
        book,
        chapterKey,
      });
      return { ok: true, paused: true, stage: 'waiting_editor_web', editCount: diff.count };
    }

    try {
      const info = getActiveSessionInfo(book, 'antigravity');
      const streamId = `stream_imp_${Date.now()}`;
      const useDs = shouldUseDeepseekForChore(state);
      if (useDs) {
        setStatus({ running: true, stage: 'antigravity_prompting', message: 'DeepSeek 正在排查改动影响（省反重力额度）…', book, chapterKey });
      }
      const res = await runChoreLlm({
        prompt: useDs ? prompt : consumeCarryover(book, 'antigravity', prompt),
        cwd: repoPath,
        state,
        agyModel: state.agyModel,
        orchestrator: getAgyOrchestratorOpts(state).orchestrator,
        agyPath: state.agyPath,
        resumeSessionId: info.sessionId,
        temperature: 0.3,
        maxTokens: 2800,
        agyRunner,
        deepseekRunner,
        signal: abortController.signal,
        onChunk: (text) => broadcast('chat-chunk', { book, lane: 'antigravity', id: streamId, text }),
      });
      if (res.sessionId) saveSessionId(book, 'agySessionId', res.sessionId);
      const patchText = extractTag(res.text, 'BIBLE_PATCH');
      const biblePatch = patchText ? { chapterKey, patch: patchText } : null;
      const msg = makeMsg('assistant', res.text, {
        kind: 'impact_report',
        engine: res.engine,
        ...(biblePatch ? { biblePatch } : {}),
      });
      appendChat(book, 'antigravity', msg);
      activeRun = null;
      setStatus({ running: false, stage: 'done', message: `联动排查完成（共分析 ${diff.count} 处修改${res.engine === 'deepseek' ? ' · DeepSeek' : ''}）`, book, chapterKey });
      return { ok: true, message: msg, biblePatch, editCount: diff.count, engine: res.engine };
    } catch (err) {
      const quotaHit = handleAgyFailure(err, {
        kind: 'analyze_impact',
        book,
        chapterKey,
        args: { book, editorContext },
      });
      activeRun = null;
      setStatus({
        running: false,
        stage: 'error',
        message: quotaHit ? '反重力额度已耗尽，可一键交接至双 Web 模式（Gemini 编审网页）' : err?.message || String(err),
        book,
        chapterKey,
      });
      throw err;
    }
  }

  async function generateStoryBiblePatch({ book, chapterKey, content }) {
    const state = loadState();
    const repoPath = state.repoPath;
    const patchSmartCtx = buildSmartContextForChapter({
      repoPath,
      slug: book,
      chapterKey,
      queryText: String(content || '').slice(0, 3000),
      maxBibleChars: 4000,
      maxVoiceChars: 1200,
      maxMemoryChars: 2400,
    });
    const bible = patchSmartCtx.bibleBlock;
    const chapterText = String(content || '').trim();
    const prompt = [
      `你是长篇小说连续性档案编辑。请根据刚刚定稿的章节（${chapterKey}），对比现有 story_bible.md 与结构化记忆，提炼出**需要追加的最小增量更新**（时间线推进、道具/伤势/银钱变动、角色位置与关系变化、新埋/回收伏笔）。`,
      `不要重写整个大纲，只输出简洁、可直接追加到 story_bible.md 末尾的 Markdown 增量条目。`,
      '',
      patchSmartCtx.memoryBlock ? `【当前结构化记忆】\n${patchSmartCtx.memoryBlock}\n` : '',
      `【现有 story_bible.md 摘要】`,
      bible || '（空）',
      '',
      `【本章定稿正文（${chapterKey}）】`,
      '```text',
      chapterText.slice(0, 12000),
      '```',
      '',
      `【严格输出格式】`,
      `<SUMMARY>一句话概括本章推进的核心变化</SUMMARY>`,
      `<BIBLE_PATCH>### ${chapterKey} 定稿状态更新\n- ...</BIBLE_PATCH>`,
    ].join('\n');

    const res = await runChoreLlm({
      prompt,
      cwd: repoPath,
      state,
      agyModel: state.agyModel,
      orchestrator: getAgyOrchestratorOpts(state).orchestrator,
      agyPath: state.agyPath,
      temperature: 0.25,
      maxTokens: 2000,
      agyRunner,
      deepseekRunner,
    });
    return {
      ok: true,
      engine: res.engine,
      summary: extractTag(res.text, 'SUMMARY') || `${chapterKey} 状态增量建议`,
      patch: extractTag(res.text, 'BIBLE_PATCH') || res.text.trim(),
    };
  }

  async function distillExpressionLog({ book }) {
    const state = loadState();
    const repoPath = state.repoPath;
    const expr = readDocSnippet(repoPath, book, 'expression_log.md', 8000);
    const anchors = readDocSnippet(repoPath, book, 'style_anchors.md', 4000);
    const prompt = [
      `你是资深中文文学编辑。请从以下错题表达库（expression_log.md）中，总结蒸馏出 **3–5 条最值得沉淀的正向个人写作规则**（遵循反粉色大象：写“具体怎么写”，不堆砌“禁止/不要”）。`,
      '',
      `【错题表达库】`,
      expr || '（暂无记录）',
      '',
      `【现有文风锚点（避免重复）】`,
      anchors || '（暂无）',
      '',
      `【严格输出格式】`,
      `<DISTILLED_RULES>- **规则标题**：正向可执行说明（可附简短好例子）</DISTILLED_RULES>`,
    ].join('\n');

    const res = await runChoreLlm({
      prompt,
      cwd: repoPath,
      state,
      agyModel: state.agyModel,
      orchestrator: getAgyOrchestratorOpts(state).orchestrator,
      agyPath: state.agyPath,
      temperature: 0.3,
      maxTokens: 1600,
      agyRunner,
      deepseekRunner,
    });
    return {
      ok: true,
      engine: res.engine,
      rules: extractTag(res.text, 'DISTILLED_RULES') || res.text.trim(),
    };
  }

  async function resumeFromEditorWeb({ book, chapterKey, text }) {
    const cleanReply = String(text || '').trim();
    if (!cleanReply) throw new Error('从 Gemini 编审网页抓回的内容为空');
    const pending = activeRun?.editorWebPending || null;
    const state = loadState();
    const repoPath = state.repoPath;
    const targetBook = pending?.book || book || state.activeBook;
    const targetChapter = pending?.chapterKey || chapterKey || 'ch_new';

    if (!pending) {
      appendChat(targetBook, 'antigravity', makeMsg('assistant', cleanReply, { kind: 'direct', engine: 'gemini_web' }));
      setStatus({ running: false, stage: 'done', message: '已抓回 Gemini 编审网页回复', book: targetBook, chapterKey: targetChapter });
      return { ok: true, kind: 'direct', text: cleanReply };
    }

    if (pending.kind === 'audit') {
      const { rawRelPath, v1RelPath, normalizedRaw } = pending;
      const patched = parsePatchResponse(cleanReply, normalizedRaw);
      const auditedText = patched.patchedText;
      saveBookFile(repoPath, targetBook, v1RelPath, auditedText, { normalize: true });
      const finalScan = await runPrescan({ repoPath, slug: targetBook, relPath: v1RelPath, beforeRelPath: rawRelPath, historyRelPaths: 'auto' });
      const diff = enrichHunksWithNotes(diffParagraphs(normalizedRaw, auditedText), patched.editNotes);
      appendChat(targetBook, 'antigravity', makeMsg('assistant', cleanReply, {
        kind: 'audit',
        engine: 'gemini_web',
        rawRelPath,
        revisedRelPath: v1RelPath,
        prescanSummary: finalScan.markdown,
        editCount: diff.summary.modified + diff.summary.added + diff.summary.removed,
        patchMode: patched.mode,
      }));
      broadcast('editor-load', {
        book: targetBook,
        chapterKey: targetChapter,
        relPath: v1RelPath,
        prevRelPath: rawRelPath,
        beforeContent: normalizedRaw,
        content: auditedText,
        prescan: finalScan,
        initialDiff: diff,
        liveEditing: false,
      });
      activeRun = null;
      setStatus({ running: false, stage: 'done', message: `编审网页补丁完成（${patched.appliedCount} 处），已载入编辑区（${v1RelPath}）`, book: targetBook, chapterKey: targetChapter });
      return { ok: true, kind: 'audit', rawRelPath, revisedRelPath: v1RelPath, content: auditedText, prescan: finalScan, diff };
    }

    if (pending.kind === 'verify') {
      const { savedRelPath, normalizedUser, userEdits, scan, finalName, nextSeq, shouldExportDesktop, deferFinalize, targetFinalFilename } = pending;
      const verdictRaw = extractTag(cleanReply, 'VERDICT').toUpperCase();
      const patched = parsePatchResponse(cleanReply, normalizedUser);
      const isPass = verdictRaw === 'PASS' || (!verdictRaw.includes('NEEDS_FIX') && patched.appliedCount === 0);
      const learned = parseJsonArrayTag(cleanReply, 'LEARNED_FIXES');
      let fixesLogged = 0;
      for (const item of learned.slice(0, 8)) {
        if (item?.orig && item?.revised && item?.why) {
          const ok = await logFix({ repoPath, slug: targetBook, chapter: targetChapter, category: item.category || 'P2', orig: item.orig, revised: item.revised, why: item.why }).then(() => true).catch(() => false);
          if (ok) fixesLogged++;
        }
      }
      const styleRes = appendStyleLearning({ repoPath, slug: targetBook, chapterKey: targetChapter, insights: parseJsonArrayTag(cleanReply, 'STYLE_INSIGHTS').slice(0, 3), sample: parseJsonObjectTag(cleanReply, 'STYLE_SAMPLE') });
      const exprStatus = parseExpressionLog(repoPath, targetBook);
      const learningSummary = { userEditCount: userEdits.count, fixesLogged, insightsAdded: styleRes.insightsAdded, sampleAdded: styleRes.sampleAdded, expressionTotal: exprStatus.total, needsDistill: exprStatus.needsDistill };
      const suggestedTitles = parseJsonArrayTag(cleanReply, 'TITLE_SUGGESTIONS').map((t) => String(t || '').replace(/^[\d\-–—.\s《》]+/, '').replace(/[《》]+$/g, '').trim()).filter((t) => t.length >= 2 && t.length <= 28).slice(0, 4);

      if (isPass) {
        const rawMemoryUpdate = parseJsonObjectTag(cleanReply, 'MEMORY_UPDATE');
        if (rawMemoryUpdate) learningSummary.memoryUpdated = mergeMemoryUpdate(repoPath, targetBook, targetChapter, rawMemoryUpdate).updated;
        if (deferFinalize) {
          appendChat(targetBook, 'antigravity', makeMsg('assistant', cleanReply, { kind: 'verdict_pass_pending_title', engine: 'gemini_web', nextSeq: nextSeq.padded, suggestedTitles, learningSummary }));
          broadcast('review-ready-to-finalize', { book: targetBook, chapterKey: targetChapter, savedRelPath, content: normalizedUser, nextSeq: nextSeq.padded, suggestedTitles, defaultFilename: targetFinalFilename || `${nextSeq.padded}.md`, alsoExportDesktop: shouldExportDesktop, learningSummary });
          activeRun = null;
          setStatus({ running: false, stage: 'done', message: `终审通过！请选择或确认章名后入库 ${nextSeq.padded}`, book: targetBook, chapterKey: targetChapter });
          return { ok: true, kind: 'verify', verdict: 'PASS', deferred: true };
        }
        const fin = finalizeChapter({ repoPath, desktopExportDir: state.desktopExportDir, slug: targetBook, sourceRelPath: savedRelPath, targetFilename: finalName, contentOverride: normalizedUser, stripLeadingTitle: true, alsoExportDesktop: shouldExportDesktop, overwriteDesktop: false });
        appendChat(targetBook, 'antigravity', makeMsg('assistant', cleanReply, { kind: 'verdict_pass', engine: 'gemini_web', finalRelPath: fin.needsOverwriteConfirm ? '' : fin.finalRelPath, suggestedTitles, learningSummary }));
        if (!fin.needsOverwriteConfirm) broadcast('review-passed', { book: targetBook, chapterKey: targetChapter, sourceRelPath: savedRelPath, finalRelPath: fin.finalRelPath, exportedPath: fin.exportedPath, cjkChars: fin.cjkChars, content: normalizedUser, learningSummary });
        activeRun = null;
        setStatus({ running: false, stage: 'done', message: `终审通过，已落入 ${finalName}`, book: targetBook, chapterKey: targetChapter });
        return { ok: true, kind: 'verify', verdict: 'PASS', finalized: fin };
      }

      const revisedText = patched.appliedCount > 0 ? patched.patchedText : normalizedUser;
      const diff = enrichHunksWithNotes(diffParagraphs(normalizedUser, revisedText), patched.editNotes);
      const editCount = diff.summary.modified + diff.summary.added + diff.summary.removed;
      appendChat(targetBook, 'antigravity', makeMsg('assistant', cleanReply, { kind: 'verdict_fix', engine: 'gemini_web', editCount, learningSummary }));
      if (editCount > 0) {
        broadcast('review-revisions', { book: targetBook, chapterKey: targetChapter, savedRelPath, targetFinalFilename: finalName, userContent: normalizedUser, revisedText, diff, prescan: scan, learningSummary });
        setStatus({ running: false, stage: 'done', message: `发现 ${editCount} 处客观修改，已在编辑区高亮等待你确认`, book: targetBook, chapterKey: targetChapter });
      } else {
        setStatus({ running: false, stage: 'done', message: '标记需修正但未产出可定位的正文改动，请查看右侧具体说明', book: targetBook, chapterKey: targetChapter });
      }
      activeRun = null;
      return { ok: true, kind: 'verify', verdict: 'NEEDS_FIX', diff };
    }

    if (pending.kind === 'impact') {
      const patchText = extractTag(cleanReply, 'BIBLE_PATCH');
      const biblePatch = patchText ? { chapterKey: targetChapter, patch: patchText } : null;
      appendChat(targetBook, 'antigravity', makeMsg('assistant', cleanReply, {
        kind: 'impact_report',
        engine: 'gemini_web',
        ...(biblePatch ? { biblePatch } : {}),
      }));
      activeRun = null;
      setStatus({ running: false, stage: 'done', message: `编审网页联动排查完成（${pending.editCount || 0} 处修改）`, book: targetBook, chapterKey: targetChapter });
      return { ok: true, kind: 'impact', biblePatch, editCount: pending.editCount || 0 };
    }

    let proposedEditCount = 0;
    if (pending.kind === 'direct' && pending.baseContent && String(pending.baseContent).trim()) {
      const beforeText = normalizeNovelText(pending.baseContent, { trailingNewline: false });
      const patched = parsePatchResponse(cleanReply, beforeText, { minFullTextRatio: 0.6 });
      if (patched.appliedCount > 0 && patched.patchedText.trim() !== beforeText.trim()) {
        const diff = enrichHunksWithNotes(diffParagraphs(beforeText, patched.patchedText), patched.editNotes);
        const editCount = diff.summary.modified + diff.summary.added + diff.summary.removed;
        if (editCount > 0) {
          proposedEditCount = editCount;
          broadcast('review-revisions', {
            book: targetBook,
            chapterKey: targetChapter,
            savedRelPath: pending.relPath || '',
            sourceLabel: '编审网页建议修改',
            userContent: beforeText,
            revisedText: patched.patchedText,
            diff,
          });
        }
      }
    }

    appendChat(targetBook, 'antigravity', makeMsg('assistant', cleanReply, {
      kind: pending.kind || 'direct',
      engine: 'gemini_web',
      ...(proposedEditCount > 0 ? { proposedEditCount } : {}),
    }));
    activeRun = null;
    setStatus({
      running: false,
      stage: 'done',
      message: proposedEditCount > 0 ? `编审网页提出 ${proposedEditCount} 处修改，已在编辑区高亮等待你确认` : '编审网页已确认回复',
      book: targetBook,
      chapterKey: targetChapter,
    });
    return { ok: true, kind: pending.kind, text: cleanReply, proposedEditCount };
  }

  async function previewHandoff({
    book,
    chapterKey = '',
    fromEngine = '',
    toEngine = 'gemini_web',
    webTranscript = null,
    editorContext = null,
  }) {
    const state = loadState();
    const targetBook = book || state.activeBook;
    const agInfo = getActiveSessionInfo(targetBook, 'antigravity');
    const result = await generateHandoffBrief({
      repoPath: state.repoPath,
      book: targetBook,
      chapterKey,
      fromEngine: fromEngine || state.editorEngine || 'antigravity',
      toEngine,
      recentMessages: agInfo.messages || [],
      webTranscript,
      editorContext,
      interruptedTask: lastInterruptedTask,
      deepseekConfig: getDeepseekConfig(state),
      callDeepseek: deepseekRunner,
    });
    return { ok: true, ...result };
  }

  async function executeHandoff({
    book,
    chapterKey = '',
    fromEngine = '',
    targetEngine = 'gemini_web',
    webTranscript = null,
    editorContext = null,
    customBrief = '',
    openFreshWebChat = true,
    resumeInterrupted = true,
  }) {
    const state = loadState();
    const targetBook = book || state.activeBook;
    const prevEngine = fromEngine || state.editorEngine || 'antigravity';
    let briefResult;

    if (customBrief && customBrief.trim()) {
      briefResult = { brief: customBrief.trim(), usedDeepseek: true, charCount: customBrief.trim().length, createdAt: new Date().toISOString() };
    } else {
      const agInfo = getActiveSessionInfo(targetBook, 'antigravity');
      briefResult = await generateHandoffBrief({
        repoPath: state.repoPath,
        book: targetBook,
        chapterKey,
        fromEngine: prevEngine,
        toEngine: targetEngine,
        recentMessages: agInfo.messages || [],
        webTranscript,
        editorContext,
        interruptedTask: lastInterruptedTask,
        deepseekConfig: getDeepseekConfig(state),
        callDeepseek: deepseekRunner,
      });
    }

    try {
      saveBookFile(state.repoPath, targetBook, '.handoff_latest.md', `${briefResult.brief}\n`, { normalize: false });
    } catch {
      // ignore if book dir is read-only
    }

    updateState((s) => ({
      ...s,
      editorEngine: targetEngine,
      ...(targetEngine === 'gemini_web' && s.geminiMode === 'agy_clean' ? { geminiMode: 'web' } : {}),
    }));

    let bookTitle = targetBook;
    try {
      const cfg = readBookConfig(state.repoPath, targetBook);
      if (cfg?.title) bookTitle = cfg.title;
    } catch {
      // ignore
    }

    appendChat(
      targetBook,
      'antigravity',
      makeMsg('assistant', `【无缝交接总结 · ${prevEngine} → ${targetEngine}】\n\n${briefResult.brief}`, {
        kind: 'handoff',
        fromEngine: prevEngine,
        toEngine: targetEngine,
        usedDeepseek: briefResult.usedDeepseek,
      })
    );

    const taskToResume = resumeInterrupted && lastInterruptedTask && lastInterruptedTask.book === targetBook
      ? lastInterruptedTask
      : null;

    if (targetEngine === 'gemini_web') {
      if (taskToResume) {
        lastInterruptedTask = null;
        pendingEditorWebBrief = briefResult.brief;
        if (taskToResume.kind === 'audit_draft' && taskToResume.draftText) {
          continueFromGeminiDraft({
            book: targetBook,
            chapterKey: taskToResume.chapterKey,
            draftText: taskToResume.draftText,
            abortController: new AbortController(),
            prevRawRelPath: taskToResume.prevRawRelPath || null,
          }).catch(() => {});
          return { ok: true, ...briefResult, targetEngine, resumed: true, resumedKind: taskToResume.kind };
        }
        if (taskToResume.kind === 'start_relay' && taskToResume.args) {
          startDraftRelay(taskToResume.args).catch(() => {});
          return { ok: true, ...briefResult, targetEngine, resumed: true, resumedKind: taskToResume.kind };
        }
        if (taskToResume.kind === 'verify_review' && taskToResume.args) {
          submitUserReview(taskToResume.args).catch(() => {});
          return { ok: true, ...briefResult, targetEngine, resumed: true, resumedKind: taskToResume.kind };
        }
        if (taskToResume.kind === 'analyze_impact' && taskToResume.args) {
          analyzeEditImpact(taskToResume.args).catch(() => {});
          return { ok: true, ...briefResult, targetEngine, resumed: true, resumedKind: taskToResume.kind };
        }
        if (taskToResume.kind === 'direct_chat' && taskToResume.args) {
          sendDirectChat(taskToResume.args).catch(() => {});
          return { ok: true, ...briefResult, targetEngine, resumed: true, resumedKind: taskToResume.kind };
        }
      }

      const onboarding = buildEditorWebOnboardingPrompt({ brief: briefResult.brief, bookTitle });
      activeRun = { id: `ho_${Date.now()}`, abortController: new AbortController(), book: targetBook, chapterKey, editorWebPending: { kind: 'handoff', book: targetBook, chapterKey, prompt: onboarding } };
      broadcast('editor-web-fill', {
        prompt: onboarding,
        autoSend: Boolean(state.autoRelay),
        openFreshChat: Boolean(openFreshWebChat),
        kind: 'handoff',
      });
      setStatus({
        running: false,
        stage: 'waiting_editor_web',
        message: '已生成交接总结并填入 Gemini 编审网页，确认接管后即可继续写作',
        book: targetBook,
        chapterKey,
      });
      return { ok: true, ...briefResult, targetEngine, resumed: false };
    }

    // Carryover into DeepSeek or Antigravity
    updateBookDialogs(targetBook, (bd) => {
      const dlg = bd.antigravity.find((x) => x.id === bd.activeAntigravityId) || bd.antigravity[0];
      dlg.carryoverContext = briefResult.brief;
      dlg.carryoverInjected = false;
      dlg.updatedAt = new Date().toISOString();
      return bd;
    });

    if (taskToResume && targetEngine === 'deepseek') {
      lastInterruptedTask = null;
      if (taskToResume.kind === 'audit_draft' && taskToResume.draftText) {
        continueFromGeminiDraft({
          book: targetBook,
          chapterKey: taskToResume.chapterKey,
          draftText: taskToResume.draftText,
          abortController: new AbortController(),
          prevRawRelPath: taskToResume.prevRawRelPath || null,
        }).catch(() => {});
        return { ok: true, ...briefResult, targetEngine, resumed: true, resumedKind: taskToResume.kind };
      }
      if (taskToResume.kind === 'start_relay' && taskToResume.args) {
        startDraftRelay(taskToResume.args).catch(() => {});
        return { ok: true, ...briefResult, targetEngine, resumed: true, resumedKind: taskToResume.kind };
      }
    }

    setStatus({
      running: false,
      stage: 'done',
      message: `已无缝切换编审引擎至 ${targetEngine}（交接总结已注入上下文）`,
      book: targetBook,
      chapterKey,
    });
    return { ok: true, ...briefResult, targetEngine, resumed: false };
  }

  async function runSelectionAction({
    book,
    relPath = '',
    chapterKey = '',
    mode = 'critique',
    selectedText = '',
    beforeContext = '',
    afterContext = '',
    instruction = '',
    includeContext = true,
    useSession = false,
    engine = 'auto',
    model = '',
  }) {
    const cleanSelected = String(selectedText || '');
    if (!cleanSelected.trim()) {
      throw new Error('请先在编辑区选中需要处理的文字');
    }
    const state = loadState();
    const repoPath = state.repoPath;
    const hasDeepseek = Boolean(state.deepseekApiKey && state.deepseekApiKey.trim());
    let chosenEngine = engine;
    if (chosenEngine !== 'deepseek' && chosenEngine !== 'antigravity') {
      if (mode === 'critique' && shouldUseDeepseekForChore(state)) {
        chosenEngine = 'deepseek';
      } else if (state.editorEngine === 'deepseek') {
        chosenEngine = 'deepseek';
      } else if (state.editorEngine === 'antigravity') {
        chosenEngine = 'antigravity';
      } else {
        chosenEngine = hasDeepseek ? 'deepseek' : 'antigravity';
      }
    }
    if (chosenEngine === 'deepseek' && !hasDeepseek) {
      throw new Error('未配置 DeepSeek API Key，请切换到反重力或先在设置中填写 Key');
    }

    const beforeSnippet = includeContext && beforeContext ? clipText(String(beforeContext).trim(), 150) : '';
    const afterSnippet = includeContext && afterContext ? clipText(String(afterContext).trim(), 150) : '';
    const ctxBlock =
      beforeSnippet || afterSnippet
        ? [
            '【仅供理解指代与接气的相邻句（不要修改、不要输出）】',
            beforeSnippet ? `前句：${beforeSnippet}` : '',
            afterSnippet ? `后句：${afterSnippet}` : '',
            '',
          ]
            .filter(Boolean)
            .join('\n')
        : '';

    const isRewrite = mode === 'rewrite';
    const userInstruction = String(instruction || '').trim() || (isRewrite ? '自然去AI味、保留原意与人称、语言干脆落地' : '');

    const prompt = isRewrite
      ? [
          '你是中文小说精修编辑。这是一个省额度局部改写微任务，请只改写下面【待改写片段】。',
          ctxBlock,
          '【待改写片段】',
          cleanSelected,
          '',
          `【修改要求】${userInstruction}`,
          '【严格输出格式】',
          '- 把改写后的片段完整放在 `<SELECTION_REPLACE>...</SELECTION_REPLACE>` 内。',
          '- 严禁把前句/后句放进标签内，也不要复述解释。',
          '- 可在末尾附一行 `<REASON>不超过25字的修改理由</REASON>`。',
        ]
          .filter(Boolean)
          .join('\n')
      : [
          '你是资深中文小说编辑。这是一个省额度局部诊断微任务，请只点评下面【选中片段】，不要客套、不要复述全文。',
          ctxBlock,
          '【选中片段】',
          cleanSelected,
          userInstruction ? `\n【监制关注点】${userInstruction}` : '',
          '',
          '请用简短精炼的中文（不超过200字）直接给出：1）主要问题（AI味/节奏/逻辑/人设口吻等）；2）1～2条具体可执行的修改方向。',
        ]
          .filter(Boolean)
          .join('\n');

    const info = useSession ? getActiveSessionInfo(book, 'antigravity') : { sessionId: '', messages: [] };
    let rawText = '';
    let usedModel = '';

    if (chosenEngine === 'deepseek') {
      const dsRes = await deepseekRunner({
        ...getDeepseekConfig(state),
        prompt,
        history: useSession ? info.messages.slice(-6).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text })) : [],
        temperature: isRewrite ? 0.55 : 0.4,
        maxTokens: 1200,
      });
      rawText = String(dsRes.text || '').trim();
      usedModel = dsRes.model || state.deepseekModel || 'deepseek-chat';
    } else {
      const agRes = await agyRunner({
        prompt,
        cwd: repoPath,
        model: model || state.agyModel,
        ...getAgyOrchestratorOpts(state),
        customPath: state.agyPath,
        resumeSessionId: useSession ? info.sessionId : '',
        allowTools: false,
      });
      rawText = String(agRes.text || '').trim();
      usedModel = model || state.agyModel || '';
    }

    if (!isRewrite) {
      return {
        ok: true,
        mode: 'critique',
        engine: chosenEngine,
        model: usedModel,
        critique: rawText,
        estimatedInputChars: prompt.length,
        relPath,
        chapterKey,
      };
    }

    const extracted = extractTag(rawText, 'SELECTION_REPLACE');
    const reason = extractTag(rawText, 'REASON').trim();
    let revisedText = extracted
      ? extracted.replace(/^\r?\n/, '').replace(/\r?\n$/, '')
      : rawText
          .replace(/<REASON>[\s\S]*?<\/REASON>/gi, '')
          .replace(/```(?:text|markdown|md)?\s*/gi, '')
          .replace(/```/g, '')
          .trim();

    if (!revisedText) revisedText = cleanSelected;

    return {
      ok: true,
      mode: 'rewrite',
      engine: chosenEngine,
      model: usedModel,
      originalText: cleanSelected,
      revisedText,
      reason,
      inline: computeInlineDiff(cleanSelected, revisedText),
      estimatedInputChars: prompt.length,
      relPath,
      chapterKey,
    };
  }

  return {
    getStatus,
    getInterruptedTask,
    abortRun,
    startDraftRelay,
    confirmAndSendPrompt,
    resumeWithGeminiDraft,
    resumeFromEditorWeb,
    submitUserReview,
    sendDirectChat,
    analyzeEditImpact,
    generateStoryBiblePatch,
    distillExpressionLog,
    previewHandoff,
    executeHandoff,
    runSelectionAction,
  };
}
