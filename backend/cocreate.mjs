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
import { runAgyPrompt } from './agy.mjs';
import { initBook, resolveBookDir } from './core.mjs';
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

function formatMustHaveScenes(mustHaveScenes = []) {
  const clean = (Array.isArray(mustHaveScenes) ? mustHaveScenes : [])
    .map((item) => {
      if (typeof item === 'string') return { placement: '自由安排', detail: item.trim() };
      return {
        placement: String(item?.placement || '自由安排').trim() || '自由安排',
        detail: String(item?.detail || '').trim(),
      };
    })
    .filter((x) => x.detail.length > 0);
  if (clean.length === 0) return '';
  return clean.map((s, i) => `${i + 1}. [${s.placement}] ${s.detail}`).join('\n');
}

function normalizeChapterKey(raw, fallbackIdx = 1) {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').trim();
  if (!cleaned) return `ch${String(fallbackIdx).padStart(2, '0')}`;
  const m = cleaned.match(/^ch(\d+)$/i);
  if (m) return `ch${String(Number(m[1])).padStart(2, '0')}`;
  return cleaned;
}

export async function runCocreateTurn({
  repoPath,
  agyRunner = runAgyPrompt,
  agyModel = '',
  orchestrator = null,
  agyPath = '',
  title = '',
  packs = [],
  stylePack = '',
  knowledgeBases = [],
  premise = '',
  mustHaveScenes = [],
  history = [],
  userMessage = '',
}) {
  const bundle = resolveBookPackBundle(repoPath, { packs, style_pack: stylePack });
  const kbSnippet = getSelectedKbSnippet(repoPath, knowledgeBases, 1800);
  const convText = formatConversation(history);
  const scenesBlock = formatMustHaveScenes(mustHaveScenes);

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
    scenesBlock
      ? `\n【监制钦点「饺子醋」（核心执念名场面与必写桥段——必须在大纲中专门安排落点与前置铺垫）】\n${scenesBlock}\n- 请务必把上述每一条「饺子醋」自然融进总纲与分卷规划中，明确交代它们分别落在第几卷/大约第几章、前文需要埋什么铺垫，不要漏掉任何一条。`
      : '',
    convText ? `\n【此前共创讨论】\n${convText}` : '',
    userMessage ? `\n【监制本轮发言】\n${userMessage}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await agyRunner({
    prompt,
    cwd: repoPath,
    model: agyModel,
    orchestrator: orchestrator || undefined,
    customPath: agyPath,
    allowTools: false,
  });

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
  mustHaveScenes = [],
  autoScaffoldChapters = true,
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
    skipPremiseWrite: true,
  });

  const bookDir = resolveBookDir(repoPath, slug);
  const bundle = resolveBookPackBundle(repoPath, { packs, style_pack: stylePack });
  const scenesBlock = formatMustHaveScenes(mustHaveScenes);

  // 2. Ask Antigravity to synthesize structured blueprint (unless passed directly by test/caller)
  let blueprint = directBlueprint;
  if (!blueprint) {
    const convText = formatConversation(conversation);
    const synthPrompt = [
      `请将以下新书《${title}》的共创讨论汇总成一份可直接落盘的 JSON 蓝图，严格包裹在 <BOOK_BLUEPRINT>...</BOOK_BLUEPRINT> 标签内，不要在 JSON 外写多余废话。`,
      '',
      bundle.writerGuidanceBlock ? `【三层配置约束】\n${bundle.writerGuidanceBlock}` : '',
      premise ? `【初始脑洞】\n${premise}` : '',
      scenesBlock ? `【监制钦点「饺子醋」（必写名场面，必须在 mustHaveSchedule 中逐条落位到具体卷/章并写出铺垫）】\n${scenesBlock}` : '',
      convText ? `【共创对话记录】\n${convText}` : '',
      '',
      `【分卷与章节规划要求】`,
      `- volumes 中每一卷都必须给出连续不重叠的 rangeStart 和 rangeEnd（例如第一卷 1~15，第二卷 16~30）。`,
      autoScaffoldChapters
        ? `- 若共创对话中已经明确了全书或各卷章节结构，请在 outlines 中尽可能完整输出已敲定的章节（最多 60 章，每章用 chapterKey 如 ch01、ch02… 并附 volumeId、title 和精简细纲 content）；若只敲定了开头，则至少输出 ch01–ch03。`
        : `- outlines 仅需输出开篇 ch01–ch03 的细纲。`,
      '',
      `【JSON Schema 示例】`,
      `{
  "oneLinePitch": "一句话主线",
  "tone": "核心情绪基调",
  "requiredNames": ["主角名", "核心配角名"],
  "requiredTerms": ["核心地名", "关键设定词"],
  "mustHaveSchedule": [{"scene": "原名场面简述", "targetVolume": "第一卷", "targetChapter": "ch08", "setup": "前置铺垫与触发条件"}],
  "volumes": [{"id": "vol_1", "title": "第一卷 · 卷名", "rangeStart": 1, "rangeEnd": 15}],
  "storyBibleExtra": "## 主线与核心冲突\\n...\\n\\n## 第一卷大纲\\n...",
  "characterVoicesExtra": "### 【主角名】（身份）\\n- 声纹：...\\n- 人设红线：...\\n- 信息边界：...",
  "outlines": [
    {"chapterKey": "ch01", "volumeId": "vol_1", "title": "第 1 章", "content": "# ch01 细纲\\n- 视角：...\\n- 前300字抓手：...\\n- 核心冲突与代价：...\\n- 章尾钩子：..."}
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
  const scheduleItems = Array.isArray(blueprint.mustHaveSchedule) ? blueprint.mustHaveSchedule : [];
  const rawScenes = (Array.isArray(mustHaveScenes) ? mustHaveScenes : [])
    .map((x) => (typeof x === 'string' ? { placement: '自由安排', detail: x.trim() } : { placement: String(x?.placement || '自由安排').trim(), detail: String(x?.detail || '').trim() }))
    .filter((x) => x.detail.length > 0);

  if (blueprint.storyBibleExtra || blueprint.oneLinePitch || blueprint.tone || scheduleItems.length > 0 || rawScenes.length > 0) {
    const biblePath = path.join(bookDir, 'story_bible.md');
    const existing = fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '');
    const vinegarLines = [];
    if (scheduleItems.length > 0) {
      vinegarLines.push('\n### 核心「饺子醋」名场面与落点排期');
      for (const s of scheduleItems) {
        const where = [s.targetVolume, s.targetChapter].filter(Boolean).join(' · ') || '待排期';
        vinegarLines.push(`- **${where}**：${s.scene || ''}${s.setup ? `（前置铺垫：${s.setup}）` : ''}`);
      }
    } else if (rawScenes.length > 0) {
      vinegarLines.push('\n### 核心「饺子醋」名场面与落点排期');
      for (const s of rawScenes) {
        vinegarLines.push(`- **[${s.placement || '自由安排'}]**：${s.detail}`);
      }
    }
    const addendum = [
      '',
      '---',
      '',
      '## 开书共创定案（Co-Created Blueprint）',
      blueprint.oneLinePitch ? `- **一句话主线**：${blueprint.oneLinePitch}` : '',
      blueprint.tone ? `- **核心情绪基调**：${blueprint.tone}` : '',
      ...vinegarLines,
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

  // 3c. Write initial chapter outlines (up to 60 when auto-scaffolding full planned structure)
  const rawOutlines = Array.isArray(blueprint.outlines) ? blueprint.outlines : [];
  const outlineCap = autoScaffoldChapters ? 60 : 3;
  const writtenOutlines = [];
  for (let i = 0; i < Math.min(rawOutlines.length, outlineCap); i++) {
    const out = rawOutlines[i];
    const key = normalizeChapterKey(out?.chapterKey, i + 1);
    const rawBody = String(out?.content || '').trim();
    const outTitle = String(out?.title || '').trim();
    const body = rawBody || (outTitle ? `# ${outTitle}\n\n（待补本章细纲）` : '');
    if (!key || !body) continue;
    const finalBody = body.startsWith('#') ? body : (outTitle ? `# ${outTitle}\n\n${body}` : body);
    const rel = `outlines/${key}.md`;
    atomicWrite(path.join(bookDir, rel), finalBody + '\n');
    createdFiles.push(rel);
    const numMatch = key.match(/(\d{1,5})/);
    writtenOutlines.push({
      chapterKey: key,
      volumeId: out?.volumeId ? String(out.volumeId).trim() : '',
      num: numMatch ? Number(numMatch[1]) : null,
    });
  }

  // 3d. Save volumes.json with contiguous ranges & optional explicit chapterKey mapping
  const volList = Array.isArray(blueprint.volumes) && blueprint.volumes.length > 0
    ? blueprint.volumes
    : [{ id: 'vol_1', title: '第一卷 · 起局', rangeStart: 1, rangeEnd: 30, chapterKeys: [] }];
  let cursorStart = 1;
  const normalizedVols = volList.map((v, idx) => {
    const id = String(v.id || `vol_${idx + 1}`);
    const chKeys = Array.isArray(v.chapterKeys) ? v.chapterKeys.map((k) => String(k || '').toLowerCase()).filter(Boolean) : [];
    const assigned = writtenOutlines.filter((o) => o.volumeId && o.volumeId === id);
    const assignedNums = assigned.map((o) => o.num).filter((n) => typeof n === 'number' && Number.isFinite(n));
    let rangeStart = typeof v.rangeStart === 'number' ? v.rangeStart : null;
    let rangeEnd = typeof v.rangeEnd === 'number' ? v.rangeEnd : null;
    if (rangeStart === null && assignedNums.length > 0) {
      rangeStart = Math.min(...assignedNums);
      rangeEnd = Math.max(...assignedNums);
    } else if (rangeStart === null) {
      rangeStart = cursorStart;
      rangeEnd = cursorStart + 19;
    }
    if (rangeEnd !== null && rangeEnd >= cursorStart) cursorStart = rangeEnd + 1;
    for (const o of assigned) {
      const k = o.chapterKey.toLowerCase();
      const outside = o.num === null || (rangeStart !== null && o.num < rangeStart) || (rangeEnd !== null && o.num > rangeEnd);
      if (outside && !chKeys.includes(k)) chKeys.push(k);
    }
    return {
      id,
      title: String(v.title || `第 ${idx + 1} 卷`),
      rangeStart,
      rangeEnd,
      chapterKeys: chKeys,
    };
  });
  saveVolumeConfig(repoPath, slug, { volumes: normalizedVols });
  createdFiles.push('volumes.json');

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
    volumeCount: normalizedVols.length,
    plannedChapterCount: writtenOutlines.length,
  };
}
