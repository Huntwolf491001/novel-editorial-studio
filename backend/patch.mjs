/**
 * Paragraph-numbered Patch Protocol & Zero-Quota Local Writer Prompt Assembler.
 * Enables both DeepSeek API and Gemini Webview Editor to output tiny XML patches
 * (<PATCH p="7" cat="P2" reason="...">...</PATCH>) instead of echoing whole chapters.
 */

import { normalizeNovelText } from './format.mjs';

function extractTag(text, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = String(text || '').match(re);
  return m ? m[1].trim() : '';
}

function parseAttrMap(attrStr) {
  const attrs = {};
  const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m;
  while ((m = re.exec(String(attrStr || ''))) !== null) {
    attrs[m[1].toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? '').trim();
  }
  return attrs;
}

export function splitParagraphs(text) {
  const clean = normalizeNovelText(String(text || ''), { trailingNewline: false }).trim();
  if (!clean) return [];
  return clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Number each paragraph with [P01], [P02], ... (1-based) so editors can target
 * exact paragraphs with compact XML <PATCH> blocks.
 */
export function numberParagraphs(text) {
  const paragraphs = splitParagraphs(text);
  const pad = paragraphs.length >= 100 ? 3 : 2;
  const numberedText = paragraphs
    .map((p, idx) => `[P${String(idx + 1).padStart(pad, '0')}] ${p}`)
    .join('\n\n');
  return { paragraphs, numberedText };
}

/**
 * Parse editor reply into patched full text + structured edit notes.
 * Supports:
 * 1) <PATCH p="N" cat="P2" reason="..." op="replace|delete|insert_after">...</PATCH>
 * 2) <PATCHES>[{"p":7,"cat":"P2","reason":"...","op":"replace","text":"..."}]</PATCHES>
 * 3) Fallback <REVISED_TEXT>...</REVISED_TEXT> or largest fenced text/txt block.
 */
export function parsePatchResponse(rawText, originalText, opts = {}) {
  const raw = String(rawText || '');
  const minFullTextRatio = typeof opts.minFullTextRatio === 'number' ? opts.minFullTextRatio : 0.55;
  const baseNormalized = normalizeNovelText(String(originalText || ''), { trailingNewline: false });
  const origParas = splitParagraphs(baseNormalized);
  const grade = extractTag(raw, 'GRADE') || '';
  const summary = extractTag(raw, 'SUMMARY') || '';

  const ops = [];
  const xmlRe = /<PATCH\b([^>]*)>([\s\S]*?)<\/PATCH>/gi;
  let m;
  while ((m = xmlRe.exec(raw)) !== null) {
    const attrs = parseAttrMap(m[1]);
    const pNum = parseInt(attrs.p || attrs.para || attrs.index || '0', 10);
    if (!Number.isFinite(pNum) || pNum < 1 || pNum > origParas.length) continue;
    const op = String(attrs.op || 'replace').toLowerCase();
    const cat = attrs.cat || attrs.category || '客观修改';
    const reason = attrs.reason || attrs.why || '编审建议修改';
    const body = String(m[2] || '').replace(/^\s*```(?:text|txt)?\r?\n?/i, '').replace(/\r?\n?```\s*$/, '').trim();
    ops.push({ p: pNum, op, cat, reason, text: body });
  }

  if (ops.length === 0) {
    const jsonRaw = extractTag(raw, 'PATCHES');
    if (jsonRaw) {
      try {
        const cleaned = jsonRaw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
        const arr = JSON.parse(cleaned);
        if (Array.isArray(arr)) {
          for (const item of arr) {
            const pNum = parseInt(String(item?.p ?? item?.para ?? item?.index ?? '0'), 10);
            if (!Number.isFinite(pNum) || pNum < 1 || pNum > origParas.length) continue;
            ops.push({
              p: pNum,
              op: String(item?.op || 'replace').toLowerCase(),
              cat: String(item?.cat || item?.category || '客观修改'),
              reason: String(item?.reason || item?.why || '编审建议修改'),
              text: String(item?.text ?? item?.revised ?? '').trim(),
            });
          }
        }
      } catch {
        // ignore invalid JSON fallback
      }
    }
  }

  if (ops.length > 0) {
    const replacements = new Map();
    const insertsAfter = new Map();
    const editNotes = [];

    for (const o of ops) {
      const idx = o.p - 1;
      const orig = origParas[idx] || '';
      if (o.op === 'delete') {
        replacements.set(idx, null);
        editNotes.push({ orig: orig.slice(0, 80), revised: '', category: o.cat, reason: o.reason });
      } else if (o.op === 'insert_after') {
        if (o.text) {
          const list = insertsAfter.get(idx) || [];
          list.push(o.text);
          insertsAfter.set(idx, list);
          editNotes.push({ orig: orig.slice(0, 80), revised: o.text.slice(0, 80), category: o.cat, reason: o.reason });
        }
      } else {
        replacements.set(idx, o.text);
        editNotes.push({ orig: orig.slice(0, 80), revised: o.text.slice(0, 80), category: o.cat, reason: o.reason });
      }
    }

    const out = [];
    for (let i = 0; i < origParas.length; i++) {
      if (replacements.has(i)) {
        const val = replacements.get(i);
        if (val !== null && String(val).trim()) {
          out.push(String(val).trim());
        }
      } else {
        out.push(origParas[i]);
      }
      if (insertsAfter.has(i)) {
        for (const extra of insertsAfter.get(i)) {
          if (extra.trim()) out.push(extra.trim());
        }
      }
    }

    const patchedText = normalizeNovelText(out.join('\n\n'), { trailingNewline: false });
    return {
      patchedText,
      appliedCount: ops.length,
      mode: 'patch',
      grade,
      summary,
      editNotes,
    };
  }

  // Fallback 1: <REVISED_TEXT>
  const taggedRevised = extractTag(raw, 'REVISED_TEXT');
  if (taggedRevised) {
    const revised = normalizeNovelText(taggedRevised, { trailingNewline: false });
    let editNotes = [];
    const notesRaw = extractTag(raw, 'EDIT_NOTES');
    if (notesRaw) {
      try {
        const cleaned = notesRaw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
        const parsedNotes = JSON.parse(cleaned);
        if (Array.isArray(parsedNotes)) editNotes = parsedNotes;
      } catch {
        // ignore invalid edit notes JSON
      }
    }
    return {
      patchedText: revised,
      appliedCount: revised !== baseNormalized ? 1 : 0,
      mode: 'fulltext',
      grade,
      summary,
      editNotes,
    };
  }

  // Fallback 2: largest text/txt fenced code block (only if substantial relative to original)
  const blocks = [...raw.matchAll(/```(?:text|txt)\r?\n([\s\S]*?)```/gi)];
  if (blocks.length > 0) {
    blocks.sort((a, b) => b[1].length - a[1].length);
    const candidate = blocks[0][1].trim();
    const minLen = Math.max(200, Math.floor(baseNormalized.length * minFullTextRatio));
    if (candidate.length >= minLen) {
      const revised = normalizeNovelText(candidate, { trailingNewline: false });
      return {
        patchedText: revised,
        appliedCount: revised !== baseNormalized ? 1 : 0,
        mode: 'fulltext',
        grade,
        summary,
        editNotes: [],
      };
    }
  }

  return {
    patchedText: baseNormalized,
    appliedCount: 0,
    mode: 'none',
    grade,
    summary,
    editNotes: [],
  };
}

/**
 * Deterministic zero-quota local 5-capsule positive writer prompt assembler.
 * Strictly excludes audit checklists, prescan errors, and negative blacklists (anti-P6).
 */
export function buildLocalWriterPrompt({
  bookConfig,
  chapterKey = 'ch_new',
  userRequest = '',
  templateMode = 'auto',
  targetWords = '4,000–5,000',
  pov = '',
  hardState = '',
  infoBoundary = '',
  tailText = '',
  chapterOutline = '',
  smartCtx = null,
  kbCtx = null,
  promptCtx = null,
  anchorsBlock = '',
  samplesBlock = '',
}) {
  const effectiveTemplate = templateMode === 'auto' ? 'A' : templateMode;
  const words = effectiveTemplate === 'E' ? '2,200（本轮仅写上半场）' : targetWords;
  const genreBlocksText = (promptCtx?.genreBlocks || []).map((g) => g.text).filter(Boolean).join('\n\n');

  const sections = [
    `请为《${bookConfig?.title || '未命名作品'}》撰写 **${chapterKey}** 正文（约 ${words} 字）。`,
    `输出规范：直接输出小说正文，段间严格空一行，不要附带标题、大纲复述、解释或自我总结。`,
  ];

  if (effectiveTemplate === 'A2') {
    sections.push(`【写作模式：A2 同窗口连推】紧贴接气句直接往下写，聚焦新增场景、对话交锋与动作推进。`);
  } else if (effectiveTemplate === 'B') {
    sections.push(`【写作模式：B 局部场次重构】仅围绕指定场次重写，保持前后衔接锚点与硬事实一致。`);
  } else if (effectiveTemplate === 'C') {
    sections.push(`【写作模式：C 全新净稿】从干净语境出发，全部靠具体动作、物件细节与人物声音推进场景。`);
  } else if (effectiveTemplate === 'E') {
    sections.push(`【写作模式：E 上下半场拆写】本轮先写上半场（约 2,200 字），停在紧绷的中场未完动作或新悬念处。`);
  }

  if (userRequest.trim()) {
    sections.push(`【本章写作要求】\n${userRequest.trim()}`);
  }
  if (chapterOutline && chapterOutline.trim()) {
    sections.push(`【本章场景细纲】\n${chapterOutline.trim()}`);
  }
  if (tailText && tailText.trim()) {
    sections.push(`【上一章结尾接气（直接顺接，勿重复）】\n「${tailText.trim()}」`);
  }
  if (pov.trim() || hardState.trim() || infoBoundary.trim()) {
    const stateLines = [
      pov.trim() ? `- 视角人物：${pov.trim()}` : '',
      hardState.trim() ? `- 硬状态：${hardState.trim()}` : '',
      infoBoundary.trim() ? `- 信息边界：${infoBoundary.trim()}` : '',
    ].filter(Boolean);
    sections.push(`【本场视角与硬状态】\n${stateLines.join('\n')}`);
  }
  if (smartCtx?.memoryBlock) {
    sections.push(`【前情状态与连续性记忆】\n${smartCtx.memoryBlock}`);
  }
  if (effectiveTemplate !== 'A2' && smartCtx?.bibleBlock) {
    sections.push(`【世界观与剧情主干】\n${smartCtx.bibleBlock}`);
  }
  if (smartCtx?.voicesBlock) {
    sections.push(`【本场角色声纹】\n${smartCtx.voicesBlock}`);
  }
  if (kbCtx?.promptBlock) {
    sections.push(kbCtx.promptBlock);
  }
  if (anchorsBlock && anchorsBlock.trim()) {
    sections.push(`【正向文风锚点】\n${anchorsBlock.trim()}`);
  }
  if (samplesBlock && samplesBlock.trim()) {
    sections.push(`【语感参考样段（只学句长、节奏与留白，不抄情节）】\n${samplesBlock.trim()}`);
  }
  if (effectiveTemplate !== 'A2' && genreBlocksText) {
    sections.push(`【题材与文风配方】\n${genreBlocksText}`);
  } else if (effectiveTemplate === 'A2' && promptCtx?.a2GuidanceBlock) {
    sections.push(`【连推语感提醒】\n${promptCtx.a2GuidanceBlock}`);
  }

  sections.push(`【收尾要求】章尾停在具体感官细节、未完动作或眼前麻烦上，把余韵留给读者。`);
  return sections.filter(Boolean).join('\n\n');
}
