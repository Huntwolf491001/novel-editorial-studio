/**
 * 3-Tier Constraint Pack Loader & Bundle Resolver (v2.1).
 * - Tier 2 (`config/packs/*.json`): genre / relationship / platform constraints
 * - Tier 3 (`config/styles/*.json`): voice / prose-style tuning & cold-start micro sample
 * - Strict separation: `audit_checklist` & `audit_anti_drift` are ONLY for editorial audits,
 *   never forwarded into writer Prompts (Positive Prompt Only).
 */

import fs from 'node:fs';
import path from 'node:path';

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
