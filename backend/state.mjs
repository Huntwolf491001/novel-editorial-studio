import fs from 'node:fs';
import path from 'node:path';
import { countCjkChars } from './format.mjs';
import { DATA_DIR, DEFAULT_DESKTOP_EXPORT_DIR, DEFAULT_REPO_PATH, STATE_FILE } from './paths.mjs';

export const DIALOGS_DIR = path.join(DATA_DIR, 'dialogs');
export const SNAPSHOTS_DIR = path.join(DATA_DIR, 'snapshots');

export const DEFAULT_GUARDRAILS = [
  { id: 'timeline', label: '跨夜/跨日时间线无漂移（昨晚/今早/前天夜里核对）' },
  { id: 'conservation', label: '道具、武器与银钱数量守恒（手持分配一致）' },
  { id: 'physics', label: '载具与生理物理自洽（伤臂不无痛发力、物种设定一致）' },
  { id: 'object_state', label: '文书封缄与物件损耗状态延续（已拆信不复原）' },
  { id: 'pov_boundary', label: '人物信息边界与禁读心术（不说视角外情报）' },
  { id: 'idiom_repeat', label: '无跨章显眼成语与脱困套路黏连' },
];

export const DEFAULT_SIDEBAR_PREFS = {
  showReferences: true,
  refs: {
    story_bible: true,
    character_voices: true,
    style_anchors: true,
    expression_log: true,
    book_config: true,
  },
};

export const DEFAULT_LAYOUT_PREFS = {
  leftWidth: 268,
  rightWidth: 430,
};

export const DEFAULT_QUICK_PROMPTS = [
  {
    id: 'qp_timeline',
    label: '查时间线与称谓',
    prompt: '请对照前文和 story_bible，重点核查本章跨夜时间线、人物称谓和官职/地点是否前后统一。',
  },
  {
    id: 'qp_worldview',
    label: '查世界观漏网',
    prompt: '请核查本章是否存在违背世界观/题材设定的违和细节（如食材、器具、时代词汇），逐条指出位置与改法。',
  },
  {
    id: 'qp_deai',
    label: '削高频AI副词',
    prompt: '请在不改变剧情和人物语气的前提下，只精简本章高频 AI 味副词（猛地/死死/彻底/瞬间/一丝/一抹/仿佛）与塑料书面动词，输出完整 text 代码块。',
  },
  {
    id: 'qp_chunk',
    label: '长稿分块建议',
    prompt: '请评估本章节奏与体量，如超过 5000 字请给出 4000–4500 字自然分段切点与下半场钩子建议。',
  },
];

function assertSlug(slug) {
  const safe = String(slug || '').trim();
  if (!safe || !/^[a-zA-Z0-9_-]+$/.test(safe)) {
    throw new Error(`非法书目 slug：${slug}`);
  }
  return safe;
}

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

export function getDialogFilePath(slug) {
  return path.join(DIALOGS_DIR, `${assertSlug(slug)}.json`);
}

export function createDefaultState() {
  return {
    version: 3,
    repoPath: DEFAULT_REPO_PATH,
    desktopExportDir: DEFAULT_DESKTOP_EXPORT_DIR,
    activeBook: '',
    quotaMode: 'mode1',
    theme: 'light',
    accentPreset: 'apple_blue',
    accentCustomHex: '#0071e3',
    surfaceStyle: 'apple',
    reducedMotion: false,
    enableGpuAcceleration: false,
    editorFont: 'serif',
    editorFontSize: 16,
    editorLineHeight: 1.95,
    layoutPrefs: { ...DEFAULT_LAYOUT_PREFS },
    quickPrompts: [],
    agyPath: '',
    agyModel: 'gemini-pro-orchestrator-neon',
    agyEffort: '',
    orchestratorPlanner: '',
    orchestratorExecutor: '',
    directFileEdit: true,
    editorEngine: 'antigravity', // antigravity | deepseek | gemini_web
    deepseekApiKey: '',
    deepseekBaseUrl: 'https://api.deepseek.com',
    deepseekModel: 'deepseek-chat',
    deepseekReasoningEffort: 'low',
    deepseekForChores: true,
    autoHandoffOnQuota: true,
    quotaFallbackTarget: 'gemini_web', // gemini_web | deepseek
    localPromptAssembly: false,
    geminiMode: 'agy_clean', // agy_clean | api | web
    geminiAgyModel: 'gemini-4-neon-high',
    geminiApiKey: '',
    geminiModel: 'gemini-2.5-pro',
    geminiWebPreferredModel: '',
    webProxyMode: 'system', // system | custom
    webProxyUrl: 'http://127.0.0.1:7890',
    autoRelay: true,
    confirmPromptBeforeSend: false,
    syncEditorContext: true,
    defaultCleanChat: false,
    autoExportDesktop: false,
    sidebarPrefs: {
      showReferences: true,
      refs: { ...DEFAULT_SIDEBAR_PREFS.refs },
    },
    chapterLinks: {}, // { [bookSlug]: { [draftChapterKey]: finalFilename } }
    chapterMeta: {}, // { [`${book}::${chapterKey}`]: { stage, grade, guardrails, notes } }
    geminiSessions: {}, // legacy sessions (kept compact)
    chatHistory: {}, // legacy v2 chat store (migrated into dialogs/<slug>.json)
    dialogs: {}, // legacy v2 inline dialogs (migrated into dialogs/<slug>.json)
  };
}

function readRawState() {
  try {
    if (!fs.existsSync(STATE_FILE)) {
      const def = createDefaultState();
      atomicWriteJson(STATE_FILE, def);
      return def;
    }
    const raw = fs.readFileSync(STATE_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    const def = createDefaultState();
    return {
      ...def,
      ...parsed,
      layoutPrefs: {
        leftWidth: Math.min(480, Math.max(180, Number(parsed.layoutPrefs?.leftWidth ?? def.layoutPrefs.leftWidth))),
        rightWidth: Math.min(900, Math.max(300, Number(parsed.layoutPrefs?.rightWidth ?? def.layoutPrefs.rightWidth))),
      },
      editorFontSize: Math.min(26, Math.max(12, Number(parsed.editorFontSize ?? def.editorFontSize))),
      editorLineHeight: Math.min(2.6, Math.max(1.3, Number(parsed.editorLineHeight ?? def.editorLineHeight))),
      accentPreset: typeof parsed.accentPreset === 'string' && parsed.accentPreset ? parsed.accentPreset : def.accentPreset,
      accentCustomHex: typeof parsed.accentCustomHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.accentCustomHex) ? parsed.accentCustomHex : def.accentCustomHex,
      surfaceStyle: ['apple', 'paper', 'tinted'].includes(parsed.surfaceStyle) ? parsed.surfaceStyle : def.surfaceStyle,
      reducedMotion: Boolean(parsed.reducedMotion),
      enableGpuAcceleration: Boolean(parsed.enableGpuAcceleration),
      quickPrompts: Array.isArray(parsed.quickPrompts)
        ? parsed.quickPrompts.filter((q) => q && q.label && q.prompt)
        : [],
      agyEffort: typeof parsed.agyEffort === 'string' ? parsed.agyEffort : '',
      orchestratorPlanner: typeof parsed.orchestratorPlanner === 'string' ? parsed.orchestratorPlanner : '',
      orchestratorExecutor: typeof parsed.orchestratorExecutor === 'string' ? parsed.orchestratorExecutor : '',
      directFileEdit: parsed.directFileEdit !== false,
      editorEngine: ['antigravity', 'deepseek', 'gemini_web'].includes(parsed.editorEngine) ? parsed.editorEngine : def.editorEngine,
      deepseekApiKey: typeof parsed.deepseekApiKey === 'string' ? parsed.deepseekApiKey : '',
      deepseekBaseUrl: typeof parsed.deepseekBaseUrl === 'string' && parsed.deepseekBaseUrl.trim() ? parsed.deepseekBaseUrl.trim() : def.deepseekBaseUrl,
      deepseekModel: typeof parsed.deepseekModel === 'string' && parsed.deepseekModel.trim() ? parsed.deepseekModel.trim() : def.deepseekModel,
      deepseekReasoningEffort: ['', 'none', 'low', 'high', 'max'].includes(parsed.deepseekReasoningEffort) ? parsed.deepseekReasoningEffort : def.deepseekReasoningEffort,
      deepseekForChores: parsed.deepseekForChores !== false,
      autoHandoffOnQuota: parsed.autoHandoffOnQuota !== false,
      quotaFallbackTarget: ['gemini_web', 'deepseek'].includes(parsed.quotaFallbackTarget) ? parsed.quotaFallbackTarget : def.quotaFallbackTarget,
      localPromptAssembly: Boolean(parsed.localPromptAssembly),
      geminiWebPreferredModel: typeof parsed.geminiWebPreferredModel === 'string' ? parsed.geminiWebPreferredModel.trim() : '',
      confirmPromptBeforeSend: Boolean(parsed.confirmPromptBeforeSend),
      syncEditorContext: parsed.syncEditorContext !== false,
      defaultCleanChat: Boolean(parsed.defaultCleanChat),
      sidebarPrefs: {
        showReferences: parsed.sidebarPrefs?.showReferences ?? def.sidebarPrefs.showReferences,
        refs: {
          ...def.sidebarPrefs.refs,
          ...(parsed.sidebarPrefs?.refs || {}),
        },
      },
      chapterLinks: parsed.chapterLinks || {},
      chapterMeta: parsed.chapterMeta || {},
      geminiSessions: parsed.geminiSessions || {},
      chatHistory: parsed.chatHistory || {},
      dialogs: parsed.dialogs || {},
    };
  } catch {
    return createDefaultState();
  }
}

export function loadState() {
  return readRawState();
}

export function saveState(state) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const toSave = { ...state, version: 3 };

  // Losslessly spill any inline dialogs into per-book dialogs/<slug>.json
  if (toSave.dialogs && typeof toSave.dialogs === 'object') {
    for (const [slug, bd] of Object.entries(toSave.dialogs)) {
      if (bd && typeof bd === 'object' && /^[a-zA-Z0-9_-]+$/.test(slug)) {
        const hasData =
          (Array.isArray(bd.antigravity) && bd.antigravity.some((d) => (d.messages?.length || 0) > 0 || d.source !== 'studio' || d.webUrl)) ||
          (Array.isArray(bd.gemini) && bd.gemini.some((d) => (d.messages?.length || 0) > 0 || d.source !== 'studio' || d.webUrl));
        const filePath = getDialogFilePath(slug);
        if (hasData || fs.existsSync(filePath)) {
          atomicWriteJson(filePath, normalizeBookDialogs(bd));
        }
      }
    }
    toSave.dialogs = {};
  }

  // Also migrate any legacy chatHistory messages before clearing bulky inline store
  if (toSave.chatHistory && typeof toSave.chatHistory === 'object') {
    for (const [slug, ch] of Object.entries(toSave.chatHistory)) {
      if (!ch || typeof ch !== 'object' || !/^[a-zA-Z0-9_-]+$/.test(slug)) continue;
      const hasLegacyMsgs =
        (Array.isArray(ch.antigravity) && ch.antigravity.length > 0) ||
        (Array.isArray(ch.gemini) && ch.gemini.length > 0) ||
        Boolean(ch.agySessionId) ||
        Boolean(ch.geminiWriterSessionId);
      if (hasLegacyMsgs) {
        const filePath = getDialogFilePath(slug);
        if (!fs.existsSync(filePath)) {
          atomicWriteJson(filePath, migrateLegacyChatToDialogs(ch));
        }
      }
    }
    toSave.chatHistory = {};
  }

  atomicWriteJson(STATE_FILE, toSave);
  return toSave;
}

export function updateState(mutator) {
  const current = loadState();
  const next = mutator(current) || current;
  return saveState(next);
}

export function getBookChat(state, slug) {
  const existing = state.chatHistory?.[slug];
  if (existing) {
    return {
      agySessionId: existing.agySessionId || '',
      geminiWriterSessionId: existing.geminiWriterSessionId || '',
      antigravity: Array.isArray(existing.antigravity) ? existing.antigravity : [],
      gemini: Array.isArray(existing.gemini) ? existing.gemini : [],
    };
  }
  return {
    agySessionId: '',
    geminiWriterSessionId: '',
    antigravity: [],
    gemini: [],
  };
}

export function createEmptyDialog(lane, title, overrides = {}) {
  const now = new Date().toISOString();
  const id = overrides.id || `dlg_${lane === 'gemini' ? 'gm' : 'ag'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    title: title || (lane === 'gemini' ? '默认执笔对话' : '默认编审对话'),
    source: overrides.source || 'studio', // studio | agy_cli | desktop_import | web_bookmark | imported
    agySessionId: overrides.agySessionId || '',
    sessionId: overrides.sessionId || '',
    webUrl: overrides.webUrl || '',
    carryoverContext: overrides.carryoverContext || '',
    carryoverInjected: Boolean(overrides.carryoverInjected),
    updatedAt: overrides.updatedAt || now,
    messages: Array.isArray(overrides.messages) ? overrides.messages : [],
  };
}

function migrateLegacyChatToDialogs(legacy) {
  const agDlg = createEmptyDialog('antigravity', '默认编审对话', {
    id: 'default_ag',
    agySessionId: legacy?.agySessionId || '',
    messages: Array.isArray(legacy?.antigravity) ? legacy.antigravity : [],
  });
  const gmDlg = createEmptyDialog('gemini', '默认执笔对话', {
    id: 'default_gm',
    sessionId: legacy?.geminiWriterSessionId || '',
    messages: Array.isArray(legacy?.gemini) ? legacy.gemini : [],
  });
  return {
    activeAntigravityId: agDlg.id,
    activeGeminiId: gmDlg.id,
    antigravity: [agDlg],
    gemini: [gmDlg],
  };
}

function normalizeBookDialogs(raw) {
  const d = raw && typeof raw === 'object' ? { ...raw } : {};
  if (!Array.isArray(d.antigravity) || d.antigravity.length === 0) {
    const agDlg = createEmptyDialog('antigravity', '默认编审对话', { id: 'default_ag' });
    d.antigravity = [agDlg];
    d.activeAntigravityId = agDlg.id;
  }
  if (!Array.isArray(d.gemini) || d.gemini.length === 0) {
    const gmDlg = createEmptyDialog('gemini', '默认执笔对话', { id: 'default_gm' });
    d.gemini = [gmDlg];
    d.activeGeminiId = gmDlg.id;
  }
  if (!d.antigravity.some((x) => x.id === d.activeAntigravityId)) {
    d.activeAntigravityId = d.antigravity[0].id;
  }
  if (!d.gemini.some((x) => x.id === d.activeGeminiId)) {
    d.activeGeminiId = d.gemini[0].id;
  }
  return d;
}

/**
 * Load per-book dialogs from `dialogs/<slug>.json`, auto-migrating legacy inline
 * state.dialogs[slug] or state.chatHistory[slug] on first access.
 */
export function loadBookDialogs(slug) {
  const safeSlug = assertSlug(slug);
  const filePath = getDialogFilePath(safeSlug);
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      return normalizeBookDialogs(parsed);
    } catch {
      // fall through to recreate
    }
  }

  // Check legacy inline state
  const rawState = readRawState();
  let migrated = null;
  if (rawState.dialogs?.[safeSlug]) {
    migrated = normalizeBookDialogs(rawState.dialogs[safeSlug]);
  } else if (rawState.chatHistory?.[safeSlug]) {
    migrated = normalizeBookDialogs(migrateLegacyChatToDialogs(rawState.chatHistory[safeSlug]));
  } else {
    migrated = normalizeBookDialogs(null);
  }

  atomicWriteJson(filePath, migrated);
  return migrated;
}

export function saveBookDialogs(slug, bookDialogs) {
  const safeSlug = assertSlug(slug);
  const normalized = normalizeBookDialogs(bookDialogs);
  atomicWriteJson(getDialogFilePath(safeSlug), normalized);
  return normalized;
}

export function updateBookDialogs(slug, mutator) {
  const current = loadBookDialogs(slug);
  const next = mutator(current) || current;
  return saveBookDialogs(slug, next);
}

/**
 * Backward-compatible helper that keeps state.dialogs[slug] hydrated from disk.
 */
export function getBookDialogs(state, slug) {
  if (!state.dialogs) state.dialogs = {};
  if (!state.dialogs[slug]) {
    state.dialogs[slug] = loadBookDialogs(slug);
  } else {
    state.dialogs[slug] = normalizeBookDialogs(state.dialogs[slug]);
  }
  return state.dialogs[slug];
}

export function getActiveDialog(state, slug, lane) {
  const bookDialogs = getBookDialogs(state, slug);
  const key = lane === 'gemini' ? 'activeGeminiId' : 'activeAntigravityId';
  return bookDialogs[lane].find((x) => x.id === bookDialogs[key]) || bookDialogs[lane][0];
}

// === Local Snapshots ===

function getBookSnapshotsDir(slug) {
  return path.join(SNAPSHOTS_DIR, assertSlug(slug));
}

export function createSnapshot(slug, relPath, content, note = '', meta = {}) {
  const dir = getBookSnapshotsDir(slug);
  fs.mkdirSync(dir, { recursive: true });
  const text = String(content ?? '');
  const source = String(meta?.source || 'manual').trim() || 'manual';
  const normalizedRel = String(relPath || '');

  // Deduplicate auto snapshots against the latest snapshot for the same relPath
  if (source !== 'manual' && normalizedRel) {
    const existing = listSnapshots(slug, normalizedRel);
    if (existing.length > 0) {
      try {
        const latest = readSnapshot(slug, existing[0].id);
        if (String(latest.content ?? '').trim() === text.trim()) {
          return {
            id: latest.id,
            relPath: latest.relPath,
            note: latest.note,
            source: latest.source || 'manual',
            cjkChars: latest.cjkChars,
            createdAt: latest.createdAt,
            deduped: true,
          };
        }
      } catch {
        // ignore read error and proceed creating snapshot
      }
    }
  }

  const id = `snap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const payload = {
    id,
    relPath: normalizedRel,
    note: String(note || '').trim() || (source === 'manual' ? '手动快照' : '自动留痕'),
    source,
    cjkChars: countCjkChars(text),
    createdAt: new Date().toISOString(),
    content: text,
  };
  atomicWriteJson(path.join(dir, `${id}.json`), payload);

  // Separate retention caps: 40 manual + 80 auto snapshots per book (auto never evicts manual)
  const manualEntries = [];
  const autoEntries = [];
  for (const f of fs.readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    const fp = path.join(dir, f);
    try {
      const data = JSON.parse(fs.readFileSync(fp, 'utf-8'));
      const entry = { f, createdAt: String(data.createdAt || ''), mtime: fs.statSync(fp).mtimeMs };
      if ((data.source || 'manual') === 'manual') manualEntries.push(entry);
      else autoEntries.push(entry);
    } catch {
      autoEntries.push({ f, createdAt: '', mtime: fs.statSync(fp).mtimeMs });
    }
  }
  const sortNewest = (a, b) => (b.createdAt.localeCompare(a.createdAt) || (b.mtime - a.mtime));
  manualEntries.sort(sortNewest);
  autoEntries.sort(sortNewest);
  for (const old of [...manualEntries.slice(40), ...autoEntries.slice(80)]) {
    try {
      fs.unlinkSync(path.join(dir, old.f));
    } catch {
      // ignore
    }
  }
  const { content: _c, ...summary } = payload;
  return summary;
}

export function listSnapshots(slug, relPath = '') {
  const dir = getBookSnapshotsDir(slug);
  if (!fs.existsSync(dir)) return [];
  const items = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8'));
      if (relPath && data.relPath !== relPath) continue;
      items.push({
        id: data.id,
        relPath: data.relPath,
        note: data.note,
        source: data.source || 'manual',
        cjkChars: data.cjkChars,
        createdAt: data.createdAt,
      });
    } catch {
      // skip corrupt snapshot
    }
  }
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return items;
}

export function readSnapshot(slug, snapshotId) {
  if (!snapshotId || !/^[a-zA-Z0-9_-]+$/.test(snapshotId)) {
    throw new Error(`非法快照 ID：${snapshotId}`);
  }
  const filePath = path.join(getBookSnapshotsDir(slug), `${snapshotId}.json`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`找不到快照：${snapshotId}`);
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

export function sanitizeStateForPublic(state) {
  return {
    repoPath: state.repoPath,
    desktopExportDir: state.desktopExportDir,
    activeBook: state.activeBook,
    quotaMode: state.quotaMode,
    theme: state.theme,
    accentPreset: state.accentPreset || 'apple_blue',
    accentCustomHex: state.accentCustomHex || '#0071e3',
    surfaceStyle: state.surfaceStyle || 'apple',
    reducedMotion: Boolean(state.reducedMotion),
    enableGpuAcceleration: Boolean(state.enableGpuAcceleration),
    editorFont: state.editorFont,
    editorFontSize: state.editorFontSize ?? 16,
    editorLineHeight: state.editorLineHeight ?? 1.95,
    layoutPrefs: state.layoutPrefs || DEFAULT_LAYOUT_PREFS,
    quickPrompts: state.quickPrompts || [],
    agyPath: state.agyPath || '',
    agyModel: state.agyModel || 'gemini-pro-orchestrator-neon',
    agyEffort: state.agyEffort || '',
    orchestratorPlanner: state.orchestratorPlanner || '',
    orchestratorExecutor: state.orchestratorExecutor || '',
    directFileEdit: state.directFileEdit !== false,
    editorEngine: ['antigravity', 'deepseek', 'gemini_web'].includes(state.editorEngine) ? state.editorEngine : 'antigravity',
    deepseekBaseUrl: state.deepseekBaseUrl || 'https://api.deepseek.com',
    deepseekModel: state.deepseekModel || 'deepseek-chat',
    deepseekReasoningEffort: ['', 'none', 'low', 'high', 'max'].includes(state.deepseekReasoningEffort) ? state.deepseekReasoningEffort : 'low',
    hasDeepseekApiKey: Boolean(state.deepseekApiKey && state.deepseekApiKey.trim().length > 0),
    deepseekForChores: state.deepseekForChores !== false,
    autoHandoffOnQuota: state.autoHandoffOnQuota !== false,
    quotaFallbackTarget: ['gemini_web', 'deepseek'].includes(state.quotaFallbackTarget) ? state.quotaFallbackTarget : 'gemini_web',
    localPromptAssembly: Boolean(state.localPromptAssembly),
    geminiMode: state.geminiMode || (state.geminiApiKey ? 'api' : 'agy_clean'),
    geminiAgyModel: state.geminiAgyModel || 'gemini-4-neon-high',
    geminiModel: state.geminiModel || 'gemini-2.5-pro',
    geminiWebPreferredModel: state.geminiWebPreferredModel || '',
    webProxyMode: state.webProxyMode === 'custom' ? 'custom' : 'system',
    webProxyUrl: state.webProxyUrl || 'http://127.0.0.1:7890',
    hasGeminiApiKey: Boolean(state.geminiApiKey && state.geminiApiKey.trim().length > 0),
    autoRelay: state.autoRelay !== false,
    confirmPromptBeforeSend: Boolean(state.confirmPromptBeforeSend),
    syncEditorContext: state.syncEditorContext !== false,
    defaultCleanChat: Boolean(state.defaultCleanChat),
    autoExportDesktop: Boolean(state.autoExportDesktop),
    sidebarPrefs: state.sidebarPrefs || DEFAULT_SIDEBAR_PREFS,
    chapterLinks: state.chapterLinks || {},
    chapterMeta: state.chapterMeta || {},
    geminiSessions: state.geminiSessions || {},
    chatHistory: {},
    dialogs: {},
  };
}
