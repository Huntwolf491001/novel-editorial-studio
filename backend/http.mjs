import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { checkAgyStatus, FALLBACK_AGY_MODELS, getAgyUsage, listAgyModels } from './agy.mjs';
import { buildChapterTree } from './chapters.mjs';
import {
  materializeBookBlueprint,
  readBookMustHaveScenes,
  rescheduleMustHaveScenes,
  runCocreateTurn,
  saveBookMustHaveScenes,
  scaffoldBookStructure,
} from './cocreate.mjs';
import {
  buildCarryoverContext,
  findTranscriptPath,
  listCliAntigravityDialogs,
  listDesktopAntigravityDialogs,
  parseTranscriptFile,
  previewExternalDialog,
} from './conversations.mjs';
import {
  appendQuickBookNote,
  buildPrompt,
  computeNextFinalSeq,
  deleteBook,
  deleteBookAssetFile,
  deleteDraftFile,
  diffParagraphs,
  exportFullBookManuscript,
  finalizeChapter,
  getBootstrap,
  getPromptContext,
  initBook,
  listBookFiles,
  listBooks,
  listPacks,
  listStylePacks,
  loadState,
  logFix,
  normalizeNovelText,
  parseExpressionLog,
  quickAddBookTerm,
  readBookConfig,
  readBookFile,
  renameBookAssetFile,
  renameBookTitle,
  resolveBookDir,
  runPrescan,
  saveBookFile,
  saveStyleTemplate,
  splitAndSaveBookFile,
  splitIntoChunks,
  updateState,
  wrapAsTextCodeblock,
} from './core.mjs';
import { findSelectionHistory } from './diff.mjs';
import { exportEditorContent } from './export.mjs';
import { callDeepseekApi, testDeepseekConnection } from './deepseek.mjs';
import { callGeminiApi, generateSplitHalf } from './gemini.mjs';
import {
  executeManuscriptImport,
  scanLocalImportFiles,
  splitMergedManuscript,
} from './import.mjs';
import {
  createKnowledgeBase,
  deleteKbDoc,
  deleteKnowledgeBase,
  exportBookKnowledgeBundle,
  getBookKnowledgeOverview,
  importLocalFilesToKb,
  listKbDocs,
  readKbDoc,
  saveKbDoc,
  setBookMountedKbs,
  updateKnowledgeBaseMeta,
} from './knowledge.mjs';
import {
  hasMemoryContent,
  mergeMemoryUpdate,
  readBookMemory,
  renderMemoryMarkdown,
  saveBookMemory,
} from './memory.mjs';
import { updateBookPacksAndConfig } from './packs.mjs';
import { PROJECT_ROOT } from './paths.mjs';
import { createRelayOrchestrator } from './relay.mjs';
import { readVolumeConfig, saveVolumeConfig } from './volumes.mjs';
import {
  createEmptyDialog,
  createSnapshot,
  listSnapshots,
  loadBookDialogs,
  readSnapshot,
  updateBookDialogs,
} from './state.mjs';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function readJsonBody(req, limitBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf-8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(new Error(`无效的 JSON 请求体：${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function isGeminiOrigin(origin) {
  return origin === 'https://gemini.google.com';
}

export function createStudioHttpServer({
  staticDir = path.join(PROJECT_ROOT, 'dist', 'desktop'),
  preferredPort = 17890,
  pairingToken = crypto.randomBytes(12).toString('hex'),
  relayOverrides = {},
} = {}) {
  const sseClients = new Set();
  const pendingBridgeQueue = {
    prompt: null,
    promptMeta: null,
    updatedAt: null,
  };
  let watchedDir = null;
  let watcher = null;
  let watchDebounce = null;
  let activePort = preferredPort;
  let cachedAgyStatus = null;
  let cachedAgyModels = FALLBACK_AGY_MODELS;
  let lastModelsFetchAt = 0;
  let fetchingModels = false;
  let cachedAgyUsage = null;
  let lastUsageFetchAt = 0;
  let fetchingUsage = false;
  let serverClosed = false;

  function refreshAgyModelsBg(customPath) {
    const now = Date.now();
    if (serverClosed || fetchingModels || now - lastModelsFetchAt < 5 * 60 * 1000) return;
    fetchingModels = true;
    lastModelsFetchAt = now;
    listAgyModels(customPath)
      .then((models) => {
        if (!serverClosed && Array.isArray(models) && models.length > 0) {
          cachedAgyModels = models;
          broadcast('agy-models-updated', { models: cachedAgyModels });
        }
      })
      .catch(() => {})
      .finally(() => {
        fetchingModels = false;
      });
  }

  function refreshAgyUsageBg(customPath, force = false) {
    const now = Date.now();
    if (serverClosed || fetchingUsage || (!force && cachedAgyUsage && now - lastUsageFetchAt < 60 * 1000)) return;
    fetchingUsage = true;
    lastUsageFetchAt = now;
    getAgyUsage(customPath)
      .then((usage) => {
        if (serverClosed) return;
        if (usage.ok || !cachedAgyUsage) cachedAgyUsage = usage;
        broadcast('agy-usage-updated', usage);
      })
      .catch(() => {})
      .finally(() => {
        fetchingUsage = false;
      });
  }

  function broadcast(event, payload) {
    const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function queueBridgePrompt(prompt, meta = {}) {
    pendingBridgeQueue.prompt = String(prompt || '');
    pendingBridgeQueue.promptMeta = meta;
    pendingBridgeQueue.updatedAt = new Date().toISOString();
    broadcast('bridge-prompt-ready', pendingBridgeQueue);
  }

  const relayBroadcast = (event, payload) => {
    broadcast(event, payload);
    if (event === 'relay-state' && payload?.stage === 'done' && !payload?.running && cachedAgyStatus?.installed) {
      refreshAgyUsageBg(loadState().agyPath, true);
    }
  };

  const relay = createRelayOrchestrator({
    broadcast: relayBroadcast,
    queueBridgePrompt,
    ...relayOverrides,
  });

  function ensureWatcher(repoPath) {
    const booksDir = path.join(repoPath, 'books');
    if (watchedDir === booksDir && watcher) return;
    if (watcher) {
      try {
        watcher.close();
      } catch {
        // ignore
      }
      watcher = null;
    }
    watchedDir = booksDir;
    if (!fs.existsSync(booksDir)) return;
    try {
      watcher = fs.watch(booksDir, { recursive: true }, (eventType, filename) => {
        if (!filename) return;
        const normalized = String(filename).replace(/\\/g, '/');
        if (normalized.includes('.studio.tmp') || normalized.includes('/.git/')) return;
        clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => {
          broadcast('file-changed', { eventType, filename: normalized, at: Date.now() });
        }, 250);
      });
    } catch {
      // recursive fs.watch fallback ignored gracefully
    }
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${activePort}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const origin = req.headers.origin || '';

    const bridgeCors = isGeminiOrigin(origin)
      ? {
          'Access-Control-Allow-Origin': 'https://gemini.google.com',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, X-Bridge-Token',
          'Access-Control-Allow-Private-Network': 'true',
          Vary: 'Origin',
        }
      : {};

    if (pathname.startsWith('/api/bridge/') && pathname !== '/api/bridge/queue-prompt' && method === 'OPTIONS') {
      res.writeHead(204, bridgeCors);
      res.end();
      return;
    }

    if (pathname === '/api/events' && method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, port: activePort })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // Gemini Web Bridge API (requires X-Bridge-Token; /queue-prompt is local UI only)
    if (pathname.startsWith('/api/bridge/') && pathname !== '/api/bridge/queue-prompt') {
      const provided = String(req.headers['x-bridge-token'] || '');
      if (pathname === '/api/bridge/status' && method === 'GET') {
        const authed = provided === pairingToken;
        sendJson(
          res,
          200,
          { ok: true, authenticated: authed, hasPendingPrompt: Boolean(pendingBridgeQueue.prompt), updatedAt: pendingBridgeQueue.updatedAt },
          bridgeCors
        );
        return;
      }
      if (provided !== pairingToken) {
        sendJson(res, 401, { error: 'Bridge token 无效，请在「设置 → Gemini 网页桥接」复制最新配对码。' }, bridgeCors);
        return;
      }
      if (pathname === '/api/bridge/pending-prompt' && method === 'GET') {
        sendJson(res, 200, pendingBridgeQueue, bridgeCors);
        return;
      }
      if (pathname === '/api/bridge/push-response' && method === 'POST') {
        try {
          const body = await readJsonBody(req);
          const rawText = String(body.text || '');
          if (!rawText.trim()) {
            sendJson(res, 400, { error: '回传内容为空' }, bridgeCors);
            return;
          }
          const normalized = normalizeNovelText(rawText, { trailingNewline: false });
          broadcast('gemini-web-response', {
            text: normalized,
            rawText,
            source: 'gemini-web-bridge',
            at: Date.now(),
          });
          if (relay.getStatus().hasPausedWebRelay) {
            relay.resumeWithGeminiDraft({ text: normalized }).catch(() => {});
          }
          sendJson(res, 200, { ok: true, chars: normalized.length }, bridgeCors);
        } catch (err) {
          sendJson(res, 400, { error: err.message }, bridgeCors);
        }
        return;
      }
      sendJson(res, 404, { error: 'Not found' }, bridgeCors);
      return;
    }

    // Main REST API
    if (pathname.startsWith('/api/')) {
      try {
        const state = loadState();
        const repoPath = state.repoPath;
        ensureWatcher(repoPath);

        if (pathname === '/api/bootstrap' && method === 'GET') {
          const data = getBootstrap(true);
          const chapters = data.repoExists && data.activeBook
            ? buildChapterTree(data.files, state.chapterLinks?.[data.activeBook] || {})
            : [];
          const agyStatus = await checkAgyStatus(state.agyPath);
          cachedAgyStatus = agyStatus;
          if (agyStatus.installed) {
            refreshAgyModelsBg(state.agyPath);
            refreshAgyUsageBg(state.agyPath, false);
          }
          let activeDialogs = null;
          if (data.activeBook) {
            activeDialogs = loadBookDialogs(data.activeBook);
          }
          sendJson(res, 200, {
            ...data,
            chapters,
            dialogs: activeDialogs,
            agyStatus: { ...agyStatus, models: cachedAgyModels },
            agyUsage: cachedAgyUsage,
            relayStatus: relay.getStatus(),
            bridge: { port: activePort, token: pairingToken, hasPendingPrompt: Boolean(pendingBridgeQueue.prompt) },
          });
          return;
        }

        if (pathname === '/api/dialogs' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          const q = reqUrl.searchParams.get('q') || '';
          const limit = Math.min(500, Math.max(10, Number(reqUrl.searchParams.get('limit') || 200)));
          const dialogs = loadBookDialogs(slug);
          sendJson(res, 200, {
            book: slug,
            dialogs,
            desktopHistory: listDesktopAntigravityDialogs(limit, q),
            cliHistory: listCliAntigravityDialogs(limit, q),
          });
          return;
        }

        if (pathname === '/api/dialogs/preview' && method === 'GET') {
          const source = reqUrl.searchParams.get('source') === 'agy_cli' ? 'agy_cli' : 'desktop_import';
          const id = reqUrl.searchParams.get('id') || '';
          sendJson(res, 200, previewExternalDialog(source, id, 6));
          return;
        }

        if (pathname === '/api/dialogs/create' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const lane = body.lane === 'gemini' ? 'gemini' : 'antigravity';
          const dlg = createEmptyDialog(lane, String(body.title || '').trim() || (lane === 'gemini' ? '新 Gemini 对话' : '新反重力对话'), {
            source: body.webUrl ? 'web_bookmark' : 'studio',
            webUrl: String(body.webUrl || '').trim(),
          });
          const dialogs = updateBookDialogs(slug, (bd) => {
            bd[lane].unshift(dlg);
            if (lane === 'gemini') bd.activeGeminiId = dlg.id;
            else bd.activeAntigravityId = dlg.id;
            return bd;
          });
          broadcast('dialogs-updated', { book: slug, dialogs });
          sendJson(res, 200, { ok: true, dialog: dlg, dialogs });
          return;
        }

        if (pathname === '/api/dialogs/select' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const lane = body.lane === 'gemini' ? 'gemini' : 'antigravity';
          let selectedDlg = null;

          if (body.cliConversationId) {
            const tp = findTranscriptPath('agy_cli', body.cliConversationId);
            const parsed = parseTranscriptFile(tp, { maxMessages: 80 });
            const dialogs = updateBookDialogs(slug, (bd) => {
              let existing = bd.antigravity.find((x) => x.agySessionId === body.cliConversationId);
              if (!existing) {
                existing = createEmptyDialog('antigravity', `[CLI] ${parsed.title}`, {
                  source: 'agy_cli',
                  agySessionId: body.cliConversationId,
                  messages: parsed.messages,
                });
                bd.antigravity.unshift(existing);
              } else {
                existing.messages = parsed.messages;
                existing.updatedAt = new Date().toISOString();
              }
              bd.activeAntigravityId = existing.id;
              selectedDlg = existing;
              return bd;
            });
            broadcast('dialogs-updated', { book: slug, dialogs });
            sendJson(res, 200, { ok: true, dialog: selectedDlg, dialogs });
            return;
          }

          const dialogs = updateBookDialogs(slug, (bd) => {
            const found = bd[lane].find((x) => x.id === body.dialogId);
            if (!found) throw new Error(`找不到对话框：${body.dialogId}`);
            if (lane === 'gemini') bd.activeGeminiId = found.id;
            else bd.activeAntigravityId = found.id;
            selectedDlg = found;
            return bd;
          });
          broadcast('dialogs-updated', { book: slug, dialogs });
          sendJson(res, 200, { ok: true, dialog: selectedDlg, dialogs });
          return;
        }

        if (pathname === '/api/dialogs/rename' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const lane = body.lane === 'gemini' ? 'gemini' : 'antigravity';
          const title = String(body.title || '').trim();
          if (!title) throw new Error('对话框名称不能为空');
          const dialogs = updateBookDialogs(slug, (bd) => {
            const found = bd[lane].find((x) => x.id === body.dialogId);
            if (found) {
              found.title = title;
              found.updatedAt = new Date().toISOString();
            }
            return bd;
          });
          broadcast('dialogs-updated', { book: slug, dialogs });
          sendJson(res, 200, { ok: true, dialogs });
          return;
        }

        if (pathname === '/api/dialogs/delete' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const lane = body.lane === 'gemini' ? 'gemini' : 'antigravity';
          const dialogs = updateBookDialogs(slug, (bd) => {
            bd[lane] = bd[lane].filter((x) => x.id !== body.dialogId);
            return bd;
          });
          broadcast('dialogs-updated', { book: slug, dialogs });
          sendJson(res, 200, { ok: true, dialogs });
          return;
        }

        if (pathname === '/api/dialogs/bind-web-url' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const rawUrl = String(body.webUrl || '').trim();
          if (!/^https:\/\/gemini\.google\.com\//i.test(rawUrl)) {
            throw new Error('仅支持绑定 https://gemini.google.com/ 开头的 Gemini 对话链接');
          }
          const cleanUrl = rawUrl.split('#')[0].split('?')[0];
          const rawTitle = String(body.title || '').replace(/\s*[-–|]\s*Google Gemini.*$/i, '').trim();
          const title = rawTitle ? (rawTitle.startsWith('[网页]') ? rawTitle : `[网页] ${rawTitle}`) : '[网页] Gemini 对话';
          let boundDlg = null;
          const dialogs = updateBookDialogs(slug, (bd) => {
            let existing = bd.gemini.find((d) => d.webUrl && d.webUrl.split('#')[0].split('?')[0] === cleanUrl);
            if (existing) {
              if (rawTitle) existing.title = title;
              existing.webUrl = cleanUrl;
              existing.updatedAt = new Date().toISOString();
            } else {
              existing = createEmptyDialog('gemini', title, {
                source: 'web_bookmark',
                webUrl: cleanUrl,
              });
              bd.gemini.unshift(existing);
            }
            bd.activeGeminiId = existing.id;
            boundDlg = existing;
            return bd;
          });
          broadcast('dialogs-updated', { book: slug, dialogs });
          broadcast('gemini-web-navigate', { url: cleanUrl, title: boundDlg.title, dialogId: boundDlg.id });
          sendJson(res, 200, { ok: true, dialog: boundDlg, dialogs });
          return;
        }

        if (pathname === '/api/dialogs/sync-web-history' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const rawUrl = String(body.webUrl || '').trim();
          const cleanUrl = rawUrl ? rawUrl.split('#')[0].split('?')[0] : '';
          const rawTitle = String(body.title || '').replace(/\s*[-–|]\s*Google Gemini.*$/i, '').trim();
          const title = rawTitle ? (rawTitle.startsWith('[网页]') ? rawTitle : `[网页] ${rawTitle}`) : '[网页] 同步的 Gemini 对话';
          const incoming = Array.isArray(body.messages) ? body.messages : [];
          const normalizedMsgs = incoming
            .filter((m) => m && typeof m.text === 'string' && m.text.trim())
            .slice(-120)
            .map((m, idx) => ({
              id: `web_sync_${Date.now()}_${idx}`,
              role: m.role === 'user' ? 'user' : 'assistant',
              text: m.text.trim(),
              at: new Date().toISOString(),
              meta: { imported: true, from: 'gemini-web' },
            }));
          if (normalizedMsgs.length === 0) {
            throw new Error('未提取到可同步的聊天记录，请确认当前打开的是包含对话内容的 Gemini 页面');
          }
          const carryover = buildCarryoverContext(normalizedMsgs, { title });
          let targetDlg = null;
          const dialogs = updateBookDialogs(slug, (bd) => {
            let existing = body.dialogId
              ? bd.gemini.find((d) => d.id === body.dialogId)
              : cleanUrl
              ? bd.gemini.find((d) => d.webUrl && d.webUrl.split('#')[0].split('?')[0] === cleanUrl)
              : null;
            if (existing) {
              existing.messages = normalizedMsgs;
              if (cleanUrl) existing.webUrl = cleanUrl;
              if (rawTitle) existing.title = title;
              existing.carryoverContext = carryover;
              existing.carryoverInjected = false;
              existing.updatedAt = new Date().toISOString();
            } else {
              existing = createEmptyDialog('gemini', title, {
                source: 'web_bookmark',
                webUrl: cleanUrl,
                carryoverContext: carryover,
                carryoverInjected: false,
                messages: normalizedMsgs,
              });
              bd.gemini.unshift(existing);
            }
            bd.activeGeminiId = existing.id;
            targetDlg = existing;
            return bd;
          });
          broadcast('dialogs-updated', { book: slug, dialogs });
          if (cleanUrl) broadcast('gemini-web-navigate', { url: cleanUrl, title: targetDlg.title, dialogId: targetDlg.id });
          sendJson(res, 200, { ok: true, syncedCount: normalizedMsgs.length, dialog: targetDlg, dialogs });
          return;
        }

        if (pathname === '/api/dialogs/import-desktop' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const tp = findTranscriptPath('desktop_import', body.conversationId);
          const parsed = parseTranscriptFile(tp, { maxMessages: 80 });
          const title = String(body.title || '').trim() || `[桌面] ${parsed.title}`;
          const carryover = buildCarryoverContext(parsed.messages, { title });
          const dlg = createEmptyDialog('antigravity', title, {
            source: 'desktop_import',
            agySessionId: '',
            carryoverContext: carryover,
            carryoverInjected: false,
            messages: parsed.messages,
          });
          const dialogs = updateBookDialogs(slug, (bd) => {
            bd.antigravity.unshift(dlg);
            bd.activeAntigravityId = dlg.id;
            return bd;
          });
          broadcast('dialogs-updated', { book: slug, dialogs });
          sendJson(res, 200, {
            ok: true,
            dialog: dlg,
            importedTurns: parsed.messages.length,
            dialogs,
          });
          return;
        }

        if (pathname === '/api/dialogs/import-text' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const lane = body.lane === 'gemini' ? 'gemini' : 'antigravity';
          const rawText = String(body.rawText || '').trim();
          if (!rawText) throw new Error('导入内容为空');
          const title = String(body.title || '').trim() || `[导入] ${rawText.replace(/\s+/g, ' ').slice(0, 20)}`;
          const msg = {
            id: `imp_txt_${Date.now()}`,
            role: 'assistant',
            text: rawText,
            at: new Date().toISOString(),
            meta: { imported: true },
          };
          const carryover = buildCarryoverContext([{ role: 'assistant', text: rawText }], { title });
          const dlg = createEmptyDialog(lane, title, {
            source: 'imported',
            carryoverContext: carryover,
            carryoverInjected: false,
            messages: [msg],
          });
          const dialogs = updateBookDialogs(slug, (bd) => {
            bd[lane].unshift(dlg);
            if (lane === 'gemini') bd.activeGeminiId = dlg.id;
            else bd.activeAntigravityId = dlg.id;
            return bd;
          });
          broadcast('dialogs-updated', { book: slug, dialogs });
          sendJson(res, 200, { ok: true, dialog: dlg, dialogs });
          return;
        }

        if (pathname === '/api/chapters/next-seq' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          sendJson(res, 200, computeNextFinalSeq(repoPath, slug));
          return;
        }

        if (pathname === '/api/chapters/link' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const chapterKey = String(body.chapterKey || '').trim();
          const finalFilename = String(body.finalFilename || '').trim();
          if (!chapterKey) throw new Error('缺少 chapterKey');
          const updated = updateState((s) => {
            if (!s.chapterLinks[slug]) s.chapterLinks[slug] = {};
            if (!finalFilename) delete s.chapterLinks[slug][chapterKey];
            else s.chapterLinks[slug][chapterKey] = finalFilename;
            return s;
          });
          const files = listBookFiles(repoPath, slug);
          const chapters = buildChapterTree(files, updated.chapterLinks?.[slug] || {});
          sendJson(res, 200, { ok: true, chapters, files });
          return;
        }

        if (pathname === '/api/snapshots' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          const relPath = reqUrl.searchParams.get('relPath') || '';
          sendJson(res, 200, { snapshots: listSnapshots(slug, relPath) });
          return;
        }

        if (pathname === '/api/snapshots' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const snap = createSnapshot(slug, body.relPath || '', body.content ?? '', body.note || '', {
            source: body.source || 'manual',
          });
          sendJson(res, 200, { ok: true, snapshot: snap });
          return;
        }

        if (pathname === '/api/snapshots/read' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          const id = reqUrl.searchParams.get('id') || '';
          sendJson(res, 200, readSnapshot(slug, id));
          return;
        }

        if (pathname === '/api/book/audit' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const group = body.group === 'drafts' ? 'drafts' : 'finals';
          const files = listBookFiles(repoPath, slug);
          const targetList = group === 'drafts' ? files.drafts : files.finals;
          const rows = [];
          for (const f of targetList) {
            const res = await runPrescan({ repoPath, slug, relPath: f.relPath, historyRelPaths: [] });
            const pp = res.report.pain_points;
            const redAlerts =
              Number(Boolean(pp.P3_precision.alert)) +
              Number(Boolean(pp.P5_jargon.alert)) +
              Number(Boolean(pp.P6_defensive_negation.alert));
            const yellowAlerts =
              Number(Boolean(pp.P1_contrast.alert)) +
              Number(Boolean(pp.P2_compression.alert)) +
              Number(Boolean(pp.P4_inflation.alert)) +
              Number(Boolean(pp.M7_cliches.burst_alert)) +
              Number((pp.M7_cliches.word_families_alert_count || 0) > 0) +
              Number(Boolean(pp.V2_structure?.alert));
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
          sendJson(res, 200, { book: slug, group, rows });
          return;
        }

        if (pathname === '/api/story-bible/suggest' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const out = await relay.generateStoryBiblePatch({
            book: slug,
            chapterKey: body.chapterKey || 'ch',
            content: String(body.content || ''),
          });
          if (cachedAgyStatus?.installed) refreshAgyUsageBg(state.agyPath, true);
          sendJson(res, 200, out);
          return;
        }

        if (pathname === '/api/memory' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          const memory = readBookMemory(repoPath, slug);
          sendJson(res, 200, {
            memory,
            hasContent: hasMemoryContent(memory),
            markdown: renderMemoryMarkdown(memory, { maxRecentChapters: 30, includePaidOff: true }),
          });
          return;
        }

        if (pathname === '/api/memory' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          let memory;
          if (body.patch && typeof body.patch === 'object') {
            memory = mergeMemoryUpdate(repoPath, slug, body.chapterKey || '', body.patch).memory;
          } else {
            memory = saveBookMemory(repoPath, slug, body.memory || {});
          }
          sendJson(res, 200, {
            ok: true,
            memory,
            markdown: renderMemoryMarkdown(memory, { maxRecentChapters: 30, includePaidOff: true }),
          });
          return;
        }

        if (pathname === '/api/expression-log/distill' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const out = await relay.distillExpressionLog({ book: slug });
          if (cachedAgyStatus?.installed) refreshAgyUsageBg(state.agyPath, true);
          sendJson(res, 200, out);
          return;
        }

        if (pathname === '/api/chapters' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          const files = listBookFiles(repoPath, slug);
          const chapters = buildChapterTree(files, state.chapterLinks?.[slug] || {});
          sendJson(res, 200, { slug, chapters, docs: files.docs, files, volumeConfig: readVolumeConfig(repoPath, slug) });
          return;
        }

        if (pathname === '/api/volumes' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          sendJson(res, 200, readVolumeConfig(repoPath, slug));
          return;
        }

        if (pathname === '/api/volumes' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const saved = saveVolumeConfig(repoPath, slug, { volumes: body.volumes || [] });
          sendJson(res, 200, { ok: true, volumeConfig: saved });
          return;
        }

        // === Manuscript Import Routes ===
        if (pathname === '/api/import/scan-paths' && method === 'POST') {
          const body = await readJsonBody(req);
          const scanned = scanLocalImportFiles(body.paths || []);
          if (body.splitMerged && scanned.length === 1) {
            const split = splitMergedManuscript(scanned[0].content, scanned[0].title);
            sendJson(res, 200, { items: split, sourceCount: 1, splitApplied: split.length > 1 });
            return;
          }
          sendJson(res, 200, { items: scanned, sourceCount: scanned.length, splitApplied: false });
          return;
        }

        if (pathname === '/api/import/split-text' && method === 'POST') {
          const body = await readJsonBody(req);
          const items = splitMergedManuscript(body.text || '', body.fallbackTitle || '导入章节');
          sendJson(res, 200, { items });
          return;
        }

        if (pathname === '/api/import/execute' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resImp = executeManuscriptImport({
            repoPath,
            bookSlug: slug,
            items: body.items || [],
            targetGroup: body.targetGroup === 'drafts' ? 'drafts' : 'finals',
            normalize: body.normalize !== false,
            stripLeadingTitle: Boolean(body.stripLeadingTitle),
            overwrite: Boolean(body.overwrite),
            volumeId: body.volumeId || null,
            newVolumeTitle: body.newVolumeTitle || '',
          });
          const files = listBookFiles(repoPath, slug);
          const chapters = buildChapterTree(files, state.chapterLinks?.[slug] || {});
          sendJson(res, 200, { ...resImp, chapters, files });
          return;
        }

        if (pathname === '/api/agy/status' && method === 'GET') {
          const status = await checkAgyStatus(state.agyPath);
          cachedAgyStatus = status;
          const models = status.installed ? await listAgyModels(state.agyPath) : [];
          if (models.length > 0) {
            cachedAgyModels = models;
            lastModelsFetchAt = Date.now();
            broadcast('agy-models-updated', { models: cachedAgyModels });
          }
          sendJson(res, 200, { ...status, models });
          return;
        }

        if (pathname === '/api/agy/usage' && method === 'GET') {
          const force = reqUrl.searchParams.get('refresh') === '1';
          if (force || !cachedAgyUsage || Date.now() - lastUsageFetchAt >= 60 * 1000) {
            const usage = await getAgyUsage(state.agyPath);
            lastUsageFetchAt = Date.now();
            if (usage.ok || !cachedAgyUsage) cachedAgyUsage = usage;
            broadcast('agy-usage-updated', usage);
            sendJson(res, 200, usage);
            return;
          }
          sendJson(res, 200, cachedAgyUsage);
          return;
        }

        // === Knowledge Base Routes ===
        if (pathname === '/api/kb' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          sendJson(res, 200, getBookKnowledgeOverview(repoPath, slug));
          return;
        }

        if (pathname === '/api/kb/create' && method === 'POST') {
          const body = await readJsonBody(req);
          const created = createKnowledgeBase(repoPath, {
            slug: body.slug,
            name: body.name,
            description: body.description || '',
            tags: body.tags || [],
          });
          if (body.mountToBook) {
            const current = getBookKnowledgeOverview(repoPath, body.mountToBook).mountedSlugs;
            setBookMountedKbs(repoPath, body.mountToBook, [...current, created.slug]);
          }
          const bookSlug = body.mountToBook || body.book || state.activeBook;
          sendJson(res, 200, { ok: true, kb: created, overview: getBookKnowledgeOverview(repoPath, bookSlug) });
          return;
        }

        if (pathname === '/api/kb/update' && method === 'POST') {
          const body = await readJsonBody(req);
          const updated = updateKnowledgeBaseMeta(repoPath, body.slug, {
            name: body.name,
            description: body.description,
            tags: body.tags,
          });
          const bookSlug = body.book || state.activeBook;
          sendJson(res, 200, { ok: true, kb: updated, overview: getBookKnowledgeOverview(repoPath, bookSlug) });
          return;
        }

        if (pathname === '/api/kb/delete' && method === 'POST') {
          const body = await readJsonBody(req);
          const resDel = deleteKnowledgeBase(repoPath, body.slug);
          const bookSlug = body.book || state.activeBook;
          sendJson(res, 200, { ok: true, ...resDel, overview: getBookKnowledgeOverview(repoPath, bookSlug) });
          return;
        }

        if (pathname === '/api/kb/mount' && method === 'POST') {
          const body = await readJsonBody(req);
          const bookSlug = body.book || state.activeBook;
          const mountedSlugs = setBookMountedKbs(repoPath, bookSlug, body.kbSlugs || []);
          sendJson(res, 200, { ok: true, mountedSlugs, overview: getBookKnowledgeOverview(repoPath, bookSlug) });
          return;
        }

        if (pathname === '/api/kb/docs' && method === 'GET') {
          const scope = reqUrl.searchParams.get('scope') === 'book' ? 'book' : 'global';
          const slug = reqUrl.searchParams.get('slug') || '';
          sendJson(res, 200, { docs: listKbDocs(repoPath, scope, slug) });
          return;
        }

        if (pathname === '/api/kb/doc' && method === 'GET') {
          const scope = reqUrl.searchParams.get('scope') === 'book' ? 'book' : 'global';
          const slug = reqUrl.searchParams.get('slug') || '';
          const name = reqUrl.searchParams.get('name') || '';
          sendJson(res, 200, readKbDoc(repoPath, scope, slug, name));
          return;
        }

        if (pathname === '/api/kb/doc' && method === 'POST') {
          const body = await readJsonBody(req);
          const scope = body.scope === 'book' ? 'book' : 'global';
          const doc = saveKbDoc(repoPath, scope, body.slug, body.name, body.content);
          const bookSlug = body.book || (scope === 'book' ? body.slug : state.activeBook);
          sendJson(res, 200, { ok: true, doc, overview: getBookKnowledgeOverview(repoPath, bookSlug) });
          return;
        }

        if (pathname === '/api/kb/doc' && method === 'DELETE') {
          const scope = reqUrl.searchParams.get('scope') === 'book' ? 'book' : 'global';
          const slug = reqUrl.searchParams.get('slug') || '';
          const name = reqUrl.searchParams.get('name') || '';
          const bookSlug = reqUrl.searchParams.get('book') || (scope === 'book' ? slug : state.activeBook);
          const deleted = deleteKbDoc(repoPath, scope, slug, name);
          sendJson(res, 200, { ok: true, ...deleted, overview: getBookKnowledgeOverview(repoPath, bookSlug) });
          return;
        }

        if (pathname === '/api/kb/import-paths' && method === 'POST') {
          const body = await readJsonBody(req);
          const scope = body.scope === 'book' ? 'book' : 'global';
          const resImp = importLocalFilesToKb(repoPath, scope, body.slug, body.filePaths || []);
          const bookSlug = body.book || (scope === 'book' ? body.slug : state.activeBook);
          sendJson(res, 200, { ok: true, ...resImp, overview: getBookKnowledgeOverview(repoPath, bookSlug) });
          return;
        }

        if (pathname === '/api/kb/export-notebook' && method === 'POST') {
          const body = await readJsonBody(req);
          const bookSlug = body.book || state.activeBook;
          const exported = exportBookKnowledgeBundle({
            repoPath,
            bookSlug,
            includeLivingDocs: body.includeLivingDocs !== false,
          });
          sendJson(res, 200, exported);
          return;
        }

        if (pathname === '/api/relay/status' && method === 'GET') {
          sendJson(res, 200, relay.getStatus());
          return;
        }

        if (pathname === '/api/relay/start' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          // Fire-and-forget? Better: run asynchronously and return 202 so SSE streams smoothly without HTTP timeout!
          const job = relay.startDraftRelay({
            book: slug,
            chapterKey: body.chapterKey || 'ch_new',
            autoNewChapter: Boolean(body.autoNewChapter),
            userRequest: String(body.userRequest || '').trim(),
            cleanChat: Boolean(body.cleanChat),
            targetWords: body.targetWords || '4,000–5,000',
            templateMode: body.templateMode || 'auto',
            quotaMode: body.quotaMode || '',
            selectedCharacterIds: Array.isArray(body.selectedCharacterIds) ? body.selectedCharacterIds : [],
            pov: String(body.pov || ''),
            hardState: String(body.hardState || ''),
            infoBoundary: String(body.infoBoundary || ''),
            editorContext: body.editorContext || null,
          });
          if (body.await === true) {
            sendJson(res, 200, await job);
          } else {
            job.catch((err) => {
              broadcast('relay-error', { error: err?.message || String(err) });
            });
            sendJson(res, 202, { ok: true, started: true, status: relay.getStatus() });
          }
          return;
        }

        if (pathname === '/api/relay/resume-editor-web' && method === 'POST') {
          const body = await readJsonBody(req);
          const job = relay.resumeFromEditorWeb({
            book: body.book || state.activeBook,
            chapterKey: body.chapterKey,
            text: String(body.text || ''),
          });
          if (body.await === true) {
            sendJson(res, 200, await job);
          } else {
            job.catch((err) => {
              broadcast('relay-error', { error: err?.message || String(err) });
            });
            sendJson(res, 202, { ok: true, resumed: true });
          }
          return;
        }

        if (pathname === '/api/deepseek/test' && method === 'POST') {
          const body = await readJsonBody(req);
          const apiKey = String(body.apiKey || '').trim() || state.deepseekApiKey || '';
          const baseUrl = String(body.baseUrl || '').trim() || state.deepseekBaseUrl || 'https://api.deepseek.com';
          const model = String(body.model || '').trim() || state.deepseekModel || 'deepseek-chat';
          const reasoningEffort = typeof body.reasoningEffort === 'string' ? body.reasoningEffort : state.deepseekReasoningEffort || '';
          const result = await testDeepseekConnection({ apiKey, baseUrl, model, reasoningEffort });
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/handoff/preview' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = await relay.previewHandoff({
            book: body.book || state.activeBook,
            chapterKey: body.chapterKey || '',
            fromEngine: body.fromEngine || '',
            toEngine: body.targetEngine || body.toEngine || 'gemini_web',
            webTranscript: Array.isArray(body.webTranscript) ? body.webTranscript : null,
            editorContext: body.editorContext || null,
          });
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/handoff/execute' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = await relay.executeHandoff({
            book: body.book || state.activeBook,
            chapterKey: body.chapterKey || '',
            fromEngine: body.fromEngine || '',
            targetEngine: body.targetEngine || 'gemini_web',
            webTranscript: Array.isArray(body.webTranscript) ? body.webTranscript : null,
            editorContext: body.editorContext || null,
            customBrief: typeof body.customBrief === 'string' ? body.customBrief : '',
            openFreshWebChat: body.openFreshWebChat !== false,
            resumeInterrupted: body.resumeInterrupted !== false,
          });
          const latestState = loadState();
          const boot = getBootstrap(true);
          const chapters = boot.repoExists && boot.activeBook
            ? buildChapterTree(boot.files, latestState.chapterLinks?.[boot.activeBook] || {})
            : [];
          const activeDialogs = boot.activeBook ? loadBookDialogs(boot.activeBook) : null;
          sendJson(res, 200, {
            ...result,
            bootstrap: {
              ...boot,
              chapters,
              dialogs: activeDialogs,
              agyStatus: cachedAgyStatus ? { ...cachedAgyStatus, models: cachedAgyModels } : undefined,
              agyUsage: cachedAgyUsage,
              relayStatus: relay.getStatus(),
              bridge: { port: activePort, token: pairingToken, hasPendingPrompt: Boolean(pendingBridgeQueue.prompt) },
            },
          });
          return;
        }

        if (pathname === '/api/relay/confirm-prompt' && method === 'POST') {
          const body = await readJsonBody(req);
          const job = relay.confirmAndSendPrompt({
            book: body.book || state.activeBook,
            chapterKey: body.chapterKey,
            writerPrompt: body.writerPrompt,
            cleanChat: typeof body.cleanChat === 'boolean' ? body.cleanChat : undefined,
          });
          if (body.await === true) {
            sendJson(res, 200, await job);
          } else {
            job.catch((err) => {
              broadcast('relay-error', { error: err?.message || String(err) });
            });
            sendJson(res, 202, { ok: true, started: true });
          }
          return;
        }

        if (pathname === '/api/relay/resume-gemini' && method === 'POST') {
          const body = await readJsonBody(req);
          const job = relay.resumeWithGeminiDraft({
            book: body.book || state.activeBook,
            chapterKey: body.chapterKey,
            text: String(body.text || ''),
          });
          if (body.await === true) {
            sendJson(res, 200, await job);
          } else {
            job.catch((err) => {
              broadcast('relay-error', { error: err?.message || String(err) });
            });
            sendJson(res, 202, { ok: true, resumed: true });
          }
          return;
        }

        if (pathname === '/api/relay/review' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const job = relay.submitUserReview({
            book: slug,
            chapterKey: body.chapterKey,
            content: String(body.content || ''),
            prevRelPath: body.prevRelPath || null,
            targetFinalFilename: body.targetFinalFilename,
            alsoExportDesktop: typeof body.alsoExportDesktop === 'boolean' ? body.alsoExportDesktop : null,
            guardrailsChecked: body.guardrailsChecked || null,
            baselineContent: typeof body.baselineContent === 'string' ? body.baselineContent : null,
            deferFinalize: Boolean(body.deferFinalize),
          });
          if (body.await === true) {
            sendJson(res, 200, await job);
          } else {
            job.catch((err) => {
              broadcast('relay-error', { error: err?.message || String(err) });
            });
            sendJson(res, 202, { ok: true, started: true });
          }
          return;
        }

        if (pathname === '/api/relay/abort' && method === 'POST') {
          sendJson(res, 200, relay.abortRun());
          return;
        }

        if (pathname === '/api/relay/analyze-edit-impact' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const result = await relay.analyzeEditImpact({
            book: slug,
            editorContext: body.editorContext || null,
          });
          if (cachedAgyStatus?.installed) refreshAgyUsageBg(state.agyPath, true);
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/chat/send' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const target = body.target === 'gemini' ? 'gemini' : 'antigravity';
          const msg = await relay.sendDirectChat({
            book: slug,
            target,
            message: String(body.message || ''),
            resetSession: Boolean(body.resetSession),
            editorContext: body.editorContext || null,
          });
          if (target === 'antigravity' && cachedAgyStatus?.installed) {
            refreshAgyUsageBg(state.agyPath, true);
          }
          sendJson(res, 200, { ok: true, message: msg });
          return;
        }

        if (pathname === '/api/chat/clear' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const lane = body.lane === 'gemini' ? 'gemini' : 'antigravity';
          const dialogs = updateBookDialogs(slug, (bd) => {
            const key = lane === 'gemini' ? 'activeGeminiId' : 'activeAntigravityId';
            const dlg = bd[lane].find((x) => x.id === bd[key]) || bd[lane][0];
            dlg.messages = [];
            dlg.agySessionId = '';
            dlg.sessionId = '';
            dlg.carryoverContext = '';
            dlg.carryoverInjected = false;
            dlg.updatedAt = new Date().toISOString();
            return bd;
          });
          broadcast('dialogs-updated', { book: slug, dialogs });
          sendJson(res, 200, { ok: true, dialogs });
          return;
        }

        if (pathname === '/api/books/rename' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resRen = renameBookTitle(repoPath, slug, body.title);
          sendJson(res, 200, { ...resRen, books: listBooks(repoPath) });
          return;
        }

        if (pathname === '/api/books/delete' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resDel = deleteBook(repoPath, slug);
          const latestState = loadState();
          const boot = getBootstrap(true);
          const chapters = boot.repoExists && boot.activeBook
            ? buildChapterTree(boot.files, latestState.chapterLinks?.[boot.activeBook] || {})
            : [];
          const activeDialogs = boot.activeBook ? loadBookDialogs(boot.activeBook) : null;
          sendJson(res, 200, {
            ...resDel,
            bootstrap: {
              ...boot,
              chapters,
              dialogs: activeDialogs,
              agyStatus: cachedAgyStatus ? { ...cachedAgyStatus, models: cachedAgyModels } : undefined,
              agyUsage: cachedAgyUsage,
              relayStatus: relay.getStatus(),
              bridge: { port: activePort, token: pairingToken, hasPendingPrompt: Boolean(pendingBridgeQueue.prompt) },
            },
          });
          return;
        }

        if (pathname === '/api/books/export-full' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resExp = exportFullBookManuscript(repoPath, slug);
          sendJson(res, 200, resExp);
          return;
        }

        if (pathname === '/api/export/content' && method === 'POST') {
          const body = await readJsonBody(req);
          const resExp = exportEditorContent({
            content: body.content,
            format: body.format,
            filenameBase: body.filenameBase || 'chapter',
            title: body.title || '',
            isMarkdown: Boolean(body.isMarkdown),
          });
          sendJson(res, 200, {
            ok: true,
            filename: resExp.filename,
            mimeType: resExp.mimeType,
            base64: resExp.buffer.toString('base64'),
            sizeBytes: resExp.sizeBytes,
          });
          return;
        }

        if (pathname === '/api/books/folder' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          sendJson(res, 200, { ok: true, bookDir: resolveBookDir(repoPath, slug) });
          return;
        }

        if (pathname === '/api/books' && method === 'GET') {
          sendJson(res, 200, { books: listBooks(repoPath), packs: listPacks(repoPath), stylePacks: listStylePacks(repoPath) });
          return;
        }

        if (pathname === '/api/books/init' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = await initBook({ repoPath, ...body });
          updateState((s) => ({ ...s, activeBook: result.slug }));
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/book/must-have-scenes' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          sendJson(res, 200, { ok: true, items: readBookMustHaveScenes(repoPath, slug) });
          return;
        }

        if (pathname === '/api/book/must-have-scenes' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const items = saveBookMustHaveScenes(repoPath, slug, body.items || []);
          sendJson(res, 200, { ok: true, items });
          return;
        }

        if (pathname === '/api/book/must-have-scenes/schedule' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const result = await rescheduleMustHaveScenes({
            repoPath,
            slug,
            agyModel: state.agyModel,
            orchestrator: {
              planner: state.orchestratorPlanner || '',
              executor: state.orchestratorExecutor || '',
            },
            agyPath: state.agyPath,
            items: Array.isArray(body.items) ? body.items : null,
            instruction: String(body.instruction || ''),
          });
          if (cachedAgyStatus?.installed) refreshAgyUsageBg(state.agyPath, true);
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/book/scaffold-structure' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const result = await scaffoldBookStructure({
            repoPath,
            slug,
            agyModel: state.agyModel,
            orchestrator: {
              planner: state.orchestratorPlanner || '',
              executor: state.orchestratorExecutor || '',
            },
            agyPath: state.agyPath,
            mode: body.mode || 'new_volume',
            targetVolumeId: String(body.targetVolumeId || ''),
            newVolumeTitle: String(body.newVolumeTitle || ''),
            startChapter: Number(body.startChapter) || 1,
            chapterCount: Number(body.chapterCount) || 8,
            direction: String(body.direction || ''),
            overwriteExistingOutlines: Boolean(body.overwriteExistingOutlines),
          });
          const files = listBookFiles(repoPath, slug);
          const chapters = buildChapterTree(files, state.chapterLinks?.[slug] || {});
          if (cachedAgyStatus?.installed) refreshAgyUsageBg(state.agyPath, true);
          sendJson(res, 200, { ...result, chapters, files });
          return;
        }

        if (pathname === '/api/cocreate/chat' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = await runCocreateTurn({
            repoPath,
            agyModel: state.agyModel,
            orchestrator: {
              planner: state.orchestratorPlanner || '',
              executor: state.orchestratorExecutor || '',
            },
            agyPath: state.agyPath,
            title: String(body.title || ''),
            packs: Array.isArray(body.packs) ? body.packs : [],
            stylePack: String(body.stylePack || ''),
            knowledgeBases: Array.isArray(body.knowledgeBases) ? body.knowledgeBases : [],
            premise: String(body.premise || ''),
            mustHaveScenes: Array.isArray(body.mustHaveScenes) ? body.mustHaveScenes : [],
            history: Array.isArray(body.history) ? body.history : [],
            userMessage: String(body.userMessage || ''),
          });
          if (cachedAgyStatus?.installed) refreshAgyUsageBg(state.agyPath, true);
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/cocreate/finalize' && method === 'POST') {
          const body = await readJsonBody(req);
          const result = await materializeBookBlueprint({
            repoPath,
            agyModel: state.agyModel,
            orchestrator: {
              planner: state.orchestratorPlanner || '',
              executor: state.orchestratorExecutor || '',
            },
            agyPath: state.agyPath,
            slug: String(body.slug || '').trim(),
            title: String(body.title || '').trim(),
            packs: Array.isArray(body.packs) ? body.packs : [],
            stylePack: String(body.stylePack || ''),
            knowledgeBases: Array.isArray(body.knowledgeBases) ? body.knowledgeBases : [],
            writerModel: String(body.writerModel || 'Gemini Neon high (Gemini App)'),
            platform: String(body.platform || '番茄小说'),
            premise: String(body.premise || ''),
            mustHaveScenes: Array.isArray(body.mustHaveScenes) ? body.mustHaveScenes : [],
            autoScaffoldChapters: body.autoScaffoldChapters !== false,
            conversation: Array.isArray(body.conversation) ? body.conversation : [],
            directBlueprint: body.directBlueprint || null,
          });
          updateState((s) => ({ ...s, activeBook: result.slug }));
          if (cachedAgyStatus?.installed) refreshAgyUsageBg(state.agyPath, true);
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/books/files' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          const files = listBookFiles(repoPath, slug);
          const chapters = buildChapterTree(files, state.chapterLinks?.[slug] || {});
          const bookConfig = readBookConfig(repoPath, slug);
          const expressionLog = parseExpressionLog(repoPath, slug);
          const promptContext = getPromptContext(repoPath, slug, bookConfig);
          const knowledge = getBookKnowledgeOverview(repoPath, slug);
          const volumeConfig = readVolumeConfig(repoPath, slug);
          updateState((s) => ({ ...s, activeBook: slug }));
          sendJson(res, 200, { slug, files, chapters, bookConfig, expressionLog, promptContext, knowledge, volumeConfig });
          return;
        }

        if (pathname === '/api/file' && method === 'GET') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          const relPath = reqUrl.searchParams.get('path') || '';
          sendJson(res, 200, readBookFile(repoPath, slug, relPath));
          return;
        }

        if (pathname === '/api/file' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const relNorm = String(body.relPath || '').replace(/\\/g, '/');
          if (relNorm && /^(drafts|finals)\//.test(relNorm) && !relNorm.startsWith('.')) {
            try {
              const prev = readBookFile(repoPath, slug, relNorm);
              if (prev?.content && prev.content.trim() !== String(body.content ?? '').trim()) {
                createSnapshot(slug, relNorm, prev.content, body.snapshotNote || '保存前自动留痕', {
                  source: body.snapshotSource || 'user_save',
                });
              }
            } catch {
              // ignore missing previous file or snapshot failure
            }
          }
          const saved = saveBookFile(repoPath, slug, body.relPath, body.content, {
            normalize: Boolean(body.normalize),
            stripLeadingTitle: Boolean(body.stripLeadingTitle),
            trailingNewline: Boolean(body.trailingNewline),
          });
          sendJson(res, 200, saved);
          return;
        }

        if (pathname === '/api/selection/history' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const relPath = String(body.relPath || '').replace(/\\/g, '/');
          const chapterKey = String(body.chapterKey || '');
          const currentContent = String(body.content ?? '');
          const sources = [];

          if (typeof body.baselineContent === 'string' && body.baselineContent.trim()) {
            sources.push({
              id: 'baseline',
              label: '打开文件时的原样',
              source: 'baseline',
              createdAt: '',
              content: body.baselineContent,
            });
          }

          if (relPath) {
            const snaps = listSnapshots(slug, relPath).slice(0, 25);
            for (const s of snaps) {
              try {
                const full = readSnapshot(slug, s.id);
                sources.push({
                  id: s.id,
                  label: s.note || '历史快照',
                  source: s.source || 'manual',
                  createdAt: s.createdAt || '',
                  content: full.content || '',
                });
              } catch {
                // skip unreadable snapshot
              }
            }
          }

          if (chapterKey) {
            try {
              const allFiles = listBookFiles(repoPath, slug);
              const siblings = [...(allFiles.drafts || []), ...(allFiles.finals || [])]
                .filter((f) => f.chapterKey === chapterKey && f.relPath.replace(/\\/g, '/') !== relPath)
                .sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0))
                .slice(0, 10);
              for (const sib of siblings) {
                try {
                  const data = readBookFile(repoPath, slug, sib.relPath);
                  sources.push({
                    id: `sib_${sib.relPath}`,
                    label: sib.group === 'final' ? `同章定稿 ${sib.name}` : `同章版本 ${sib.name}`,
                    source: 'sibling',
                    createdAt: sib.mtimeMs ? new Date(sib.mtimeMs).toISOString() : '',
                    content: data.content || '',
                  });
                } catch {
                  // skip
                }
              }
            } catch {
              // skip
            }
          }

          const result = findSelectionHistory({
            currentContent,
            selectionStart: body.selectionStart ?? 0,
            selectionEnd: body.selectionEnd ?? body.selectionStart ?? 0,
            sources,
          });
          sendJson(res, 200, { ok: true, ...result });
          return;
        }

        if (pathname === '/api/selection/ai' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const result = await relay.runSelectionAction({
            book: slug,
            relPath: body.relPath || '',
            chapterKey: body.chapterKey || '',
            mode: body.mode || 'critique',
            selectedText: body.selectedText || '',
            beforeContext: body.beforeContext || '',
            afterContext: body.afterContext || '',
            instruction: body.instruction || '',
            includeContext: body.includeContext !== false,
            useSession: Boolean(body.useSession),
            engine: body.engine || 'auto',
            model: body.model || '',
          });
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/style-template' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resTpl = saveStyleTemplate({
            repoPath,
            slug,
            polarity: body.polarity || 'positive',
            text: body.text || '',
            tag: body.tag || '',
            note: body.note || '',
            chapterKey: body.chapterKey || 'Ch',
          });
          const promptContext = getPromptContext(repoPath, slug, readBookConfig(repoPath, slug));
          sendJson(res, 200, { ...resTpl, promptContext });
          return;
        }

        if (pathname === '/api/book-config/quick-term' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resTerm = quickAddBookTerm({
            repoPath,
            slug,
            term: body.term || '',
            mode: body.mode || 'allowlist',
            category: body.category || 'forced_imagery_terms',
          });
          sendJson(res, 200, resTerm);
          return;
        }

        if (pathname === '/api/book-note/append' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resNote = appendQuickBookNote({
            repoPath,
            slug,
            target: body.target || 'story_bible',
            sectionTitle: body.sectionTitle || '',
            characterName: body.characterName || '',
            quote: body.quote || '',
            note: body.note || '',
            chapterKey: body.chapterKey || 'Ch',
          });
          const promptContext = getPromptContext(repoPath, slug, readBookConfig(repoPath, slug));
          sendJson(res, 200, { ...resNote, promptContext });
          return;
        }

        if (pathname === '/api/file/rename' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resRen = renameBookAssetFile(repoPath, slug, body.relPath, body.newName);
          let updatedLinks = state.chapterLinks?.[slug] || {};
          if (resRen.group === 'finals') {
            const nextState = updateState((s) => {
              if (!s.chapterLinks) s.chapterLinks = {};
              if (!s.chapterLinks[slug]) s.chapterLinks[slug] = {};
              const links = s.chapterLinks[slug];
              for (const [k, v] of Object.entries(links)) {
                if (v === resRen.oldName) links[k] = resRen.newName;
              }
              if (resRen.oldChapterKey && resRen.oldChapterKey !== resRen.newChapterKey) {
                links[resRen.oldChapterKey] = resRen.newName;
              }
              return s;
            });
            updatedLinks = nextState.chapterLinks?.[slug] || {};
          }
          const files = listBookFiles(repoPath, slug);
          const chapters = buildChapterTree(files, updatedLinks);
          sendJson(res, 200, { ok: true, ...resRen, chapters, files, volumeConfig: readVolumeConfig(repoPath, slug) });
          return;
        }

        if (pathname === '/api/file/split-save' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resSplit = splitAndSaveBookFile({
            repoPath,
            slug,
            sourceRelPath: body.sourceRelPath,
            parts: body.parts || [],
            deleteSource: Boolean(body.deleteSource),
          });
          if (resSplit.deletedSource && resSplit.group === 'finals' && resSplit.sourceBackupContent) {
            createSnapshot(slug, body.sourceRelPath, resSplit.sourceBackupContent, '分块拆分删除原定稿前自动备份');
          }
          const files = listBookFiles(repoPath, slug);
          const chapters = buildChapterTree(files, state.chapterLinks?.[slug] || {});
          sendJson(res, 200, {
            ok: true,
            created: resSplit.created,
            deletedSource: resSplit.deletedSource,
            chapters,
            files,
            volumeConfig: readVolumeConfig(repoPath, slug),
          });
          return;
        }

        if (pathname === '/api/file' && method === 'DELETE') {
          const slug = reqUrl.searchParams.get('book') || state.activeBook;
          const relPath = reqUrl.searchParams.get('path') || '';
          const allowAsset = reqUrl.searchParams.get('allowAsset') === '1';
          if (allowAsset || /^(finals|outlines|prompts)\//.test(relPath.replace(/\\/g, '/'))) {
            const resDel = deleteBookAssetFile(repoPath, slug, relPath);
            let backedUp = false;
            if (resDel.group === 'finals') {
              createSnapshot(slug, resDel.deleted, resDel.content, '删除定稿前自动备份');
              backedUp = true;
              const delName = path.basename(resDel.deleted);
              updateState((s) => {
                const links = s.chapterLinks?.[slug];
                if (links) {
                  for (const [k, v] of Object.entries(links)) {
                    if (v === delName) delete links[k];
                  }
                }
                return s;
              });
            }
            sendJson(res, 200, { deleted: resDel.deleted, group: resDel.group, backedUp });
            return;
          }
          sendJson(res, 200, deleteDraftFile(repoPath, slug, relPath));
          return;
        }

        if (pathname === '/api/book-config' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const cfgPath = path.join(resolveBookDir(repoPath, slug), 'book_config.json');
          const content = JSON.stringify(body.config, null, 2) + '\n';
          const tmp = `${cfgPath}.studio.tmp`;
          fs.writeFileSync(tmp, content, 'utf-8');
          fs.renameSync(tmp, cfgPath);
          sendJson(res, 200, { ok: true, config: body.config });
          return;
        }

        if (pathname === '/api/book-config/update-packs' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const resUp = updateBookPacksAndConfig(repoPath, slug, body);
          const promptContext = getPromptContext(repoPath, slug, resUp.config);
          const knowledge = getBookKnowledgeOverview(repoPath, slug);
          sendJson(res, 200, { ...resUp, promptContext, knowledge });
          return;
        }

        if (pathname === '/api/prescan' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const result = await runPrescan({
            repoPath,
            slug,
            relPath: body.relPath,
            beforeRelPath: body.beforeRelPath || null,
            historyRelPaths: body.historyRelPaths ?? 'auto',
            names: body.names || [],
            terms: body.terms || [],
          });
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/log-fix' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const result = await logFix({ repoPath, slug, ...body });
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/diff' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const left =
            typeof body.leftContent === 'string'
              ? body.leftContent
              : readBookFile(repoPath, slug, body.leftRelPath).content;
          const right =
            typeof body.rightContent === 'string'
              ? body.rightContent
              : readBookFile(repoPath, slug, body.rightRelPath).content;
          sendJson(res, 200, diffParagraphs(left, right));
          return;
        }

        if (pathname === '/api/format' && method === 'POST') {
          const body = await readJsonBody(req);
          const normalized = normalizeNovelText(body.content || '', {
            stripLeadingTitle: Boolean(body.stripLeadingTitle),
            trailingNewline: Boolean(body.trailingNewline),
          });
          sendJson(res, 200, {
            content: normalized,
            codeblock: wrapAsTextCodeblock(normalized),
          });
          return;
        }

        if (pathname === '/api/chunks' && method === 'POST') {
          const body = await readJsonBody(req);
          sendJson(res, 200, {
            chunks: splitIntoChunks(body.content || '', Number(body.targetChars || 4500)),
          });
          return;
        }

        if (pathname === '/api/prompt/build' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const bookConfig = readBookConfig(repoPath, slug);
          const built = buildPrompt({ repoPath, slug, bookConfig, ...body });
          sendJson(res, 200, built);
          return;
        }

        if (pathname === '/api/bridge/queue-prompt' && method === 'POST') {
          const body = await readJsonBody(req);
          queueBridgePrompt(body.prompt || '', body.meta || {});
          sendJson(res, 200, { ok: true, updatedAt: pendingBridgeQueue.updatedAt });
          return;
        }

        if (pathname === '/api/finalize' && method === 'POST') {
          const body = await readJsonBody(req);
          const slug = body.book || state.activeBook;
          const result = finalizeChapter({
            repoPath,
            desktopExportDir: state.desktopExportDir,
            slug,
            sourceRelPath: body.sourceRelPath,
            targetFilename: body.targetFilename,
            contentOverride: body.contentOverride ?? null,
            stripLeadingTitle: Boolean(body.stripLeadingTitle),
            alsoExportDesktop: Boolean(body.alsoExportDesktop),
            overwriteDesktop: Boolean(body.overwriteDesktop),
          });
          if (!result.needsOverwriteConfirm && body.chapterKey) {
            updateState((s) => {
              if (!s.chapterLinks[slug]) s.chapterLinks[slug] = {};
              s.chapterLinks[slug][body.chapterKey] = path.basename(body.targetFilename);
              return s;
            });
          }
          sendJson(res, 200, result);
          return;
        }

        if (pathname === '/api/settings' && method === 'POST') {
          const body = await readJsonBody(req);
          const prevAgyPath = state.agyPath;
          const updated = updateState((s) => {
            if (typeof body.repoPath === 'string' && body.repoPath.trim()) s.repoPath = body.repoPath.trim();
            if (typeof body.desktopExportDir === 'string') s.desktopExportDir = body.desktopExportDir.trim();
            if (typeof body.activeBook === 'string') s.activeBook = body.activeBook;
            if (body.quotaMode === 'mode1' || body.quotaMode === 'mode2') s.quotaMode = body.quotaMode;
            if (body.theme === 'light' || body.theme === 'dark') s.theme = body.theme;
            if (typeof body.accentPreset === 'string' && body.accentPreset.trim()) s.accentPreset = body.accentPreset.trim();
            if (typeof body.accentCustomHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.accentCustomHex.trim())) {
              s.accentCustomHex = body.accentCustomHex.trim().toLowerCase();
            }
            if (['apple', 'paper', 'tinted'].includes(body.surfaceStyle)) s.surfaceStyle = body.surfaceStyle;
            if (typeof body.reducedMotion === 'boolean') s.reducedMotion = body.reducedMotion;
            if (typeof body.enableGpuAcceleration === 'boolean') s.enableGpuAcceleration = body.enableGpuAcceleration;
            if (body.editorFont === 'sans' || body.editorFont === 'serif') s.editorFont = body.editorFont;
            if (typeof body.editorFontSize === 'number') s.editorFontSize = Math.min(26, Math.max(12, body.editorFontSize));
            if (typeof body.editorLineHeight === 'number') s.editorLineHeight = Math.min(2.6, Math.max(1.3, body.editorLineHeight));
            if (body.layoutPrefs && typeof body.layoutPrefs === 'object') {
              s.layoutPrefs = {
                leftWidth: Math.min(480, Math.max(180, Number(body.layoutPrefs.leftWidth ?? s.layoutPrefs?.leftWidth ?? 268))),
                rightWidth: Math.min(900, Math.max(300, Number(body.layoutPrefs.rightWidth ?? s.layoutPrefs?.rightWidth ?? 430))),
              };
            }
            if (Array.isArray(body.quickPrompts)) {
              s.quickPrompts = body.quickPrompts.filter((q) => q && String(q.label || '').trim() && String(q.prompt || '').trim());
            }
            if (typeof body.agyPath === 'string') s.agyPath = body.agyPath.trim();
            if (typeof body.agyModel === 'string' && body.agyModel.trim()) s.agyModel = body.agyModel.trim();
            if (typeof body.agyEffort === 'string') s.agyEffort = body.agyEffort.trim();
            if (typeof body.orchestratorPlanner === 'string') s.orchestratorPlanner = body.orchestratorPlanner.trim();
            if (typeof body.orchestratorExecutor === 'string') s.orchestratorExecutor = body.orchestratorExecutor.trim();
            if (typeof body.directFileEdit === 'boolean') s.directFileEdit = body.directFileEdit;
            if (['antigravity', 'deepseek', 'gemini_web'].includes(body.editorEngine)) s.editorEngine = body.editorEngine;
            if (typeof body.deepseekApiKey === 'string') s.deepseekApiKey = body.deepseekApiKey.trim();
            if (typeof body.deepseekBaseUrl === 'string' && body.deepseekBaseUrl.trim()) s.deepseekBaseUrl = body.deepseekBaseUrl.trim();
            if (typeof body.deepseekModel === 'string' && body.deepseekModel.trim()) s.deepseekModel = body.deepseekModel.trim();
            if (typeof body.deepseekReasoningEffort === 'string' && ['', 'none', 'low', 'high', 'max'].includes(body.deepseekReasoningEffort)) {
              s.deepseekReasoningEffort = body.deepseekReasoningEffort;
            }
            if (typeof body.deepseekForChores === 'boolean') s.deepseekForChores = body.deepseekForChores;
            if (typeof body.autoHandoffOnQuota === 'boolean') s.autoHandoffOnQuota = body.autoHandoffOnQuota;
            if (['gemini_web', 'deepseek'].includes(body.quotaFallbackTarget)) s.quotaFallbackTarget = body.quotaFallbackTarget;
            if (typeof body.localPromptAssembly === 'boolean') s.localPromptAssembly = body.localPromptAssembly;
            if (typeof body.geminiAgyModel === 'string' && body.geminiAgyModel.trim()) s.geminiAgyModel = body.geminiAgyModel.trim();
            if (['agy_clean', 'api', 'web'].includes(body.geminiMode)) s.geminiMode = body.geminiMode;
            if (typeof body.geminiModel === 'string' && body.geminiModel.trim()) s.geminiModel = body.geminiModel.trim();
            if (typeof body.geminiWebPreferredModel === 'string') s.geminiWebPreferredModel = body.geminiWebPreferredModel.trim();
            if (typeof body.geminiApiKey === 'string') s.geminiApiKey = body.geminiApiKey.trim();
            if (body.webProxyMode === 'system' || body.webProxyMode === 'custom') s.webProxyMode = body.webProxyMode;
            if (typeof body.webProxyUrl === 'string') s.webProxyUrl = body.webProxyUrl.trim();
            if (typeof body.autoRelay === 'boolean') s.autoRelay = body.autoRelay;
            if (typeof body.confirmPromptBeforeSend === 'boolean') s.confirmPromptBeforeSend = body.confirmPromptBeforeSend;
            if (typeof body.syncEditorContext === 'boolean') s.syncEditorContext = body.syncEditorContext;
            if (typeof body.defaultCleanChat === 'boolean') s.defaultCleanChat = body.defaultCleanChat;
            if (typeof body.autoExportDesktop === 'boolean') s.autoExportDesktop = body.autoExportDesktop;
            if (body.sidebarPrefs) {
              s.sidebarPrefs = {
                showReferences: body.sidebarPrefs.showReferences ?? s.sidebarPrefs.showReferences,
                refs: {
                  ...s.sidebarPrefs.refs,
                  ...(body.sidebarPrefs.refs || {}),
                },
              };
            }
            if (body.chapterMetaPatch?.key) {
              const prev = s.chapterMeta[body.chapterMetaPatch.key] || { stage: 1, grade: '', guardrails: {}, notes: '' };
              s.chapterMeta[body.chapterMetaPatch.key] = { ...prev, ...body.chapterMetaPatch.value };
            }
            return s;
          });
          ensureWatcher(updated.repoPath);
          if (updated.agyPath !== prevAgyPath || !cachedAgyStatus) {
            cachedAgyStatus = await checkAgyStatus(updated.agyPath);
            if (cachedAgyStatus.installed) {
              lastModelsFetchAt = 0;
              refreshAgyModelsBg(updated.agyPath);
              refreshAgyUsageBg(updated.agyPath, true);
            }
          }
          const boot = getBootstrap(true);
          const chapters = boot.repoExists && boot.activeBook
            ? buildChapterTree(boot.files, updated.chapterLinks?.[boot.activeBook] || {})
            : [];
          let activeDialogs = boot.activeBook ? loadBookDialogs(boot.activeBook) : null;
          sendJson(res, 200, {
            ok: true,
            bootstrap: {
              ...boot,
              chapters,
              dialogs: activeDialogs,
              agyStatus: cachedAgyStatus ? { ...cachedAgyStatus, models: cachedAgyModels } : undefined,
              agyUsage: cachedAgyUsage,
              relayStatus: relay.getStatus(),
              bridge: { port: activePort, token: pairingToken, hasPendingPrompt: Boolean(pendingBridgeQueue.prompt) },
            },
          });
          return;
        }

        if (pathname === '/api/gemini/generate' && method === 'POST') {
          const body = await readJsonBody(req);
          const model = body.model || state.geminiModel || 'gemini-2.5-pro';
          if (body.mode === 'split-half') {
            const splitRes = await generateSplitHalf({
              apiKey: state.geminiApiKey,
              model,
              promptPart1: body.promptPart1,
              promptPart2Template: body.promptPart2Template,
            });
            sendJson(res, 200, { ...splitRes, text: splitRes.combined });
            return;
          }
          const apiRes = await callGeminiApi({
            apiKey: state.geminiApiKey,
            model,
            prompt: body.prompt,
          });
          sendJson(res, 200, apiRes);
          return;
        }

        sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
      } catch (err) {
        sendJson(res, 500, { error: err?.message || String(err) });
      }
      return;
    }

    // Static assets (dist/desktop)
    const safeRel = path.normalize(pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
    let filePath = path.join(staticDir, safeRel);
    if (!filePath.startsWith(path.resolve(staticDir))) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(staticDir, 'index.html');
    }
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Frontend build not found. Run npm run build:desktop first.');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  async function start() {
    let port = preferredPort;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        await new Promise((resolve, reject) => {
          const onErr = (err) => {
            server.off('listening', onListen);
            reject(err);
          };
          const onListen = () => {
            server.off('error', onErr);
            resolve();
          };
          server.once('error', onErr);
          server.once('listening', onListen);
          server.listen(port, '127.0.0.1');
        });
        activePort = port;
        ensureWatcher(loadState().repoPath);
        return { port: activePort, pairingToken, url: `http://127.0.0.1:${activePort}` };
      } catch (err) {
        if (err?.code === 'EADDRINUSE') {
          port++;
          continue;
        }
        throw err;
      }
    }
    throw new Error('无法找到可用的本地端口（17890-17909）');
  }

  function close() {
    serverClosed = true;
    clearTimeout(watchDebounce);
    relay.abortRun();
    if (watcher) {
      try {
        watcher.close();
      } catch {
        // ignore
      }
      watcher = null;
    }
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    return new Promise((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    });
  }

  return { server, start, close, relay, getPort: () => activePort, getPairingToken: () => pairingToken };
}
