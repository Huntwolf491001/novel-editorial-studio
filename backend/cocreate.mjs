/**
 * 4-Step New Book Co-Creation Engine (v2.1).
 * 1) User selects Tier-2 packs + Tier-3 style pack + optional global KBs.
 * 2) Multi-turn chat with Antigravity guided by pack `cocreate_questions`.
 * 3) Materializes full v2.0 book workspace (book_config, story_bible, character_voices,
 *    volumes.json, outlines/ch01..ch03.md, memory/state.json, _gemini_notebook_pack.md).
 * 4) Seeds default Antigravity dialog `carryoverContext` so Chapter 1 continues seamlessly.
 */

import fs from 'node:fs';
import path from 'node:path';
import { isQuotaExhaustedError, runAgyPrompt } from './agy.mjs';
import { initBook, resolveBookDir } from './core.mjs';
import { callDeepseekApi } from './deepseek.mjs';
import { exportBookKnowledgeBundle, listKbDocs, readKbDoc } from './knowledge.mjs';
import { saveBookMemory } from './memory.mjs';
import { resolveBookPackBundle } from './packs.mjs';
import { loadState, updateBookDialogs } from './state.mjs';
import { saveVolumeConfig } from './volumes.mjs';

function extractTag(text, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = String(text || '').match(re);
  return m ? m[1].trim() : '';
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

function getSelectedKbSnippet(repoPath, kbSlugs = [], maxChars = 1800) {
  if (!Array.isArray(kbSlugs) || kbSlugs.length === 0) return '';
  const parts = [];
  let used = 0;
  for (const slug of kbSlugs) {
    let docs = [];
    try {
      docs = listKbDocs(repoPath, 'global', slug);
    } catch {
      continue;
    }
    for (const d of docs.slice(0, 3)) {
      if (used >= maxChars) break;
      try {
        const read = readKbDoc(repoPath, 'global', slug, d.name);
        const take = Math.min(read.content.length, Math.max(200, maxChars - used));
        const snippet = read.content.slice(0, take).trim();
        if (snippet) {
          parts.push(`[知识库 ${slug}/${d.name}]\n${snippet}`);
          used += snippet.length;
        }
      } catch {
        // ignore
      }
    }
  }
  return parts.join('\n\n');
}

function formatConversation(history = []) {
  return history
    .filter((m) => m && typeof m.text === 'string' && m.text.trim())
    .slice(-12)
    .map((m) => `${m.role === 'user' ? '【监制】' : '【反重力策划】'}\n${m.text.trim()}`)
    .join('\n\n');
}

export async function runCocreateTurn({
  repoPath,
  agyRunner = runAgyPrompt,
  deepseekRunner = callDeepseekApi,
  editorEngine = 'antigravity',
  deepseekConfig = null,
  agyModel = '',
  orchestrator = null,
  agyPath = '',
  title = '',
  packs = [],
  stylePack = '',
  knowledgeBases = [],
  premise = '',
  history = [],
  userMessage = '',
}) {
  const bundle = resolveBookPackBundle(repoPath, { packs, style_pack: stylePack });
  const kbSnippet = getSelectedKbSnippet(repoPath, knowledgeBases, 1800);
  const convText = formatConversation(history);

  const questionsBlock =
    bundle.cocreateQuestions.length > 0
      ? bundle.cocreateQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')
      : '1. 核心卖点与主角眼下面临的最紧迫危机是什么？\n2. 冲突从哪里长出来，第一卷结局会付出什么代价？';

  const prompt = [
    `你是资深中文小说策划编辑，正在和监制共创一本新书《${title || '未命名新书'}》的大纲骨架。`,
    `沟通要求：直接务实、少空话、不写鸡汤总结。先帮监制把脑洞收拢成可写长篇的冲突网与黄金三章，再针对关键缺口提 2–3 个具体选择题。`,
    '',
    `【已选三层配置】`,
    bundle.writerGuidanceBlock || '（通用中文长篇）',
    '',
    `【外挂包建议重点敲定的设计问题】`,
    questionsBlock,
    kbSnippet ? `\n【已挂载全局知识库摘要】\n${kbSnippet}` : '',
    premise ? `\n【监制初始脑洞】\n${premise}` : '',
    convText ? `\n【此前共创讨论】\n${convText}` : '',
    userMessage ? `\n【监制本轮发言】\n${userMessage}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  let res;
  if (editorEngine === 'deepseek' && deepseekConfig?.apiKey) {
    res = await deepseekRunner({
      apiKey: deepseekConfig.apiKey,
      baseUrl: deepseekConfig.baseUrl,
      model: deepseekConfig.model || 'deepseek-chat',
      prompt,
      temperature: 0.65,
      maxTokens: 2500,
    });
  } else {
    try {
      res = await agyRunner({
        prompt,
        cwd: repoPath,
        model: agyModel,
        orchestrator: orchestrator || undefined,
        customPath: agyPath,
        allowTools: false,
      });
    } catch (err) {
      if (isQuotaExhaustedError(err) && deepseekConfig?.apiKey) {
        res = await deepseekRunner({
          apiKey: deepseekConfig.apiKey,
          baseUrl: deepseekConfig.baseUrl,
          model: deepseekConfig.model || 'deepseek-chat',
          prompt,
          temperature: 0.65,
          maxTokens: 2500,
        });
      } else {
        throw err;
      }
    }
  }

  return {
    ok: true,
    reply: String(res.text || '').trim(),
    cocreateQuestions: bundle.cocreateQuestions,
  };
}

function atomicWrite(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.studio.tmp`;
  fs.writeFileSync(tmp, content, 'utf-8');
  fs.renameSync(tmp, filePath);
}

export async function materializeBookBlueprint({
  repoPath,
  agyRunner = runAgyPrompt,
  agyModel = '',
  orchestrator = null,
  agyPath = '',
  slug,
  title,
  packs = [],
  stylePack = '',
  knowledgeBases = [],
  writerModel = 'Gemini Neon high (Gemini App)',
  platform = '番茄小说',
  premise = '',
  conversation = [],
  directBlueprint = null,
}) {
  // 1. Scaffold complete v2.0 workspace with pack scaffolding & style pack cold-start anchors
  await initBook({
    repoPath,
    slug,
    title,
    packs,
    stylePack,
    knowledgeBases,
    writerModel,
    platform,
  });

  const bookDir = resolveBookDir(repoPath, slug);
  const bundle = resolveBookPackBundle(repoPath, { packs, style_pack: stylePack });

  // 2. Ask Antigravity to synthesize structured blueprint (unless passed directly by test/caller)
  let blueprint = directBlueprint;
  if (!blueprint) {
    const convText = formatConversation(conversation);
    const synthPrompt = [
      `请将以下新书《${title}》的共创讨论汇总成一份可直接落盘的 JSON 蓝图，严格包裹在 <BOOK_BLUEPRINT>...</BOOK_BLUEPRINT> 标签内，不要在 JSON 外写多余废话。`,
      '',
      bundle.writerGuidanceBlock ? `【三层配置约束】\n${bundle.writerGuidanceBlock}` : '',
      premise ? `【初始脑洞】\n${premise}` : '',
      convText ? `【共创对话记录】\n${convText}` : '',
      '',
      `【JSON Schema 示例】`,
      `{
  "oneLinePitch": "一句话主线",
  "tone": "核心情绪基调",
  "requiredNames": ["主角名", "核心配角名"],
  "requiredTerms": ["核心地名", "关键设定词"],
  "volumes": [{"id": "vol_1", "title": "第一卷 · 卷名", "rangeStart": 1, "rangeEnd": 30}],
  "storyBibleExtra": "## 主线与核心冲突\\n...\\n\\n## 第一卷大纲\\n...",
  "characterVoicesExtra": "### 【主角名】（身份）\\n- 声纹：...\\n- 人设红线：...\\n- 信息边界：...",
  "outlines": [
    {"chapterKey": "ch01", "title": "第 1 章", "content": "# ch01 细纲\\n- 视角：...\\n- 前300字抓手：...\\n- 核心冲突与代价：...\\n- 章尾钩子：..."}
  ],
  "initialMemory": {
    "currentTime": "开篇时间点",
    "currentLocation": "开篇地点",
    "activeCast": ["主角名"],
    "characterStates": [{"name": "主角名", "location": "...", "status": "...", "injuries": "无", "inventory": "...", "knows": "...", "doesNotKnow": "..."}],
    "foreshadowing": [{"id": "F01", "summary": "...", "plantedChapter": "ch01", "status": "open", "doNotReveal": "..."}]
  }
}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const res = await agyRunner({
      prompt: synthPrompt,
      cwd: repoPath,
      model: agyModel,
      orchestrator: orchestrator || undefined,
      customPath: agyPath,
      allowTools: false,
    });
    blueprint = parseJsonObjectTag(res.text, 'BOOK_BLUEPRINT') || {
      oneLinePitch: premise || `《${title}》`,
      volumes: [{ id: 'vol_1', title: '第一卷 · 起局', rangeStart: 1, rangeEnd: 30 }],
      storyBibleExtra: res.text.trim(),
    };
  }

  const createdFiles = ['book_config.json', 'story_bible.md', 'character_voices.md', 'style_anchors.md', 'expression_log.md'];

  // 3a. Update book_config.json guardrails
  const cfgPath = path.join(bookDir, 'book_config.json');
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8').replace(/^\uFEFF/, ''));
    if (Array.isArray(blueprint.requiredNames) && blueprint.requiredNames.length) {
      cfg.required_names = [...new Set(blueprint.requiredNames.map((x) => String(x || '').trim()).filter(Boolean))];
    }
    if (Array.isArray(blueprint.requiredTerms) && blueprint.requiredTerms.length) {
      cfg.required_terms = [...new Set(blueprint.requiredTerms.map((x) => String(x || '').trim()).filter(Boolean))];
    }
    atomicWrite(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  } catch {
    // keep default config
  }

  // 3b. Append co-created blueprint into story_bible.md & character_voices.md
  if (blueprint.storyBibleExtra || blueprint.oneLinePitch || blueprint.tone) {
    const biblePath = path.join(bookDir, 'story_bible.md');
    const existing = fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '');
    const addendum = [
      '',
      '---',
      '',
      '## 开书共创定案（Co-Created Blueprint）',
      blueprint.oneLinePitch ? `- **一句话主线**：${blueprint.oneLinePitch}` : '',
      blueprint.tone ? `- **核心情绪基调**：${blueprint.tone}` : '',
      blueprint.storyBibleExtra ? `\n${String(blueprint.storyBibleExtra).trim()}` : '',
      '',
    ]
      .filter((x) => x !== undefined)
      .join('\n');
    atomicWrite(biblePath, existing.trimEnd() + '\n' + addendum);
  }

  if (blueprint.characterVoicesExtra) {
    const voicePath = path.join(bookDir, 'character_voices.md');
    const existing = fs.readFileSync(voicePath, 'utf-8').replace(/^\uFEFF/, '');
    atomicWrite(
      voicePath,
      `${existing.trimEnd()}\n\n---\n\n## 开书共创角色档案\n\n${String(blueprint.characterVoicesExtra).trim()}\n`
    );
  }

  // 3c. Save volumes.json
  const volList = Array.isArray(blueprint.volumes) && blueprint.volumes.length > 0
    ? blueprint.volumes
    : [{ id: 'vol_1', title: '第一卷 · 起局', rangeStart: 1, rangeEnd: 30, chapterKeys: [] }];
  saveVolumeConfig(repoPath, slug, {
    volumes: volList.map((v, idx) => ({
      id: String(v.id || `vol_${idx + 1}`),
      title: String(v.title || `第 ${idx + 1} 卷`),
      rangeStart: typeof v.rangeStart === 'number' ? v.rangeStart : null,
      rangeEnd: typeof v.rangeEnd === 'number' ? v.rangeEnd : null,
      chapterKeys: Array.isArray(v.chapterKeys) ? v.chapterKeys : [],
    })),
  });
  createdFiles.push('volumes.json');

  // 3d. Write initial chapter outlines (outlines/ch01.md ..)
  const firstOutlines = Array.isArray(blueprint.outlines) ? blueprint.outlines : [];
  for (const out of firstOutlines.slice(0, 6)) {
    const key = String(out?.chapterKey || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const body = String(out?.content || '').trim();
    if (!key || !body) continue;
    const rel = `outlines/${key}.md`;
    atomicWrite(path.join(bookDir, rel), body + '\n');
    createdFiles.push(rel);
  }

  // 3e. Write initial memory/state.json
  if (blueprint.initialMemory && typeof blueprint.initialMemory === 'object') {
    saveBookMemory(repoPath, slug, blueprint.initialMemory);
    createdFiles.push('memory/state.json');
  }

  // 4. Export Gemini Web Notebook source bundle
  const packExport = exportBookKnowledgeBundle({ repoPath, bookSlug: slug, includeLivingDocs: true });
  createdFiles.push(`kb/${packExport.filename}`);

  // 5. Seed default Antigravity dialog carryoverContext
  try {
    const summaryText = [
      `【新书开书共创定案 · 《${title}》】`,
      blueprint.oneLinePitch ? `一句话主线：${blueprint.oneLinePitch}` : '',
      blueprint.tone ? `情绪基调：${blueprint.tone}` : '',
      packs.length ? `二层约束包：${packs.join(', ')}` : '',
      stylePack ? `三层文风包：${stylePack}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    updateBookDialogs(slug, (bd) => {
      const dlg = bd.antigravity.find((x) => x.id === bd.activeAntigravityId) || bd.antigravity[0];
      if (dlg) {
        dlg.carryoverContext = summaryText;
        dlg.carryoverInjected = false;
        dlg.updatedAt = new Date().toISOString();
      }
      return bd;
    });
  } catch {
    // non-fatal
  }

  return {
    ok: true,
    slug,
    title,
    createdFiles,
    notebookPackPath: packExport.filePath,
    blueprintSummary: blueprint.oneLinePitch || `《${title}》共创完成`,
  };
}
