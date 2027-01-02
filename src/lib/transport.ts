import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type {
  AgyStatus,
  AgyUsageData,
  BookAuditRow,
  BookConfig,
  BookDialogs,
  BookFiles,
  BookKnowledgeOverview,
  BootstrapData,
  ChapterBanner,
  ChunkItem,
  CocreateFinalizeResult,
  DialogItem,
  EditorContextPayload,
  EditorEngine,
  ExpressionLogData,
  ExternalDialogPreview,
  ExternalDialogRef,
  GeminiNetDiag,
  HandoffExecuteResult,
  HandoffPreviewResult,
  ImportExecuteResult,
  ImportPreviewItem,
  KbDocEntry,
  KnowledgeBaseMeta,
  NotebookExportResult,
  PrescanResult,
  QuotaExhaustedEvent,
  RelayStatus,
  ReviewReadyToFinalize,
  ReviewSession,
  SnapshotSummary,
  VolumeConfig,
  VolumeDef,
} from '../types/studio';

export const IS_MCP = import.meta.env.VITE_TARGET === 'mcp';

export interface StudioEvents {
  onFileChanged?: (info: { filename: string; at: number }) => void;
  onRelayState?: (status: RelayStatus) => void;
  onChatChunk?: (info: { book: string; lane: 'antigravity' | 'gemini'; id: string; text: string }) => void;
  onChatMessage?: (info: { book: string; lane: 'antigravity' | 'gemini'; dialogId?: string; message: Record<string, unknown> }) => void;
  onDialogsUpdated?: (info: { book: string; dialogs: BookDialogs }) => void;
  onAgyModelsUpdated?: (info: { models: { id: string; label: string }[] }) => void;
  onAgyUsageUpdated?: (usage: AgyUsageData) => void;
  onEditorLoad?: (info: {
    book: string;
    chapterKey: string;
    relPath: string;
    prevRelPath: string;
    beforeContent?: string;
    content: string;
    prescan: PrescanResult;
    initialDiff?: { summary: ReviewSession['summary']; hunks: ReviewSession['hunks'] };
    liveEditing?: boolean;
  }) => void;
  onEditorLivePatch?: (info: { book: string; chapterKey: string; relPath: string; content: string; editCount: number; stage: 'auditing' | 'verifying' }) => void;
  onReviewRevisions?: (info: {
    book: string;
    chapterKey: string;
    savedRelPath: string;
    sourceLabel?: string;
    targetFinalFilename?: string;
    userContent?: string;
    revisedText?: string;
    prescan?: PrescanResult;
    diff: { summary: ReviewSession['summary']; hunks: ReviewSession['hunks'] };
  }) => void;
  onReviewPassed?: (info: { book: string; chapterKey: string; sourceRelPath?: string; finalRelPath: string; content: string; cjkChars: number }) => void;
  onReviewReadyToFinalize?: (info: ReviewReadyToFinalize) => void;
  onDesktopOverwriteConfirm?: (info: { book: string; chapterKey: string; sourceRelPath: string; targetFilename: string; content: string; existingPath: string; diffSummary?: { charDelta: number; modified: number; added: number; removed: number } }) => void;
  onRelayError?: (info: { error: string }) => void;
  onHostThemeChange?: (theme: 'light' | 'dark') => void;
  onGeminiWebResponse?: (info: { text: string }) => void;
  onGeminiWebNavigate?: (info: { url: string; title?: string; dialogId?: string }) => void;
  onGeminiWebFill?: (info: { prompt: string; autoSend?: boolean; cleanChat?: boolean }) => void;
  onEditorWebFill?: (info: { prompt: string; autoSend?: boolean; openFreshChat?: boolean; kind?: string }) => void;
  onEditorWebNavigate?: (info: { url: string; title?: string; dialogId?: string }) => void;
  onAgyQuotaExhausted?: (info: QuotaExhaustedEvent) => void;
  onDistillRecommended?: (info: { book: string; total: number }) => void;
}

class StudioTransport {
  private mcpApp: App | null = null;
  private eventSource: EventSource | null = null;
  private listeners: StudioEvents = {};
  private initPromise: Promise<void> | null = null;

  setEvents(events: StudioEvents) {
    this.listeners = { ...this.listeners, ...events };
  }

  async init() {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this._doInit();
    return this.initPromise;
  }

  private async _doInit() {
    if (IS_MCP) {
      const app = new App({ name: '墨枢 · 小说编审工作台', version: '3.0.0' }, {});
      this.mcpApp = app;
      app.onhostcontextchanged = (ctx) => {
        if (ctx.theme) {
          applyDocumentTheme(ctx.theme);
          this.listeners.onHostThemeChange?.(ctx.theme === 'dark' ? 'dark' : 'light');
        }
        if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      };
      await app.connect();
      const ctx = app.getHostContext();
      if (ctx?.theme) {
        applyDocumentTheme(ctx.theme);
        this.listeners.onHostThemeChange?.(ctx.theme === 'dark' ? 'dark' : 'light');
      }
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      return;
    }

    try {
      this.eventSource = new EventSource('/api/events');
      const bind = (name: string, fn: (data: any) => void) => {
        this.eventSource!.addEventListener(name, (ev) => {
          try {
            fn(JSON.parse((ev as MessageEvent).data));
          } catch {
            // ignore
          }
        });
      };
      bind('file-changed', (d) => this.listeners.onFileChanged?.(d));
      bind('relay-state', (d) => this.listeners.onRelayState?.(d));
      bind('chat-chunk', (d) => this.listeners.onChatChunk?.(d));
      bind('chat-message', (d) => this.listeners.onChatMessage?.(d));
      bind('dialogs-updated', (d) => this.listeners.onDialogsUpdated?.(d));
      bind('agy-models-updated', (d) => this.listeners.onAgyModelsUpdated?.(d));
      bind('agy-usage-updated', (d) => this.listeners.onAgyUsageUpdated?.(d));
      bind('editor-load', (d) => this.listeners.onEditorLoad?.(d));
      bind('editor-live-patch', (d) => this.listeners.onEditorLivePatch?.(d));
      bind('review-revisions', (d) => this.listeners.onReviewRevisions?.(d));
      bind('review-passed', (d) => this.listeners.onReviewPassed?.(d));
      bind('review-ready-to-finalize', (d) => this.listeners.onReviewReadyToFinalize?.(d));
      bind('desktop-overwrite-confirm', (d) => this.listeners.onDesktopOverwriteConfirm?.(d));
      bind('relay-error', (d) => this.listeners.onRelayError?.(d));
      bind('gemini-web-response', (d) => this.listeners.onGeminiWebResponse?.(d));
      bind('gemini-web-navigate', (d) => this.listeners.onGeminiWebNavigate?.(d));
      bind('gemini-web-fill', (d) => this.listeners.onGeminiWebFill?.(d));
      bind('editor-web-fill', (d) => this.listeners.onEditorWebFill?.(d));
      bind('editor-web-navigate', (d) => this.listeners.onEditorWebNavigate?.(d));
      bind('agy-quota-exhausted', (d) => this.listeners.onAgyQuotaExhausted?.(d));
      bind('distill-recommended', (d) => this.listeners.onDistillRecommended?.(d));
    } catch {
      // ignore
    }
  }

  private async callMcp<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!this.mcpApp) await this.init();
    const res = await this.mcpApp!.callServerTool({ name, arguments: args });
    if (res?.isError) {
      const sc = res.structuredContent as { error?: string } | undefined;
      throw new Error(sc?.error || `工具调用失败：${name}`);
    }
    return (res.structuredContent ?? {}) as T;
  }

  private async callHttp<T>(url: string, init?: RequestInit): Promise<T> {
    const resp = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
      ...init,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
    return data as T;
  }

  async bootstrap(): Promise<BootstrapData> {
    if (IS_MCP) return this.callMcp<BootstrapData>('studio_app_bootstrap', {});
    return this.callHttp<BootstrapData>('/api/bootstrap');
  }

  async loadBook(book: string): Promise<{
    slug: string;
    files: BookFiles;
    chapters: ChapterBanner[];
    bookConfig: BookConfig;
    expressionLog: ExpressionLogData;
    promptContext?: BootstrapData['promptContext'];
    knowledge?: BookKnowledgeOverview;
    volumeConfig?: VolumeConfig;
  }> {
    if (IS_MCP) {
      return this.callMcp('studio_app_list_files', { book });
    }
    return this.callHttp(`/api/books/files?book=${encodeURIComponent(book)}`);
  }

  async refreshChapters(book: string): Promise<{ chapters: ChapterBanner[]; files: BookFiles; volumeConfig?: VolumeConfig }> {
    if (IS_MCP) {
      const raw = await this.loadBook(book);
      return { chapters: raw.chapters, files: raw.files, volumeConfig: raw.volumeConfig };
    }
    return this.callHttp(`/api/chapters?book=${encodeURIComponent(book)}`);
  }

  async getVolumes(book: string): Promise<VolumeConfig> {
    return this.callHttp<VolumeConfig>(`/api/volumes?book=${encodeURIComponent(book)}`);
  }

  async saveVolumes(book: string, volumes: VolumeDef[]): Promise<{ ok: boolean; volumeConfig: VolumeConfig }> {
    return this.callHttp('/api/volumes', { method: 'POST', body: JSON.stringify({ book, volumes }) });
  }

  async scanImportPaths(paths: string[], splitMerged = false): Promise<{ items: ImportPreviewItem[]; sourceCount: number; splitApplied: boolean }> {
    return this.callHttp('/api/import/scan-paths', { method: 'POST', body: JSON.stringify({ paths, splitMerged }) });
  }

  async splitImportText(text: string, fallbackTitle = '导入章节'): Promise<{ items: ImportPreviewItem[] }> {
    return this.callHttp('/api/import/split-text', { method: 'POST', body: JSON.stringify({ text, fallbackTitle }) });
  }

  async executeManuscriptImport(payload: {
    book: string;
    items: { filename: string; content: string }[];
    targetGroup: 'finals' | 'drafts';
    normalize: boolean;
    stripLeadingTitle: boolean;
    overwrite: boolean;
    volumeId?: string | null;
    newVolumeTitle?: string;
  }): Promise<ImportExecuteResult> {
    return this.callHttp<ImportExecuteResult>('/api/import/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async getNextFinalSeq(book: string): Promise<{ num: number; padded: string }> {
    if (IS_MCP) return { num: 1, padded: '001' };
    return this.callHttp(`/api/chapters/next-seq?book=${encodeURIComponent(book)}`);
  }

  async linkChapter(payload: { book: string; chapterKey: string; finalFilename: string }): Promise<{ ok: boolean; chapters: ChapterBanner[]; files?: BookFiles }> {
    if (IS_MCP) return this.callMcp('studio_app_link_chapter', payload);
    return this.callHttp('/api/chapters/link', { method: 'POST', body: JSON.stringify(payload) });
  }

  async readFile(book: string, relPath: string) {
    if (IS_MCP) {
      return this.callMcp<{ relPath: string; name: string; content: string; cjkChars: number; chapterKey: string; isFinal: boolean }>('studio_read_chapter', { book, relPath });
    }
    return this.callHttp<{ relPath: string; name: string; content: string; cjkChars: number; chapterKey: string; isFinal: boolean }>(
      `/api/file?book=${encodeURIComponent(book)}&path=${encodeURIComponent(relPath)}`
    );
  }

  async saveFile(
    book: string,
    relPath: string,
    content: string,
    opts?: { normalize?: boolean; stripLeadingTitle?: boolean; snapshotNote?: string; snapshotSource?: string }
  ) {
    if (IS_MCP) {
      return this.callMcp<{ relPath: string; content: string; cjkChars: number }>('studio_save_chapter', { book, relPath, content, ...(opts || {}) });
    }
    return this.callHttp<{ relPath: string; content: string; cjkChars: number }>('/api/file', {
      method: 'POST',
      body: JSON.stringify({ book, relPath, content, ...(opts || {}) }),
    });
  }

  async deleteDraft(book: string, relPath: string) {
    if (IS_MCP) return this.callMcp<{ deleted: string }>('studio_app_delete_draft', { book, relPath });
    return this.callHttp<{ deleted: string }>(`/api/file?book=${encodeURIComponent(book)}&path=${encodeURIComponent(relPath)}`, {
      method: 'DELETE',
    });
  }

  async deleteFile(book: string, relPath: string) {
    if (IS_MCP) return this.callMcp<{ deleted: string; backedUp?: boolean }>('studio_app_delete_asset', { book, relPath });
    return this.callHttp<{ deleted: string; backedUp?: boolean }>(
      `/api/file?book=${encodeURIComponent(book)}&path=${encodeURIComponent(relPath)}&allowAsset=1`,
      { method: 'DELETE' }
    );
  }

  async renameFile(book: string, relPath: string, newName: string): Promise<{
    ok: boolean;
    oldRelPath: string;
    newRelPath: string;
    oldName: string;
    newName: string;
    oldChapterKey: string;
    newChapterKey: string;
    chapters?: ChapterBanner[];
    files?: BookFiles;
    volumeConfig?: VolumeConfig;
  }> {
    if (IS_MCP) return this.callMcp('studio_app_rename_asset', { book, relPath, newName });
    return this.callHttp('/api/file/rename', { method: 'POST', body: JSON.stringify({ book, relPath, newName }) });
  }

  async splitSaveFile(payload: {
    book: string;
    sourceRelPath: string;
    parts: { filename: string; content: string }[];
    deleteSource: boolean;
  }): Promise<{
    ok: boolean;
    created: { relPath: string; filename: string; chapterKey: string; cjkChars: number }[];
    deletedSource: boolean;
    chapters: ChapterBanner[];
    files: BookFiles;
    volumeConfig: VolumeConfig;
  }> {
    return this.callHttp('/api/file/split-save', { method: 'POST', body: JSON.stringify(payload) });
  }

  async runPrescan(book: string, relPath: string, beforeRelPath?: string | null): Promise<PrescanResult> {
    if (IS_MCP) {
      return this.callMcp<PrescanResult>('studio_run_prescan', {
        book,
        relPath,
        ...(beforeRelPath ? { beforeRelPath } : {}),
      });
    }
    return this.callHttp<PrescanResult>('/api/prescan', {
      method: 'POST',
      body: JSON.stringify({ book, relPath, beforeRelPath: beforeRelPath || null }),
    });
  }

  async diffContent(payload: { book: string; leftRelPath?: string; rightRelPath?: string; leftContent?: string; rightContent?: string }): Promise<{
    summary: ReviewSession['summary'];
    hunks: Omit<ReviewSession['hunks'][number], 'id' | 'decision' | 'customText'>[];
  }> {
    if (IS_MCP) return this.callMcp('studio_app_diff', payload);
    return this.callHttp('/api/diff', { method: 'POST', body: JSON.stringify(payload) });
  }

  async logFix(payload: { book: string; chapter: string; category: string; orig: string; revised: string; why: string }) {
    if (IS_MCP) return this.callMcp<{ message: string; total: number; needsDistill: boolean }>('studio_log_fix', payload);
    return this.callHttp<{ message: string; total: number; needsDistill: boolean; expressionLog: ExpressionLogData }>('/api/log-fix', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async normalizeText(content: string) {
    if (IS_MCP) return this.callMcp<{ content: string; codeblock: string }>('studio_app_normalize', { content });
    return this.callHttp<{ content: string; codeblock: string }>('/api/format', { method: 'POST', body: JSON.stringify({ content }) });
  }

  async exportEditorContent(payload: {
    content: string;
    format: 'txt' | 'md' | 'docx';
    filenameBase?: string;
    title?: string;
    isMarkdown?: boolean;
  }): Promise<{ canceled: boolean; filePath?: string; filename: string }> {
    const data = await this.callHttp<{ ok: boolean; filename: string; mimeType: string; base64: string; sizeBytes: number }>(
      '/api/export/content',
      { method: 'POST', body: JSON.stringify(payload) }
    );
    if (window.electronAPI?.saveExportFile) {
      const saved = await window.electronAPI.saveExportFile({
        defaultFilename: data.filename,
        base64: data.base64,
        format: payload.format,
      });
      if (!saved.ok) throw new Error(saved.error || '导出保存失败');
      return { canceled: Boolean(saved.canceled), filePath: saved.filePath, filename: data.filename };
    }
    const bin = atob(data.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: data.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = data.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { canceled: false, filename: data.filename };
  }

  async splitChunks(content: string, targetChars = 4500): Promise<{ chunks: ChunkItem[] }> {
    if (IS_MCP) return this.callMcp('studio_app_split_chunks', { content, targetChars });
    return this.callHttp('/api/chunks', { method: 'POST', body: JSON.stringify({ content, targetChars }) });
  }

  async initBook(payload: {
    slug: string;
    title: string;
    packs: string[];
    stylePack?: string;
    knowledgeBases?: string[];
    writerModel: string;
    platform: string;
    premise?: string;
    mustHaveScenes?: import('../types/studio').MustHaveSceneItem[];
  }) {
    if (IS_MCP) return this.callMcp('studio_init_book', payload);
    return this.callHttp('/api/books/init', { method: 'POST', body: JSON.stringify(payload) });
  }

  async cocreateChat(payload: {
    title: string;
    packs: string[];
    stylePack?: string;
    knowledgeBases?: string[];
    premise?: string;
    mustHaveScenes?: import('../types/studio').MustHaveSceneItem[];
    history?: { role: 'user' | 'assistant'; text: string }[];
    userMessage: string;
  }): Promise<{ ok: boolean; reply: string; cocreateQuestions: string[] }> {
    return this.callHttp('/api/cocreate/chat', { method: 'POST', body: JSON.stringify(payload) });
  }

  async cocreateFinalize(payload: {
    slug: string;
    title: string;
    packs: string[];
    stylePack?: string;
    knowledgeBases?: string[];
    writerModel: string;
    platform: string;
    premise?: string;
    mustHaveScenes?: import('../types/studio').MustHaveSceneItem[];
    autoScaffoldChapters?: boolean;
    conversation?: { role: 'user' | 'assistant'; text: string }[];
  }): Promise<CocreateFinalizeResult> {
    return this.callHttp<CocreateFinalizeResult>('/api/cocreate/finalize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async getMustHaveScenes(book: string): Promise<{ ok: boolean; items: import('../types/studio').MustHaveSceneItem[] }> {
    return this.callHttp(`/api/book/must-have-scenes?book=${encodeURIComponent(book)}`);
  }

  async saveMustHaveScenes(
    book: string,
    items: import('../types/studio').MustHaveSceneItem[]
  ): Promise<{ ok: boolean; items: import('../types/studio').MustHaveSceneItem[] }> {
    return this.callHttp('/api/book/must-have-scenes', { method: 'POST', body: JSON.stringify({ book, items }) });
  }

  async scheduleMustHaveScenes(payload: {
    book: string;
    items: import('../types/studio').MustHaveSceneItem[];
    instruction?: string;
  }): Promise<{ ok: boolean; items: import('../types/studio').MustHaveSceneItem[]; scheduledCount: number }> {
    return this.callHttp('/api/book/must-have-scenes/schedule', { method: 'POST', body: JSON.stringify(payload) });
  }

  async scaffoldBookStructure(payload: {
    book: string;
    mode: 'new_volume' | 'existing_volume';
    targetVolumeId?: string;
    newVolumeTitle?: string;
    startChapter: number;
    chapterCount: number;
    direction?: string;
    overwriteExistingOutlines?: boolean;
  }): Promise<import('../types/studio').ScaffoldStructureResult> {
    return this.callHttp('/api/book/scaffold-structure', { method: 'POST', body: JSON.stringify(payload) });
  }

  async finalizeChapter(payload: {
    book: string;
    chapterKey?: string;
    sourceRelPath: string;
    targetFilename: string;
    contentOverride?: string;
    stripLeadingTitle?: boolean;
    alsoExportDesktop?: boolean;
    overwriteDesktop?: boolean;
  }) {
    if (IS_MCP) return this.callMcp<{ needsOverwriteConfirm: boolean; finalRelPath?: string; exportedPath?: string }>('studio_finalize_chapter', payload);
    return this.callHttp<{ needsOverwriteConfirm: boolean; finalRelPath?: string; exportedPath?: string }>('/api/finalize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async saveBookConfig(book: string, config: BookConfig) {
    if (IS_MCP) return this.callMcp('studio_app_save_book_config', { book, config: config as unknown as Record<string, unknown> });
    return this.callHttp('/api/book-config', { method: 'POST', body: JSON.stringify({ book, config }) });
  }

  async updateBookPacks(payload: {
    book: string;
    packs: string[];
    stylePack?: string;
    knowledgeBases?: string[];
    platform?: string;
    writerModel?: string;
    requiredNames?: string[];
    requiredTerms?: string[];
    appendMissingScaffolding?: boolean;
  }): Promise<{
    ok: boolean;
    config: BookConfig;
    appendedSections: string[];
    appendedFields: string[];
    promptContext?: BootstrapData['promptContext'];
    knowledge?: BookKnowledgeOverview;
  }> {
    return this.callHttp('/api/book-config/update-packs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateSettings(payload: Record<string, unknown>) {
    if (IS_MCP) return this.callMcp<{ ok: boolean; bootstrap: BootstrapData }>('studio_app_update_settings', payload);
    return this.callHttp<{ ok: boolean; bootstrap: BootstrapData }>('/api/settings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async getAgyStatus(): Promise<AgyStatus> {
    if (IS_MCP) return { installed: false, exePath: '', version: '', models: [] };
    return this.callHttp<AgyStatus>('/api/agy/status');
  }

  async getAgyUsage(refresh = false): Promise<AgyUsageData> {
    if (IS_MCP) return { ok: false, fetchedAt: '', groups: [] };
    return this.callHttp<AgyUsageData>(`/api/agy/usage${refresh ? '?refresh=1' : ''}`);
  }

  async getKnowledge(book: string): Promise<BookKnowledgeOverview> {
    return this.callHttp<BookKnowledgeOverview>(`/api/kb?book=${encodeURIComponent(book)}`);
  }

  async createKb(payload: { slug: string; name: string; description?: string; tags?: string[] | string; mountToBook?: string; book?: string }): Promise<{ ok: boolean; kb: KnowledgeBaseMeta; overview: BookKnowledgeOverview }> {
    return this.callHttp('/api/kb/create', { method: 'POST', body: JSON.stringify(payload) });
  }

  async updateKb(payload: { slug: string; name?: string; description?: string; tags?: string[] | string; book?: string }): Promise<{ ok: boolean; kb: KnowledgeBaseMeta; overview: BookKnowledgeOverview }> {
    return this.callHttp('/api/kb/update', { method: 'POST', body: JSON.stringify(payload) });
  }

  async deleteKb(slug: string, book?: string): Promise<{ ok: boolean; deleted: string; overview: BookKnowledgeOverview }> {
    return this.callHttp('/api/kb/delete', { method: 'POST', body: JSON.stringify({ slug, book }) });
  }

  async mountKbs(book: string, kbSlugs: string[]): Promise<{ ok: boolean; mountedSlugs: string[]; overview: BookKnowledgeOverview }> {
    return this.callHttp('/api/kb/mount', { method: 'POST', body: JSON.stringify({ book, kbSlugs }) });
  }

  async listKbDocs(scope: 'global' | 'book', slug: string): Promise<{ docs: KbDocEntry[] }> {
    return this.callHttp(`/api/kb/docs?scope=${encodeURIComponent(scope)}&slug=${encodeURIComponent(slug)}`);
  }

  async readKbDoc(scope: 'global' | 'book', slug: string, name: string): Promise<KbDocEntry & { content: string; absPath: string }> {
    return this.callHttp(`/api/kb/doc?scope=${encodeURIComponent(scope)}&slug=${encodeURIComponent(slug)}&name=${encodeURIComponent(name)}`);
  }

  async saveKbDoc(payload: { scope: 'global' | 'book'; slug: string; name: string; content: string; book?: string }): Promise<{ ok: boolean; doc: KbDocEntry & { content: string }; overview: BookKnowledgeOverview }> {
    return this.callHttp('/api/kb/doc', { method: 'POST', body: JSON.stringify(payload) });
  }

  async deleteKbDoc(scope: 'global' | 'book', slug: string, name: string, book?: string): Promise<{ ok: boolean; deleted: string; overview: BookKnowledgeOverview }> {
    const qs = new URLSearchParams({ scope, slug, name });
    if (book) qs.set('book', book);
    return this.callHttp(`/api/kb/doc?${qs.toString()}`, { method: 'DELETE' });
  }

  async importKbPaths(payload: { scope: 'global' | 'book'; slug: string; filePaths: string[]; book?: string }): Promise<{ ok: boolean; imported: string[]; skipped: { file: string; reason: string }[]; overview: BookKnowledgeOverview }> {
    return this.callHttp('/api/kb/import-paths', { method: 'POST', body: JSON.stringify(payload) });
  }

  async exportKbNotebook(book: string, includeLivingDocs = true): Promise<NotebookExportResult> {
    return this.callHttp<NotebookExportResult>('/api/kb/export-notebook', {
      method: 'POST',
      body: JSON.stringify({ book, includeLivingDocs }),
    });
  }

  async pickTextFiles(): Promise<string[]> {
    if (window.electronAPI?.pickTextFiles) return window.electronAPI.pickTextFiles();
    return [];
  }

  async revealInFolder(filePath: string): Promise<boolean> {
    if (window.electronAPI?.revealInFolder) return window.electronAPI.revealInFolder(filePath);
    return false;
  }

  async startRelay(payload: {
    book: string;
    chapterKey: string;
    autoNewChapter?: boolean;
    userRequest: string;
    cleanChat?: boolean;
    targetWords?: string;
    templateMode?: string;
    quotaMode?: string;
    selectedCharacterIds?: string[];
    pov?: string;
    hardState?: string;
    infoBoundary?: string;
    editorContext?: EditorContextPayload | null;
  }) {
    if (IS_MCP) {
      if (this.mcpApp) {
        await this.mcpApp.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: `请为书目 ${payload.book} 的 ${payload.chapterKey} 执行编审与起草（模板：${payload.templateMode || 'auto'}，额度：${payload.quotaMode || 'mode1'}）：\n${payload.userRequest}` }],
        } as Parameters<App['sendMessage']>[0]);
      }
      return { ok: true, mcpForwarded: true };
    }
    return this.callHttp('/api/relay/start', { method: 'POST', body: JSON.stringify(payload) });
  }

  async resumeRelayWithGemini(payload: { book: string; chapterKey: string; text: string }) {
    return this.callHttp('/api/relay/resume-gemini', { method: 'POST', body: JSON.stringify(payload) });
  }

  async submitUserReview(payload: {
    book: string;
    chapterKey: string;
    content: string;
    prevRelPath?: string;
    targetFinalFilename?: string;
    alsoExportDesktop?: boolean;
    guardrailsChecked?: Record<string, boolean>;
    baselineContent?: string | null;
    deferFinalize?: boolean;
  }) {
    if (IS_MCP && this.mcpApp) {
      await this.mcpApp.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: `请对 ${payload.book} 的 ${payload.chapterKey} 执行客观问题终审，确认无误后调用 studio_finalize_chapter 落入 finals/${payload.targetFinalFilename || payload.chapterKey + '.md'}：\n\n\`\`\`text\n${payload.content}\n\`\`\`` }],
      } as Parameters<App['sendMessage']>[0]);
      return { ok: true, mcpForwarded: true };
    }
    return this.callHttp('/api/relay/review', { method: 'POST', body: JSON.stringify(payload) });
  }

  async confirmPrompt(payload: { book: string; chapterKey?: string; writerPrompt: string; cleanChat?: boolean }) {
    return this.callHttp('/api/relay/confirm-prompt', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async resumeEditorWeb(payload: { book: string; chapterKey?: string; text: string }) {
    return this.callHttp('/api/relay/resume-editor-web', { method: 'POST', body: JSON.stringify(payload) });
  }

  async testDeepseek(payload: { apiKey?: string; baseUrl?: string; model?: string; reasoningEffort?: string }) {
    return this.callHttp<{ ok: boolean; model?: string; latencyMs?: number; reply?: string; error?: string }>('/api/deepseek/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async previewHandoff(payload: {
    book: string;
    chapterKey?: string;
    fromEngine?: EditorEngine;
    targetEngine: EditorEngine;
    webTranscript?: { role: 'user' | 'assistant'; text: string }[] | null;
    editorContext?: EditorContextPayload | null;
  }) {
    return this.callHttp<HandoffPreviewResult>('/api/handoff/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async executeHandoff(payload: {
    book: string;
    chapterKey?: string;
    fromEngine?: EditorEngine;
    targetEngine: EditorEngine;
    webTranscript?: { role: 'user' | 'assistant'; text: string }[] | null;
    editorContext?: EditorContextPayload | null;
    customBrief?: string;
    openFreshWebChat?: boolean;
    resumeInterrupted?: boolean;
  }) {
    return this.callHttp<HandoffExecuteResult>('/api/handoff/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async renameBook(payload: { book: string; title: string }) {
    return this.callHttp<{ ok: boolean; slug: string; title: string; books: BootstrapData['books'] }>('/api/books/rename', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async deleteBook(book: string) {
    return this.callHttp<{ ok: boolean; slug: string; trashedPath: string; nextActiveBook: string; bootstrap: BootstrapData }>('/api/books/delete', {
      method: 'POST',
      body: JSON.stringify({ book }),
    });
  }

  async exportFullBook(book: string) {
    return this.callHttp<{ ok: boolean; filePath: string; filename: string; chapterCount: number; cjkChars: number }>('/api/books/export-full', {
      method: 'POST',
      body: JSON.stringify({ book }),
    });
  }

  async getBookFolder(book: string) {
    return this.callHttp<{ ok: boolean; bookDir: string }>(`/api/books/folder?book=${encodeURIComponent(book)}`);
  }

  async abortRelay() {
    if (IS_MCP) return { ok: true };
    return this.callHttp('/api/relay/abort', { method: 'POST', body: '{}' });
  }

  async sendDirectChat(payload: {
    book: string;
    target: 'antigravity' | 'gemini';
    message: string;
    resetSession?: boolean;
    editorContext?: EditorContextPayload | null;
  }) {
    if (IS_MCP && this.mcpApp) {
      await this.mcpApp.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: payload.message }],
      } as Parameters<App['sendMessage']>[0]);
      return { ok: true };
    }
    return this.callHttp('/api/chat/send', { method: 'POST', body: JSON.stringify(payload) });
  }

  async analyzeEditImpact(payload: {
    book: string;
    editorContext: EditorContextPayload;
  }): Promise<{ ok: boolean; editCount: number; biblePatch?: { chapterKey: string; patch: string } | null }> {
    return this.callHttp('/api/relay/analyze-edit-impact', { method: 'POST', body: JSON.stringify(payload) });
  }

  async clearChat(book: string, lane: 'antigravity' | 'gemini') {
    if (IS_MCP) return { ok: true };
    return this.callHttp('/api/chat/clear', { method: 'POST', body: JSON.stringify({ book, lane }) });
  }

  async getDialogs(book: string, query = ''): Promise<{
    book: string;
    dialogs: BookDialogs;
    desktopHistory: ExternalDialogRef[];
    cliHistory: ExternalDialogRef[];
  }> {
    const qs = new URLSearchParams({ book });
    if (query.trim()) qs.set('q', query.trim());
    return this.callHttp(`/api/dialogs?${qs.toString()}`);
  }

  async previewExternalDialog(source: 'desktop_import' | 'agy_cli', id: string): Promise<ExternalDialogPreview> {
    return this.callHttp(`/api/dialogs/preview?source=${encodeURIComponent(source)}&id=${encodeURIComponent(id)}`);
  }

  async createDialog(payload: { book: string; lane: 'antigravity' | 'gemini'; title: string; webUrl?: string }): Promise<{ ok: boolean; dialog: DialogItem; dialogs: BookDialogs }> {
    return this.callHttp('/api/dialogs/create', { method: 'POST', body: JSON.stringify(payload) });
  }

  async selectDialog(payload: { book: string; lane: 'antigravity' | 'gemini'; dialogId?: string; cliConversationId?: string }): Promise<{ ok: boolean; dialog: DialogItem; dialogs: BookDialogs }> {
    return this.callHttp('/api/dialogs/select', { method: 'POST', body: JSON.stringify(payload) });
  }

  async renameDialog(payload: { book: string; lane: 'antigravity' | 'gemini'; dialogId: string; title: string }): Promise<{ ok: boolean; dialogs: BookDialogs }> {
    return this.callHttp('/api/dialogs/rename', { method: 'POST', body: JSON.stringify(payload) });
  }

  async deleteDialog(payload: { book: string; lane: 'antigravity' | 'gemini'; dialogId: string }): Promise<{ ok: boolean; dialogs: BookDialogs }> {
    return this.callHttp('/api/dialogs/delete', { method: 'POST', body: JSON.stringify(payload) });
  }

  async bindWebDialogUrl(payload: { book: string; title?: string; webUrl: string }): Promise<{ ok: boolean; dialog: DialogItem; dialogs: BookDialogs }> {
    return this.callHttp('/api/dialogs/bind-web-url', { method: 'POST', body: JSON.stringify(payload) });
  }

  async syncWebHistory(payload: {
    book: string;
    dialogId?: string;
    title?: string;
    webUrl?: string;
    messages: { role: 'user' | 'assistant'; text: string }[];
  }): Promise<{ ok: boolean; syncedCount: number; dialog: DialogItem; dialogs: BookDialogs }> {
    return this.callHttp('/api/dialogs/sync-web-history', { method: 'POST', body: JSON.stringify(payload) });
  }

  async importDesktopDialog(payload: { book: string; conversationId: string; title?: string }): Promise<{ ok: boolean; dialog: DialogItem; importedTurns: number; dialogs: BookDialogs }> {
    return this.callHttp('/api/dialogs/import-desktop', { method: 'POST', body: JSON.stringify(payload) });
  }

  async importTextDialog(payload: { book: string; lane: 'antigravity' | 'gemini'; title: string; rawText: string }): Promise<{ ok: boolean; dialog: DialogItem; dialogs: BookDialogs }> {
    return this.callHttp('/api/dialogs/import-text', { method: 'POST', body: JSON.stringify(payload) });
  }

  async listSnapshots(book: string, relPath = ''): Promise<{ snapshots: SnapshotSummary[] }> {
    const qs = new URLSearchParams({ book });
    if (relPath) qs.set('relPath', relPath);
    return this.callHttp(`/api/snapshots?${qs.toString()}`);
  }

  async createSnapshot(payload: {
    book: string;
    relPath: string;
    content: string;
    note?: string;
    source?: string;
  }): Promise<{ ok: boolean; snapshot: SnapshotSummary }> {
    return this.callHttp('/api/snapshots', { method: 'POST', body: JSON.stringify(payload) });
  }

  async getSelectionHistory(payload: {
    book: string;
    relPath: string;
    chapterKey: string;
    content: string;
    baselineContent?: string;
    selectionStart: number;
    selectionEnd: number;
  }): Promise<import('../types/studio').SelectionHistoryResult> {
    return this.callHttp('/api/selection/history', { method: 'POST', body: JSON.stringify(payload) });
  }

  async runSelectionAi(payload: {
    book: string;
    relPath: string;
    chapterKey: string;
    mode: 'critique' | 'rewrite';
    selectedText: string;
    beforeContext?: string;
    afterContext?: string;
    instruction?: string;
    includeContext?: boolean;
    useSession?: boolean;
    engine?: 'auto' | 'antigravity' | 'deepseek';
    model?: string;
  }): Promise<import('../types/studio').SelectionAiResult> {
    return this.callHttp('/api/selection/ai', { method: 'POST', body: JSON.stringify(payload) });
  }

  async saveStyleTemplate(payload: {
    book: string;
    polarity: 'positive' | 'negative';
    text: string;
    tag?: string;
    note?: string;
    chapterKey?: string;
  }): Promise<{ ok: boolean; polarity: string; relPath: string; duplicate: boolean; message: string; promptContext?: import('../types/studio').PromptContextData }> {
    return this.callHttp('/api/style-template', { method: 'POST', body: JSON.stringify(payload) });
  }

  async quickAddBookTerm(payload: {
    book: string;
    term: string;
    mode: 'allowlist' | 'ban';
    category?: string;
  }): Promise<{ ok: boolean; mode: string; term: string; config: import('../types/studio').BookConfig; message: string }> {
    return this.callHttp('/api/book-config/quick-term', { method: 'POST', body: JSON.stringify(payload) });
  }

  async appendQuickBookNote(payload: {
    book: string;
    target: 'story_bible' | 'character_voices';
    sectionTitle?: string;
    characterName?: string;
    quote: string;
    note?: string;
    chapterKey?: string;
  }): Promise<{ ok: boolean; relPath: string; message: string; promptContext?: import('../types/studio').PromptContextData }> {
    return this.callHttp('/api/book-note/append', { method: 'POST', body: JSON.stringify(payload) });
  }

  async readSnapshot(book: string, id: string): Promise<SnapshotSummary & { content: string }> {
    return this.callHttp(`/api/snapshots/read?book=${encodeURIComponent(book)}&id=${encodeURIComponent(id)}`);
  }

  async auditBook(book: string, group: 'finals' | 'drafts' = 'finals'): Promise<{ book: string; group: string; rows: BookAuditRow[] }> {
    if (IS_MCP) return this.callMcp('studio_app_book_audit', { book, group });
    return this.callHttp('/api/book/audit', { method: 'POST', body: JSON.stringify({ book, group }) });
  }

  async suggestStoryBible(payload: { book: string; chapterKey: string; content: string }): Promise<{ ok: boolean; summary: string; patch: string }> {
    return this.callHttp('/api/story-bible/suggest', { method: 'POST', body: JSON.stringify(payload) });
  }

  async distillExpressionLog(book: string): Promise<{ ok: boolean; rules: string }> {
    return this.callHttp('/api/expression-log/distill', { method: 'POST', body: JSON.stringify({ book }) });
  }

  async copyText(text: string): Promise<boolean> {
    if (window.electronAPI?.writeClipboard) return window.electronAPI.writeClipboard(text);
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  async openExternal(url: string) {
    if (window.electronAPI?.openExternal) return window.electronAPI.openExternal(url);
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  }

  async pickDirectory(defaultPath?: string) {
    if (window.electronAPI?.pickDirectory) return window.electronAPI.pickDirectory(defaultPath);
    return null;
  }

  async openAgyLogin() {
    if (window.electronAPI?.openAgyLogin) return window.electronAPI.openAgyLogin();
    return { ok: false, error: '请在独立桌面版中使用终端登录按钮，或手动在 PowerShell 运行 agy login。' };
  }

  async openGeminiWindow(opts?: { url?: string; book?: string }) {
    if (window.electronAPI?.openGeminiWindow) return window.electronAPI.openGeminiWindow(opts);
    window.open(opts?.url || 'https://gemini.google.com/app', '_blank', 'noopener,noreferrer');
    return { ok: true };
  }

  async applyGeminiProxy(opts: { mode: 'system' | 'custom'; proxyUrl: string }) {
    if (window.electronAPI?.applyGeminiProxy) return window.electronAPI.applyGeminiProxy(opts);
    return { ok: true };
  }

  async getGeminiNetDiag(): Promise<GeminiNetDiag | null> {
    if (window.electronAPI?.getGeminiNetDiag) return window.electronAPI.getGeminiNetDiag();
    return null;
  }

  async openGeminiDevTools() {
    if (window.electronAPI?.openGeminiDevTools) return window.electronAPI.openGeminiDevTools();
    return { ok: false };
  }
}

export const studio = new StudioTransport();
