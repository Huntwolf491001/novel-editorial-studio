/**
 * Long-novel structured memory & smart section-aware recall engine (v2.0).
 * Stores persistent state per book in `books/<slug>/memory/state.json`.
 * Lazy on read (never mutates legacy books that don't have memory/ yet).
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseCharacters } from './prompts.mjs';

function assertValidSlug(slug) {
  const s = String(slug || '').trim();
  if (!s || !/^[a-zA-Z0-9_-]{1,64}$/.test(s)) {
    throw new Error(`非法书目 slug：${slug}`);
  }
  return s;
}

function getBookDir(repoPath, slug) {
  const safe = assertValidSlug(slug);
  const root = path.resolve(repoPath, 'books');
  const dir = path.resolve(root, safe);
  if (!dir.startsWith(root + path.sep)) {
    throw new Error('非法书目路径越界');
  }
  return dir;
}

export function getMemoryFilePath(repoPath, slug) {
  return path.join(getBookDir(repoPath, slug), 'memory', 'state.json');
}

export function createEmptyMemory() {
  return {
    version: 1,
    updatedAt: '',
    currentTime: '',
    currentLocation: '',
    activeCast: [],
    characterStates: [],
    foreshadowing: [],
    chapterSummaries: [],
    volumeSummaries: [],
  };
}

function normalizeMemory(raw) {
  const base = createEmptyMemory();
  if (!raw || typeof raw !== 'object') return base;
  return {
    version: 1,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    currentTime: typeof raw.currentTime === 'string' ? raw.currentTime : '',
    currentLocation: typeof raw.currentLocation === 'string' ? raw.currentLocation : '',
    activeCast: Array.isArray(raw.activeCast)
      ? [...new Set(raw.activeCast.map((x) => String(x || '').trim()).filter(Boolean))]
      : [],
    characterStates: Array.isArray(raw.characterStates) ? raw.characterStates.filter((x) => x && x.name) : [],
    foreshadowing: Array.isArray(raw.foreshadowing) ? raw.foreshadowing.filter((x) => x && (x.id || x.summary)) : [],
    chapterSummaries: Array.isArray(raw.chapterSummaries) ? raw.chapterSummaries.filter((x) => x && x.chapterKey) : [],
    volumeSummaries: Array.isArray(raw.volumeSummaries) ? raw.volumeSummaries.filter((x) => x && x.title) : [],
  };
}

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.studio.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, filePath);
}

export function readBookMemory(repoPath, slug) {
  const filePath = getMemoryFilePath(repoPath, slug);
  if (!fs.existsSync(filePath)) return createEmptyMemory();
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, ''));
    return normalizeMemory(raw);
  } catch {
    return createEmptyMemory();
  }
}

export function saveBookMemory(repoPath, slug, data) {
  const mem = normalizeMemory(data);
  mem.updatedAt = new Date().toISOString();
  const filePath = getMemoryFilePath(repoPath, slug);
  atomicWriteJson(filePath, mem);
  return mem;
}

export function hasMemoryContent(memory) {
  if (!memory) return false;
  return Boolean(
    memory.currentTime ||
      memory.currentLocation ||
      memory.activeCast?.length ||
      memory.characterStates?.length ||
      memory.foreshadowing?.length ||
      memory.chapterSummaries?.length ||
      memory.volumeSummaries?.length
  );
}

function pickNonEmpty(nextVal, prevVal = '') {
  if (typeof nextVal === 'string' && nextVal.trim()) return nextVal.trim();
  return prevVal;
}

function nextForeshadowId(existingList) {
  let maxN = 0;
  for (const item of existingList) {
    const m = String(item?.id || '').match(/^F(\d+)$/i);
    if (m) maxN = Math.max(maxN, Number(m[1]));
  }
  return `F${String(maxN + 1).padStart(2, '0')}`;
}

/**
 * Merge a structured <MEMORY_UPDATE> patch object into `books/<slug>/memory/state.json`.
 */
export function mergeMemoryUpdate(repoPath, slug, chapterKey = '', patchObj = null) {
  if (!patchObj || typeof patchObj !== 'object' || Array.isArray(patchObj)) {
    return { updated: false, memory: readBookMemory(repoPath, slug) };
  }

  const mem = readBookMemory(repoPath, slug);
  let updated = false;
  const chKey = String(chapterKey || '').trim();

  if (typeof patchObj.currentTime === 'string' && patchObj.currentTime.trim()) {
    mem.currentTime = patchObj.currentTime.trim();
    updated = true;
  }
  if (typeof patchObj.currentLocation === 'string' && patchObj.currentLocation.trim()) {
    mem.currentLocation = patchObj.currentLocation.trim();
    updated = true;
  }
  if (Array.isArray(patchObj.activeCast) && patchObj.activeCast.length > 0) {
    const cleaned = [...new Set(patchObj.activeCast.map((x) => String(x || '').trim()).filter(Boolean))];
    if (cleaned.length > 0) {
      mem.activeCast = cleaned;
      updated = true;
    }
  }

  if (Array.isArray(patchObj.characterStates)) {
    for (const entry of patchObj.characterStates) {
      const name = String(entry?.name || '').trim();
      if (!name) continue;
      const idx = mem.characterStates.findIndex((c) => c.name === name);
      if (idx >= 0) {
        const prev = mem.characterStates[idx];
        mem.characterStates[idx] = {
          name,
          location: pickNonEmpty(entry.location, prev.location),
          status: pickNonEmpty(entry.status, prev.status),
          injuries: pickNonEmpty(entry.injuries, prev.injuries),
          inventory: pickNonEmpty(entry.inventory, prev.inventory),
          knows: pickNonEmpty(entry.knows, prev.knows),
          doesNotKnow: pickNonEmpty(entry.doesNotKnow, prev.doesNotKnow),
          updatedAtChapter: chKey || prev.updatedAtChapter || '',
        };
      } else {
        mem.characterStates.push({
          name,
          location: pickNonEmpty(entry.location),
          status: pickNonEmpty(entry.status),
          injuries: pickNonEmpty(entry.injuries),
          inventory: pickNonEmpty(entry.inventory),
          knows: pickNonEmpty(entry.knows),
          doesNotKnow: pickNonEmpty(entry.doesNotKnow),
          updatedAtChapter: chKey,
        });
      }
      updated = true;
    }
  }

  if (Array.isArray(patchObj.foreshadowing)) {
    for (const f of patchObj.foreshadowing) {
      const summary = String(f?.summary || '').trim();
      let fid = String(f?.id || '').trim();
      if (!fid && !summary) continue;
      let idx = fid ? mem.foreshadowing.findIndex((x) => String(x.id).toLowerCase() === fid.toLowerCase()) : -1;
      if (idx < 0 && summary) {
        idx = mem.foreshadowing.findIndex((x) => String(x.summary || '').trim() === summary);
      }
      const rawStatus = String(f?.status || '').toLowerCase();
      const status =
        rawStatus === 'paid_off' || rawStatus === '已回收' || rawStatus === 'closed'
          ? 'paid_off'
          : rawStatus === 'abandoned' || rawStatus === '已弃用'
          ? 'abandoned'
          : 'open';

      if (idx >= 0) {
        const prev = mem.foreshadowing[idx];
        mem.foreshadowing[idx] = {
          ...prev,
          summary: summary || prev.summary,
          status: rawStatus ? status : prev.status || 'open',
          doNotReveal: pickNonEmpty(f.doNotReveal, prev.doNotReveal),
          paidOffChapter: status === 'paid_off' ? chKey || prev.paidOffChapter || '' : prev.paidOffChapter || '',
        };
      } else {
        if (!fid) fid = nextForeshadowId(mem.foreshadowing);
        mem.foreshadowing.push({
          id: fid,
          summary,
          plantedChapter: String(f.plantedChapter || chKey || '').trim(),
          status,
          doNotReveal: pickNonEmpty(f.doNotReveal),
          paidOffChapter: status === 'paid_off' ? chKey : '',
        });
      }
      updated = true;
    }
  }

  const chSum = patchObj.chapterSummary;
  if (chSum && typeof chSum === 'object' && String(chSum.summary || '').trim()) {
    const targetKey = String(chSum.chapterKey || chKey || '').trim();
    if (targetKey) {
      const record = {
        chapterKey: targetKey,
        title: String(chSum.title || '').trim(),
        time: String(chSum.time || patchObj.currentTime || '').trim(),
        location: String(chSum.location || patchObj.currentLocation || '').trim(),
        summary: String(chSum.summary || '').trim(),
        cost: String(chSum.cost || '').trim(),
        hook: String(chSum.hook || '').trim(),
        characters: Array.isArray(chSum.characters)
          ? [...new Set(chSum.characters.map((x) => String(x || '').trim()).filter(Boolean))]
          : [],
      };
      const idx = mem.chapterSummaries.findIndex((c) => c.chapterKey === targetKey);
      if (idx >= 0) mem.chapterSummaries[idx] = record;
      else mem.chapterSummaries.push(record);
      updated = true;
    }
  }

  if (Array.isArray(patchObj.volumeSummaries)) {
    for (const v of patchObj.volumeSummaries) {
      const title = String(v?.title || '').trim();
      const summary = String(v?.summary || '').trim();
      if (!title || !summary) continue;
      const vid = String(v.volumeId || title).trim();
      const idx = mem.volumeSummaries.findIndex((x) => x.volumeId === vid || x.title === title);
      const rec = {
        volumeId: vid,
        title,
        summary,
        chaptersCovered: String(v.chaptersCovered || '').trim(),
      };
      if (idx >= 0) mem.volumeSummaries[idx] = rec;
      else mem.volumeSummaries.push(rec);
      updated = true;
    }
  }

  if (!updated) return { updated: false, memory: mem };
  const saved = saveBookMemory(repoPath, slug, mem);
  return { updated: true, memory: saved };
}

export function renderMemoryMarkdown(
  memory,
  { maxRecentChapters = 10, includePaidOff = false, focusNames = [] } = {}
) {
  if (!hasMemoryContent(memory)) return '';
  const lines = [];

  if (memory.currentTime || memory.currentLocation || memory.activeCast?.length) {
    const bits = [];
    if (memory.currentTime) bits.push(`时间：${memory.currentTime}`);
    if (memory.currentLocation) bits.push(`地点：${memory.currentLocation}`);
    if (memory.activeCast?.length) bits.push(`近期活跃角色：${memory.activeCast.join('、')}`);
    lines.push(`- **当前时空锚点**：${bits.join('｜')}`);
  }

  if (memory.characterStates?.length) {
    const focusSet = new Set((focusNames || []).filter(Boolean));
    const ordered =
      focusSet.size > 0
        ? [
            ...memory.characterStates.filter((c) => focusSet.has(c.name)),
            ...memory.characterStates.filter((c) => !focusSet.has(c.name)),
          ]
        : memory.characterStates;
    const chosen = ordered.slice(0, 12);
    lines.push('', '### 角色当前状态 / 伤势 / 道具 / 信息边界');
    for (const c of chosen) {
      const attrs = [];
      if (c.location) attrs.push(`位置:${c.location}`);
      if (c.status) attrs.push(`状态:${c.status}`);
      if (c.injuries) attrs.push(`伤势:${c.injuries}`);
      if (c.inventory) attrs.push(`道具:${c.inventory}`);
      if (c.knows) attrs.push(`已知:${c.knows}`);
      if (c.doesNotKnow) attrs.push(`未知:${c.doesNotKnow}`);
      const tag = c.updatedAtChapter ? ` [${c.updatedAtChapter}]` : '';
      lines.push(`- **${c.name}**${tag}：${attrs.join('；') || '（无特殊变动）'}`);
    }
  }

  const fsList = (memory.foreshadowing || []).filter((f) => includePaidOff || f.status !== 'paid_off');
  if (fsList.length > 0) {
    lines.push('', '### 伏笔追踪（未回收优先）');
    for (const f of fsList.slice(-20)) {
      const statusLabel = f.status === 'paid_off' ? '已回收' : f.status === 'abandoned' ? '已弃用' : '未回收';
      const plant = f.plantedChapter ? `埋于${f.plantedChapter}` : '';
      const hide = f.doNotReveal ? `｜禁透：${f.doNotReveal}` : '';
      lines.push(`- [${f.id || 'F'} · ${statusLabel}] ${f.summary}${plant ? `（${plant}）` : ''}${hide}`);
    }
  }

  if (memory.volumeSummaries?.length) {
    lines.push('', '### 分卷摘要');
    for (const v of memory.volumeSummaries) {
      const range = v.chaptersCovered ? `（${v.chaptersCovered}）` : '';
      lines.push(`- **${v.title}**${range}：${v.summary}`);
    }
  }

  if (memory.chapterSummaries?.length) {
    const recent = memory.chapterSummaries.slice(-maxRecentChapters);
    lines.push('', `### 近期章节梗概（近 ${recent.length} 章）`);
    for (const ch of recent) {
      const label = ch.title ? `${ch.chapterKey}《${ch.title}》` : ch.chapterKey;
      const extras = [];
      if (ch.cost) extras.push(`代价:${ch.cost}`);
      if (ch.hook) extras.push(`钩子:${ch.hook}`);
      lines.push(`- **${label}**：${ch.summary}${extras.length ? `（${extras.join('；')}）` : ''}`);
    }
  }

  return lines.join('\n').trim();
}

function splitMarkdownSections(raw) {
  const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const sections = [];
  let currentHeading = '';
  let buf = [];
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (buf.length > 0 || currentHeading) {
        sections.push({ heading: currentHeading, body: buf.join('\n').trim() });
      }
      currentHeading = line.replace(/^##\s+/, '').trim();
      buf = [];
    } else {
      buf.push(line);
    }
  }
  if (buf.length > 0 || currentHeading) {
    sections.push({ heading: currentHeading, body: buf.join('\n').trim() });
  }
  return sections;
}

function keepTableTail(body, maxRows = 10) {
  const lines = body.split('\n');
  const headerIdx = lines.findIndex((l) => l.trim().startsWith('|') && l.includes('|'));
  if (headerIdx === -1) return body.length > 900 ? '…\n' + body.slice(-900) : body;
  const sepIdx = headerIdx + 1 < lines.length && lines[headerIdx + 1].trim().startsWith('|') ? headerIdx + 1 : headerIdx;
  const dataLines = lines.slice(sepIdx + 1).filter((l) => l.trim().startsWith('|'));
  if (dataLines.length <= maxRows) return body;
  const prefix = lines.slice(0, sepIdx + 1).join('\n');
  const tail = dataLines.slice(-maxRows).join('\n');
  return `${prefix}\n…（前 ${dataLines.length - maxRows} 行已折叠）\n${tail}`;
}

function keepOpenForeshadowRows(body, maxRows = 15) {
  const lines = body.split('\n');
  const headerIdx = lines.findIndex((l) => l.trim().startsWith('|'));
  if (headerIdx === -1) return body.length > 900 ? body.slice(-900) : body;
  const sepIdx = headerIdx + 1 < lines.length && lines[headerIdx + 1].trim().startsWith('|') ? headerIdx + 1 : headerIdx;
  const dataLines = lines.slice(sepIdx + 1).filter((l) => l.trim().startsWith('|'));
  const openRows = dataLines.filter((l) => !/(已回收|已完成|已兑现|废弃)/.test(l));
  const chosen = (openRows.length > 0 ? openRows : dataLines).slice(-maxRows);
  return `${lines.slice(0, sepIdx + 1).join('\n')}\n${chosen.join('\n')}`;
}

function keepRecentUpdateSubsections(body, maxItems = 5) {
  const subs = body.split(/(?=^###\s+)/m).filter((s) => s.trim());
  if (subs.length <= maxItems) return body;
  return '…（更早更新已折叠）\n\n' + subs.slice(-maxItems).join('\n\n');
}

function clipBlock(text, maxChars) {
  const s = String(text || '').trim();
  if (!maxChars || s.length <= maxChars) return s;
  return s.slice(0, maxChars).trimEnd() + '\n…（已按预算截断）';
}

function extractSmartStoryBible(repoPath, slug, { queryText = '', maxChars = 3600 } = {}) {
  const biblePath = path.join(getBookDir(repoPath, slug), 'story_bible.md');
  if (!fs.existsSync(biblePath)) return '';
  let raw = '';
  try {
    raw = fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '');
  } catch {
    return '';
  }
  if (!raw.trim()) return '';
  if (raw.length <= maxChars) return raw.trim();

  const sections = splitMarkdownSections(raw);
  const picked = [];
  const qLower = String(queryText || '').toLowerCase();

  // Priority buckets: 1 = core rules/units, 2 = timeline/state tail, 3 = open foreshadowing, 4 = recent updates, 5 = keyword hits
  for (const sec of sections) {
    const h = sec.heading;
    if (!h && !sec.body) continue;
    let priority = 9;
    let content = sec.body;

    if (/度量衡|货币|专有名词|作品定位/.test(h)) {
      priority = 1;
      content = clipBlock(content, 850);
    } else if (/时间线|道具|伤势/.test(h)) {
      priority = 2;
      content = keepTableTail(content, 10);
    } else if (/伏笔/.test(h)) {
      priority = 3;
      content = keepOpenForeshadowRows(content, 15);
    } else if (/定稿状态更新|状态更新|更新记录/.test(h) || /###\s*.*定稿状态更新/.test(content)) {
      priority = 4;
      content = keepRecentUpdateSubsections(content, 5);
    } else if (/世界观|法则/.test(h)) {
      priority = 5;
      content = clipBlock(content, 750);
    } else if (qLower && (h.toLowerCase().includes(qLower.slice(0, 8)) || sec.body.toLowerCase().includes(qLower.slice(0, 12)))) {
      priority = 6;
      content = clipBlock(content, 650);
    } else {
      continue;
    }

    if (content.trim()) {
      picked.push({
        priority,
        text: h ? `## ${h}\n${content.trim()}` : content.trim(),
      });
    }
  }

  picked.sort((a, b) => a.priority - b.priority);
  const out = [];
  let used = 0;
  for (const item of picked) {
    const remaining = maxChars - used;
    if (remaining < 120) break;
    const chunk = item.text.length > remaining ? clipBlock(item.text, remaining) : item.text;
    out.push(chunk);
    used += chunk.length + 2;
  }
  return out.join('\n\n').trim();
}

/**
 * Smart context builder replacing blind head-truncation across drafting, auditing,
 * reviewing, and cross-chapter impact analysis.
 */
export function buildSmartContextForChapter({
  repoPath,
  slug,
  chapterKey = '',
  queryText = '',
  chapterOutline = '',
  tailText = '',
  pov = '',
  selectedCharacterIds = [],
  maxBibleChars = 3600,
  maxVoiceChars = 2400,
  maxMemoryChars = 2400,
  maxRecentChapters = 8,
} = {}) {
  const memory = readBookMemory(repoPath, slug);
  const allChars = parseCharacters(repoPath, slug);
  const haystack = [queryText, chapterOutline, pov, tailText, ...(memory.activeCast || [])]
    .filter(Boolean)
    .join('\n');

  let chosenChars = [];
  if (Array.isArray(selectedCharacterIds) && selectedCharacterIds.length > 0 && allChars.length > 0) {
    const idSet = new Set(selectedCharacterIds);
    chosenChars = allChars.filter((c) => idSet.has(c.id));
  } else if (allChars.length > 0) {
    const matched = allChars.filter((c) => c.name && c.name.length >= 1 && haystack.includes(c.name));
    const core = allChars.slice(0, 2);
    const seen = new Set();
    for (const c of [...matched, ...core]) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      chosenChars.push(c);
    }
  }

  const detectedCharacterNames = chosenChars.map((c) => c.name).filter(Boolean);
  let voicesBlock = '';
  if (chosenChars.length > 0) {
    const voiceParts = [];
    let used = 0;
    for (const c of chosenChars) {
      const block = `- **${c.title}**\n${clipBlock(c.body, 700)}`;
      if (used > 0 && used + block.length > maxVoiceChars) break;
      voiceParts.push(block);
      used += block.length + 2;
    }
    voicesBlock = voiceParts.join('\n\n').trim();
  }

  const rawMemMd = renderMemoryMarkdown(memory, {
    maxRecentChapters,
    includePaidOff: false,
    focusNames: detectedCharacterNames,
  });
  const memoryBlock = clipBlock(rawMemMd, maxMemoryChars);
  const bibleBlock = extractSmartStoryBible(repoPath, slug, {
    queryText: `${chapterKey}\n${queryText}\n${chapterOutline}`,
    maxChars: maxBibleChars,
  });

  return {
    memory,
    memoryBlock,
    bibleBlock,
    voicesBlock,
    detectedCharacterNames,
  };
}
