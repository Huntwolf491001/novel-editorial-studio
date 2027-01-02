import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { diffParagraphs } from './diff.mjs';
import {
  countCjkChars,
  deriveChapterKey,
  normalizeNovelText,
  splitIntoChunks,
  wrapAsTextCodeblock,
} from './format.mjs';
import { getPythonEnv, resolvePythonExe } from './paths.mjs';
import { listPacks as listPacksFromDir, listStylePacks as listStylePacksFromDir } from './packs.mjs';
import { buildPrompt, getPromptContext } from './prompts.mjs';
import { DEFAULT_GUARDRAILS, loadState, sanitizeStateForPublic, updateState } from './state.mjs';
import { getBookKnowledgeOverview, setBookMountedKbs } from './knowledge.mjs';
import { readVolumeConfig, saveVolumeConfig } from './volumes.mjs';

const execFileAsync = promisify(execFile);

const LIVING_DOCS = [
  'story_bible.md',
  'character_voices.md',
  'style_anchors.md',
  'expression_log.md',
  'book_config.json',
];

function naturalCompare(a, b) {
  return String(a).localeCompare(String(b), 'zh-CN', { numeric: true, sensitivity: 'base' });
}

function assertValidSlug(slug) {
  if (!slug || !/^[a-zA-Z0-9_-]+$/.test(slug)) {
    throw new Error(`非法书目 slug：${slug}`);
  }
}

export function resolveBookDir(repoPath, slug) {
  assertValidSlug(slug);
  const booksRoot = path.resolve(repoPath, 'books');
  const bookDir = path.resolve(booksRoot, slug);
  if (!bookDir.startsWith(booksRoot + path.sep) && bookDir !== booksRoot) {
    throw new Error('非法路径越界');
  }
  return bookDir;
}

export function resolveBookFile(repoPath, slug, relPath) {
  const bookDir = resolveBookDir(repoPath, slug);
  const cleaned = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error(`非法文件路径：${relPath}`);
  }
  const absPath = path.resolve(bookDir, cleaned);
  if (!absPath.startsWith(bookDir + path.sep)) {
    throw new Error(`拒绝访问书目目录之外的文件：${relPath}`);
  }
  return { absPath, relPath: cleaned };
}

export function readBookConfig(repoPath, slug) {
  const cfgPath = path.join(resolveBookDir(repoPath, slug), 'book_config.json');
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`找不到书目配置：${cfgPath}`);
  }
  return JSON.parse(fs.readFileSync(cfgPath, 'utf-8').replace(/^\uFEFF/, ''));
}

export function listPacks(repoPath) {
  return listPacksFromDir(repoPath);
}

export function listStylePacks(repoPath) {
  return listStylePacksFromDir(repoPath);
}

export function listBooks(repoPath) {
  const booksDir = path.join(repoPath, 'books');
  if (!fs.existsSync(booksDir)) return [];
  const entries = fs.readdirSync(booksDir, { withFileTypes: true });
  const books = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const cfgPath = path.join(booksDir, ent.name, 'book_config.json');
    if (!fs.existsSync(cfgPath)) continue;
    try {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8').replace(/^\uFEFF/, ''));
      const draftsDir = path.join(booksDir, ent.name, 'drafts');
      const finalsDir = path.join(booksDir, ent.name, 'finals');
      const draftCount = fs.existsSync(draftsDir)
        ? fs.readdirSync(draftsDir).filter((f) => /\.(md|txt)$/i.test(f)).length
        : 0;
      const finalCount = fs.existsSync(finalsDir)
        ? fs.readdirSync(finalsDir).filter((f) => /\.(md|txt)$/i.test(f)).length
        : 0;
      books.push({
        slug: cfg.slug || ent.name,
        title: cfg.title || ent.name,
        writer_model: cfg.writer_model || '',
        platform: cfg.platform || '',
        packs: Array.isArray(cfg.packs) ? cfg.packs : [],
        knowledge_bases: Array.isArray(cfg.knowledge_bases) ? cfg.knowledge_bases : [],
        draftCount,
        finalCount,
      });
    } catch {
      // Skip malformed book directory
    }
  }
  return books.sort((a, b) => naturalCompare(a.slug, b.slug));
}

export function listBookFiles(repoPath, slug) {
  const bookDir = resolveBookDir(repoPath, slug);
  const scanSub = (sub, group) => {
    const dir = path.join(bookDir, sub);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => /\.(md|txt)$/i.test(f))
      .sort(naturalCompare)
      .map((name) => {
        const abs = path.join(dir, name);
        const stat = fs.statSync(abs);
        const text = fs.readFileSync(abs, 'utf-8');
        return {
          name,
          relPath: `${sub}/${name}`,
          group,
          chapterKey: deriveChapterKey(name),
          cjkChars: countCjkChars(text),
          bytes: stat.size,
          mtimeMs: stat.mtimeMs,
        };
      });
  };

  const drafts = scanSub('drafts', 'draft');
  const finals = scanSub('finals', 'final');
  const outlines = scanSub('outlines', 'outline');
  const prompts = scanSub('prompts', 'prompt');
  const docs = LIVING_DOCS.filter((name) => fs.existsSync(path.join(bookDir, name))).map((name) => {
    const abs = path.join(bookDir, name);
    const stat = fs.statSync(abs);
    return {
      name,
      relPath: name,
      group: 'doc',
      chapterKey: 'doc',
      bytes: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  });

  return { drafts, finals, docs, outlines, prompts };
}

export function readBookFile(repoPath, slug, relPath) {
  const { absPath, relPath: safeRel } = resolveBookFile(repoPath, slug, relPath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`文件不存在：${safeRel}`);
  }
  const content = fs.readFileSync(absPath, 'utf-8').replace(/^\uFEFF/, '');
  const stat = fs.statSync(absPath);
  return {
    relPath: safeRel,
    name: path.basename(safeRel),
    absPath,
    content,
    cjkChars: countCjkChars(content),
    chapterKey: deriveChapterKey(path.basename(safeRel)),
    mtimeMs: stat.mtimeMs,
    isFinal: safeRel.startsWith('finals/'),
  };
}

export function saveBookFile(repoPath, slug, relPath, content, options = {}) {
  const { normalize = false, stripLeadingTitle = false, trailingNewline = false } = options;
  const { absPath, relPath: safeRel } = resolveBookFile(repoPath, slug, relPath);
  const finalContent = normalize
    ? normalizeNovelText(content, { stripLeadingTitle, trailingNewline })
    : String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const tmp = `${absPath}.studio.tmp`;
  fs.writeFileSync(tmp, finalContent, 'utf-8');
  fs.renameSync(tmp, absPath);
  const stat = fs.statSync(absPath);
  return {
    relPath: safeRel,
    absPath,
    name: path.basename(safeRel),
    cjkChars: countCjkChars(finalContent),
    mtimeMs: stat.mtimeMs,
    content: finalContent,
  };
}

export function deleteDraftFile(repoPath, slug, relPath) {
  const { absPath, relPath: safeRel } = resolveBookFile(repoPath, slug, relPath);
  if (!safeRel.startsWith('drafts/')) {
    throw new Error('出于安全保护，仅允许删除 drafts/ 目录下的草稿文件。');
  }
  if (!fs.existsSync(absPath)) {
    throw new Error(`文件不存在：${safeRel}`);
  }
  fs.unlinkSync(absPath);
  return { deleted: safeRel };
}

export function deleteBookAssetFile(repoPath, slug, relPath) {
  const { absPath, relPath: safeRel } = resolveBookFile(repoPath, slug, relPath);
  const group = safeRel.startsWith('finals/')
    ? 'finals'
    : safeRel.startsWith('drafts/')
    ? 'drafts'
    : safeRel.startsWith('outlines/')
    ? 'outlines'
    : safeRel.startsWith('prompts/')
    ? 'prompts'
    : '';
  if (!group) {
    throw new Error('出于安全保护，仅允许删除定稿、草稿、细纲或 Prompt 文件。');
  }
  if (!fs.existsSync(absPath)) {
    throw new Error(`文件不存在：${safeRel}`);
  }
  const content = fs.readFileSync(absPath, 'utf-8').replace(/^\uFEFF/, '');
  fs.unlinkSync(absPath);
  return { deleted: safeRel, group, content };
}

export function computeNextFinalSeq(repoPath, slug) {
  const { finals } = listBookFiles(repoPath, slug);
  let maxNum = 0;
  let width = 3;
  for (const f of finals) {
    const m = String(f.name || '').match(/^(\d{1,5})\b/);
    if (m) {
      const n = Number(m[1]);
      if (n > maxNum) maxNum = n;
      if (m[1].length > width) width = m[1].length;
    }
  }
  const num = maxNum + 1;
  return {
    num,
    padded: String(num).padStart(width, '0'),
  };
}

export function renameBookAssetFile(repoPath, slug, relPath, rawNewName) {
  const { absPath: oldAbs, relPath: oldRel } = resolveBookFile(repoPath, slug, relPath);
  const group = oldRel.startsWith('finals/')
    ? 'finals'
    : oldRel.startsWith('drafts/')
    ? 'drafts'
    : oldRel.startsWith('outlines/')
    ? 'outlines'
    : oldRel.startsWith('prompts/')
    ? 'prompts'
    : '';
  if (!group) {
    throw new Error('仅允许重命名定稿、草稿、细纲或 Prompt 文件。');
  }
  if (!fs.existsSync(oldAbs)) {
    throw new Error(`找不到源文件：${oldRel}`);
  }
  let cleanName = String(rawNewName || '').trim();
  if (!cleanName || cleanName.includes('/') || cleanName.includes('\\') || cleanName.includes('..') || cleanName.includes('\0')) {
    throw new Error('新文件名不能包含路径分隔符或 ..');
  }
  cleanName = cleanName.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim();
  if (!/\.(md|txt)$/i.test(cleanName)) {
    const oldExt = path.extname(oldRel).toLowerCase();
    cleanName += oldExt === '.txt' ? '.txt' : '.md';
  }
  const newRel = `${group}/${cleanName}`;
  const { absPath: newAbs } = resolveBookFile(repoPath, slug, newRel);
  if (newRel === oldRel) {
    const key = deriveChapterKey(cleanName);
    return { oldRelPath: oldRel, newRelPath: newRel, oldName: path.basename(oldRel), newName: cleanName, oldChapterKey: key, newChapterKey: key, group };
  }
  if (fs.existsSync(newAbs) && oldAbs.toLowerCase() !== newAbs.toLowerCase()) {
    throw new Error(`已存在同名文件：${cleanName}`);
  }
  fs.renameSync(oldAbs, newAbs);

  const oldName = path.basename(oldRel);
  const oldChapterKey = deriveChapterKey(oldName);
  const newChapterKey = deriveChapterKey(cleanName);

  // Migrate explicit volume membership if chapterKey changed
  if (oldChapterKey !== newChapterKey) {
    const vc = readVolumeConfig(repoPath, slug);
    let changed = false;
    const nextVols = vc.volumes.map((v) => {
      if ((v.chapterKeys || []).includes(oldChapterKey.toLowerCase())) {
        changed = true;
        const mapped = v.chapterKeys.map((k) => (k === oldChapterKey.toLowerCase() ? newChapterKey.toLowerCase() : k));
        return { ...v, chapterKeys: [...new Set(mapped)] };
      }
      return v;
    });
    if (changed) {
      saveVolumeConfig(repoPath, slug, { volumes: nextVols });
    }
  }

  return { oldRelPath: oldRel, newRelPath: newRel, oldName, newName: cleanName, oldChapterKey, newChapterKey, group };
}

export function splitAndSaveBookFile({ repoPath, slug, sourceRelPath, parts = [], deleteSource = false }) {
  const { absPath: srcAbs, relPath: srcRel } = resolveBookFile(repoPath, slug, sourceRelPath);
  const group = srcRel.startsWith('finals/') ? 'finals' : srcRel.startsWith('drafts/') ? 'drafts' : '';
  if (!group) {
    throw new Error('仅支持对 finals/ 或 drafts/ 目录下的章节文件进行分块。');
  }
  if (!Array.isArray(parts) || parts.length < 2) {
    throw new Error('至少需要拆分为 2 块。');
  }

  const created = [];
  const usedNames = new Set();
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    let cleanName = String(p?.filename || '').trim();
    if (!cleanName || cleanName.includes('/') || cleanName.includes('\\') || cleanName.includes('..')) {
      throw new Error(`第 ${i + 1} 块文件名非法：${cleanName}`);
    }
    cleanName = cleanName.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim();
    if (!/\.(md|txt)$/i.test(cleanName)) cleanName += '.md';
    if (usedNames.has(cleanName.toLowerCase())) {
      throw new Error(`分块文件名重复：${cleanName}`);
    }
    usedNames.add(cleanName.toLowerCase());
    const relTarget = `${group}/${cleanName}`;
    const { absPath: absTarget } = resolveBookFile(repoPath, slug, relTarget);
    if (fs.existsSync(absTarget)) {
      throw new Error(`目标文件已存在：${relTarget}，请修改分块文件名后重试。`);
    }
    const saved = saveBookFile(repoPath, slug, relTarget, String(p?.content || ''), {
      normalize: true,
      trailingNewline: false,
    });
    created.push({
      relPath: saved.relPath,
      filename: cleanName,
      chapterKey: deriveChapterKey(cleanName),
      cjkChars: saved.cjkChars,
    });
  }

  // Inherit explicit volume membership from source chapter
  const srcKey = deriveChapterKey(path.basename(srcRel)).toLowerCase();
  const vc = readVolumeConfig(repoPath, slug);
  const srcVol = vc.volumes.find((v) => (v.chapterKeys || []).includes(srcKey));
  if (srcVol) {
    const newKeys = created.map((c) => c.chapterKey.toLowerCase());
    const nextVols = vc.volumes.map((v) =>
      v.id === srcVol.id ? { ...v, chapterKeys: [...new Set([...v.chapterKeys, ...newKeys])] } : v
    );
    saveVolumeConfig(repoPath, slug, { volumes: nextVols });
  }

  let deletedSource = false;
  let sourceBackupContent = '';
  if (deleteSource && fs.existsSync(srcAbs)) {
    sourceBackupContent = fs.readFileSync(srcAbs, 'utf-8').replace(/^\uFEFF/, '');
    fs.unlinkSync(srcAbs);
    deletedSource = true;
  }

  return { ok: true, group, created, deletedSource, sourceBackupContent };
}

export async function initBook({
  repoPath,
  slug,
  title,
  packs = [],
  stylePack = '',
  knowledgeBases = [],
  writerModel = 'Gemini Neon high (Gemini App)',
  platform = '番茄小说',
  force = false,
  premise = '',
  mustHaveScenes = [],
  skipPremiseWrite = false,
}) {
  assertValidSlug(slug);
  const python = resolvePythonExe();
  const scriptPath = path.join(repoPath, 'scripts', 'init_book.py');
  const args = [
    scriptPath,
    '--root',
    repoPath,
    '--book',
    slug,
    '--title',
    title,
    '--packs',
    Array.isArray(packs) ? packs.join(',') : String(packs || ''),
    '--style-pack',
    String(stylePack || ''),
    '--writer-model',
    writerModel,
    '--platform',
    platform,
  ];
  if (force) args.push('--force');
  const { stdout, stderr } = await execFileAsync(python, args, {
    env: getPythonEnv(),
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
  });
  if (Array.isArray(knowledgeBases) && knowledgeBases.length > 0) {
    try {
      setBookMountedKbs(repoPath, slug, knowledgeBases);
    } catch {
      // ignore invalid KB slugs during init
    }
  }
  const cleanPremise = String(premise || '').trim();
  const cleanScenes = (Array.isArray(mustHaveScenes) ? mustHaveScenes : [])
    .map((x) => {
      if (typeof x === 'string') return { placement: '自由安排', detail: x.trim() };
      return { placement: String(x?.placement || '自由安排').trim() || '自由安排', detail: String(x?.detail || '').trim() };
    })
    .filter((x) => x.detail.length > 0);
  if (!skipPremiseWrite && (cleanPremise || cleanScenes.length > 0)) {
    try {
      const biblePath = path.join(resolveBookDir(repoPath, slug), 'story_bible.md');
      if (fs.existsSync(biblePath)) {
        const existing = fs.readFileSync(biblePath, 'utf-8').replace(/^\uFEFF/, '');
        const lines = ['', '---', '', '## 初始脑洞与核心「饺子醋」'];
        if (cleanPremise) lines.push(`- **核心脑洞**：${cleanPremise}`);
        if (cleanScenes.length > 0) {
          lines.push('', '### 必写名场面（饺子醋）');
          for (const s of cleanScenes) lines.push(`- [${s.placement}] ${s.detail}`);
        }
        const tmp = `${biblePath}.studio.tmp`;
        fs.writeFileSync(tmp, existing.trimEnd() + '\n' + lines.join('\n') + '\n', 'utf-8');
        fs.renameSync(tmp, biblePath);
      }
    } catch {
      // non-fatal
    }
  }
  return { slug, stdout: stdout.trim(), stderr: stderr.trim() };
}

/**
 * Single fast Python invocation returning BOTH structured JSON and rendered Markdown from prescan.py.
 */
export async function runPrescan({
  repoPath,
  slug,
  relPath,
  beforeRelPath = null,
  historyRelPaths = 'auto',
  names = [],
  sceneNames = [],
  terms = [],
}) {
  const target = resolveBookFile(repoPath, slug, relPath);
  if (!fs.existsSync(target.absPath)) {
    throw new Error(`待预检文件不存在：${target.relPath}`);
  }

  let beforeAbs = null;
  if (beforeRelPath) {
    const b = resolveBookFile(repoPath, slug, beforeRelPath);
    if (fs.existsSync(b.absPath)) beforeAbs = b.absPath;
  }

  let historyAbsList = [];
  if (historyRelPaths === 'auto') {
    const { finals } = listBookFiles(repoPath, slug);
    const filtered = finals.filter((f) => f.relPath !== target.relPath);
    historyAbsList = filtered.slice(-10).map((f) => resolveBookFile(repoPath, slug, f.relPath).absPath);
  } else if (Array.isArray(historyRelPaths)) {
    historyAbsList = historyRelPaths
      .map((rp) => resolveBookFile(repoPath, slug, rp).absPath)
      .filter((p) => fs.existsSync(p) && p !== target.absPath);
  }

  const baseConfig = path.join(repoPath, 'config', 'rules.base.json');
  const packsDir = path.join(repoPath, 'config', 'packs');
  const stylesDir = path.join(repoPath, 'config', 'styles');
  const bookConfig = path.join(resolveBookDir(repoPath, slug), 'book_config.json');

  const inlinePy = `
import json, sys
from pathlib import Path
repo = Path(sys.argv[1])
sys.path.insert(0, str(repo / "scripts"))
import prescan
payload = json.loads(sys.stdin.read())
rules, meta = prescan.load_merged_rules(
    Path(payload["base_config"]),
    Path(payload["packs_dir"]),
    [],
    Path(payload["book_config"]) if payload.get("book_config") else None,
    styles_dir=Path(payload["styles_dir"]),
)
names = prescan._merge_list_unique(meta.get("required_names", []), payload.get("names", []), [])
scene_names = payload.get("scene_names") or None
terms = prescan._merge_list_unique(meta.get("required_terms", []), payload.get("terms", []), [])
hist = [Path(p) for p in payload.get("history", [])]
report = prescan.build_report(Path(payload["target"]), rules, hist, names, terms, meta=meta, scene_names=scene_names)
if payload.get("before"):
    before_report = prescan.build_report(Path(payload["before"]), rules, meta=meta, scene_names=scene_names)
    report["comparison"] = prescan.compare_with_before(before_report, report, rules)
md = prescan.render_markdown(report, rules)
print(json.dumps({"report": report, "markdown": md, "thresholds": rules.get("thresholds", {})}, ensure_ascii=False))
`.trim();

  const payload = {
    base_config: baseConfig,
    packs_dir: packsDir,
    styles_dir: stylesDir,
    book_config: fs.existsSync(bookConfig) ? bookConfig : null,
    target: target.absPath,
    before: beforeAbs,
    history: historyAbsList,
    names,
    scene_names: Array.isArray(sceneNames) ? sceneNames.filter(Boolean) : [],
    terms,
  };

  const python = resolvePythonExe();
  const result = await new Promise((resolve, reject) => {
    const child = execFile(
      python,
      ['-c', inlinePy, repoPath],
      {
        env: getPythonEnv(),
        windowsHide: true,
        maxBuffer: 20 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`prescan.py 执行失败：${stderr || err.message}`));
          return;
        }
        resolve(stdout);
      }
    );
    child.stdin.write(JSON.stringify(payload), 'utf-8');
    child.stdin.end();
  });

  const parsed = JSON.parse(String(result));
  return {
    ...parsed,
    targetRelPath: target.relPath,
    beforeRelPath: beforeRelPath || null,
    historyUsed: historyAbsList.map((p) => path.basename(p)),
  };
}

export async function logFix({ repoPath, slug, chapter, category, orig, revised, why }) {
  assertValidSlug(slug);
  const python = resolvePythonExe();
  const scriptPath = path.join(repoPath, 'scripts', 'log_fix.py');
  const { stdout, stderr } = await execFileAsync(
    python,
    [
      scriptPath,
      '--root',
      repoPath,
      '--book',
      slug,
      '--chapter',
      String(chapter || 'Ch01'),
      '--category',
      String(category || 'P2'),
      '--orig',
      String(orig || ''),
      '--revised',
      String(revised || ''),
      '--why',
      String(why || ''),
    ],
    {
      env: getPythonEnv(),
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    }
  );

  const msg = stdout.trim();
  const totalMatch = msg.match(/累计\s*(\d+)\s*条/);
  const total = totalMatch ? Number(totalMatch[1]) : 0;
  return {
    message: msg,
    stderr: stderr.trim(),
    total,
    needsDistill: total >= 15 && total % 15 === 0,
    expressionLog: parseExpressionLog(repoPath, slug),
  };
}

export function parseExpressionLog(repoPath, slug) {
  const logPath = path.join(resolveBookDir(repoPath, slug), 'expression_log.md');
  if (!fs.existsSync(logPath)) return { rows: [], counts: {}, total: 0, needsDistill: false };
  const raw = fs.readFileSync(logPath, 'utf-8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/);
  const rows = [];
  const counts = {};
  let inSection = false;
  for (const line of lines) {
    const s = line.trim();
    if (s.startsWith('## 记录表')) {
      inSection = true;
      continue;
    }
    if (inSection && s.startsWith('## ')) break;
    if (!inSection || !s.startsWith('|') || s.startsWith('| :---') || s.includes('原句（问题）')) {
      continue;
    }
    const cells = s.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
    if (cells.length === 5) {
      const [chapter, category, orig, revised, why] = cells;
      rows.push({ chapter, category, orig, revised, why });
      counts[category] = (counts[category] || 0) + 1;
    }
  }
  return {
    rows,
    counts,
    total: rows.length,
    needsDistill: rows.length >= 15 && rows.length % 15 === 0,
  };
}

export function appendStyleLearning({
  repoPath,
  slug,
  chapterKey = 'Ch',
  insights = [],
  sample = null,
}) {
  assertValidSlug(slug);
  const filePath = path.join(resolveBookDir(repoPath, slug), 'style_anchors.md');
  let raw = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '')
    : `# ${slug} 文风锚点与精修校准（Style Anchors）\n\n---\n\n## 一、监制认可的标杆样文\n\n---\n\n## 二、正向常驻写作锚点（Positive Anchors）\n`;

  raw = raw.replace(/\r\n/g, '\n');
  let modified = false;
  const insightsAdded = [];
  let sampleAdded = '';

  // 1) Append benchmark micro-sample inside Section 1 (before Section 2)
  if (sample && typeof sample.text === 'string' && sample.text.trim()) {
    const normalizedSample = normalizeNovelText(sample.text, { trailingNewline: false });
    const sampleChars = countCjkChars(normalizedSample);
    const sig = normalizedSample.slice(0, 40);
    if (sampleChars >= 60 && sig && !raw.includes(sig)) {
      const cleanTitle = String(sample.title || '监制精修高亮片段')
        .replace(/[\r\n#]+/g, ' ')
        .trim()
        .slice(0, 40);
      const block = `### 标杆（${chapterKey} 自动沉淀）：${cleanTitle}\n\`\`\`text\n${normalizedSample}\n\`\`\`\n`;

      const sec2Idx = raw.search(/\n##\s*(?:(?:二|三|四|五)、[^\n]*(?:正向常驻|Positive Anchors|常驻正向文风锚点|五维文学特征|动态微调槽)|[^\n]*(?:正向常驻|Positive Anchors|动态微调槽))/i);
      if (sec2Idx !== -1) {
        const beforeSec2 = raw.slice(0, sec2Idx);
        const hrMatch = beforeSec2.match(/\n---\s*$/);
        if (hrMatch) {
          const insertPos = hrMatch.index;
          raw = `${raw.slice(0, insertPos).trimEnd()}\n\n${block}\n---\n${raw.slice(sec2Idx)}`;
        } else {
          raw = `${beforeSec2.trimEnd()}\n\n${block}\n${raw.slice(sec2Idx)}`;
        }
      } else {
        raw = `${raw.trimEnd()}\n\n## 一、本书专属标杆样文\n\n${block}`;
      }
      sampleAdded = cleanTitle;
      modified = true;
    }
  }

  // 2) Append positive style insights into Dynamic Learning slot first (v2.0 / v1.2 compatible),
  //    falling back to Positive Anchors (NEVER matching bare "二、五维文学特征拆解").
  const cleanedInsights = (Array.isArray(insights) ? insights : [])
    .map((x) =>
      String(x || '')
        .replace(/^[-*•\d.、\s]+/, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((x) => x.length >= 4 && x.length <= 220);

  const uniqueNew = [];
  for (const item of cleanedInsights) {
    const core = item.replace(/[。！；：，、\s]/g, '');
    const rawCore = raw.replace(/[。！；：，、\s]/g, '');
    if (core && !rawCore.includes(core.slice(0, Math.min(core.length, 18)))) {
      uniqueNew.push(item);
    }
  }

  if (uniqueNew.length > 0) {
    const bullets = uniqueNew.map((item) => `- ${item}（${chapterKey} 学习）`).join('\n');
    const dynMatch = raw.match(/##\s*[^\n]*(?:动态微调槽|Dynamic Learning)[^\n]*\n/i);
    const permMatch = raw.match(/##\s*[^\n]*(?:正向常驻|Positive Anchors|常驻正向文风锚点)[^\n]*\n/i);
    const targetMatch = dynMatch || permMatch;
    if (targetMatch) {
      const startAfterHeading = targetMatch.index + targetMatch[0].length;
      const rest = raw.slice(startAfterHeading);
      const nextH2 = rest.search(/\n##\s+/);
      const secBody = nextH2 !== -1 ? rest.slice(0, nextH2) : rest;
      const cleanedSecBody = secBody.replace(/\n?-\s*[（(]待首章审校后滚动填写[）)]\s*/g, '\n');
      if (nextH2 !== -1) {
        const afterSec = rest.slice(nextH2);
        raw = `${raw.slice(0, startAfterHeading)}${cleanedSecBody.trimEnd()}\n${bullets}\n${afterSec}`;
      } else {
        raw = `${raw.slice(0, startAfterHeading)}${cleanedSecBody.trimEnd()}\n${bullets}\n`;
      }
    } else {
      raw = `${raw.trimEnd()}\n\n## 三、本书动态微调槽（Dynamic Learning）\n\n${bullets}\n`;
    }
    insightsAdded.push(...uniqueNew);
    modified = true;
  }

  if (modified) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.studio.tmp`;
    fs.writeFileSync(tmp, raw, 'utf-8');
    fs.renameSync(tmp, filePath);
  }

  return { insightsAdded, sampleAdded };
}

const ALL_TERM_LIST_KEYS = [
  'forced_imagery_terms',
  'stiff_written_verbs',
  'pseudo_literary_terms',
  'modern_jargon',
  'era_anachronisms',
  'general_ai_cliches',
  'inflation_words',
  'burst_adverbs',
];

export function saveStyleTemplate({
  repoPath,
  slug,
  polarity = 'positive',
  text,
  tag = '',
  note = '',
  chapterKey = 'Ch',
}) {
  assertValidSlug(slug);
  const rawInput = String(text || '');
  const normalized = normalizeNovelText(rawInput, { trailingNewline: false }).trim();
  if (normalized.length < 4) {
    throw new Error('模板文字至少需要 4 个字符');
  }

  const filePath = path.join(resolveBookDir(repoPath, slug), 'style_anchors.md');
  let raw = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '')
    : `# ${slug} 文风锚点与精修校准（Style Anchors）\n\n---\n\n## 一、监制认可的标杆样文\n\n---\n\n## 二、正向常驻写作锚点（Positive Anchors）\n`;
  raw = raw.replace(/\r\n/g, '\n');

  const cleanTag = String(tag || '').replace(/[\r\n|｜]+/g, ' ').trim().slice(0, 24);
  const cleanNote = String(note || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
  const cleanChapter = String(chapterKey || 'Ch').replace(/[\r\n|｜]+/g, ' ').trim().slice(0, 32);

  if (polarity === 'negative') {
    const quoted = normalized.replace(/\n+/g, ' / ').slice(0, 400);
    const sig = quoted.slice(0, 36);
    const duplicate = Boolean(sig && raw.includes(sig));
    if (!duplicate) {
      const bullet = `- [${cleanChapter}｜${cleanTag || '反面避雷'}] 「${quoted}」${cleanNote ? ` —— 雷点：${cleanNote}` : ''}`;
      const negHeadingMatch = raw.match(/##\s*[^\n]*(?:反面避雷样句|Negative Templates)[^\n]*\n/i);
      if (negHeadingMatch) {
        const startAfterHeading = negHeadingMatch.index + negHeadingMatch[0].length;
        const rest = raw.slice(startAfterHeading);
        const nextH2 = rest.search(/\n##\s+/);
        if (nextH2 !== -1) {
          raw = `${raw.slice(0, startAfterHeading)}${rest.slice(0, nextH2).trimEnd()}\n${bullet}\n${rest.slice(nextH2)}`;
        } else {
          raw = `${raw.slice(0, startAfterHeading)}${rest.trimEnd()}\n${bullet}\n`;
        }
      } else {
        raw = `${raw.trimEnd()}\n\n---\n\n## 四、监制标定的反面避雷样句（Negative Templates）\n\n${bullet}\n`;
      }
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.studio.tmp`;
      fs.writeFileSync(tmp, raw, 'utf-8');
      fs.renameSync(tmp, filePath);
    }
    return {
      ok: true,
      polarity: 'negative',
      relPath: 'style_anchors.md',
      duplicate,
      message: duplicate ? '反面模板库中已包含相似片段' : '已写入反面避雷样句（后续起草与审校将自动警示）',
    };
  }

  // Positive benchmark template
  const sig = normalized.slice(0, 40);
  const duplicate = Boolean(sig && raw.includes(sig));
  if (!duplicate) {
    const titleLabel = cleanNote || '监制手动标定';
    const block = `### 标杆（${cleanChapter} · ${cleanTag || '正面模板'}）：${titleLabel}\n\`\`\`text\n${normalized}\n\`\`\`\n`;
    const sec2Idx = raw.search(
      /\n##\s*(?:(?:二|三|四|五)、[^\n]*(?:正向常驻|Positive Anchors|常驻正向文风锚点|五维文学特征|动态微调槽)|[^\n]*(?:正向常驻|Positive Anchors|动态微调槽|反面避雷样句|Negative Templates))/i
    );
    if (sec2Idx !== -1) {
      const beforeSec2 = raw.slice(0, sec2Idx);
      const hrMatch = beforeSec2.match(/\n---\s*$/);
      if (hrMatch) {
        const insertPos = hrMatch.index;
        raw = `${raw.slice(0, insertPos).trimEnd()}\n\n${block}\n---\n${raw.slice(sec2Idx)}`;
      } else {
        raw = `${beforeSec2.trimEnd()}\n\n${block}\n${raw.slice(sec2Idx)}`;
      }
    } else {
      raw = `${raw.trimEnd()}\n\n## 一、本书专属标杆样文\n\n${block}`;
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.studio.tmp`;
    fs.writeFileSync(tmp, raw, 'utf-8');
    fs.renameSync(tmp, filePath);
  }
  return {
    ok: true,
    polarity: 'positive',
    relPath: 'style_anchors.md',
    duplicate,
    message: duplicate ? '正面标杆库中已包含相似片段' : '已写入正面标杆样文（后续起草与审校将自动参照）',
  };
}

export function quickAddBookTerm({
  repoPath,
  slug,
  term,
  mode = 'allowlist',
  category = 'forced_imagery_terms',
}) {
  assertValidSlug(slug);
  const cleanTerm = String(term || '').trim();
  if (!cleanTerm || cleanTerm.length > 30) {
    throw new Error('词条长度需在 1～30 个字符之间');
  }
  const bookDir = resolveBookDir(repoPath, slug);
  const cfgPath = path.join(bookDir, 'book_config.json');
  const config = readBookConfig(repoPath, slug) || { slug, title: slug };
  if (!Array.isArray(config.precision_allowlist)) config.precision_allowlist = [];
  if (!config.add_terms || typeof config.add_terms !== 'object') config.add_terms = {};
  if (!config.remove_terms || typeof config.remove_terms !== 'object') config.remove_terms = {};

  const pushUnique = (arr, val) => {
    if (!arr.includes(val)) arr.push(val);
    return arr;
  };
  const removeVal = (arr, val) => (Array.isArray(arr) ? arr.filter((x) => x !== val) : []);

  if (mode === 'allowlist') {
    pushUnique(config.precision_allowlist, cleanTerm);
    for (const k of ALL_TERM_LIST_KEYS) {
      if (!Array.isArray(config.remove_terms[k])) config.remove_terms[k] = [];
      pushUnique(config.remove_terms[k], cleanTerm);
      if (Array.isArray(config.add_terms[k])) {
        config.add_terms[k] = removeVal(config.add_terms[k], cleanTerm);
      }
    }
  } else {
    const cat = ALL_TERM_LIST_KEYS.includes(category) ? category : 'forced_imagery_terms';
    if (!Array.isArray(config.add_terms[cat])) config.add_terms[cat] = [];
    pushUnique(config.add_terms[cat], cleanTerm);
    config.precision_allowlist = removeVal(config.precision_allowlist, cleanTerm);
    if (Array.isArray(config.remove_terms[cat])) {
      config.remove_terms[cat] = removeVal(config.remove_terms[cat], cleanTerm);
    }
  }

  fs.mkdirSync(bookDir, { recursive: true });
  const tmp = `${cfgPath}.studio.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, cfgPath);

  return {
    ok: true,
    mode,
    term: cleanTerm,
    config,
    message: mode === 'allowlist' ? `已将「${cleanTerm}」加入本书放行白名单` : `已将「${cleanTerm}」加入本书禁用词`,
  };
}

export function appendQuickBookNote({
  repoPath,
  slug,
  target = 'story_bible',
  sectionTitle = '',
  characterName = '',
  quote,
  note = '',
  chapterKey = 'Ch',
}) {
  assertValidSlug(slug);
  const cleanQuote = String(quote || '').replace(/\r\n/g, '\n').replace(/\n+/g, ' / ').trim().slice(0, 500);
  if (!cleanQuote) {
    throw new Error('摘录内容不能为空');
  }
  const cleanNote = String(note || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
  const cleanChapter = String(chapterKey || 'Ch').replace(/[\r\n|｜]+/g, ' ').trim().slice(0, 32);
  const bookDir = resolveBookDir(repoPath, slug);

  if (target === 'character_voices') {
    const relPath = 'character_voices.md';
    const filePath = path.join(bookDir, relPath);
    let raw = fs.existsSync(filePath)
      ? fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
      : `# ${slug} 角色声纹卡\n`;
    const cleanChar = String(characterName || '').replace(/[\r\n#]+/g, ' ').trim() || '未命名角色';
    const bullet = `- （${cleanChapter} 声纹摘录${cleanNote ? `｜${cleanNote}` : ''}）「${cleanQuote}」`;
    const escChar = cleanChar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const charRe = new RegExp(`^###\\s+[^\\n]*${escChar}[^\\n]*\\n`, 'm');
    const match = raw.match(charRe);
    if (match) {
      const startAfter = match.index + match[0].length;
      const rest = raw.slice(startAfter);
      const nextHeading = rest.search(/\n#{2,3}\s+/);
      if (nextHeading !== -1) {
        raw = `${raw.slice(0, startAfter)}${rest.slice(0, nextHeading).trimEnd()}\n${bullet}\n${rest.slice(nextHeading)}`;
      } else {
        raw = `${raw.slice(0, startAfter)}${rest.trimEnd()}\n${bullet}\n`;
      }
    } else {
      raw = `${raw.trimEnd()}\n\n### ${cleanChar}\n\n${bullet}\n`;
    }
    fs.mkdirSync(bookDir, { recursive: true });
    const tmp = `${filePath}.studio.tmp`;
    fs.writeFileSync(tmp, raw, 'utf-8');
    fs.renameSync(tmp, filePath);
    return { ok: true, relPath, message: `已摘录至角色声纹「${cleanChar}」` };
  }

  const relPath = 'story_bible.md';
  const filePath = path.join(bookDir, relPath);
  let raw = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    : `# ${slug} 故事圣经\n`;
  const cleanSec = String(sectionTitle || '').replace(/[\r\n#]+/g, ' ').trim();
  const bullet = `- [${cleanChapter}｜${cleanSec || '随手设定'}] ${cleanNote ? `${cleanNote}：` : ''}「${cleanQuote}」`;
  if (cleanSec) {
    const escSec = cleanSec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const secRe = new RegExp(`^##\\s+[^\\n]*${escSec}[^\\n]*\\n`, 'm');
    const match = raw.match(secRe);
    if (match) {
      const startAfter = match.index + match[0].length;
      const rest = raw.slice(startAfter);
      const nextH2 = rest.search(/\n##\s+/);
      if (nextH2 !== -1) {
        raw = `${raw.slice(0, startAfter)}${rest.slice(0, nextH2).trimEnd()}\n${bullet}\n${rest.slice(nextH2)}`;
      } else {
        raw = `${raw.slice(0, startAfter)}${rest.trimEnd()}\n${bullet}\n`;
      }
    } else {
      const memoMatch = raw.match(/^##\s+[^\n]*随手摘录与设定备忘[^\n]*\n/m);
      if (memoMatch) {
        const startAfter = memoMatch.index + memoMatch[0].length;
        const rest = raw.slice(startAfter);
        const nextH2 = rest.search(/\n##\s+/);
        if (nextH2 !== -1) {
          raw = `${raw.slice(0, startAfter)}${rest.slice(0, nextH2).trimEnd()}\n${bullet}\n${rest.slice(nextH2)}`;
        } else {
          raw = `${raw.slice(0, startAfter)}${rest.trimEnd()}\n${bullet}\n`;
        }
      } else {
        raw = `${raw.trimEnd()}\n\n## 随手摘录与设定备忘\n\n${bullet}\n`;
      }
    }
  } else {
    const memoMatch = raw.match(/^##\s+[^\n]*随手摘录与设定备忘[^\n]*\n/m);
    if (memoMatch) {
      const startAfter = memoMatch.index + memoMatch[0].length;
      const rest = raw.slice(startAfter);
      const nextH2 = rest.search(/\n##\s+/);
      if (nextH2 !== -1) {
        raw = `${raw.slice(0, startAfter)}${rest.slice(0, nextH2).trimEnd()}\n${bullet}\n${rest.slice(nextH2)}`;
      } else {
        raw = `${raw.slice(0, startAfter)}${rest.trimEnd()}\n${bullet}\n`;
      }
    } else {
      raw = `${raw.trimEnd()}\n\n## 随手摘录与设定备忘\n\n${bullet}\n`;
    }
  }
  fs.mkdirSync(bookDir, { recursive: true });
  const tmp = `${filePath}.studio.tmp`;
  fs.writeFileSync(tmp, raw, 'utf-8');
  fs.renameSync(tmp, filePath);
  return { ok: true, relPath, message: `已摘录至故事圣经（${cleanSec || '随手设定'}）` };
}

export function finalizeChapter({
  repoPath,
  desktopExportDir,
  slug,
  sourceRelPath,
  targetFilename,
  contentOverride = null,
  stripLeadingTitle = false,
  alsoExportDesktop = false,
  overwriteDesktop = false,
}) {
  const cleanName = path.basename(String(targetFilename || '').trim());
  if (!cleanName || !/\.(md|txt)$/i.test(cleanName)) {
    throw new Error('定稿文件名必须以 .md 或 .txt 结尾，且不能包含路径分隔符。');
  }

  let sourceText = contentOverride;
  if (sourceText === null || sourceText === undefined) {
    const src = readBookFile(repoPath, slug, sourceRelPath);
    sourceText = src.content;
  }

  const normalized = normalizeNovelText(sourceText, {
    stripLeadingTitle,
    trailingNewline: false,
  });

  // Check Desktop overwrite safety BEFORE writing anything
  let desktopPath = null;
  if (alsoExportDesktop && desktopExportDir) {
    desktopPath = path.join(desktopExportDir, cleanName);
    if (fs.existsSync(desktopPath) && !overwriteDesktop) {
      const existing = fs.readFileSync(desktopPath, 'utf-8').replace(/^\uFEFF/, '');
      const diff = diffParagraphs(existing, normalized);
      return {
        needsOverwriteConfirm: true,
        existingPath: desktopPath,
        targetFilename: cleanName,
        diffSummary: diff.summary,
        existingPreview: existing.slice(0, 600),
        newPreview: normalized.slice(0, 600),
      };
    }
  }

  const finalSaved = saveBookFile(repoPath, slug, `finals/${cleanName}`, normalized, {
    normalize: false,
  });

  let exportedPath = null;
  if (desktopPath) {
    fs.mkdirSync(path.dirname(desktopPath), { recursive: true });
    const tmp = `${desktopPath}.studio.tmp`;
    fs.writeFileSync(tmp, normalized, 'utf-8');
    fs.renameSync(tmp, desktopPath);
    exportedPath = desktopPath;
  }

  return {
    needsOverwriteConfirm: false,
    finalRelPath: finalSaved.relPath,
    finalAbsPath: finalSaved.absPath,
    exportedPath,
    cjkChars: finalSaved.cjkChars,
  };
}

function readVolumeConfigSafe(repoPath, slug) {
  try {
    const file = path.join(resolveBookDir(repoPath, slug), 'volumes.json');
    if (!fs.existsSync(file)) return { volumes: [] };
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8').replace(/^\uFEFF/, ''));
    return { volumes: Array.isArray(raw?.volumes) ? raw.volumes : [] };
  } catch {
    return { volumes: [] };
  }
}

export function renameBookTitle(repoPath, slug, newTitle) {
  const cleanTitle = String(newTitle || '').trim();
  if (!cleanTitle) {
    throw new Error('新书名不能为空');
  }
  const bookDir = resolveBookDir(repoPath, slug);
  const cfgPath = path.join(bookDir, 'book_config.json');
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`找不到书目配置：${cfgPath}`);
  }
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8').replace(/^\uFEFF/, ''));
  cfg.title = cleanTitle;
  const tmp = `${cfgPath}.studio.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmp, cfgPath);
  return { ok: true, slug, title: cleanTitle };
}

export function deleteBook(repoPath, slug) {
  const bookDir = resolveBookDir(repoPath, slug);
  if (!fs.existsSync(bookDir)) {
    throw new Error(`找不到书目目录：${slug}`);
  }
  const trashDir = path.join(repoPath, 'books', '.trash');
  fs.mkdirSync(trashDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const trashedPath = path.join(trashDir, `${slug}_${stamp}`);
  try {
    fs.renameSync(bookDir, trashedPath);
  } catch {
    fs.cpSync(bookDir, trashedPath, { recursive: true });
    fs.rmSync(bookDir, { recursive: true, force: true });
  }

  const remainingBooks = listBooks(repoPath);
  const nextActiveBook = remainingBooks[0]?.slug || '';

  updateState((s) => {
    if (s.chapterLinks && s.chapterLinks[slug]) {
      delete s.chapterLinks[slug];
    }
    if (s.chapterMeta) {
      for (const key of Object.keys(s.chapterMeta)) {
        if (key.startsWith(`${slug}::`)) delete s.chapterMeta[key];
      }
    }
    if (s.activeBook === slug) {
      s.activeBook = nextActiveBook;
    }
    return s;
  });

  return { ok: true, slug, trashedPath, remainingBooks, nextActiveBook };
}

export function exportFullBookManuscript(repoPath, slug) {
  const bookDir = resolveBookDir(repoPath, slug);
  const cfg = readBookConfig(repoPath, slug);
  const title = cfg.title || slug;
  const files = listBookFiles(repoPath, slug);
  const finals = [...files.finals];
  if (finals.length === 0) {
    throw new Error('本书暂无已定稿章节（finals/ 为空），无法导出全书合集');
  }

  const sections = [`《${title}》`, ''];
  let totalCjk = 0;
  for (const f of finals) {
    const raw = fs.readFileSync(path.join(bookDir, f.relPath), 'utf-8').replace(/^\uFEFF/, '').trim();
    if (!raw) continue;
    const chTitle = f.name.replace(/\.(md|txt)$/i, '').trim();
    sections.push(chTitle, '', raw, '', '');
    totalCjk += (raw.match(/[\u4e00-\u9fff]/g) || []).length;
  }

  const safeTitle = title.replace(/[<>:"/\\|?*]/g, '_').trim() || slug;
  const filename = `_export_${safeTitle}.txt`;
  const filePath = path.join(bookDir, filename);
  fs.writeFileSync(filePath, sections.join('\n').trimEnd() + '\n', 'utf-8');
  return {
    ok: true,
    filePath,
    filename,
    chapterCount: finals.length,
    cjkChars: totalCjk,
  };
}

export function getBootstrap(includePrivate = false) {
  const state = loadState();
  const repoPath = state.repoPath;
  const repoExists = fs.existsSync(repoPath) && fs.existsSync(path.join(repoPath, 'scripts', 'prescan.py'));
  const books = repoExists ? listBooks(repoPath) : [];
  const packs = repoExists ? listPacks(repoPath) : [];
  const stylePacks = repoExists ? listStylePacks(repoPath) : [];
  const activeBook = books.find((b) => b.slug === state.activeBook)?.slug || books[0]?.slug || '';
  const files = repoExists && activeBook ? listBookFiles(repoPath, activeBook) : { drafts: [], finals: [], docs: [], outlines: [], prompts: [] };
  const volumeConfig = repoExists && activeBook ? readVolumeConfigSafe(repoPath, activeBook) : { volumes: [] };
  const bookConfig = repoExists && activeBook ? readBookConfig(repoPath, activeBook) : null;
  const expressionLog = repoExists && activeBook ? parseExpressionLog(repoPath, activeBook) : { rows: [], counts: {}, total: 0, needsDistill: false };
  const promptContext = repoExists && activeBook ? getPromptContext(repoPath, activeBook, bookConfig) : null;
  const knowledge = repoExists && activeBook
    ? getBookKnowledgeOverview(repoPath, activeBook)
    : { globalKbs: [], mountedSlugs: [], bookPrivateDocs: [], activeSummary: { mountedGlobalCount: 0, privateDocCount: 0, totalDocs: 0, totalCjkChars: 0 } };

  return {
    repoExists,
    state: includePrivate
      ? {
          ...sanitizeStateForPublic(state),
          geminiApiKeyMasked: state.geminiApiKey ? `${state.geminiApiKey.slice(0, 4)}••••${state.geminiApiKey.slice(-4)}` : '',
          deepseekApiKeyMasked: state.deepseekApiKey ? `${state.deepseekApiKey.slice(0, 4)}••••${state.deepseekApiKey.slice(-4)}` : '',
        }
      : sanitizeStateForPublic(state),
    guardrailDefs: DEFAULT_GUARDRAILS,
    books,
    packs,
    stylePacks,
    activeBook,
    files,
    bookConfig,
    expressionLog,
    promptContext,
    knowledge,
    volumeConfig,
  };
}

export {
  buildPrompt,
  diffParagraphs,
  getPromptContext,
  loadState,
  normalizeNovelText,
  splitIntoChunks,
  updateState,
  wrapAsTextCodeblock,
};
