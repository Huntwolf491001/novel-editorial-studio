/**
 * 3-Tier Constraint Pack Loader & Bundle Resolver (v2.1).
 * - Tier 2 (`config/packs/*.json`): genre / relationship / platform constraints
 * - Tier 3 (`config/styles/*.json`): voice / prose-style tuning & cold-start micro sample
 * - Strict separation: `audit_checklist` & `audit_anti_drift` are ONLY for editorial audits,
 *   never forwarded into writer Prompts (Positive Prompt Only).
 */

import fs from 'node:fs';
import path from 'node:path';
import { setBookMountedKbs } from './knowledge.mjs';

const CATEGORY_ORDER = { genre: 0, relationship: 1, platform: 2 };

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function summarizePackHighlights(data) {
  const highlights = [];
  if (data.precision_unit_regex) highlights.push('自定义度量衡正则');
  if (data.platform_checks) highlights.push('平台结构检测');
  for (const [k, vals] of Object.entries(data.add_terms || {})) {
    if (Array.isArray(vals) && vals.length) highlights.push(`+${k}:${vals.length}`);
  }
  for (const [k, vals] of Object.entries(data.remove_terms || {})) {
    if (Array.isArray(vals) && vals.length) highlights.push(`-${k}:${vals.length}`);
  }
  if (data.thresholds && Object.keys(data.thresholds).length) {
    highlights.push(
      Object.entries(data.thresholds)
        .map(([k, v]) => `${k}=${v}`)
        .join(',')
    );
  }
  if (data.normal_word_families && Object.keys(data.normal_word_families).length) {
    highlights.push(`调校词族:${Object.keys(data.normal_word_families).length}`);
  }
  return highlights.join('；') || '—';
}

export function listPacks(repoPath) {
  const packsDir = path.join(repoPath, 'config', 'packs');
  if (!fs.existsSync(packsDir)) return [];
  const files = fs.readdirSync(packsDir).filter((f) => f.endsWith('.json')).sort();
  return files
    .map((file) => {
      const data = readJsonSafe(path.join(packsDir, file));
      if (!data) return null;
      return {
        name: data.name || path.basename(file, '.json'),
        category: data.category || 'genre',
        label: data.label || path.basename(file, '.json'),
        description: data.description || '',
        highlights: summarizePackHighlights(data),
        cocreateQuestions: Array.isArray(data.book_scaffolding?.cocreate_questions)
          ? data.book_scaffolding.cocreate_questions
          : [],
        auditChecklistCount: Array.isArray(data.audit_checklist) ? data.audit_checklist.length : 0,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (CATEGORY_ORDER[a.category] ?? 9) - (CATEGORY_ORDER[b.category] ?? 9) || a.name.localeCompare(b.name));
}

export function listStylePacks(repoPath) {
  const stylesDir = path.join(repoPath, 'config', 'styles');
  if (!fs.existsSync(stylesDir)) return [];
  const files = fs.readdirSync(stylesDir).filter((f) => f.endsWith('.json')).sort();
  return files
    .map((file) => {
      const data = readJsonSafe(path.join(stylesDir, file));
      if (!data) return null;
      return {
        name: data.name || path.basename(file, '.json'),
        category: 'style',
        label: data.label || path.basename(file, '.json'),
        description: data.description || '',
        highlights: summarizePackHighlights(data),
        styleRecipe: data.style_recipe || null,
        microSample: data.micro_sample?.text ? data.micro_sample : null,
      };
    })
    .filter(Boolean);
}

export function loadPackData(repoPath, packName) {
  return readJsonSafe(path.join(repoPath, 'config', 'packs', `${packName}.json`));
}

export function loadStylePackData(repoPath, styleName) {
  if (!styleName) return null;
  return readJsonSafe(path.join(repoPath, 'config', 'styles', `${styleName}.json`));
}

/**
 * Resolve all Tier-2 packs + Tier-3 style pack into prompt/audit/scaffolding blocks.
 */
export function resolveBookPackBundle(repoPath, bookConfig = null) {
  const packIds = Array.isArray(bookConfig?.packs) ? bookConfig.packs : [];
  const loadedPacks = packIds
    .map((id) => loadPackData(repoPath, id))
    .filter(Boolean)
    .sort((a, b) => (CATEGORY_ORDER[a.category] ?? 9) - (CATEGORY_ORDER[b.category] ?? 9));

  const styleId = typeof bookConfig?.style_pack === 'string' ? bookConfig.style_pack.trim() : '';
  const styleData = styleId ? loadStylePackData(repoPath, styleId) : null;

  // 1) Writer guidance (Positive Prompt Only — NO audit checklists or anti-drift notes!)
  const writerSections = [];
  for (const p of loadedPacks) {
    const core = p.writer_guidance?.core?.trim();
    if (core) writerSections.push(`【${p.label}】${core}`);
  }
  if (styleData?.style_recipe) {
    const r = styleData.style_recipe;
    const recipeLines = [
      r.rhythm ? `- 句长与节奏：${r.rhythm}` : '',
      r.modifiers ? `- 修饰与感官重心：${r.modifiers}` : '',
      r.emotion ? `- 情绪出口：${r.emotion}` : '',
      r.dialogue ? `- 对白气口：${r.dialogue}` : '',
      r.ending ? `- 场尾与章尾落点：${r.ending}` : '',
    ].filter(Boolean);
    if (recipeLines.length) {
      writerSections.push(`【文风语感：${styleData.label}】\n${recipeLines.join('\n')}`);
    }
  }
  const writerGuidanceBlock = writerSections.join('\n\n').trim();

  // 2) Lightweight A2 reminders
  const a2Lines = [];
  for (const p of loadedPacks) {
    const rem = p.writer_guidance?.a2_reminder?.trim();
    if (rem) a2Lines.push(`- ${p.label}：${rem}`);
  }
  if (styleData?.style_recipe?.a2_reminder) {
    a2Lines.push(`- 文风（${styleData.label}）：${styleData.style_recipe.a2_reminder}`);
  }
  const a2GuidanceBlock = a2Lines.join('\n').trim();

  // 3) Audit-only checklists (ONLY for Antigravity editing & final review)
  const auditLines = [];
  for (const p of loadedPacks) {
    const list = Array.isArray(p.audit_checklist) ? p.audit_checklist.filter(Boolean) : [];
    if (list.length) {
      auditLines.push(`### ${p.label}（${p.category || 'genre'}）\n${list.map((x) => `- ${x}`).join('\n')}`);
    }
  }
  if (styleData && Array.isArray(styleData.audit_anti_drift) && styleData.audit_anti_drift.length) {
    auditLines.push(
      `### 文风防写歪对照（${styleData.label}）\n${styleData.audit_anti_drift.map((x) => `- ${x}`).join('\n')}`
    );
  }
  const auditChecklistBlock = auditLines.join('\n\n').trim();

  // 4) Cold-start micro sample (only used when user has zero custom samples in style_anchors.md)
  const coldStartSample = styleData?.micro_sample?.text ? styleData.micro_sample : null;

  // 5) Co-creation questions & scaffolding
  const cocreateQuestions = [];
  const storyBibleSections = [];
  const characterFields = [];
  for (const p of loadedPacks) {
    const scaf = p.book_scaffolding || {};
    if (Array.isArray(scaf.cocreate_questions)) {
      for (const q of scaf.cocreate_questions) {
        if (q && !cocreateQuestions.includes(q)) cocreateQuestions.push(q);
      }
    }
    if (Array.isArray(scaf.story_bible_sections)) {
      for (const sec of scaf.story_bible_sections) {
        if (sec?.heading && sec?.content) storyBibleSections.push({ pack: p.name, ...sec });
      }
    }
    if (Array.isArray(scaf.character_fields)) {
      for (const f of scaf.character_fields) {
        if (f && !characterFields.includes(f)) characterFields.push(f);
      }
    }
  }

  return {
    packs: loadedPacks,
    stylePack: styleData,
    writerGuidanceBlock,
    a2GuidanceBlock,
    auditChecklistBlock,
    coldStartSample,
    cocreateQuestions,
    scaffolding: { storyBibleSections, characterFields },
  };
}

function atomicWriteFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.studio.tmp`;
  fs.writeFileSync(tmp, content, 'utf-8');
  fs.renameSync(tmp, filePath);
}

/**
 * Update an existing book's Tier-2 packs, Tier-3 style pack, mounted KBs,
 * and guardrail terms. Optionally appends missing scaffolding sections/fields
 * WITHOUT modifying or overwriting any existing user text.
 */
export function updateBookPacksAndConfig(repoPath, slug, patch = {}) {
  const safeSlug = String(slug || '').trim();
  if (!safeSlug || !/^[a-zA-Z0-9_-]{1,64}$/.test(safeSlug)) {
    throw new Error(`非法书目 slug：${slug}`);
  }
  const booksRoot = path.resolve(repoPath, 'books');
  const bookDir = path.resolve(booksRoot, safeSlug);
  if (!bookDir.startsWith(booksRoot + path.sep) || !fs.existsSync(bookDir)) {
    throw new Error(`找不到书目目录：${safeSlug}`);
  }
  const cfgPath = path.join(bookDir, 'book_config.json');
  const cfg = readJsonSafe(cfgPath);
  if (!cfg) throw new Error(`找不到书目配置：${cfgPath}`);

  const nextPacks = Array.isArray(patch.packs)
    ? [...new Set(patch.packs.map((x) => String(x || '').trim()).filter(Boolean))]
    : Array.isArray(cfg.packs)
    ? cfg.packs
    : [];

  for (const pid of nextPacks) {
    if (!loadPackData(repoPath, pid)) {
      throw new Error(`未知的第二层外挂包：${pid}`);
    }
  }

  const nextStyle =
    patch.stylePack !== undefined
      ? String(patch.stylePack || '').trim()
      : patch.style_pack !== undefined
      ? String(patch.style_pack || '').trim()
      : String(cfg.style_pack || '').trim();

  if (nextStyle && !loadStylePackData(repoPath, nextStyle)) {
    throw new Error(`未知的第三层文风包：${nextStyle}`);
  }

  cfg.packs = nextPacks;
  cfg.style_pack = nextStyle;
  if (typeof patch.platform === 'string' && patch.platform.trim()) cfg.platform = patch.platform.trim();
  if (typeof patch.writerModel === 'string' && patch.writerModel.trim()) cfg.writer_model = patch.writerModel.trim();
  if (typeof patch.writer_model === 'string' && patch.writer_model.trim()) cfg.writer_model = patch.writer_model.trim();
  if (Array.isArray(patch.requiredNames)) {
    cfg.required_names = [...new Set(patch.requiredNames.map((x) => String(x || '').trim()).filter(Boolean))];
  }
  if (Array.isArray(patch.requiredTerms)) {
    cfg.required_terms = [...new Set(patch.requiredTerms.map((x) => String(x || '').trim()).filter(Boolean))];
  }
  if (Array.isArray(patch.knowledgeBases)) {
    setBookMountedKbs(repoPath, safeSlug, patch.knowledgeBases);
    cfg.knowledge_bases = [...new Set(patch.knowledgeBases.map((x) => String(x || '').trim()).filter(Boolean))];
  }

  atomicWriteFile(cfgPath, JSON.stringify(cfg, null, 2) + '\n');

  const appendedSections = [];
  const appendedFields = [];
  const shouldAppend = patch.appendMissingScaffolding !== false;

  if (shouldAppend) {
    const bundle = resolveBookPackBundle(repoPath, cfg);

    // 1. Append missing story_bible sections ONLY (never overwrite existing content)
    const biblePath = path.join(bookDir, 'story_bible.md');
    if (bundle.scaffolding.storyBibleSections.length > 0 && fs.existsSync(biblePath)) {
      let bibleRaw = fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '');
      const toAdd = [];
      for (const sec of bundle.scaffolding.storyBibleSections) {
        const heading = String(sec.heading || '').trim();
        const content = String(sec.content || '').trim();
        if (!heading || !content) continue;
        if (bibleRaw.includes(heading)) continue;
        toAdd.push(`\n## ${heading}（来自 \`${sec.pack}\`）\n\n${content}\n`);
        appendedSections.push(heading);
      }
      if (toAdd.length > 0) {
        bibleRaw = bibleRaw.trimEnd() + '\n' + toAdd.join('');
        atomicWriteFile(biblePath, bibleRaw);
      }
    }

    // 2. Append missing character fields ONLY
    const voicePath = path.join(bookDir, 'character_voices.md');
    if (bundle.scaffolding.characterFields.length > 0 && fs.existsSync(voicePath)) {
      let voiceRaw = fs.readFileSync(voicePath, 'utf-8').replace(/^\uFEFF/, '');
      const toAdd = [];
      for (const field of bundle.scaffolding.characterFields) {
        const f = String(field || '').trim();
        if (!f) continue;
        const coreKey = f.replace(/[：:（(].*$/, '').trim();
        if (voiceRaw.includes(f) || (coreKey.length >= 4 && voiceRaw.includes(coreKey))) continue;
        toAdd.push(`- **${f}**（待填）`);
        appendedFields.push(f);
      }
      if (toAdd.length > 0) {
        const header = voiceRaw.includes('### 外挂包专属角色字段') ? '' : '\n\n### 外挂包专属角色字段\n';
        voiceRaw = voiceRaw.trimEnd() + (header || '\n') + toAdd.join('\n') + '\n';
        atomicWriteFile(voicePath, voiceRaw);
      }
    }

    // 3. Append cold-start anchors for new style pack if not already present
    const anchorPath = path.join(bookDir, 'style_anchors.md');
    if (bundle.stylePack && Array.isArray(bundle.stylePack.style_anchors_bullets) && fs.existsSync(anchorPath)) {
      let anchorRaw = fs.readFileSync(anchorPath, 'utf-8').replace(/^\uFEFF/, '');
      if (!anchorRaw.includes(`\`${bundle.stylePack.name}\``)) {
        const bullets = bundle.stylePack.style_anchors_bullets.map((b) => `- ${b}`).join('\n');
        const label = bundle.stylePack.label || bundle.stylePack.name;
        anchorRaw = `${anchorRaw.trimEnd()}\n\n### 文风语感包冷启动锚点（${label} / \`${bundle.stylePack.name}\`）\n${bullets}\n`;
        atomicWriteFile(anchorPath, anchorRaw);
      }
    }
  }

  return { ok: true, config: cfg, appendedSections, appendedFields };
}
