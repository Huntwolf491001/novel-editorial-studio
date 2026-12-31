/**
 * Mid-book Manuscript Import helpers:
 * - UTF-8 / GB18030 auto-decoding (handles Windows GBK .txt novels without garbling)
 * - Auto-split merged novel text by chapter headings
 * - Scan local files/directories
 * - Batch import into books/<slug>/(finals|drafts)/ with optional volume assignment
 */

import fs from 'node:fs';
import path from 'node:path';
import { saveBookFile } from './core.mjs';
import { countCjkChars, deriveChapterKey } from './format.mjs';
import { readVolumeConfig, saveVolumeConfig } from './volumes.mjs';

const ALLOWED_EXTS = new Set(['.md', '.txt']);
const CHAPTER_HEADING_RE =
  /^(?:#{1,3}\s*)?(?:第[零一二三四五六七八九十百千万两0-9]{1,8}[章节回卷集部][^\n]{0,50}|Chapter\s+\d+[^\n]{0,50}|\d{1,4}\s*[-–—.、]\s*[^\n]{1,50}|(?:序章|楔子|引子|尾声|终章|番外[：:\s·\-][^\n]{0,40}))\s*$/i;

function naturalCompare(a, b) {
  return String(a).localeCompare(String(b), 'zh-CN', { numeric: true, sensitivity: 'base' });
}

export function decodeTextBuffer(buf) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  // Strip UTF-8 BOM if present
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return bytes.subarray(3).toString('utf-8');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

export function sanitizeImportFilename(rawName, fallbackIndex = 1) {
  const base = path.basename(String(rawName || '').trim()).replace(/\.[^.]+$/, '');
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\.+$/, '')
    .trim()
    .slice(0, 80);
  const finalStem = cleaned || `ch${String(fallbackIndex).padStart(3, '0')}`;
  return `${finalStem}.md`;
}

function makePreview(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
}

/**
 * Split a combined manuscript string into chapter items by heading lines.
 */
export function splitMergedManuscript(rawText, fallbackTitle = '导入章节') {
  const normalized = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.length > 64) continue;
    if (CHAPTER_HEADING_RE.test(line)) {
      hits.push({ lineIdx: i, title: line.replace(/^#{1,3}\s*/, '').trim() });
    }
  }

  // Filter out accidental TOC runs where consecutive headings have < 30 chars body
  const realHits = [];
  for (let i = 0; i < hits.length; i++) {
    const start = hits[i].lineIdx;
    const end = i + 1 < hits.length ? hits[i + 1].lineIdx : lines.length;
    const body = lines.slice(start + 1, end).join('\n').trim();
    if (body.length >= 30 || hits.length === 1) {
      realHits.push({ start, end, title: hits[i].title, body });
    }
  }

  if (realHits.length < 2) {
    const title = realHits[0]?.title || fallbackTitle;
    const filename = sanitizeImportFilename(title, 1);
    return [
      {
        index: 1,
        title,
        filename,
        chapterKey: deriveChapterKey(filename),
        cjkChars: countCjkChars(normalized),
        preview: makePreview(normalized),
        content: normalized,
      },
    ];
  }

  const items = [];
  // Keep meaningful prologue text before first heading
  const preface = lines.slice(0, realHits[0].start).join('\n').trim();
  if (countCjkChars(preface) >= 80) {
    const fn = sanitizeImportFilename('000 - 序幕', 0);
    items.push({
      index: 0,
      title: '序幕',
      filename: fn,
      chapterKey: deriveChapterKey(fn),
      cjkChars: countCjkChars(preface),
      preview: makePreview(preface),
      content: preface,
    });
  }

  realHits.forEach((h, idx) => {
    const seq = idx + 1;
    const fullContent = `${h.title}\n\n${h.body}`.trim();
    const stemHasNum = /^\d{1,4}\s*[-–—]/.test(h.title);
    const filename = sanitizeImportFilename(
      stemHasNum ? h.title : `${String(seq).padStart(3, '0')} - ${h.title}`,
      seq
    );
    items.push({
      index: seq,
      title: h.title,
      filename,
      chapterKey: deriveChapterKey(filename),
      cjkChars: countCjkChars(fullContent),
      preview: makePreview(h.body),
      content: fullContent,
    });
  });

  return items;
}

export function scanLocalImportFiles(inputPaths = []) {
  const expanded = [];
  for (const rawPath of Array.isArray(inputPaths) ? inputPaths : []) {
    const p = String(rawPath || '').trim();
    if (!p || !fs.existsSync(p)) continue;
    const stat = fs.statSync(p);
    if (stat.isDirectory()) {
      const ents = fs
        .readdirSync(p, { withFileTypes: true })
        .filter((e) => e.isFile() && ALLOWED_EXTS.has(path.extname(e.name).toLowerCase()))
        .map((e) => e.name)
        .sort(naturalCompare);
      for (const name of ents) {
        expanded.push(path.join(p, name));
      }
    } else if (stat.isFile() && ALLOWED_EXTS.has(path.extname(p).toLowerCase())) {
      expanded.push(p);
    }
  }

  const seen = new Set();
  const uniquePaths = expanded.filter((p) => {
    const key = path.resolve(p).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return uniquePaths.map((absPath, idx) => {
    const base = path.basename(absPath);
    const buf = fs.readFileSync(absPath);
    const content = decodeTextBuffer(buf).replace(/\r\n/g, '\n');
    const filename = sanitizeImportFilename(base, idx + 1);
    return {
      index: idx + 1,
      path: absPath,
      name: base,
      title: base.replace(/\.(md|txt)$/i, ''),
      filename,
      chapterKey: deriveChapterKey(filename),
      cjkChars: countCjkChars(content),
      preview: makePreview(content),
      content,
    };
  });
}

export function executeManuscriptImport({
  repoPath,
  bookSlug,
  items = [],
  targetGroup = 'finals',
  normalize = true,
  stripLeadingTitle = false,
  overwrite = false,
  volumeId = null,
  newVolumeTitle = '',
}) {
  const group = targetGroup === 'drafts' ? 'drafts' : 'finals';
  const imported = [];
  const skipped = [];
  let totalChars = 0;

  for (let i = 0; i < (Array.isArray(items) ? items : []).length; i++) {
    const item = items[i];
    if (!item || typeof item.content !== 'string' || !item.content.trim()) {
      skipped.push({ filename: item?.filename || `item_${i + 1}`, reason: '内容为空' });
      continue;
    }

    const rawFn = String(item.filename || '').trim();
    if (rawFn.includes('/') || rawFn.includes('\\') || rawFn.includes('..')) {
      skipped.push({ filename: rawFn, reason: '非法文件名' });
      continue;
    }
    const safeName = sanitizeImportFilename(rawFn, i + 1);
    const relPath = `${group}/${safeName}`;
    const absTarget = path.resolve(repoPath, 'books', bookSlug, relPath);

    if (fs.existsSync(absTarget) && !overwrite) {
      skipped.push({ filename: safeName, reason: '已存在同名文件' });
      continue;
    }

    const saved = saveBookFile(repoPath, bookSlug, relPath, item.content, {
      normalize: Boolean(normalize),
      stripLeadingTitle: Boolean(stripLeadingTitle),
      trailingNewline: false,
    });
    const chapterKey = deriveChapterKey(safeName);
    imported.push({
      relPath: saved.relPath,
      filename: safeName,
      chapterKey,
      cjkChars: saved.cjkChars,
    });
    totalChars += saved.cjkChars;
  }

  let volumeConfig = readVolumeConfig(repoPath, bookSlug);
  const importedKeys = [...new Set(imported.map((x) => x.chapterKey.toLowerCase()))];
  const cleanNewVol = String(newVolumeTitle || '').trim();

  if (importedKeys.length > 0 && cleanNewVol) {
    const newVol = {
      id: `vol_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      title: cleanNewVol,
      rangeStart: null,
      rangeEnd: null,
      chapterKeys: importedKeys,
    };
    volumeConfig = saveVolumeConfig(repoPath, bookSlug, {
      volumes: [...volumeConfig.volumes, newVol],
    });
  } else if (importedKeys.length > 0 && volumeId) {
    const keySet = new Set(importedKeys);
    const nextVols = volumeConfig.volumes.map((v) => {
      const stripped = (v.chapterKeys || []).filter((k) => !keySet.has(k.toLowerCase()));
      if (v.id === volumeId) {
        return { ...v, chapterKeys: [...stripped, ...importedKeys] };
      }
      return { ...v, chapterKeys: stripped };
    });
    volumeConfig = saveVolumeConfig(repoPath, bookSlug, { volumes: nextVols });
  }

  return {
    ok: true,
    imported,
    skipped,
    totalChars,
    volumeConfig,
  };
}
