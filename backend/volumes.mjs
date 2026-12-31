/**
 * Volume (分卷) structure per book, stored at `books/<slug>/volumes.json`.
 * Never created on read; only written when the user edits volumes in the UI.
 *
 * {
 *   "volumes": [
 *     { "id": "vol_1", "title": "第一卷 · 雨夜", "rangeStart": 1, "rangeEnd": 30, "chapterKeys": ["special_2026_family"] }
 *   ]
 * }
 *
 * Assignment priority (computed client-side): explicit chapterKeys > numeric range > 未分卷.
 */

import fs from 'node:fs';
import path from 'node:path';
import { resolveBookDir } from './core.mjs';

const KEY_RE = /^[a-zA-Z0-9_-]{1,80}$/;

function toIntOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export function sanitizeVolumeConfig(raw) {
  const list = Array.isArray(raw?.volumes) ? raw.volumes : [];
  const seenIds = new Set();
  const claimedKeys = new Set();
  const volumes = [];
  for (const v of list) {
    if (!v || typeof v !== 'object') continue;
    let id = String(v.id || '').trim();
    if (!KEY_RE.test(id) || seenIds.has(id)) {
      id = `vol_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    }
    seenIds.add(id);
    const title = String(v.title || '').trim().slice(0, 60) || '未命名分卷';
    let rangeStart = toIntOrNull(v.rangeStart);
    let rangeEnd = toIntOrNull(v.rangeEnd);
    if (rangeStart !== null && rangeEnd !== null && rangeStart > rangeEnd) {
      [rangeStart, rangeEnd] = [rangeEnd, rangeStart];
    }
    const chapterKeys = [];
    for (const k of Array.isArray(v.chapterKeys) ? v.chapterKeys : []) {
      const key = String(k || '').trim();
      // a chapter can only belong to one volume explicitly
      if (KEY_RE.test(key) && !claimedKeys.has(key)) {
        claimedKeys.add(key);
        chapterKeys.push(key);
      }
    }
    volumes.push({ id, title, rangeStart, rangeEnd, chapterKeys });
  }
  return { volumes };
}

export function readVolumeConfig(repoPath, slug) {
  try {
    const file = path.join(resolveBookDir(repoPath, slug), 'volumes.json');
    if (!fs.existsSync(file)) return { volumes: [] };
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8').replace(/^\uFEFF/, ''));
    return sanitizeVolumeConfig(raw);
  } catch {
    return { volumes: [] };
  }
}

export function saveVolumeConfig(repoPath, slug, config) {
  const clean = sanitizeVolumeConfig(config);
  const file = path.join(resolveBookDir(repoPath, slug), 'volumes.json');
  const tmp = `${file}.studio.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, file);
  return clean;
}
