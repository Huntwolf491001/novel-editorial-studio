/**
 * Chapter Accordion Tree builder:
 * Groups finals + drafts into chapter banners.
 * Default opened file is always FINAL when present, else latest draft.
 */

import { deriveChapterKey } from './format.mjs';

function extractNumericOrder(str) {
  const m = String(str || '').match(/(\d{1,5})/);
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
  const stem = String(name || '').replace(/\.(md|txt)$/i, '');
  if (/^\d{1,4}\s*[-–—]/.test(stem)) {
    return stem;
  }
  const mCh = stem.match(/^ch(\d+)(?:_([a-z]))?/i);
  if (mCh) {
    const num = String(Number(mCh[1]));
    return mCh[2] ? `第 ${num} 章（${mCh[2].toUpperCase()}）` : `第 ${num} 章`;
  }
  const mSpecial = stem.match(/^special_(\d+)_([a-z0-9]+)/i);
  if (mSpecial) {
    return `番外 · ${mSpecial[1]} ${mSpecial[2]}`;
  }
  return fallbackKey || stem;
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
