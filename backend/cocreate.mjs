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
import { runChoreLlm } from './chore-router.mjs';
import { initBook, listBookFiles, readBookConfig, resolveBookDir } from './core.mjs';
import { exportBookKnowledgeBundle, listKbDocs, readKbDoc } from './knowledge.mjs';
import { readBookMemory, saveBookMemory } from './memory.mjs';
import { resolveBookPackBundle } from './packs.mjs';
import { loadState, updateBookDialogs } from './state.mjs';
import { readVolumeConfig, saveVolumeConfig } from './volumes.mjs';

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

  // 2. Ask DeepSeek (chore router) or Antigravity to synthesize structured blueprint
  let blueprint = directBlueprint;
  let choreEngine = directBlueprint ? 'direct' : 'antigravity';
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

    const res = await runChoreLlm({
      prompt: synthPrompt,
      cwd: repoPath,
      agyModel,
      orchestrator: orchestrator || undefined,
      agyPath,
      temperature: 0.3,
      maxTokens: 5000,
      agyRunner,
    });
    choreEngine = res.engine;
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
    engine: choreEngine,
  };
}

function parseJsonArrayTag(raw, tag) {
  const str = extractTag(raw, tag);
  if (!str) return null;
  const cleaned = str.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function readBookMustHaveScenes(repoPath, slug) {
  const bookDir = resolveBookDir(repoPath, slug);
  const biblePath = path.join(bookDir, 'story_bible.md');
  if (!fs.existsSync(biblePath)) return [];
  const raw = fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const headingMatch = raw.match(/^#{2,3}\s+[^\n]*饺子醋[^\n]*\n/m);
  if (!headingMatch) return [];
  const start = headingMatch.index + headingMatch[0].length;
  const rest = raw.slice(start);
  const endMatch = rest.search(/\n(?:#{2,3}\s+|---\s*$)/m);
  const section = endMatch !== -1 ? rest.slice(0, endMatch) : rest;

  const items = [];
  for (const line of section.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('-')) continue;
    let body = t.slice(1).trim();
    let done = false;
    const cbMatch = body.match(/^\[([ xX])\]\s*(.*)$/);
    if (cbMatch) {
      done = cbMatch[1].toLowerCase() === 'x';
      body = cbMatch[2].trim();
    }
    let targetVolume = '';
    let targetChapter = '';
    let placement = '自由安排';
    let detail = body;
    let setup = '';

    // Extract optional trailing setup note
    const setupMatch = detail.match(/（前置铺垫：([^）]+)）\s*$/);
    if (setupMatch) {
      setup = setupMatch[1].trim();
      detail = detail.slice(0, setupMatch.index).trim();
    }

    // Format A: **第一卷 · ch08**（第一卷高潮）：详情
    const fmtA = detail.match(/^\*\*([^*]+)\*\*(?:（([^）]+)）)?[：:]\s*(.*)$/);
    if (fmtA) {
      const head = fmtA[1].trim();
      if (fmtA[2]) placement = fmtA[2].trim();
      detail = fmtA[3].trim();
      if (/^\[([^\]]+)\]$/.test(head)) {
        placement = head.slice(1, -1).trim() || placement;
      } else if (head !== '待排期') {
        const parts = head.split(/\s*[·・/]\s*/).map((s) => s.trim()).filter(Boolean);
        targetVolume = parts[0] || '';
        targetChapter = parts[1] || '';
      }
    } else {
      // Format B: [开篇前3章] 详情
      const fmtB = detail.match(/^\[([^\]]+)\][：:\s]*(.*)$/);
      if (fmtB) {
        placement = fmtB[1].trim() || '自由安排';
        detail = fmtB[2].trim();
      }
    }

    if (!detail) continue;
    items.push({
      id: `mh_${items.length}_${Math.random().toString(36).slice(2, 6)}`,
      placement,
      detail,
      targetVolume,
      targetChapter,
      setup,
      done,
    });
  }
  return items;
}

export function saveBookMustHaveScenes(repoPath, slug, items = []) {
  const bookDir = resolveBookDir(repoPath, slug);
  const biblePath = path.join(bookDir, 'story_bible.md');
  const existing = fs.existsSync(biblePath)
    ? fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    : `# ${slug} 故事圣经\n`;

  const cleanItems = (Array.isArray(items) ? items : [])
    .map((it, idx) => ({
      id: String(it?.id || `mh_${idx}_${Math.random().toString(36).slice(2, 6)}`),
      placement: String(it?.placement || '自由安排').trim() || '自由安排',
      detail: String(it?.detail || '').replace(/[\r\n]+/g, ' ').trim(),
      targetVolume: String(it?.targetVolume || '').replace(/[\r\n*]+/g, ' ').trim(),
      targetChapter: String(it?.targetChapter || '').replace(/[\r\n*]+/g, ' ').trim(),
      setup: String(it?.setup || '').replace(/[\r\n]+/g, ' ').trim(),
      done: Boolean(it?.done),
    }))
    .filter((it) => it.detail.length > 0);

  const lines = cleanItems.map((it) => {
    const cb = it.done ? '[x]' : '[ ]';
    const where = [it.targetVolume, it.targetChapter].filter(Boolean).join(' · ') || '待排期';
    const setupPart = it.setup ? `（前置铺垫：${it.setup}）` : '';
    return `- ${cb} **${where}**（${it.placement}）：${it.detail}${setupPart}`;
  });
  const body = lines.length > 0 ? lines.join('\n') : '- （暂无待排期的必写名场面）';

  let nextRaw;
  const headingMatch = existing.match(/^#{2,3}\s+[^\n]*饺子醋[^\n]*\n/m);
  if (headingMatch) {
    const start = headingMatch.index + headingMatch[0].length;
    const rest = existing.slice(start);
    const endMatch = rest.search(/\n(?:#{2,3}\s+|---\s*$)/m);
    if (endMatch !== -1) {
      nextRaw = `${existing.slice(0, start)}${body}\n${rest.slice(endMatch)}`;
    } else {
      nextRaw = `${existing.slice(0, start)}${body}\n`;
    }
  } else {
    nextRaw = `${existing.trimEnd()}\n\n---\n\n### 核心「饺子醋」名场面与落点排期\n${body}\n`;
  }

  atomicWrite(biblePath, nextRaw);
  return cleanItems;
}

export async function rescheduleMustHaveScenes({
  repoPath,
  slug,
  agyRunner = runAgyPrompt,
  agyModel = '',
  orchestrator = null,
  agyPath = '',
  items = null,
  instruction = '',
  directSchedule = null,
}) {
  const currentItems = Array.isArray(items) && items.length > 0 ? items : readBookMustHaveScenes(repoPath, slug);
  const validItems = currentItems.filter((it) => String(it?.detail || '').trim().length > 0);
  if (validItems.length === 0) {
    throw new Error('请先至少添加一条「饺子醋」必写名场面');
  }

  let schedule = directSchedule;
  let choreEngine = directSchedule ? 'direct' : 'antigravity';
  if (!schedule) {
    const bookDir = resolveBookDir(repoPath, slug);
    const biblePath = path.join(bookDir, 'story_bible.md');
    const bibleText = fs.existsSync(biblePath)
      ? fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '').slice(0, 3600)
      : '';
    const volCfg = readVolumeConfig(repoPath, slug);
    const files = listBookFiles(repoPath, slug);
    const mem = readBookMemory(repoPath, slug);

    const prompt = [
      `你是资深中文小说总编。请根据以下书籍大纲、分卷和进度，把监制指定的「饺子醋」必写名场面合理排期到具体的卷与章节，并写明简短的前置铺垫。`,
      `【严格输出格式】仅输出 JSON 数组，包裹在 <MUST_HAVE_SCHEDULE>...</MUST_HAVE_SCHEDULE> 内：`,
      `[{"index": 0, "targetVolume": "第一卷", "targetChapter": "ch08", "setup": "一句话前置铺垫"}]`,
      '',
      volCfg.volumes?.length
        ? `【当前分卷】\n${volCfg.volumes.map((v) => `- ${v.title}（范围 ${v.rangeStart ?? '?'}~${v.rangeEnd ?? '?'}）`).join('\n')}`
        : '',
      `【已有进度】定稿 ${files.finals.length} 章，草稿 ${files.drafts.length} 份，细纲 ${files.outlines.length} 份`,
      mem?.currentTime || mem?.currentLocation ? `【当前记忆锚点】${mem.currentTime || ''} / ${mem.currentLocation || ''}` : '',
      bibleText ? `\n【故事圣经节选】\n${bibleText}` : '',
      '',
      `【待排期「饺子醋」列表】`,
      validItems
        .map((it, idx) => `${idx}. [${it.placement || '自由安排'}] ${it.detail}${it.done ? '（已写完）' : ''}`)
        .join('\n'),
      instruction.trim() ? `\n【监制补充排期要求】${instruction.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await runChoreLlm({
      prompt,
      cwd: repoPath,
      agyModel,
      orchestrator: orchestrator || undefined,
      agyPath,
      temperature: 0.3,
      maxTokens: 2400,
      agyRunner,
    });
    choreEngine = res.engine;
    schedule = parseJsonArrayTag(res.text, 'MUST_HAVE_SCHEDULE') || [];
  }

  let scheduledCount = 0;
  const merged = validItems.map((it, idx) => {
    const hit = Array.isArray(schedule)
      ? schedule.find((s) => Number(s?.index) === idx)
      : null;
    if (!hit) return it;
    scheduledCount++;
    return {
      ...it,
      targetVolume: String(hit.targetVolume || it.targetVolume || '').trim(),
      targetChapter: String(hit.targetChapter || it.targetChapter || '').trim(),
      setup: String(hit.setup || it.setup || '').trim(),
    };
  });

  const saved = saveBookMustHaveScenes(repoPath, slug, merged);
  return { ok: true, items: saved, scheduledCount, engine: choreEngine };
}

export async function scaffoldBookStructure({
  repoPath,
  slug,
  agyRunner = runAgyPrompt,
  agyModel = '',
  orchestrator = null,
  agyPath = '',
  mode = 'new_volume',
  targetVolumeId = '',
  newVolumeTitle = '',
  startChapter = 1,
  chapterCount = 8,
  direction = '',
  overwriteExistingOutlines = false,
  directPlan = null,
}) {
  const bookDir = resolveBookDir(repoPath, slug);
  const count = Math.max(1, Math.min(30, Number(chapterCount) || 8));
  const startNum = Math.max(1, Number(startChapter) || 1);
  const endNum = startNum + count - 1;
  const volCfg = readVolumeConfig(repoPath, slug);
  const existingVols = Array.isArray(volCfg.volumes) ? volCfg.volumes.map((v) => ({ ...v, chapterKeys: [...(v.chapterKeys || [])] })) : [];

  let plan = directPlan;
  let choreEngine = directPlan ? 'direct' : 'antigravity';
  if (!plan) {
    const biblePath = path.join(bookDir, 'story_bible.md');
    const voicesPath = path.join(bookDir, 'character_voices.md');
    const bibleText = fs.existsSync(biblePath)
      ? fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '').slice(0, 4000)
      : '';
    const voicesText = fs.existsSync(voicesPath)
      ? fs.readFileSync(voicesPath, 'utf-8').replace(/^\uFEFF/, '').slice(0, 1600)
      : '';
    const cfg = readBookConfig(repoPath, slug);
    const scenes = readBookMustHaveScenes(repoPath, slug);
    const mem = readBookMemory(repoPath, slug);

    const prompt = [
      `你是资深中文小说总编。请为已有书籍《${cfg?.title || slug}》补建第 ${startNum} 章到第 ${endNum} 章（共 ${count} 章）的章节细纲框架。`,
      mode === 'existing_volume' && targetVolumeId
        ? `本次是在已有分卷中续建后续章节。`
        : `本次需要新开一个后续分卷${newVolumeTitle ? `（卷名参考：${newVolumeTitle}）` : ''}。`,
      `【严格输出格式】仅输出 JSON 对象，包裹在 <STRUCTURE_PLAN>...</STRUCTURE_PLAN> 内：`,
      `{
  "newVolume": {"id": "vol_${existingVols.length + 1}", "title": "第 ${existingVols.length + 1} 卷 · 卷名", "rangeStart": ${startNum}, "rangeEnd": ${endNum}},
  "outlines": [
    {"chapterKey": "ch${String(startNum).padStart(2, '0')}", "title": "第 ${startNum} 章 · 标题", "content": "# 第 ${startNum} 章细纲\\n- 视角：...\\n- 核心冲突与代价：...\\n- 章尾钩子：..."}
  ],
  "storyBibleAppend": "可选：本卷/本阶段的一句话总梗概"
}`,
      '',
      direction.trim() ? `【监制指定本批剧情走向】\n${direction.trim()}` : '',
      scenes.length > 0
        ? `【需照顾的核心「饺子醋」名场面】\n${scenes.filter((s) => !s.done).map((s) => `- [${s.targetVolume || '待排'} ${s.targetChapter || ''}] ${s.detail}`).join('\n')}`
        : '',
      mem?.currentTime || mem?.currentLocation ? `【当前记忆锚点】${mem.currentTime || ''} / ${mem.currentLocation || ''}` : '',
      bibleText ? `\n【故事圣经节选】\n${bibleText}` : '',
      voicesText ? `\n【角色声纹节选】\n${voicesText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await runChoreLlm({
      prompt,
      cwd: repoPath,
      agyModel,
      orchestrator: orchestrator || undefined,
      agyPath,
      temperature: 0.45,
      maxTokens: 5500,
      agyRunner,
    });
    choreEngine = res.engine;
    plan = parseJsonObjectTag(res.text, 'STRUCTURE_PLAN');
    if (!plan) {
      throw new Error('AI 未能返回合法的 JSON 结构规划，请重试');
    }
  }

  const createdOutlines = [];
  const skippedOutlines = [];
  const rawOutlines = Array.isArray(plan.outlines) ? plan.outlines : [];
  for (let i = 0; i < Math.min(rawOutlines.length, count); i++) {
    const out = rawOutlines[i];
    const key = normalizeChapterKey(out?.chapterKey, startNum + i);
    const rel = `outlines/${key}.md`;
    const abs = path.join(bookDir, rel);
    if (fs.existsSync(abs) && !overwriteExistingOutlines) {
      skippedOutlines.push(rel);
      continue;
    }
    const outTitle = String(out?.title || `第 ${startNum + i} 章`).trim();
    const rawBody = String(out?.content || '').trim();
    const finalBody = rawBody
      ? (rawBody.startsWith('#') ? rawBody : `# ${outTitle}\n\n${rawBody}`)
      : `# ${outTitle}\n\n（待补本章细纲）`;
    atomicWrite(abs, finalBody + '\n');
    createdOutlines.push(rel);
  }

  // Update volumes.json cleanly
  const nextVols = existingVols;
  if (mode === 'existing_volume' && targetVolumeId) {
    const target = nextVols.find((v) => v.id === targetVolumeId);
    if (target) {
      target.rangeStart = target.rangeStart === null ? startNum : Math.min(target.rangeStart, startNum);
      target.rangeEnd = target.rangeEnd === null ? endNum : Math.max(target.rangeEnd, endNum);
    }
  } else {
    const nv = plan.newVolume || {};
    const volId = String(nv.id || `vol_${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    const title = String(newVolumeTitle || nv.title || `第 ${nextVols.length + 1} 卷`).trim();
    nextVols.push({
      id: nextVols.some((v) => v.id === volId) ? `vol_${nextVols.length + 1}_${Date.now().toString(36).slice(-3)}` : volId,
      title,
      rangeStart: startNum,
      rangeEnd: endNum,
      chapterKeys: [],
    });
  }
  const volumeConfig = saveVolumeConfig(repoPath, slug, { volumes: nextVols });

  // Append phase summary to story_bible.md if provided
  const bibleAppend = String(plan.storyBibleAppend || '').trim();
  if (bibleAppend) {
    const biblePath = path.join(bookDir, 'story_bible.md');
    const existing = fs.existsSync(biblePath)
      ? fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '')
      : `# ${slug} 故事圣经\n`;
    const head = `### 第 ${startNum}–${endNum} 章阶段规划`;
    atomicWrite(biblePath, `${existing.trimEnd()}\n\n${head}\n${bibleAppend}\n`);
  }

  return {
    ok: true,
    createdOutlines,
    skippedOutlines,
    volumeConfig,
    engine: choreEngine,
    summary: `已补建 ${createdOutlines.length} 章待写细纲${skippedOutlines.length ? `（跳过 ${skippedOutlines.length} 章已有细纲）` : ''}${choreEngine === 'deepseek' ? '（DeepSeek）' : ''}`,
  };
}
