/**
 * Mountable Knowledge Base system (Step 4).
 * - Global reusable KBs: `<repoPath>/knowledge/<kbSlug>/` (`kb.json` + `.md`/`.txt` docs)
 * - Per-book private KB: `<repoPath>/books/<bookSlug>/kb/` (`.md`/`.txt` docs, always active)
 * - Generated Gemini Web Notebook source bundle: `books/<bookSlug>/kb/_gemini_notebook_pack.md`
 *   (strictly excluded from listing, retrieval, and re-export).
 */

import fs from 'node:fs';
import path from 'node:path';
import { countCjkChars } from './format.mjs';
import { hasMemoryContent, readBookMemory, renderMemoryMarkdown } from './memory.mjs';

const EXCLUDED_DOCS = new Set(['_gemini_notebook_pack.md', 'kb.json']);
const ALLOWED_EXTS = new Set(['.md', '.txt']);
const LIVING_EXPORT_DOCS = [
  { file: 'story_bible.md', label: '故事圣经 / 大纲（story_bible.md）' },
  { file: 'character_voices.md', label: '角色声纹（character_voices.md）' },
  { file: 'style_anchors.md', label: '文风锚点（style_anchors.md）' },
];

export const NOTEBOOK_PACK_FILENAME = '_gemini_notebook_pack.md';

function assertValidSlug(slug, label = 'slug') {
  const s = String(slug || '').trim();
  if (!s || !/^[a-zA-Z0-9_-]{1,64}$/.test(s)) {
    throw new Error(`非法 ${label}：${slug}`);
  }
  return s;
}

function assertValidDocName(rawName, { autoAppendMd = false } = {}) {
  let name = String(rawName || '').trim();
  if (!name || name.includes('\0')) {
    throw new Error('词条文件名不能为空');
  }
  if (name.includes('/') || name.includes('\\') || name.includes('..') || path.basename(name) !== name) {
    throw new Error(`非法词条文件名（不允许路径分隔符）：${rawName}`);
  }
  const ext = path.extname(name).toLowerCase();
  if (!ext && autoAppendMd) {
    name = `${name}.md`;
  } else if (!ALLOWED_EXTS.has(ext)) {
    throw new Error('知识库词条仅支持 .md 或 .txt 文件');
  }
  if (EXCLUDED_DOCS.has(name.toLowerCase())) {
    throw new Error(`保留文件名不可使用：${name}`);
  }
  return name;
}

function getKnowledgeRoot(repoPath) {
  return path.resolve(repoPath, 'knowledge');
}

function getGlobalKbDir(repoPath, kbSlug) {
  const slug = assertValidSlug(kbSlug, '知识库 slug');
  const root = getKnowledgeRoot(repoPath);
  const dir = path.resolve(root, slug);
  if (!dir.startsWith(root + path.sep)) {
    throw new Error('非法知识库路径越界');
  }
  return dir;
}

function getBookDir(repoPath, bookSlug) {
  const slug = assertValidSlug(bookSlug, '书目 slug');
  const booksRoot = path.resolve(repoPath, 'books');
  const dir = path.resolve(booksRoot, slug);
  if (!dir.startsWith(booksRoot + path.sep)) {
    throw new Error('非法书目路径越界');
  }
  return dir;
}

function getBookPrivateKbDir(repoPath, bookSlug) {
  return path.join(getBookDir(repoPath, bookSlug), 'kb');
}

function resolveKbDir(repoPath, scope, slug) {
  return scope === 'book' ? getBookPrivateKbDir(repoPath, slug) : getGlobalKbDir(repoPath, slug);
}

function atomicWriteFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.studio.tmp`;
  fs.writeFileSync(tmp, content, 'utf-8');
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function isDocFile(name) {
  if (!name || EXCLUDED_DOCS.has(name.toLowerCase())) return false;
  return ALLOWED_EXTS.has(path.extname(name).toLowerCase());
}

function scanDirStats(dir) {
  if (!fs.existsSync(dir)) return { docCount: 0, totalCjkChars: 0 };
  let docCount = 0;
  let totalCjkChars = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!ent.isFile() || !isDocFile(ent.name)) continue;
    docCount++;
    try {
      const text = fs.readFileSync(path.join(dir, ent.name), 'utf-8').replace(/^\uFEFF/, '');
      totalCjkChars += countCjkChars(text);
    } catch {
      // ignore unreadable file
    }
  }
  return { docCount, totalCjkChars };
}

function touchGlobalKbMeta(repoPath, kbSlug) {
  const metaPath = path.join(getGlobalKbDir(repoPath, kbSlug), 'kb.json');
  const meta = readJsonSafe(metaPath);
  if (meta) {
    meta.updatedAt = new Date().toISOString();
    atomicWriteFile(metaPath, JSON.stringify(meta, null, 2) + '\n');
  }
}

/**
 * List global reusable knowledge bases. NEVER creates `knowledge/` on read.
 */
export function listKnowledgeBases(repoPath) {
  const root = getKnowledgeRoot(repoPath);
  if (!fs.existsSync(root)) return [];

  const result = [];
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(ent.name)) continue;
    const kbDir = path.join(root, ent.name);
    const metaPath = path.join(kbDir, 'kb.json');
    const rawMeta = readJsonSafe(metaPath, {});
    const stats = scanDirStats(kbDir);
    result.push({
      slug: ent.name,
      name: String(rawMeta?.name || ent.name),
      description: String(rawMeta?.description || ''),
      tags: Array.isArray(rawMeta?.tags) ? rawMeta.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      createdAt: rawMeta?.createdAt || '',
      updatedAt: rawMeta?.updatedAt || '',
      docCount: stats.docCount,
      totalCjkChars: stats.totalCjkChars,
    });
  }

  return result.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

export function createKnowledgeBase(repoPath, { slug, name, description = '', tags = [] }) {
  const cleanSlug = assertValidSlug(slug, '知识库 slug');
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('请填写知识库名称');

  const dir = getGlobalKbDir(repoPath, cleanSlug);
  if (fs.existsSync(dir)) {
    throw new Error(`知识库已存在：${cleanSlug}`);
  }
  const now = new Date().toISOString();
  const meta = {
    slug: cleanSlug,
    name: cleanName,
    description: String(description || '').trim(),
    tags: Array.isArray(tags)
      ? tags.map((t) => String(t).trim()).filter(Boolean)
      : String(tags || '')
          .split(/[,，、\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
    createdAt: now,
    updatedAt: now,
  };
  atomicWriteFile(path.join(dir, 'kb.json'), JSON.stringify(meta, null, 2) + '\n');
  return { ...meta, docCount: 0, totalCjkChars: 0 };
}

export function updateKnowledgeBaseMeta(repoPath, kbSlug, { name, description, tags }) {
  const dir = getGlobalKbDir(repoPath, kbSlug);
  const metaPath = path.join(dir, 'kb.json');
  if (!fs.existsSync(dir)) {
    throw new Error(`找不到知识库：${kbSlug}`);
  }
  const prev = readJsonSafe(metaPath, { slug: kbSlug, name: kbSlug, description: '', tags: [], createdAt: new Date().toISOString() });
  const next = {
    ...prev,
    slug: kbSlug,
    name: typeof name === 'string' && name.trim() ? name.trim() : prev.name,
    description: typeof description === 'string' ? description.trim() : prev.description,
    tags:
      tags === undefined
        ? prev.tags
        : Array.isArray(tags)
        ? tags.map((t) => String(t).trim()).filter(Boolean)
        : String(tags || '')
            .split(/[,，、\s]+/)
            .map((t) => t.trim())
            .filter(Boolean),
    updatedAt: new Date().toISOString(),
  };
  atomicWriteFile(metaPath, JSON.stringify(next, null, 2) + '\n');
  const stats = scanDirStats(dir);
  return { ...next, docCount: stats.docCount, totalCjkChars: stats.totalCjkChars };
}

export function deleteKnowledgeBase(repoPath, kbSlug) {
  const cleanSlug = assertValidSlug(kbSlug, '知识库 slug');
  const dir = getGlobalKbDir(repoPath, cleanSlug);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // Strip deleted slug from all books' book_config.json
  const booksRoot = path.resolve(repoPath, 'books');
  if (fs.existsSync(booksRoot)) {
    for (const ent of fs.readdirSync(booksRoot, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const cfgPath = path.join(booksRoot, ent.name, 'book_config.json');
      if (!fs.existsSync(cfgPath)) continue;
      const cfg = readJsonSafe(cfgPath);
      if (cfg && Array.isArray(cfg.knowledge_bases) && cfg.knowledge_bases.includes(cleanSlug)) {
        cfg.knowledge_bases = cfg.knowledge_bases.filter((x) => x !== cleanSlug);
        atomicWriteFile(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
      }
    }
  }
  return { deleted: cleanSlug };
}

export function getBookMountedKbs(repoPath, bookSlug) {
  const cfgPath = path.join(getBookDir(repoPath, bookSlug), 'book_config.json');
  const cfg = readJsonSafe(cfgPath);
  if (!cfg || !Array.isArray(cfg.knowledge_bases)) return [];
  const existing = new Set(listKnowledgeBases(repoPath).map((k) => k.slug));
  return [...new Set(cfg.knowledge_bases.map((s) => String(s).trim()).filter((s) => existing.has(s)))];
}

export function setBookMountedKbs(repoPath, bookSlug, kbSlugs = []) {
  const cfgPath = path.join(getBookDir(repoPath, bookSlug), 'book_config.json');
  const cfg = readJsonSafe(cfgPath);
  if (!cfg) {
    throw new Error(`找不到书目配置：${cfgPath}`);
  }
  const existing = new Set(listKnowledgeBases(repoPath).map((k) => k.slug));
  const cleaned = [...new Set((Array.isArray(kbSlugs) ? kbSlugs : []).map((s) => String(s).trim()).filter((s) => existing.has(s)))];
  cfg.knowledge_bases = cleaned;
  atomicWriteFile(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  return cleaned;
}

export function listKbDocs(repoPath, scope, slug) {
  const dir = resolveKbDir(repoPath, scope, slug);
  if (!fs.existsSync(dir)) return [];
  const docs = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!ent.isFile() || !isDocFile(ent.name)) continue;
    const absPath = path.join(dir, ent.name);
    const stat = fs.statSync(absPath);
    const text = fs.readFileSync(absPath, 'utf-8').replace(/^\uFEFF/, '');
    const preview = text.replace(/\s+/g, ' ').trim().slice(0, 120);
    docs.push({
      name: ent.name,
      scope: scope === 'book' ? 'book' : 'global',
      slug,
      cjkChars: countCjkChars(text),
      bytes: stat.size,
      mtimeMs: stat.mtimeMs,
      preview,
    });
  }
  return docs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
}

export function readKbDoc(repoPath, scope, slug, name) {
  const safeName = assertValidDocName(name);
  const dir = resolveKbDir(repoPath, scope, slug);
  const absPath = path.resolve(dir, safeName);
  if (!absPath.startsWith(dir + path.sep)) {
    throw new Error('非法词条路径越界');
  }
  if (!fs.existsSync(absPath)) {
    throw new Error(`找不到知识库词条：${safeName}`);
  }
  const content = fs.readFileSync(absPath, 'utf-8').replace(/^\uFEFF/, '');
  const stat = fs.statSync(absPath);
  return {
    name: safeName,
    scope: scope === 'book' ? 'book' : 'global',
    slug,
    absPath,
    content,
    cjkChars: countCjkChars(content),
    mtimeMs: stat.mtimeMs,
  };
}

export function saveKbDoc(repoPath, scope, slug, name, content) {
  const safeName = assertValidDocName(name, { autoAppendMd: true });
  const dir = resolveKbDir(repoPath, scope, slug);
  if (scope === 'global' && !fs.existsSync(dir)) {
    throw new Error(`全局知识库不存在：${slug}`);
  }
  const absPath = path.resolve(dir, safeName);
  if (!absPath.startsWith(dir + path.sep)) {
    throw new Error('非法词条路径越界');
  }
  const normalized = String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  atomicWriteFile(absPath, normalized);
  if (scope === 'global') touchGlobalKbMeta(repoPath, slug);
  const stat = fs.statSync(absPath);
  return {
    name: safeName,
    scope: scope === 'book' ? 'book' : 'global',
    slug,
    absPath,
    content: normalized,
    cjkChars: countCjkChars(normalized),
    bytes: stat.size,
    mtimeMs: stat.mtimeMs,
  };
}

export function deleteKbDoc(repoPath, scope, slug, name) {
  const safeName = assertValidDocName(name);
  const dir = resolveKbDir(repoPath, scope, slug);
  const absPath = path.resolve(dir, safeName);
  if (!absPath.startsWith(dir + path.sep)) {
    throw new Error('非法词条路径越界');
  }
  if (!fs.existsSync(absPath)) {
    throw new Error(`词条不存在：${safeName}`);
  }
  fs.unlinkSync(absPath);
  if (scope === 'global') touchGlobalKbMeta(repoPath, slug);
  return { deleted: safeName, scope: scope === 'book' ? 'book' : 'global', slug };
}

export function importLocalFilesToKb(repoPath, scope, slug, filePaths = []) {
  const imported = [];
  const skipped = [];
  for (const fp of Array.isArray(filePaths) ? filePaths : []) {
    const abs = String(fp || '').trim();
    if (!abs || !fs.existsSync(abs)) {
      skipped.push({ file: abs, reason: '文件不存在' });
      continue;
    }
    const base = path.basename(abs);
    if (!ALLOWED_EXTS.has(path.extname(base).toLowerCase())) {
      skipped.push({ file: base, reason: '仅支持 .md / .txt' });
      continue;
    }
    if (EXCLUDED_DOCS.has(base.toLowerCase())) {
      skipped.push({ file: base, reason: '保留文件名' });
      continue;
    }
    try {
      const content = fs.readFileSync(abs, 'utf-8');
      const saved = saveKbDoc(repoPath, scope, slug, base, content);
      imported.push(saved.name);
    } catch (err) {
      skipped.push({ file: base, reason: err?.message || '读取失败' });
    }
  }
  return { imported, skipped };
}

export function getBookKnowledgeOverview(repoPath, bookSlug) {
  const globalKbs = listKnowledgeBases(repoPath);
  const mountedSlugs = bookSlug ? getBookMountedKbs(repoPath, bookSlug) : [];
  const bookPrivateDocs = bookSlug ? listKbDocs(repoPath, 'book', bookSlug) : [];
  const mountedSet = new Set(mountedSlugs);
  const mountedKbs = globalKbs.filter((k) => mountedSet.has(k.slug));
  const totalDocs = bookPrivateDocs.length + mountedKbs.reduce((s, k) => s + k.docCount, 0);
  const totalCjkChars =
    bookPrivateDocs.reduce((s, d) => s + d.cjkChars, 0) +
    mountedKbs.reduce((s, k) => s + k.totalCjkChars, 0);

  return {
    globalKbs,
    mountedSlugs,
    bookPrivateDocs,
    activeSummary: {
      mountedGlobalCount: mountedKbs.length,
      privateDocCount: bookPrivateDocs.length,
      totalDocs,
      totalCjkChars,
    },
  };
}

// === Smart Chunking & Keyword/Bigram Retrieval ===

function splitDocIntoChunks(text, { kbName, docName, isPrivate }) {
  const raw = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!raw) return [];

  const sections = [];
  let currentHeading = '';
  let buf = [];

  for (const line of raw.split('\n')) {
    const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      if (buf.length > 0) {
        sections.push({ heading: currentHeading, body: buf.join('\n').trim() });
        buf = [];
      }
      currentHeading = hMatch[2].trim();
    } else {
      buf.push(line);
    }
  }
  if (buf.length > 0) {
    sections.push({ heading: currentHeading, body: buf.join('\n').trim() });
  }

  const chunks = [];
  const MAX_CHUNK = 700;
  for (const sec of sections) {
    if (!sec.body && !sec.heading) continue;
    const body = sec.body || sec.heading;
    if (body.length <= MAX_CHUNK) {
      chunks.push({ kbName, docName, heading: sec.heading, text: body, isPrivate });
      continue;
    }
    const paras = body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    let acc = '';
    for (const p of paras) {
      if (acc && acc.length + p.length + 2 > MAX_CHUNK) {
        chunks.push({ kbName, docName, heading: sec.heading, text: acc, isPrivate });
        acc = p.length > MAX_CHUNK ? p.slice(0, MAX_CHUNK) : p;
      } else {
        acc = acc ? `${acc}\n\n${p}` : p;
      }
    }
    if (acc) chunks.push({ kbName, docName, heading: sec.heading, text: acc, isPrivate });
  }
  return chunks;
}

const STOP_BIGRAMS = new Set([
  '的是', '的是', '我们', '你们', '他们', '可以', '进行', '一个', '这一', '这个', '那个',
  '什么', '怎么', '如何', '应该', '需要', '还是', '因为', '所以', '但是', '不过', '如果',
  '没有', '不要', '已经', '现在', '开始', '继续', '这里', '那里', '一下', '一些', '然后',
  '关于', '以及', '或者', '并且', '为了', '时候', '地方', '内容', '问题', '修改', '章节',
]);

function extractTerms(text) {
  const s = String(text || '').toLowerCase();
  const terms = new Set();

  // Alphanumeric words (>= 2 chars)
  for (const m of s.matchAll(/[a-z0-9_]{2,}/g)) {
    terms.add(m[0]);
  }
  // CJK 2-grams & 3-grams
  for (const seg of s.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const run = seg[0];
    if (run.length === 2) {
      if (!STOP_BIGRAMS.has(run)) terms.add(run);
      continue;
    }
    for (let i = 0; i <= run.length - 2; i++) {
      const bg = run.slice(i, i + 2);
      if (!STOP_BIGRAMS.has(bg)) terms.add(bg);
    }
    for (let i = 0; i <= run.length - 3; i++) {
      terms.add(run.slice(i, i + 3));
    }
  }
  return terms;
}

export function retrieveKnowledgeContext({
  repoPath,
  bookSlug,
  queryText = '',
  maxChars = 3000,
  maxChunks = 6,
}) {
  if (!bookSlug || !repoPath) {
    return { totalDocs: 0, mountedKbs: [], chunks: [], promptBlock: '' };
  }

  const globalKbs = listKnowledgeBases(repoPath);
  const mountedSlugs = getBookMountedKbs(repoPath, bookSlug);
  const mountedSet = new Set(mountedSlugs);
  const activeGlobalKbs = globalKbs.filter((k) => mountedSet.has(k.slug));

  const allChunks = [];
  let totalDocs = 0;

  // Book private KB first
  for (const doc of listKbDocs(repoPath, 'book', bookSlug)) {
    totalDocs++;
    try {
      const read = readKbDoc(repoPath, 'book', bookSlug, doc.name);
      allChunks.push(...splitDocIntoChunks(read.content, { kbName: '本书私有资料', docName: doc.name, isPrivate: true }));
    } catch {
      // skip
    }
  }

  // Mounted global KBs
  for (const kb of activeGlobalKbs) {
    for (const doc of listKbDocs(repoPath, 'global', kb.slug)) {
      totalDocs++;
      try {
        const read = readKbDoc(repoPath, 'global', kb.slug, doc.name);
        allChunks.push(
          ...splitDocIntoChunks(read.content, {
            kbName: kb.name,
            docName: doc.name,
            isPrivate: false,
          })
        );
      } catch {
        // skip
      }
    }
  }

  if (allChunks.length === 0) {
    return { totalDocs, mountedKbs: activeGlobalKbs.map((k) => k.name), chunks: [], promptBlock: '' };
  }

  const queryTerms = extractTerms(queryText);
  const scored = allChunks.map((ch, idx) => {
    const headingLower = String(ch.heading || '').toLowerCase();
    const docLower = String(ch.docName || '').toLowerCase();
    const bodyLower = String(ch.text || '').toLowerCase();
    let score = ch.isPrivate ? 1.5 : 0;
    let hits = 0;

    if (queryTerms.size > 0) {
      for (const term of queryTerms) {
        const weight = term.length >= 3 ? 2.2 : 1.0;
        if (headingLower.includes(term) || docLower.includes(term)) {
          score += weight * 2.5;
          hits++;
        } else if (bodyLower.includes(term)) {
          score += weight;
          hits++;
        }
      }
    }
    return { ...ch, score, hits, idx };
  });

  const hasMatches = scored.some((s) => s.hits > 0);
  const ranked = hasMatches
    ? scored
        .filter((s) => s.hits > 0 || (s.isPrivate && s.idx < 2))
        .sort((a, b) => b.score - a.score || a.idx - b.idx)
    : scored.sort((a, b) => (b.isPrivate ? 1 : 0) - (a.isPrivate ? 1 : 0) || a.idx - b.idx);

  const selected = [];
  const docCountUsed = new Map();
  let usedChars = 0;
  const maxPerDoc = totalDocs > 1 ? 3 : maxChunks;

  for (const ch of ranked) {
    if (selected.length >= maxChunks) break;
    const docKey = `${ch.kbName}::${ch.docName}`;
    if ((docCountUsed.get(docKey) || 0) >= maxPerDoc) continue;

    const remaining = maxChars - usedChars;
    if (remaining < 80) break;
    const text = ch.text.length > remaining ? ch.text.slice(0, remaining) + '…' : ch.text;

    selected.push({
      kbName: ch.kbName,
      docName: ch.docName,
      heading: ch.heading,
      text,
      score: Number(ch.score.toFixed(2)),
    });
    docCountUsed.set(docKey, (docCountUsed.get(docKey) || 0) + 1);
    usedChars += text.length;
  }

  const blocks = selected.map((c) => {
    const label = c.heading ? `[${c.kbName} / ${c.docName} · ${c.heading}]` : `[${c.kbName} / ${c.docName}]`;
    return `${label}\n${c.text}`;
  });
  const promptBlock = blocks.length
    ? `【已挂载知识库参考（共命中 ${blocks.length} 段；请内化设定与硬常识，勿生硬照搬说明文）】\n\n${blocks.join('\n\n')}`
    : '';

  return {
    totalDocs,
    mountedKbs: activeGlobalKbs.map((k) => k.name),
    chunks: selected,
    promptBlock,
  };
}

/**
 * Merge book living docs (optional) + book private KB + all mounted global KBs
 * into a single clean Markdown file ready for Gemini Web Notebook ("添加来源").
 */
export function exportBookKnowledgeBundle({ repoPath, bookSlug, includeLivingDocs = true }) {
  const bookDir = getBookDir(repoPath, bookSlug);
  const cfg = readJsonSafe(path.join(bookDir, 'book_config.json'), {});
  const bookTitle = cfg?.title || bookSlug;
  const sections = [
    `# 《${bookTitle}》知识库与设定来源包（Gemini 笔记本导入专用）`,
    `> 导出时间：${new Date().toLocaleString('zh-CN')}\n> 书目标识：\`${bookSlug}\`\n> 使用说明：可直接把本文件上传到 Gemini 网页版笔记本的「添加来源」，作为长篇连续写作与设定的持久参考。`,
  ];

  let docCount = 0;
  let includedLivingDocs = 0;

  if (includeLivingDocs) {
    for (const item of LIVING_EXPORT_DOCS) {
      const abs = path.join(bookDir, item.file);
      if (!fs.existsSync(abs)) continue;
      const body = fs.readFileSync(abs, 'utf-8').replace(/^\uFEFF/, '').trim();
      if (!body) continue;
      sections.push(`---\n\n## ${item.label}\n\n${body}`);
      docCount++;
      includedLivingDocs++;
    }
    const mem = readBookMemory(repoPath, bookSlug);
    if (hasMemoryContent(mem)) {
      const memMd = renderMemoryMarkdown(mem, { maxRecentChapters: 30, includePaidOff: false });
      if (memMd) {
        sections.push(`---\n\n## 滚动剧情脉络与硬状态记忆（memory/state.json）\n\n${memMd}`);
        docCount++;
      }
    }
  }

  const privateDocs = listKbDocs(repoPath, 'book', bookSlug);
  if (privateDocs.length > 0) {
    sections.push(`---\n\n## 本书私有资料库（books/${bookSlug}/kb）`);
    for (const doc of privateDocs) {
      const body = readKbDoc(repoPath, 'book', bookSlug, doc.name).content.trim();
      if (!body) continue;
      sections.push(`### ${doc.name}\n\n${body}`);
      docCount++;
    }
  }

  const globalKbs = listKnowledgeBases(repoPath);
  const mountedSet = new Set(getBookMountedKbs(repoPath, bookSlug));
  const mountedKbs = globalKbs.filter((k) => mountedSet.has(k.slug));

  for (const kb of mountedKbs) {
    const docs = listKbDocs(repoPath, 'global', kb.slug);
    if (docs.length === 0) continue;
    sections.push(
      `---\n\n## 全局知识库：${kb.name}（\`${kb.slug}\`）${kb.description ? `\n\n> ${kb.description}` : ''}`
    );
    for (const doc of docs) {
      const body = readKbDoc(repoPath, 'global', kb.slug, doc.name).content.trim();
      if (!body) continue;
      sections.push(`### ${doc.name}\n\n${body}`);
      docCount++;
    }
  }

  const finalContent = sections.join('\n\n') + '\n';
  const outPath = path.join(getBookPrivateKbDir(repoPath, bookSlug), NOTEBOOK_PACK_FILENAME);
  atomicWriteFile(outPath, finalContent);

  return {
    ok: true,
    filePath: outPath,
    filename: NOTEBOOK_PACK_FILENAME,
    cjkChars: countCjkChars(finalContent),
    docCount,
    kbCount: mountedKbs.length,
    includedLivingDocs,
  };
}
