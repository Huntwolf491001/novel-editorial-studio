/**
 * Chapter Accordion Tree builder:
 * Groups finals + drafts into chapter banners.
 * Default opened file is always FINAL when present, else latest draft.
 */

import { deriveChapterKey } from './format.mjs';

function extractNumericOrder(str) {
  const s = String(str || '');
  const mCn = s.match(/^第\s*([0-9一二三四五六七八九十百千两零〇]+)\s*章/);
  if (mCn) {
    const n = parseChineseNumber(mCn[1]);
    if (n) return n;
  }
  const m = s.match(/(\d{1,5})/);
  return m ? Number(m[1]) : 999999;
}

function versionRank(name) {
  const lower = String(name || '').toLowerCase();
  if (lower.includes('_raw')) return 0;
  const mv = lower.match(/_v(\d+)/);
  if (mv) return 10 + Number(mv[1]);
  if (lower.includes('finale') || lower.includes('final')) return 100;
  return 5;
}

function formatChapterTitle(name, fallbackKey) {
  const stem = String(name || '').replace(/\.(md|txt)$/i, '').trim();
  if (!stem) return fallbackKey || '';
  const mPureNum = stem.match(/^0*(\d{1,4})$/);
  if (mPureNum) {
    return `第 ${Number(mPureNum[1])} 章`;
  }
  const mNumTitle = stem.match(/^0*(\d{1,4})\s*[-–—]\s*(.+)$/);
  if (mNumTitle) {
    const num = Number(mNumTitle[1]);
    const rest = mNumTitle[2].trim();
    if (/^番外/.test(rest)) return `${mNumTitle[1]} - ${rest}`;
    return `第 ${num} 章 · ${rest}`;
  }
  const mCh = stem.match(/^ch0*(\d+)(?:_([a-z]))?$/i);
  if (mCh) {
    const num = Number(mCh[1]);
    return mCh[2] ? `第 ${num} 章（${mCh[2].toUpperCase()}）` : `第 ${num} 章`;
  }
  const mSpecial = stem.match(/^special_(\d+)_([a-z0-9]+)/i);
  if (mSpecial) {
    return `番外 · ${mSpecial[1]} ${mSpecial[2]}`;
  }
  return stem;
}

export function buildChapterTree(files, chapterLinksForBook = {}) {
  const drafts = Array.isArray(files?.drafts) ? files.drafts : [];
  const finals = Array.isArray(files?.finals) ? files.finals : [];

  // Map final filename -> final entry & list of matched drafts
  const finalMap = new Map();
  const finalByChapterKey = new Map();
  for (const f of finals) {
    const key = f.chapterKey || deriveChapterKey(f.name);
    finalMap.set(f.name, {
      final: f,
      chapterKey: key,
      drafts: [],
    });
    finalByChapterKey.set(key, f.name);
  }

  const unmatchedDraftGroups = new Map();

  for (const d of drafts) {
    const key = d.chapterKey || deriveChapterKey(d.name);
    const linkedFinalName = chapterLinksForBook[key] || finalByChapterKey.get(key);
    if (linkedFinalName && finalMap.has(linkedFinalName)) {
      finalMap.get(linkedFinalName).drafts.push(d);
    } else {
      if (!unmatchedDraftGroups.has(key)) unmatchedDraftGroups.set(key, []);
      unmatchedDraftGroups.get(key).push(d);
    }
  }

  const banners = [];

  for (const [finalName, entry] of finalMap.entries()) {
    const sortedDrafts = entry.drafts.slice().sort((a, b) => {
      const rankDiff = versionRank(b.name) - versionRank(a.name);
      if (rankDiff !== 0) return rankDiff;
      return (b.mtimeMs || 0) - (a.mtimeMs || 0);
    });
    banners.push({
      id: `final:${entry.final.name}`,
      chapterKey: entry.chapterKey,
      title: formatChapterTitle(finalName, entry.chapterKey),
      status: 'final',
      sortOrder: extractNumericOrder(finalName),
      defaultFile: entry.final,
      versions: [entry.final, ...sortedDrafts],
      versionCount: 1 + sortedDrafts.length,
    });
  }

  for (const [key, list] of unmatchedDraftGroups.entries()) {
    const sortedDrafts = list.slice().sort((a, b) => {
      const rankDiff = versionRank(b.name) - versionRank(a.name);
      if (rankDiff !== 0) return rankDiff;
      return (b.mtimeMs || 0) - (a.mtimeMs || 0);
    });
    const latest = sortedDrafts[0];
    banners.push({
      id: `draft:${key}`,
      chapterKey: key,
      title: formatChapterTitle(key, key),
      status: 'draft',
      sortOrder: extractNumericOrder(key),
      defaultFile: latest,
      versions: sortedDrafts,
      versionCount: sortedDrafts.length,
    });
  }

  // Include outline-only chapters as planned (待写) items so co-created chapter skeletons appear in the sidebar
  const coveredKeys = new Set();
  for (const k of finalByChapterKey.keys()) coveredKeys.add(String(k).toLowerCase());
  for (const k of unmatchedDraftGroups.keys()) coveredKeys.add(String(k).toLowerCase());
  for (const k of Object.keys(chapterLinksForBook || {})) coveredKeys.add(String(k).toLowerCase());

  const outlines = Array.isArray(files?.outlines) ? files.outlines : [];
  for (const o of outlines) {
    const key = String(o.chapterKey || deriveChapterKey(o.name)).toLowerCase();
    if (!key || coveredKeys.has(key)) continue;
    coveredKeys.add(key);
    banners.push({
      id: `planned:${key}`,
      chapterKey: key,
      title: formatChapterTitle(o.name, key),
      status: 'planned',
      sortOrder: extractNumericOrder(key),
      defaultFile: o,
      versions: [],
      versionCount: 0,
    });
  }

  // Sort: drafts at top, finals descending, planned ascending by chapter number
  const draftBanners = banners
    .filter((b) => b.status === 'draft')
    .sort((a, b) => (b.defaultFile?.mtimeMs || 0) - (a.defaultFile?.mtimeMs || 0));
  const finalBanners = banners
    .filter((b) => b.status === 'final')
    .sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return b.sortOrder - a.sortOrder;
      return String(b.title).localeCompare(String(a.title), 'zh-CN', { numeric: true });
    });
  const plannedBanners = banners
    .filter((b) => b.status === 'planned')
    .sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return String(a.title).localeCompare(String(b.title), 'zh-CN', { numeric: true });
    });

  return [...draftBanners, ...finalBanners, ...plannedBanners];
}

export function computeNextChapterKey(files) {
  let maxNum = 0;
  const all = [...(files?.finals || []), ...(files?.drafts || [])];
  for (const f of all) {
    const key = String(f?.chapterKey || deriveChapterKey(f?.name || ''));
    const m = key.match(/^ch(\d{1,4})(?:_[a-z])?$/i);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const num = maxNum + 1;
  return {
    num,
    padded: String(num).padStart(3, '0'),
    chapterKey: `ch${String(num).padStart(2, '0')}`,
    label: `第 ${num} 章`,
  };
}

export function formatDraftVersionLabel(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.includes('_raw')) return '初稿 (raw)';
  const mv = lower.match(/_v(\d+)/);
  if (mv) return `第 ${mv[1]} 稿 (v${mv[1]})`;
  return String(filename || '').replace(/\.(md|txt)$/i, '');
}

export function getNextDraftVersionPath(files, chapterKey, suffix = '') {
  const existing = (files?.drafts || []).filter(
    (d) => (d.chapterKey || deriveChapterKey(d.name)) === chapterKey
  );
  if (suffix === 'raw') {
    const hasRaw = existing.some((d) => d.name === `${chapterKey}_raw.md`);
    if (!hasRaw) return `drafts/${chapterKey}_raw.md`;
  }
  let maxV = 0;
  for (const d of existing) {
    const m = d.name.match(/_v(\d+)\.(?:md|txt)$/i);
    if (m) maxV = Math.max(maxV, Number(m[1]));
  }
  return `drafts/${chapterKey}_v${maxV + 1}.md`;
}

const CN_DIGIT_MAP = {
  零: 0, 〇: 0,
  一: 1, 壹: 1,
  二: 2, 两: 2, 贰: 2,
  三: 3, 叁: 3,
  四: 4, 肆: 4,
  五: 5, 伍: 5,
  六: 6, 陆: 6,
  七: 7, 柒: 7,
  八: 8, 捌: 8,
  九: 9, 玖: 9,
};

const CN_UNIT_MAP = {
  十: 10, 拾: 10,
  百: 100, 佰: 100,
  千: 1000, 仟: 1000,
};

export function parseChineseNumber(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  let total = 0;
  let current = 0;
  let matched = false;
  for (const ch of s) {
    if (ch in CN_DIGIT_MAP) {
      current = CN_DIGIT_MAP[ch];
      matched = true;
    } else if (ch in CN_UNIT_MAP) {
      const unit = CN_UNIT_MAP[ch];
      if (current === 0 && !matched && unit === 10) {
        current = 1;
      } else if (current === 0 && unit === 10) {
        current = 1;
      }
      total += current * unit;
      current = 0;
      matched = true;
    } else {
      return null;
    }
  }
  const result = total + current;
  return matched && result > 0 ? result : null;
}

export function extractChapterNumberFromText(text) {
  const lines = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 2);

  for (const line of lines) {
    const cleaned = line.replace(/^[#>*\s【\[]+/, '').trim();
    const mZh = cleaned.match(/^第\s*([0-9一二三四五六七八九十百千万两零〇]+)\s*章(?:\b|[\s:：\-–—·、]|$)/);
    if (mZh) {
      const num = parseChineseNumber(mZh[1]);
      if (num) return { num, chapterKey: `ch${String(num).padStart(2, '0')}` };
    }
    const mEn = cleaned.match(/^(?:chapter|ch)\s*0*(\d{1,4})(?:\b|[\s:：\-–—]|$)/i);
    if (mEn) {
      const num = Number(mEn[1]);
      if (Number.isFinite(num) && num > 0) return { num, chapterKey: `ch${String(num).padStart(2, '0')}` };
    }
  }
  return null;
}

export function detectNewChapterIntent(userText) {
  const s = String(userText || '').trim();
  if (!s) return { isNewChapter: false, explicitNum: null, explicitKey: '' };

  // Explicit chapter number with create/write/draft verb
  const mVerbBefore = s.match(/(?:写|起草|开|生成|出|来写|开始写|继续写|撰写|推进到?)\s*第\s*([0-9一二三四五六七八九十百千两零〇]+)\s*章/);
  const mVerbAfter = s.match(/第\s*([0-9一二三四五六七八九十百千两零〇]+)\s*章.{0,12}(?:开始写|起草|写出来|写吧|正文|初稿|prompt|开写)/i);
  const mNum = mVerbBefore || mVerbAfter;
  if (mNum) {
    const num = parseChineseNumber(mNum[1]);
    if (num) {
      return {
        isNewChapter: true,
        explicitNum: num,
        explicitKey: `ch${String(num).padStart(2, '0')}`,
      };
    }
  }

  // Relative next-chapter phrases
  const hasRelativeNext =
    /(?:写|开|起草|生成|开始|继续|推|来|出|准备).{0,6}(?:下一章|下章|新的一章|新一章|新章)/.test(s) ||
    /^(?:下一章|新的一章|开新章|写下章|继续往下写)/.test(s);
  if (hasRelativeNext) {
    return { isNewChapter: true, explicitNum: null, explicitKey: '' };
  }

  return { isNewChapter: false, explicitNum: null, explicitKey: '' };
}

function quickBigramOverlap(a, b) {
  const s1 = String(a || '').replace(/\s+/g, '').slice(0, 800);
  const s2 = String(b || '').replace(/\s+/g, '').slice(0, 800);
  if (s1.length < 4 || s2.length < 4) return 1;
  const set1 = new Set();
  for (let i = 0; i < s1.length - 1; i++) set1.add(s1.slice(i, i + 2));
  let hits = 0;
  let total = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    total++;
    if (set1.has(s2.slice(i, i + 2))) hits++;
  }
  return total > 0 ? hits / total : 0;
}

export function resolveDraftTargetChapterKey({
  files,
  requestedKey = '',
  draftText = '',
  userRequest = '',
  forceNewChapter = false,
  currentFileContent = '',
  isCurrentFinal = false,
  isCurrentDoc = false,
}) {
  const finals = Array.isArray(files?.finals) ? files.finals : [];
  const drafts = Array.isArray(files?.drafts) ? files.drafts : [];
  const isFinalized = (k) => finals.some((f) => String(f.chapterKey || deriveChapterKey(f.name)).toLowerCase() === String(k || '').toLowerCase());
  const existsAsSaved = (k) =>
    isFinalized(k) ||
    drafts.some((f) => String(f.chapterKey || deriveChapterKey(f.name)).toLowerCase() === String(k || '').toLowerCase());

  const intent = detectNewChapterIntent(userRequest);
  if (intent.explicitKey) {
    if (!isFinalized(intent.explicitKey)) {
      return { chapterKey: intent.explicitKey, isNewChapter: true, reason: 'user_explicit_chapter' };
    }
    return { chapterKey: computeNextChapterKey(files).chapterKey, isNewChapter: true, reason: 'explicit_already_final' };
  }

  const heading = extractChapterNumberFromText(draftText);
  if (heading?.chapterKey) {
    if (heading.chapterKey.toLowerCase() !== String(requestedKey || '').toLowerCase() && !isFinalized(heading.chapterKey)) {
      return { chapterKey: heading.chapterKey, isNewChapter: true, reason: 'draft_heading' };
    }
  }

  const placeholderKey = !requestedKey || ['auto', 'doc', 'ch_new'].includes(String(requestedKey));
  if (forceNewChapter || intent.isNewChapter || placeholderKey || isCurrentFinal || isCurrentDoc) {
    return { chapterKey: computeNextChapterKey(files).chapterKey, isNewChapter: true, reason: 'auto_advance' };
  }

  // Content divergence check: completely different full chapter pasted/grabbed while old draft is open
  const draftCjk = (String(draftText || '').match(/[\u4e00-\u9fff]/g) || []).length;
  const curCjk = (String(currentFileContent || '').match(/[\u4e00-\u9fff]/g) || []).length;
  if (draftCjk >= 500 && curCjk >= 400 && existsAsSaved(requestedKey)) {
    const overlap = quickBigramOverlap(currentFileContent, draftText);
    if (overlap < 0.12) {
      return { chapterKey: computeNextChapterKey(files).chapterKey, isNewChapter: true, reason: 'content_diverged' };
    }
  }

  return { chapterKey: requestedKey, isNewChapter: false, reason: 'same_chapter' };
}
