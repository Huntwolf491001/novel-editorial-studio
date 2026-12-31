import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { buildChapterTree } from '../backend/chapters.mjs';
import {
  buildPrompt,
  deleteBookAssetFile,
  deleteDraftFile,
  diffParagraphs,
  finalizeChapter,
  getBootstrap,
  getPromptContext,
  initBook,
  listBookFiles,
  listBooks,
  listPacks,
  loadState,
  logFix,
  normalizeNovelText,
  parseExpressionLog,
  readBookConfig,
  readBookFile,
  renameBookAssetFile,
  resolveBookDir,
  runPrescan,
  saveBookFile,
  splitIntoChunks,
  updateState,
  wrapAsTextCodeblock,
} from '../backend/core.mjs';
import { callGeminiApi, generateSplitHalf } from '../backend/gemini.mjs';
import { getBookKnowledgeOverview } from '../backend/knowledge.mjs';
import { readVolumeConfig } from '../backend/volumes.mjs';
import { PROJECT_ROOT } from '../backend/paths.mjs';

const APP_URI = 'ui://novel-editorial-studio/app.html';
const APP_HTML_PATH = path.join(PROJECT_ROOT, 'dist', 'mcp', 'index.html');

const PANE_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: '小说编审台', hideFloatingComposer: true },
      { type: 'global', title: '小说编审台' },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ['app'] },
};

function okResult(text, structuredContent) {
  const res = {
    content: [{ type: 'text', text }],
  };
  if (structuredContent !== undefined) {
    res.structuredContent = structuredContent;
  }
  return res;
}

function errResult(err) {
  const msg = err?.message || String(err);
  return {
    isError: true,
    content: [{ type: 'text', text: `错误：${msg}` }],
    structuredContent: { error: msg },
  };
}

const server = new McpServer({
  name: 'novel-editorial-studio',
  version: '1.0.0',
});

// UI Resource (single-file HTML bundle built by vite --mode mcp)
server.registerResource(
  'novel-editorial-studio-ui',
  APP_URI,
  {
    title: '墨枢 · 小说编审工作台',
    description: '中文小说去 AI 味与多题材编审编辑器 UI（对接 novel-editorial-base v1.2）',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async (uri) => {
    let html;
    try {
      html = fs.readFileSync(APP_HTML_PATH, 'utf-8');
    } catch (err) {
      html = `<!doctype html><html lang="zh-CN"><body style="font-family:sans-serif;padding:24px;"><h2>尚未构建 MCP UI 资源</h2><p>请先在 <code>${PROJECT_ROOT}</code> 运行 <code>npm run build:mcp</code>。</p><pre>${String(err.message)}</pre></body></html>`;
    }
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/html;profile=mcp-app',
          text: html,
        },
      ],
    };
  }
);

// === Model + App Tools ===

server.registerTool(
  'open_novel_editor',
  {
    title: '小说编审台',
    description:
      '打开「墨枢 · 小说编审工作台」可视化面板（支持侧栏与全局视图），对接 novel-editorial-base 工作流（prescan 预检、逐段 Diff、Prompt 组装与 Gemini 协同）。所有参数均可选。',
    inputSchema: {
      book: z.string().optional().describe('要打开的书目 slug（如 my_book），省略则使用上次活跃书目'),
      relPath: z.string().optional().describe('要打开的相对路径（如 drafts/ch01_raw.md）'),
      tab: z.enum(['editor', 'highlight', 'diff', 'prompt', 'config']).optional().describe('初始激活的视图标签页'),
    },
    _meta: PANE_META,
  },
  async ({ book, relPath, tab }) => {
    try {
      if (book) {
        updateState((s) => ({ ...s, activeBook: book }));
      }
      const boot = getBootstrap(false);
      const state = loadState();
      const chapters = boot.repoExists && boot.activeBook
        ? buildChapterTree(boot.files, state.chapterLinks?.[boot.activeBook] || {})
        : [];
      const summary = [
        `已打开小说编审工作台。`,
        `当前书目：${boot.bookConfig?.title || boot.activeBook || '未选择'}（${boot.activeBook || '-'}）`,
        `草稿 ${boot.files.drafts.length} 份｜定稿 ${boot.files.finals.length} 份｜表达库 ${boot.expressionLog.total} 条`,
        relPath ? `目标文件：${relPath}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      return okResult(summary, {
        ...boot,
        chapters,
        initialRelPath: relPath || null,
        initialTab: tab || 'editor',
      });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_list_books',
  {
    title: '列出书目与题材包',
    description: '列出 novel-editorial-base 中所有已建档书目及可用的 9 个题材/平台规则包。',
    inputSchema: {},
  },
  async () => {
    try {
      const state = loadState();
      const books = listBooks(state.repoPath);
      const packs = listPacks(state.repoPath);
      const text = books
        .map((b) => `- 《${b.title}》（\`${b.slug}\`）：包 [${b.packs.join(', ')}]｜草稿 ${b.draftCount}｜定稿 ${b.finalCount}`)
        .join('\n');
      return okResult(text || '暂无已建档书目。', { repoPath: state.repoPath, books, packs });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_read_chapter',
  {
    title: '读取章节或活文档',
    description: '读取指定书目下的草稿（drafts/）、定稿（finals/）或单书活文档（story_bible.md 等）。',
    inputSchema: {
      book: z.string().optional().describe('书目 slug，省略则使用当前活跃书目'),
      relPath: z.string().describe('相对于 books/<slug>/ 的路径，如 drafts/ch01_raw.md'),
    },
  },
  async ({ book, relPath }) => {
    try {
      const state = loadState();
      const slug = book || state.activeBook;
      const file = readBookFile(state.repoPath, slug, relPath);
      return okResult(file.content, file);
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_save_chapter',
  {
    title: '保存章节或活文档',
    description: '将编辑或精修后的内容保存到 books/<slug>/ 下的指定文件，可选自动执行段间空一行排版规范化。',
    inputSchema: {
      book: z.string().optional().describe('书目 slug'),
      relPath: z.string().describe('相对路径，如 drafts/ch01_v1.md'),
      content: z.string().describe('要写入的完整文本内容'),
      normalize: z.boolean().optional().describe('是否规范化为 UTF-8 无 BOM、LF、段间严格空一行'),
      stripLeadingTitle: z.boolean().optional().describe('规范化时是否移除首行 Markdown 标题'),
    },
  },
  async ({ book, relPath, content, normalize, stripLeadingTitle }) => {
    try {
      const state = loadState();
      const slug = book || state.activeBook;
      const saved = saveBookFile(state.repoPath, slug, relPath, content, {
        normalize: Boolean(normalize),
        stripLeadingTitle: Boolean(stripLeadingTitle),
        trailingNewline: false,
      });
      return okResult(`已保存 ${slug}/${saved.relPath}（${saved.cjkChars} 汉字）。`, saved);
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_run_prescan',
  {
    title: '运行 prescan.py 预检',
    description: '调用 novel-editorial-base 的 prescan.py 对指定章节运行零额度去 AI 味预检（支持 --before 改稿对照与 --history 跨章查重）。',
    inputSchema: {
      book: z.string().optional().describe('书目 slug'),
      relPath: z.string().describe('待预检文件相对路径，如 drafts/ch01_raw.md'),
      beforeRelPath: z.string().optional().describe('改前稿相对路径（用于 P6 否定词飙升与缓冲词跌落检查）'),
      historyRelPaths: z.array(z.string()).optional().describe('跨章查重对比文件，省略则自动取最新 2 份定稿'),
    },
  },
  async ({ book, relPath, beforeRelPath, historyRelPaths }) => {
    try {
      const state = loadState();
      const slug = book || state.activeBook;
      const res = await runPrescan({
        repoPath: state.repoPath,
        slug,
        relPath,
        beforeRelPath: beforeRelPath || null,
        historyRelPaths: historyRelPaths || 'auto',
      });
      return okResult(res.markdown, res);
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_log_fix',
  {
    title: '记录错题至 expression_log.md',
    description: '调用 log_fix.py 将监制指出或精修确认的别扭句与活人感改法记录到单书表达库，满 15 条自动提示蒸馏规则。',
    inputSchema: {
      book: z.string().optional(),
      chapter: z.string().describe('章节标记，如 Ch01'),
      category: z.enum(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'Genre', 'Worldview', 'Structure', 'Voice']),
      orig: z.string().describe('问题原句'),
      revised: z.string().describe('活人感改后句'),
      why: z.string().describe('归因说明'),
    },
  },
  async ({ book, chapter, category, orig, revised, why }) => {
    try {
      const state = loadState();
      const slug = book || state.activeBook;
      const res = await logFix({ repoPath: state.repoPath, slug, chapter, category, orig, revised, why });
      return okResult(res.message, res);
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_build_prompt',
  {
    title: '组装模板 A–F Prompt',
    description: '根据单书设定、题材扩展块、标杆样文与角色声纹动态组装模板 A / A2 / B / C / D / E1 / E2 / F / SELF_CHECK。',
    inputSchema: {
      book: z.string().optional(),
      template: z.enum(['A', 'A2', 'B', 'C', 'D', 'E1', 'E2', 'F', 'SELF_CHECK']),
      chapterLabel: z.string().optional(),
      targetWords: z.string().optional(),
      pov: z.string().optional(),
      tailText: z.string().optional(),
      hardState: z.string().optional(),
      infoBoundary: z.string().optional(),
      beatSheet: z.string().optional(),
      microTune: z.string().optional(),
      selectedCharacterIds: z.array(z.string()).optional(),
      customCharacters: z.string().optional(),
      sampleIndex: z.number().optional(),
      anchorBefore: z.string().optional(),
      anchorAfter: z.string().optional(),
      sceneFacts: z.string().optional(),
      sceneCost: z.string().optional(),
      immutableTerms: z.string().optional(),
      halfSplitBoundary: z.string().optional(),
      guardrailFixes: z.string().optional(),
      styleFixes: z.string().optional(),
      keepHighlights: z.string().optional(),
      prescanSummary: z.string().optional(),
      draftContent: z.string().optional(),
    },
  },
  async (params) => {
    try {
      const state = loadState();
      const slug = params.book || state.activeBook;
      const bookConfig = readBookConfig(state.repoPath, slug);
      const built = buildPrompt({ repoPath: state.repoPath, slug, bookConfig, ...params });
      return okResult(built.prompt, built);
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_init_book',
  {
    title: '初始化新书独立工作区',
    description: '调用 init_book.py 在 books/<slug>/ 下创建隔离的多书工作区。',
    inputSchema: {
      slug: z.string().describe('目录英文标识（字母/数字/_/-）'),
      title: z.string().describe('书名'),
      packs: z.array(z.string()).default([]).describe('要挂载的题材/平台规则包列表'),
      knowledgeBases: z.array(z.string()).optional().describe('要挂载的全局知识库 slug 列表'),
      writerModel: z.string().optional(),
      platform: z.string().optional(),
    },
  },
  async (params) => {
    try {
      const state = loadState();
      const res = await initBook({ repoPath: state.repoPath, ...params });
      return okResult(res.stdout || `已创建书目 ${res.slug}`, res);
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_finalize_chapter',
  {
    title: '定稿归档至 finals/',
    description: '将章节规范化（UTF-8 无 BOM、LF、段间 \\n\\n）归档到 books/<slug>/finals/，可选同步导出至桌面小说文稿目录（若已存在同名文件需显式确认覆盖）。',
    inputSchema: {
      book: z.string().optional(),
      sourceRelPath: z.string(),
      targetFilename: z.string(),
      contentOverride: z.string().optional(),
      stripLeadingTitle: z.boolean().optional(),
      alsoExportDesktop: z.boolean().optional(),
      overwriteDesktop: z.boolean().optional(),
    },
  },
  async (params) => {
    try {
      const state = loadState();
      const slug = params.book || state.activeBook;
      const res = finalizeChapter({
        repoPath: state.repoPath,
        desktopExportDir: state.desktopExportDir,
        slug,
        sourceRelPath: params.sourceRelPath,
        targetFilename: params.targetFilename,
        contentOverride: params.contentOverride ?? null,
        stripLeadingTitle: Boolean(params.stripLeadingTitle),
        alsoExportDesktop: Boolean(params.alsoExportDesktop),
        overwriteDesktop: Boolean(params.overwriteDesktop),
      });
      if (res.needsOverwriteConfirm) {
        return okResult(`桌面目录已存在同名文件：${res.existingPath}。请确认差异后以 overwriteDesktop=true 重试。`, res);
      }
      return okResult(
        `已定稿归档至 ${res.finalRelPath}（${res.cjkChars} 汉字）` + (res.exportedPath ? `，并同步到 ${res.exportedPath}` : ''),
        res
      );
    } catch (err) {
      return errResult(err);
    }
  }
);

// === App-only Tools (hidden from model, called exclusively by UI iframe) ===

server.registerTool(
  'studio_app_bootstrap',
  {
    title: 'Bootstrap Studio UI',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    try {
      const boot = getBootstrap(false);
      const state = loadState();
      const chapters = boot.repoExists && boot.activeBook
        ? buildChapterTree(boot.files, state.chapterLinks?.[boot.activeBook] || {})
        : [];
      return okResult('ok', { ...boot, chapters });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_list_files',
  {
    title: 'List book files for UI',
    inputSchema: { book: z.string() },
    _meta: APP_ONLY_META,
  },
  async ({ book }) => {
    try {
      const state = loadState();
      const files = listBookFiles(state.repoPath, book);
      const chapters = buildChapterTree(files, state.chapterLinks?.[book] || {});
      const bookConfig = readBookConfig(state.repoPath, book);
      const expressionLog = parseExpressionLog(state.repoPath, book);
      const promptContext = getPromptContext(state.repoPath, book, bookConfig);
      const knowledge = getBookKnowledgeOverview(state.repoPath, book);
      const volumeConfig = readVolumeConfig(state.repoPath, book);
      updateState((s) => ({ ...s, activeBook: book }));
      return okResult('ok', { slug: book, files, chapters, bookConfig, expressionLog, promptContext, knowledge, volumeConfig });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_save_book_config',
  {
    title: 'Save book_config.json',
    inputSchema: { book: z.string(), config: z.record(z.string(), z.unknown()) },
    _meta: APP_ONLY_META,
  },
  async ({ book, config }) => {
    try {
      const state = loadState();
      const cfgPath = path.join(resolveBookDir(state.repoPath, book), 'book_config.json');
      fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2) + '\n', 'utf-8');
      return okResult('ok', { ok: true, config });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_update_settings',
  {
    title: 'Update studio settings',
    inputSchema: {
      repoPath: z.string().optional(),
      desktopExportDir: z.string().optional(),
      activeBook: z.string().optional(),
      quotaMode: z.enum(['mode1', 'mode2']).optional(),
      theme: z.enum(['light', 'dark']).optional(),
      editorFont: z.enum(['sans', 'serif']).optional(),
      editorFontSize: z.number().optional(),
      editorLineHeight: z.number().optional(),
      layoutPrefs: z.object({ leftWidth: z.number().optional(), rightWidth: z.number().optional() }).optional(),
      quickPrompts: z.array(z.object({ id: z.string(), label: z.string(), prompt: z.string() })).optional(),
      agyPath: z.string().optional(),
      agyModel: z.string().optional(),
      agyEffort: z.string().optional(),
      orchestratorPlanner: z.string().optional(),
      orchestratorExecutor: z.string().optional(),
      directFileEdit: z.boolean().optional(),
      geminiMode: z.enum(['agy_clean', 'api', 'web']).optional(),
      geminiAgyModel: z.string().optional(),
      geminiModel: z.string().optional(),
      geminiApiKey: z.string().optional(),
      webProxyMode: z.enum(['system', 'custom']).optional(),
      webProxyUrl: z.string().optional(),
      autoRelay: z.boolean().optional(),
      autoExportDesktop: z.boolean().optional(),
      sidebarPrefs: z
        .object({
          showReferences: z.boolean().optional(),
          refs: z.record(z.string(), z.boolean()).optional(),
        })
        .optional(),
      chapterMetaPatch: z
        .object({
          key: z.string(),
          value: z.record(z.string(), z.unknown()),
        })
        .optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (body) => {
    try {
      const updated = updateState((s) => {
        if (typeof body.repoPath === 'string' && body.repoPath.trim()) s.repoPath = body.repoPath.trim();
        if (typeof body.desktopExportDir === 'string') s.desktopExportDir = body.desktopExportDir.trim();
        if (typeof body.activeBook === 'string') s.activeBook = body.activeBook;
        if (body.quotaMode) s.quotaMode = body.quotaMode;
        if (body.theme) s.theme = body.theme;
        if (body.editorFont) s.editorFont = body.editorFont;
        if (typeof body.editorFontSize === 'number') s.editorFontSize = Math.min(26, Math.max(12, body.editorFontSize));
        if (typeof body.editorLineHeight === 'number') s.editorLineHeight = Math.min(2.6, Math.max(1.3, body.editorLineHeight));
        if (body.layoutPrefs) {
          s.layoutPrefs = {
            leftWidth: Math.min(480, Math.max(180, Number(body.layoutPrefs.leftWidth ?? s.layoutPrefs?.leftWidth ?? 268))),
            rightWidth: Math.min(900, Math.max(300, Number(body.layoutPrefs.rightWidth ?? s.layoutPrefs?.rightWidth ?? 430))),
          };
        }
        if (Array.isArray(body.quickPrompts)) s.quickPrompts = body.quickPrompts;
        if (typeof body.agyPath === 'string') s.agyPath = body.agyPath.trim();
        if (typeof body.agyModel === 'string' && body.agyModel.trim()) s.agyModel = body.agyModel.trim();
        if (typeof body.agyEffort === 'string') s.agyEffort = body.agyEffort.trim();
        if (typeof body.orchestratorPlanner === 'string') s.orchestratorPlanner = body.orchestratorPlanner.trim();
        if (typeof body.orchestratorExecutor === 'string') s.orchestratorExecutor = body.orchestratorExecutor.trim();
        if (typeof body.directFileEdit === 'boolean') s.directFileEdit = body.directFileEdit;
        if (body.geminiMode) s.geminiMode = body.geminiMode;
        if (typeof body.geminiAgyModel === 'string' && body.geminiAgyModel.trim()) s.geminiAgyModel = body.geminiAgyModel.trim();
        if (body.geminiModel) s.geminiModel = body.geminiModel;
        if (typeof body.geminiApiKey === 'string') s.geminiApiKey = body.geminiApiKey.trim();
        if (body.webProxyMode) s.webProxyMode = body.webProxyMode;
        if (typeof body.webProxyUrl === 'string') s.webProxyUrl = body.webProxyUrl.trim();
        if (typeof body.autoRelay === 'boolean') s.autoRelay = body.autoRelay;
        if (typeof body.autoExportDesktop === 'boolean') s.autoExportDesktop = body.autoExportDesktop;
        if (body.sidebarPrefs) {
          s.sidebarPrefs = {
            showReferences: body.sidebarPrefs.showReferences ?? s.sidebarPrefs.showReferences,
            refs: { ...s.sidebarPrefs.refs, ...(body.sidebarPrefs.refs || {}) },
          };
        }
        if (body.chapterMetaPatch?.key) {
          const prev = s.chapterMeta[body.chapterMetaPatch.key] || { stage: 1, grade: '', guardrails: {}, notes: '' };
          s.chapterMeta[body.chapterMetaPatch.key] = { ...prev, ...body.chapterMetaPatch.value };
        }
        return s;
      });
      const boot = getBootstrap(false);
      const chapters = boot.repoExists && boot.activeBook
        ? buildChapterTree(boot.files, updated.chapterLinks?.[boot.activeBook] || {})
        : [];
      return okResult('ok', { ok: true, bootstrap: { ...boot, chapters } });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_link_chapter',
  {
    title: 'Link draft chapterKey to final filename',
    inputSchema: {
      book: z.string(),
      chapterKey: z.string(),
      finalFilename: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ book, chapterKey, finalFilename }) => {
    try {
      const updated = updateState((s) => {
        if (!s.chapterLinks[book]) s.chapterLinks[book] = {};
        if (!finalFilename) delete s.chapterLinks[book][chapterKey];
        else s.chapterLinks[book][chapterKey] = finalFilename;
        return s;
      });
      const files = listBookFiles(updated.repoPath, book);
      const chapters = buildChapterTree(files, updated.chapterLinks?.[book] || {});
      return okResult('ok', { ok: true, chapters });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_book_audit',
  {
    title: 'Batch prescan audit across finals',
    inputSchema: {
      book: z.string(),
      group: z.enum(['finals', 'drafts']).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ book, group }) => {
    try {
      const state = loadState();
      const files = listBookFiles(state.repoPath, book);
      const list = group === 'drafts' ? files.drafts : files.finals;
      const rows = [];
      for (const f of list) {
        const res = await runPrescan({ repoPath: state.repoPath, slug: book, relPath: f.relPath, historyRelPaths: [] });
        const pp = res.report.pain_points;
        const redAlerts = Number(Boolean(pp.P3_precision.alert)) + Number(Boolean(pp.P5_jargon.alert)) + Number(Boolean(pp.P6_defensive_negation.alert));
        const yellowAlerts = Number(Boolean(pp.P1_contrast.alert)) + Number(Boolean(pp.P2_compression.alert)) + Number(Boolean(pp.P4_inflation.alert)) + Number(Boolean(pp.M7_cliches.burst_alert));
        rows.push({
          relPath: f.relPath,
          name: f.name,
          chapterKey: f.chapterKey,
          cjkChars: res.report.metrics.cjk_chars,
          sentenceCv: res.report.metrics.sentence_cv,
          dialogueRatio: res.report.metrics.dialogue_ratio,
          p1: pp.P1_contrast.count,
          p2Forced: pp.P2_compression.forced_total,
          p2Stiff: pp.P2_compression.stiff_verb_total,
          p3: pp.P3_precision.count,
          p4: pp.P4_inflation.total,
          p5: pp.P5_jargon.total,
          p6: pp.P6_defensive_negation.pattern_count,
          burstPer1k: pp.M7_cliches.burst_per_1k,
          redAlerts,
          yellowAlerts,
        });
      }
      return okResult('ok', { book, rows });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_diff',
  {
    title: 'Compute paragraph diff',
    inputSchema: {
      book: z.string(),
      leftRelPath: z.string().optional(),
      rightRelPath: z.string().optional(),
      leftContent: z.string().optional(),
      rightContent: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ book, leftRelPath, rightRelPath, leftContent, rightContent }) => {
    try {
      const state = loadState();
      const left = typeof leftContent === 'string' ? leftContent : readBookFile(state.repoPath, book, leftRelPath || '').content;
      const right = typeof rightContent === 'string' ? rightContent : readBookFile(state.repoPath, book, rightRelPath || '').content;
      return okResult('ok', diffParagraphs(left, right));
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_normalize',
  {
    title: 'Normalize novel prose',
    inputSchema: {
      content: z.string(),
      stripLeadingTitle: z.boolean().optional(),
      trailingNewline: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ content, stripLeadingTitle, trailingNewline }) => {
    const normalized = normalizeNovelText(content, { stripLeadingTitle, trailingNewline });
    return okResult('ok', { content: normalized, codeblock: wrapAsTextCodeblock(normalized) });
  }
);

server.registerTool(
  'studio_app_split_chunks',
  {
    title: 'Split chapter into 4000-5000 char chunks',
    inputSchema: {
      content: z.string(),
      targetChars: z.number().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ content, targetChars }) => {
    return okResult('ok', { chunks: splitIntoChunks(content, targetChars || 4500) });
  }
);

server.registerTool(
  'studio_app_delete_draft',
  {
    title: 'Delete a draft file',
    inputSchema: { book: z.string(), relPath: z.string() },
    _meta: APP_ONLY_META,
  },
  async ({ book, relPath }) => {
    try {
      const state = loadState();
      return okResult('ok', deleteDraftFile(state.repoPath, book, relPath));
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_delete_asset',
  {
    title: 'Delete a chapter asset file (final, draft, outline, prompt)',
    inputSchema: { book: z.string(), relPath: z.string() },
    _meta: APP_ONLY_META,
  },
  async ({ book, relPath }) => {
    try {
      const state = loadState();
      const res = deleteBookAssetFile(state.repoPath, book, relPath);
      return okResult('ok', { deleted: res.deleted, group: res.group });
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_rename_asset',
  {
    title: 'Rename a chapter asset file',
    inputSchema: { book: z.string(), relPath: z.string(), newName: z.string() },
    _meta: APP_ONLY_META,
  },
  async ({ book, relPath, newName }) => {
    try {
      const state = loadState();
      const res = renameBookAssetFile(state.repoPath, book, relPath, newName);
      return okResult('ok', res);
    } catch (err) {
      return errResult(err);
    }
  }
);

server.registerTool(
  'studio_app_gemini_generate',
  {
    title: 'Generate via Gemini API (server-side)',
    inputSchema: {
      book: z.string(),
      mode: z.enum(['single', 'split-half']).optional(),
      prompt: z.string().optional(),
      promptPart1: z.string().optional(),
      promptPart2Template: z.string().optional(),
      model: z.string().optional(),
      freshSession: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (body) => {
    try {
      const state = loadState();
      const slug = body.book || state.activeBook;
      const model = body.model || state.geminiModel || 'gemini-2.5-pro';
      const freshSession = Boolean(body.freshSession);

      const bookSessions = state.geminiSessions[slug] || { activeId: null, list: [] };
      let session = !freshSession ? bookSessions.list.find((x) => x.id === bookSessions.activeId) : null;
      if (!session) {
        session = {
          id: `sess_${Date.now()}`,
          title: freshSession ? '干净新对话（防 P6）' : '续写会话',
          createdAt: new Date().toISOString(),
          messages: [],
        };
        bookSessions.list.unshift(session);
        bookSessions.list = bookSessions.list.slice(0, 20);
        bookSessions.activeId = session.id;
      }

      if (body.mode === 'split-half') {
        const res = await generateSplitHalf({
          apiKey: state.geminiApiKey,
          model,
          promptPart1: body.promptPart1 || '',
          promptPart2Template: body.promptPart2Template || '',
        });
        session.messages.push(
          { role: 'user', text: body.promptPart1 || '', at: new Date().toISOString() },
          { role: 'model', text: res.part1, at: new Date().toISOString() },
          { role: 'user', text: '（模板 E 下半场续写）', at: new Date().toISOString() },
          { role: 'model', text: res.part2, at: new Date().toISOString() }
        );
        updateState((s) => {
          s.geminiSessions[slug] = bookSessions;
          return s;
        });
        return okResult('ok', { ...res, text: res.combined, sessionId: session.id });
      }
      const history = freshSession ? [] : session.messages.slice(-12);
      const res = await callGeminiApi({
        apiKey: state.geminiApiKey,
        model,
        prompt: body.prompt || '',
        history,
      });
      session.messages.push(
        { role: 'user', text: body.prompt || '', at: new Date().toISOString() },
        { role: 'model', text: res.text, at: new Date().toISOString() }
      );
      updateState((s) => {
        s.geminiSessions[slug] = bookSessions;
        return s;
      });
      return okResult('ok', { ...res, sessionId: session.id, sessionMessageCount: session.messages.length });
    } catch (err) {
      return errResult(err);
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(`[novel-editorial-studio MCP] Fatal error: ${err?.stack || err}\n`);
  process.exit(1);
});
