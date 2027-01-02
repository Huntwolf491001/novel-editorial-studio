import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import {
  ArrowLeft,
  Bot,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FolderInput,
  Globe,
  Library,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCw,
  Send,
  Settings2,
  Sparkles,
  Square,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  AgyStatus,
  AgyUsageData,
  BookDialogs,
  DialogItem,
  EditorEngine,
  LearningSummary,
  PromptContextData,
  QuickPromptItem,
  RelayStatus,
  WebHistoryLinkItem,
} from '../types/studio';
import { toGroupedModelSelectOptions } from '../lib/models';
import { AppleSelect } from './AppleSelect';
import {
  buildClickNewChatScript,
  buildEnsurePreferredModelScript,
  buildExtractFullTranscriptScript,
  buildExtractLatestReplyScript,
  buildFillPromptScript,
  buildInspectWebGenerationScript,
  buildScanHistoryLinksScript,
} from '../lib/geminiWebScripts';
import { IS_MCP, studio } from '../lib/transport';
import { MarkdownMessage } from './MarkdownMessage';

export interface RightAiDockHandle {
  scanWebHistory: () => Promise<WebHistoryLinkItem[]>;
  syncCurrentWebChat: () => Promise<{ syncedCount: number; title?: string }>;
  extractEditorWebTranscript: () => Promise<{ role: 'user' | 'assistant'; text: string }[]>;
  fillWebPrompt: (prompt: string, autoSend?: boolean) => Promise<boolean>;
  navigateWeb: (url: string) => void;
  navigateEditorWeb: (url: string) => void;
}

interface RightAiDockProps {
  visible: boolean;
  width: number;
  activeBook: string;
  activeChapterKey: string;
  dialogs: BookDialogs | null;
  streamingAg: string;
  streamingGm: string;
  relayStatus: RelayStatus;
  agyStatus?: AgyStatus;
  agyUsage?: AgyUsageData | null;
  onRefreshAgyUsage?: () => Promise<void>;
  kbSummary?: { mountedGlobalCount: number; privateDocCount: number; totalDocs: number };
  onOpenKnowledge?: () => void;
  agyModel: string;
  orchestratorSummary?: string;
  onChangeAgyModel: (model: string) => void;
  editorEngine?: EditorEngine;
  deepseekModel?: string;
  hasDeepseekApiKey?: boolean;
  onChangeEditorEngine?: (engine: EditorEngine) => void;
  onChangeDeepseekModel?: (model: string) => void;
  onOpenHandoff?: (defaultTarget?: EditorEngine) => void;
  onResumeEditorWeb?: (text: string) => void;
  pendingEditorWebFill?: { prompt: string; autoSend?: boolean; openFreshChat?: boolean; kind?: string; at: number } | null;
  onClearPendingEditorWebFill?: () => void;
  geminiMode: 'agy_clean' | 'api' | 'web';
  geminiWebPreferredModel?: string;
  autoRelay: boolean;
  defaultCleanChat?: boolean;
  quotaMode: 'mode1' | 'mode2';
  quickPrompts: QuickPromptItem[];
  promptContext?: PromptContextData | null;
  onChangeGeminiMode: (mode: 'agy_clean' | 'api' | 'web') => void;
  onToggleAutoRelay: () => void;
  onStartRelay: (opts: {
    userRequest: string;
    autoNewChapter?: boolean;
    cleanChat: boolean;
    templateMode: string;
    quotaMode: 'mode1' | 'mode2';
    selectedCharacterIds: string[];
  }) => void;
  onConfirmPrompt?: (opts: { chapterKey: string; writerPrompt: string; cleanChat: boolean }) => void;
  nextChapterInfo?: { num: number; chapterKey: string; label: string } | null;
  activeIsDraft?: boolean;
  onSendDirect: (lane: 'antigravity' | 'gemini', msg: string) => void;
  onResumeWebGemini: (text: string) => void;
  onRequestPasteGemini: () => void;
  onLoadToEditor: (content: string) => void;
  onDiffWithEditor: (content: string) => void;
  onApplyBiblePatch?: (patch: { chapterKey: string; patch: string }) => void;
  syncEditorContext: boolean;
  onToggleSyncEditorContext: () => void;
  liveEditorSummary: { relPath: string; isFinal: boolean; changedCount: number; dirty: boolean };
  onAnalyzeEditImpact: () => void;
  analyzingImpact: boolean;
  onRequestCreateDialog: (lane: 'antigravity' | 'gemini', webUrl?: string) => void;
  onRequestRenameDialog: (lane: 'antigravity' | 'gemini', dlg: DialogItem) => void;
  onRequestDeleteDialog: (lane: 'antigravity' | 'gemini', dlg: DialogItem) => void;
  onRequestBookmarkWeb: (title: string, url: string) => void;
  onAbort: () => void;
  onDialogsChanged: (dialogs: BookDialogs, msg?: string) => void;
  onOpenTransfer: (lane: 'antigravity' | 'gemini', initialTab?: 'gemini_web' | 'desktop' | 'cli' | 'paste') => void;
  onOpenSettings: () => void;
  onToast: (msg: string) => void;
  forceTab?: 'antigravity' | 'gemini' | null;
  onClearForceTab?: () => void;
  pendingWebFill?: { prompt: string; autoSend?: boolean; cleanChat?: boolean; at: number } | null;
  onClearPendingWebFill?: () => void;
}

export const RightAiDock = forwardRef<RightAiDockHandle, RightAiDockProps>(function RightAiDock(
  {
    visible,
    width,
    activeBook,
    activeChapterKey,
    dialogs,
    streamingAg,
    streamingGm,
    relayStatus,
    agyStatus,
    agyUsage,
    onRefreshAgyUsage,
    kbSummary,
    onOpenKnowledge,
    agyModel,
    orchestratorSummary,
    onChangeAgyModel,
    editorEngine = 'antigravity',
    deepseekModel = 'deepseek-chat',
    hasDeepseekApiKey = false,
    onChangeEditorEngine,
    onChangeDeepseekModel,
    onOpenHandoff,
    onResumeEditorWeb,
    pendingEditorWebFill,
    onClearPendingEditorWebFill,
    geminiMode,
    geminiWebPreferredModel = '',
    autoRelay,
    defaultCleanChat = false,
    quotaMode,
    quickPrompts,
    promptContext,
    onChangeGeminiMode,
    onToggleAutoRelay,
    onStartRelay,
    onConfirmPrompt,
    nextChapterInfo,
    activeIsDraft = false,
    onSendDirect,
    onResumeWebGemini,
    onRequestPasteGemini,
    onLoadToEditor,
    onDiffWithEditor,
    onApplyBiblePatch,
    syncEditorContext,
    onToggleSyncEditorContext,
    liveEditorSummary,
    onAnalyzeEditImpact,
    analyzingImpact,
    onRequestCreateDialog,
    onRequestRenameDialog,
    onRequestDeleteDialog,
    onRequestBookmarkWeb,
    onAbort,
    onDialogsChanged,
    onOpenTransfer,
    onOpenSettings,
    onToast,
    forceTab,
    onClearForceTab,
    pendingWebFill,
    onClearPendingWebFill,
  },
  ref
) {
  const [tab, setTab] = useState<'antigravity' | 'gemini'>('antigravity');
  const [input, setInput] = useState('');
  const [composerMode, setComposerMode] = useState<'chat' | 'draft'>(activeIsDraft ? 'chat' : 'draft');
  const [draftTarget, setDraftTarget] = useState<'next' | 'current'>('next');
  const [confirmPromptDraft, setConfirmPromptDraft] = useState('');

  useEffect(() => {
    if (!activeIsDraft) setDraftTarget('next');
  }, [activeIsDraft]);
  const autoRelayRef = useRef(autoRelay);
  autoRelayRef.current = autoRelay;

  useEffect(() => {
    if (relayStatus.stage === 'waiting_prompt_confirm' && relayStatus.pendingPromptConfirm?.writerPrompt) {
      setConfirmPromptDraft(relayStatus.pendingPromptConfirm.writerPrompt);
    }
  }, [relayStatus.stage, relayStatus.pendingPromptConfirm?.writerPrompt]);

  useEffect(() => {
    if (!autoRelay || relayStatus.stage === 'idle' || relayStatus.stage === 'done' || relayStatus.stage === 'error') {
      stopWebCompletionWatch();
      stopEditorWebCompletionWatch();
    }
  }, [autoRelay, relayStatus.stage]);
  const [showCapsule, setShowCapsule] = useState(false);
  const [templateMode, setTemplateMode] = useState('auto');
  const [localQuota, setLocalQuota] = useState<'mode1' | 'mode2'>(quotaMode);
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);
  const [webviewUrl, setWebviewUrl] = useState('https://gemini.google.com/app');
  const [webviewEverMounted, setWebviewEverMounted] = useState(geminiMode === 'web');
  const [webAutoWatch, setWebAutoWatch] = useState<'idle' | 'watching'>('idle');
  const [showQuotaPopover, setShowQuotaPopover] = useState(false);
  const [refreshingQuota, setRefreshingQuota] = useState(false);
  const [webComposerOpen, setWebComposerOpen] = useState(false);
  const [showWebMoreMenu, setShowWebMoreMenu] = useState(false);
  const [editorWebviewUrl, setEditorWebviewUrl] = useState('https://gemini.google.com/app');
  const [editorWebviewEverMounted, setEditorWebviewEverMounted] = useState(editorEngine === 'gemini_web');
  const [editorAutoWatch, setEditorAutoWatch] = useState<'idle' | 'watching'>('idle');
  const [showEditorWebMoreMenu, setShowEditorWebMoreMenu] = useState(false);
  const quotaWrapRef = useRef<HTMLDivElement | null>(null);
  const webMoreWrapRef = useRef<HTMLDivElement | null>(null);
  const editorWebMoreWrapRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const webviewRef = useRef<any>(null);
  const editorWebviewRef = useRef<any>(null);
  const initialWebUrlRef = useRef<string>('https://gemini.google.com/app');
  const initialEditorWebUrlRef = useRef<string>('https://gemini.google.com/app');
  const lastNavigatedDialogIdRef = useRef<string>('');
  const lastAutoFilledRef = useRef<string>('');
  const lastEditorAutoFilledRef = useRef<string>('');
  const webWatchTimerRef = useRef<number | null>(null);
  const editorWatchTimerRef = useRef<number | null>(null);
  const editorWebviewMountedRef = useRef<boolean>(editorEngine === 'gemini_web');

  const waitForWebviewInputReady = async (wvRef: { current: any }, timeoutMs = 15000): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (wvRef.current?.executeJavaScript) {
        const ready = await wvRef.current
          .executeJavaScript(
            `Boolean(document.querySelector('rich-textarea div[contenteditable="true"], .ql-editor[contenteditable="true"], div[contenteditable="true"][role="textbox"], textarea'))`
          )
          .catch(() => false);
        if (ready) return true;
      }
      await new Promise((r) => setTimeout(r, 350));
    }
    return false;
  };

  const stopEditorWebCompletionWatch = () => {
    if (editorWatchTimerRef.current !== null) {
      window.clearInterval(editorWatchTimerRef.current);
      editorWatchTimerRef.current = null;
    }
    setEditorAutoWatch('idle');
  };

  useEffect(() => () => stopEditorWebCompletionWatch(), []);

  useEffect(() => {
    if (editorEngine === 'gemini_web') {
      setEditorWebviewEverMounted(true);
      editorWebviewMountedRef.current = true;
    }
  }, [editorEngine]);

  useEffect(() => {
    if (!showEditorWebMoreMenu) return;
    const onDocDown = (e: MouseEvent) => {
      if (editorWebMoreWrapRef.current && !editorWebMoreWrapRef.current.contains(e.target as Node)) {
        setShowEditorWebMoreMenu(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [showEditorWebMoreMenu]);

  const startEditorWebCompletionWatch = (baselineCount: number, baselineText: string) => {
    stopEditorWebCompletionWatch();
    if (!editorWebviewRef.current?.executeJavaScript) return;
    setEditorAutoWatch('watching');
    let ticks = 0;
    let lastSeen = '';
    let stableTicks = 0;
    let sawNewReply = false;

    editorWatchTimerRef.current = window.setInterval(async () => {
      if (!autoRelayRef.current) {
        stopEditorWebCompletionWatch();
        return;
      }
      ticks++;
      if (ticks > 200) {
        stopEditorWebCompletionWatch();
        onToast('监听 Gemini 编审网页回复超时，可点「② 抓回」手动回传');
        return;
      }
      if (!editorWebviewRef.current?.executeJavaScript) {
        stopEditorWebCompletionWatch();
        return;
      }
      const state = await editorWebviewRef.current
        .executeJavaScript(buildInspectWebGenerationScript())
        .catch(() => null);
      if (!state) return;
      const text = String(state.latestText || '').trim();
      if (state.responseCount > baselineCount || (text.length > 0 && text !== baselineText)) sawNewReply = true;
      if (!sawNewReply || !text) return;
      if (text === lastSeen && !state.isGenerating && text.length >= 4) {
        stableTicks++;
      } else {
        lastSeen = text;
        stableTicks = 0;
      }
      if ((state.hasDoneActions && stableTicks >= 2) || stableTicks >= 3) {
        stopEditorWebCompletionWatch();
        onToast('Gemini 编审网页已回复完毕，正在自动合入补丁/结论…');
        onResumeEditorWeb?.(text);
      }
    }, 1500);
  };

  const stopWebCompletionWatch = () => {
    if (webWatchTimerRef.current !== null) {
      window.clearInterval(webWatchTimerRef.current);
      webWatchTimerRef.current = null;
    }
    setWebAutoWatch('idle');
  };

  useEffect(() => () => stopWebCompletionWatch(), []);

  useEffect(() => {
    if (!showWebMoreMenu) return;
    const onDocDown = (e: MouseEvent) => {
      if (webMoreWrapRef.current && !webMoreWrapRef.current.contains(e.target as Node)) {
        setShowWebMoreMenu(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    return () => window.removeEventListener('mousedown', onDocDown);
  }, [showWebMoreMenu]);

  const startWebCompletionWatch = (baselineCount: number, baselineText: string) => {
    stopWebCompletionWatch();
    if (!webviewRef.current?.executeJavaScript) return;
    setWebAutoWatch('watching');
    let ticks = 0;
    let lastSeen = '';
    let stableTicks = 0;
    let sawNewReply = false;

    webWatchTimerRef.current = window.setInterval(async () => {
      if (!autoRelayRef.current) {
        stopWebCompletionWatch();
        return;
      }
      ticks++;
      if (ticks > 200) {
        stopWebCompletionWatch();
        onToast('监听 Gemini 网页回复超时，可点「② 抓回」手动回传');
        return;
      }
      if (!webviewRef.current?.executeJavaScript) {
        stopWebCompletionWatch();
        return;
      }
      const state = await webviewRef.current
        .executeJavaScript(buildInspectWebGenerationScript())
        .catch(() => null);
      if (!state) return;

      const text = String(state.latestText || '').trim();
      if (
        state.responseCount > baselineCount ||
        (text.length > 0 && text !== baselineText)
      ) {
        sawNewReply = true;
      }
      if (!sawNewReply || !text) return;

      if (text === lastSeen && !state.isGenerating && text.length >= 20) {
        stableTicks++;
      } else {
        lastSeen = text;
        stableTicks = 0;
      }

      if ((state.hasDoneActions && stableTicks >= 2) || stableTicks >= 6) {
        stopWebCompletionWatch();
        const cjkCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
        onToast(`Gemini 网页版已生成完毕（约 ${cjkCount} 字），正在自动转回审查…`);
        onResumeWebGemini(text);
      }
    }, 1500);
  };

  useEffect(() => {
    if (geminiMode === 'web') setWebviewEverMounted(true);
  }, [geminiMode]);

  useEffect(() => {
    if (!showQuotaPopover) return;
    const onDown = (e: MouseEvent) => {
      if (quotaWrapRef.current && !quotaWrapRef.current.contains(e.target as Node)) {
        setShowQuotaPopover(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowQuotaPopover(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [showQuotaPopover]);

  useEffect(() => {
    setLocalQuota(quotaMode);
  }, [quotaMode]);

  useEffect(() => {
    if (forceTab) {
      setTab(forceTab);
      onClearForceTab?.();
    }
  }, [forceTab, onClearForceTab]);

  useEffect(() => {
    if (relayStatus.stage === 'gemini_writing' || relayStatus.stage === 'waiting_gemini_web') {
      setTab('gemini');
    } else if (
      relayStatus.stage === 'antigravity_prompting' ||
      relayStatus.stage === 'antigravity_auditing' ||
      relayStatus.stage === 'antigravity_verifying' ||
      relayStatus.stage === 'waiting_editor_web'
    ) {
      setTab('antigravity');
    }
  }, [relayStatus.stage]);

  const agList: DialogItem[] = dialogs?.antigravity || [];
  const gmList: DialogItem[] = dialogs?.gemini || [];
  const activeAg = agList.find((d) => d.id === dialogs?.activeAntigravityId) || agList[0] || null;
  const activeGm = gmList.find((d) => d.id === dialogs?.activeGeminiId) || gmList[0] || null;

  const activeDialog = tab === 'antigravity' ? activeAg : activeGm;
  const laneDialogs = tab === 'antigravity' ? agList : gmList;
  const msgs = activeDialog?.messages || [];
  const streaming = tab === 'antigravity' ? streamingAg : streamingGm;

  useEffect(() => {
    if (scrollRef.current && !(tab === 'gemini' && geminiMode === 'web')) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [msgs.length, streamingAg, streamingGm, tab, geminiMode, activeDialog?.id]);

  // Navigate webview ONLY when the active bookmarked dialog ID actually changes
  // (NOT when switching back and forth between Antigravity and Gemini tabs!)
  useEffect(() => {
    if (!activeGm?.webUrl) return;
    if (lastNavigatedDialogIdRef.current === activeGm.id) return;
    lastNavigatedDialogIdRef.current = activeGm.id;
    setWebviewUrl(activeGm.webUrl);
    if (!webviewEverMounted) {
      initialWebUrlRef.current = activeGm.webUrl;
      return;
    }
    if (webviewRef.current?.loadURL) {
      try {
        const cur = webviewRef.current.getURL?.() || '';
        if (cur.split('#')[0].split('?')[0] !== activeGm.webUrl.split('#')[0].split('?')[0]) {
          webviewRef.current.loadURL(activeGm.webUrl).catch(() => {});
        }
      } catch {
        // webview may not be ready yet
      }
    }
  }, [activeGm?.id, activeGm?.webUrl, webviewEverMounted]);

  const fillPromptInWebview = async (prompt: string, autoSend = false): Promise<{ ok: boolean; sent?: boolean }> => {
    if (!prompt) return { ok: false, sent: false };
    if (webviewRef.current?.executeJavaScript) {
      try {
        const res = await webviewRef.current.executeJavaScript(buildFillPromptScript(prompt, autoSend));
        if (res?.ok) return { ok: true, sent: Boolean(res.sent) };
      } catch {
        // ignore
      }
    }
    await studio.copyText(prompt);
    return { ok: false, sent: false };
  };

  useImperativeHandle(ref, () => ({
    scanWebHistory: async () => {
      if (!webviewRef.current?.executeJavaScript) return [];
      const list = await webviewRef.current.executeJavaScript(buildScanHistoryLinksScript());
      return Array.isArray(list) ? list : [];
    },
    syncCurrentWebChat: async () => {
      if (!webviewRef.current?.executeJavaScript) throw new Error('内嵌 Gemini 网页尚未就绪');
      const webUrl = webviewRef.current.getURL?.() || webviewUrl;
      const title = (webviewRef.current.getTitle?.() || '').replace(/\s*[-–|]\s*Google Gemini.*$/i, '').trim();
      const messages = await webviewRef.current.executeJavaScript(buildExtractFullTranscriptScript());
      if (!Array.isArray(messages) || messages.length === 0) {
        throw new Error('未提取到对话消息，请先在网页中打开一条历史对话');
      }
      const res = await studio.syncWebHistory({
        book: activeBook,
        dialogId: activeGm?.webUrl ? activeGm.id : undefined,
        title,
        webUrl,
        messages,
      });
      return { syncedCount: res.syncedCount, title: res.dialog.title };
    },
    fillWebPrompt: async (prompt: string, autoSend?: boolean) => (await fillPromptInWebview(prompt, autoSend)).ok,
    extractEditorWebTranscript: async () => {
      if (!editorWebviewRef.current?.executeJavaScript) return [];
      const messages = await editorWebviewRef.current.executeJavaScript(buildExtractFullTranscriptScript()).catch(() => []);
      return Array.isArray(messages) ? messages : [];
    },
    navigateWeb: (url: string) => {
      setWebviewUrl(url);
      if (webviewRef.current?.loadURL) {
        webviewRef.current.loadURL(url).catch(() => {});
      }
    },
    navigateEditorWeb: (url: string) => {
      setEditorWebviewUrl(url);
      if (editorWebviewRef.current?.loadURL) {
        editorWebviewRef.current.loadURL(url).catch(() => {});
      }
    },
  }));

  const preferredWebModelRef = useRef(geminiWebPreferredModel);
  useEffect(() => {
    preferredWebModelRef.current = geminiWebPreferredModel;
  }, [geminiWebPreferredModel]);

  const ensurePreferredWebModel = async (targetRef: React.MutableRefObject<any>) => {
    const preferred = String(preferredWebModelRef.current || '').trim();
    if (!preferred || !targetRef.current?.executeJavaScript) return;
    try {
      await targetRef.current.executeJavaScript(buildEnsurePreferredModelScript(preferred));
    } catch {
      // non-fatal best-effort model switcher
    }
  };

  const openFreshWebChatSpa = async (
    targetRef: React.MutableRefObject<any>,
    setUrl: (url: string) => void
  ) => {
    const wv = targetRef.current;
    if (!wv) return;
    const curUrl = String(wv.getURL?.() || '');
    const isOnGemini = /^https:\/\/gemini\.google\.com\//i.test(curUrl);
    if (isOnGemini && wv.executeJavaScript) {
      const res = await wv.executeJavaScript(buildClickNewChatScript()).catch(() => null);
      if (res?.ok) {
        await ensurePreferredWebModel(targetRef);
        return;
      }
    }
    if (wv.loadURL && !/^https:\/\/gemini\.google\.com\/app\/?$/i.test(curUrl.split('?')[0].split('#')[0])) {
      setUrl('https://gemini.google.com/app');
      await wv.loadURL('https://gemini.google.com/app').catch(() => {});
    }
  };

  useEffect(() => {
    if (!pendingWebFill?.prompt) return;
    setTab('gemini');
    if (geminiMode === 'web') {
      const key = `${pendingWebFill.at}_${pendingWebFill.prompt.length}`;
      if (lastAutoFilledRef.current !== key) {
        lastAutoFilledRef.current = key;
        const shouldAutoSend = Boolean(pendingWebFill.autoSend);
        const shouldClean = Boolean(pendingWebFill.cleanChat);
        const runWriterFill = async () => {
          if (shouldClean) {
            await openFreshWebChatSpa(webviewRef, setWebviewUrl);
          }
          const ready = await waitForWebviewInputReady(webviewRef, 15000);
          if (!ready) {
            await studio.copyText(pendingWebFill.prompt);
            onToast('Gemini 网页输入框尚未就绪，Prompt 已复制到剪贴板');
            return;
          }
          await ensurePreferredWebModel(webviewRef);
          const snap = webviewRef.current?.executeJavaScript
            ? await webviewRef.current.executeJavaScript(buildInspectWebGenerationScript()).catch(() => null)
            : null;
          const baseCount = Number(snap?.responseCount || 0);
          const baseText = String(snap?.latestText || '').trim();
          const res = await fillPromptInWebview(pendingWebFill.prompt, shouldAutoSend);
          if (res.sent && autoRelayRef.current) {
            onToast('已自动发送到 Gemini 网页版，生成完成后将自动回传审查');
            startWebCompletionWatch(baseCount, baseText);
          } else if (res.ok && shouldAutoSend && autoRelayRef.current) {
            onToast('已填入输入框，未检测到发送键，请点发送（发后会自动抓取回传）');
            startWebCompletionWatch(baseCount, baseText);
          } else if (res.ok) {
            onToast('已填入 Gemini 网页输入框，检查后点击发送');
          } else {
            onToast('未找到输入框，已复制到剪贴板');
          }
        };
        setTimeout(runWriterFill, 350);
      }
    }
    onClearPendingWebFill?.();
  }, [pendingWebFill, geminiMode, autoRelay]);

  const isElectron = Boolean(window.electronAPI?.isElectron);
  const showWebview = tab === 'gemini' && geminiMode === 'web';
  const showEditorWebview = tab === 'antigravity' && editorEngine === 'gemini_web';
  const anyWebviewActive = showWebview || showEditorWebview;

  // Handle incoming SSE editor-web-fill events (auto-open fresh chat if needed -> fill -> send -> watch -> resume)
  useEffect(() => {
    if (!pendingEditorWebFill?.prompt) return;
    setTab('antigravity');
    setEditorWebviewEverMounted(true);
    const key = `${pendingEditorWebFill.at}_${pendingEditorWebFill.prompt.length}`;
    if (lastEditorAutoFilledRef.current !== key) {
      lastEditorAutoFilledRef.current = key;
      const shouldAutoSend = Boolean(pendingEditorWebFill.autoSend);
      const shouldOpenFresh = Boolean(pendingEditorWebFill.openFreshChat);
      const runFill = async () => {
        const alreadyMounted = editorWebviewMountedRef.current;
        if (shouldOpenFresh && alreadyMounted) {
          await openFreshWebChatSpa(editorWebviewRef, setEditorWebviewUrl);
        }
        const ready = await waitForWebviewInputReady(editorWebviewRef, 15000);
        editorWebviewMountedRef.current = true;
        if (!ready) {
          await studio.copyText(pendingEditorWebFill.prompt);
          onToast('编审网页尚未加载完成，交接内容已复制到剪贴板');
          return;
        }
        await ensurePreferredWebModel(editorWebviewRef);
        const snap = editorWebviewRef.current?.executeJavaScript
          ? await editorWebviewRef.current.executeJavaScript(buildInspectWebGenerationScript()).catch(() => null)
          : null;
        const baseCount = Number(snap?.responseCount || 0);
        const baseText = String(snap?.latestText || '').trim();
        let filled = false;
        let sent = false;
        if (editorWebviewRef.current?.executeJavaScript) {
          const res = await editorWebviewRef.current
            .executeJavaScript(buildFillPromptScript(pendingEditorWebFill.prompt, shouldAutoSend))
            .catch(() => null);
          filled = Boolean(res?.ok);
          sent = Boolean(res?.sent);
        }
        if (sent && autoRelay) {
          onToast('已自动发往 Gemini 编审网页，回复完成后自动合入补丁！');
          startEditorWebCompletionWatch(baseCount, baseText);
        } else if (filled && shouldAutoSend) {
          onToast('已填入编审网页，请点击发送（发后会自动抓回补丁）');
          startEditorWebCompletionWatch(baseCount, baseText);
        } else if (filled) {
          onToast('已填入 Gemini 编审网页，检查后点击发送');
        } else {
          await studio.copyText(pendingEditorWebFill.prompt);
          onToast('编审网页输入框未就绪，内容已复制到剪贴板');
        }
      };
      setTimeout(runFill, 450);
    }
    onClearPendingEditorWebFill?.();
  }, [pendingEditorWebFill, autoRelay]);

  const fillEditorWebviewPromptBtn = async () => {
    const prompt = relayStatus.pendingEditorPrompt || msgs.slice().reverse().find((m) => m.role === 'user')?.text || '';
    if (!prompt) {
      onToast('当前没有可填入编审网页的指令');
      return;
    }
    if (editorWebviewRef.current?.executeJavaScript) {
      const res = await editorWebviewRef.current.executeJavaScript(buildFillPromptScript(prompt, false)).catch(() => null);
      if (res?.ok) {
        onToast('已填入 Gemini 编审网页输入框，检查后点击发送');
        return;
      }
    }
    await studio.copyText(prompt);
    onToast('未找到输入框，已复制到剪贴板');
  };

  const grabEditorWebviewReplyAndResume = async () => {
    if (!editorWebviewRef.current?.executeJavaScript) {
      onToast('编审网页尚未就绪');
      return;
    }
    const text = await editorWebviewRef.current.executeJavaScript(buildExtractLatestReplyScript()).catch(() => '');
    if (!text) {
      onToast('未检测到 Gemini 编审网页最新回复');
      return;
    }
    onResumeEditorWeb?.(text);
    onToast('已抓回编审网页回复，正在处理…');
  };

  const handleSelectDialog = async (dialogId: string) => {
    try {
      const res = await studio.selectDialog({ book: activeBook, lane: tab, dialogId });
      onDialogsChanged(res.dialogs);
      if (tab === 'gemini' && geminiMode === 'web' && res.dialog.webUrl) {
        setWebviewUrl(res.dialog.webUrl);
        if (webviewRef.current?.loadURL) webviewRef.current.loadURL(res.dialog.webUrl).catch(() => {});
      }
    } catch (err) {
      onToast(`切换对话框失败：${(err as Error).message}`);
    }
  };

  const handleBookmarkGeminiWeb = () => {
    let curUrl = 'https://gemini.google.com/app';
    let curTitle = '';
    try {
      curUrl = webviewRef.current?.getURL?.() || curUrl;
      curTitle = (webviewRef.current?.getTitle?.() || '').replace(/\s*[-–|]\s*Google Gemini.*$/i, '').trim();
    } catch {
      // ignore
    }
    onRequestBookmarkWeb(curTitle, curUrl);
  };

  const handleRelaySubmit = () => {
    const trimmed = input.trim();
    if (!trimmed) return;
    onStartRelay({
      userRequest: trimmed,
      autoNewChapter: draftTarget === 'next' || !activeIsDraft,
      cleanChat: Boolean(defaultCleanChat),
      templateMode,
      quotaMode: localQuota,
      selectedCharacterIds: selectedCharIds,
    });
    setInput('');
  };

  const handleDirectSubmit = () => {
    const trimmed = input.trim();
    if (!trimmed) return;
    onSendDirect(tab, trimmed);
    setInput('');
  };

  const fillWebviewPromptBtn = async () => {
    const prompt = relayStatus.pendingWriterPrompt || msgs.slice().reverse().find((m) => m.role === 'user')?.text || '';
    if (!prompt) {
      onToast('当前没有可填入的 Prompt');
      return;
    }
    const res = await fillPromptInWebview(prompt, false);
    onToast(res.ok ? '已填入 Gemini 网页输入框，检查后点击发送' : '未找到输入框，已复制到剪贴板');
  };

  const grabWebviewReplyAndResume = async () => {
    if (!webviewRef.current?.executeJavaScript) {
      onRequestPasteGemini();
      return;
    }
    const text = await webviewRef.current.executeJavaScript(buildExtractLatestReplyScript()).catch(() => '');
    if (!text) {
      onToast('未自动检测到最新回复，已打开手动粘贴回传框');
      onRequestPasteGemini();
      return;
    }
    onResumeWebGemini(text);
    onToast('已干净抓取 Gemini 回复，正在自动转回反重力审查！');
  };

  const characters = promptContext?.characters || [];

  const activeFamily = /claude|gpt/i.test(agyModel) ? 'claude_gpt' : 'gemini';
  const activeQuotaGroup =
    agyUsage?.groups?.find((g) => g.family === activeFamily) || agyUsage?.groups?.[0] || null;
  const minQuotaPct = activeQuotaGroup
    ? Math.min(activeQuotaGroup.fiveHour?.percent ?? 100, activeQuotaGroup.weekly?.percent ?? 100)
    : null;
  const quotaTone =
    minQuotaPct === null
      ? 'muted'
      : minQuotaPct >= 40
      ? 'ok'
      : minQuotaPct >= 15
      ? 'warn'
      : 'danger';

  const formatResetHint = (resetAt?: string) => {
    if (!resetAt) return '满额';
    const ts = Date.parse(resetAt);
    if (Number.isNaN(ts)) return '';
    const diffMs = ts - Date.now();
    if (diffMs <= 0) return '即将重置';
    const mins = Math.round(diffMs / 60000);
    const d = new Date(ts);
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (mins < 60) return `约 ${mins} 分后 (${hm})`;
    if (mins < 24 * 60) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return `约 ${h}时${m ? `${m}分` : ''}后 (${hm})`;
    }
    return `${d.getMonth() + 1}/${d.getDate()} ${hm} 重置`;
  };

  const handleManualQuotaRefresh = async () => {
    if (!onRefreshAgyUsage || refreshingQuota) return;
    setRefreshingQuota(true);
    try {
      await onRefreshAgyUsage();
    } finally {
      setRefreshingQuota(false);
    }
  };

  return (
    <aside className="right-dock" style={{ width, display: visible ? 'flex' : 'none' }}>
      {/* Minimal Status Strip */}
      <div className="relay-strip">
        <div className="relay-status-line">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            <span className={`dot ${relayStatus.running ? 'dot-pulse' : relayStatus.stage === 'error' ? 'dot-warn' : 'dot-ok'}`} />
            <span title={relayStatus.message}>{relayStatus.message || '就绪'}</span>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 11, color: 'var(--text-secondary)' }}>
              <span>自动接力</span>
              <input type="checkbox" className="switch-sm" checked={autoRelay} onChange={onToggleAutoRelay} />
            </label>
            {relayStatus.running && (
              <button
                className="btn btn-sm"
                onClick={() => {
                  stopWebCompletionWatch();
                  onAbort();
                }}
              >
                <Square size={10} /> 停止
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Two AI Tabs */}
      <div className="ai-tabs">
        <button className={`ai-tab ${tab === 'antigravity' ? 'active' : ''}`} onClick={() => setTab('antigravity')}>
          <span
            className={`dot ${
              editorEngine === 'deepseek'
                ? hasDeepseekApiKey ? 'dot-ok' : 'dot-warn'
                : editorEngine === 'gemini_web'
                ? 'dot-ok'
                : agyStatus?.installed || IS_MCP ? 'dot-ok' : 'dot-warn'
            }`}
          />
          <Bot size={13} />
          <span>
            {editorEngine === 'deepseek'
              ? 'DeepSeek (编审)'
              : editorEngine === 'gemini_web'
              ? 'Gemini 网页 (编审)'
              : '反重力 (编审)'}
          </span>
        </button>
        <button className={`ai-tab ${tab === 'gemini' ? 'active' : ''}`} onClick={() => setTab('gemini')}>
          <Sparkles size={13} />
          <span>Gemini (执笔)</span>
        </button>
      </div>

      {/* Per-lane Dialog Switcher Row */}
      {!IS_MCP && (
        <div className="ai-subbar" style={{ gap: 4, flexWrap: 'nowrap' }}>
          <AppleSelect
            size="sm"
            style={{ flex: 1, minWidth: 0 }}
            menuMinWidth={220}
            value={activeDialog?.id || ''}
            options={laneDialogs.map((d) => ({
              value: d.id,
              label: d.title,
              hint: String(d.messages?.length || 0),
            }))}
            onChange={(v) => handleSelectDialog(v)}
            title="选择并打开某个独立对话框"
          />
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => onRequestCreateDialog(tab, tab === 'gemini' && geminiMode === 'web' ? 'https://gemini.google.com/app' : '')}
            title="新建独立对话框"
          >
            <Plus size={13} />
          </button>
          {activeDialog && (
            <button className="btn btn-ghost btn-sm" onClick={() => onRequestRenameDialog(tab, activeDialog)} title="重命名当前对话框">
              <Pencil size={12} />
            </button>
          )}
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => onOpenTransfer(tab, tab === 'gemini' ? 'gemini_web' : 'desktop')}
            title={tab === 'gemini' ? '连接 Gemini 网页历史 / 导入记录' : '转移 / 导入已有历史对话'}
          >
            <FolderInput size={12} />
          </button>
          {activeDialog && (
            <button className="btn btn-ghost btn-sm" onClick={() => onRequestDeleteDialog(tab, activeDialog)} title="移除当前对话框">
              <Trash2 size={12} />
            </button>
          )}
        </div>
      )}

      {/* Mode / Model Subbar */}
      <div className="ai-subbar">
        {tab === 'antigravity' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%', flexWrap: 'nowrap', minWidth: 0 }}>
            {!IS_MCP && (
              <AppleSelect
                size="sm"
                style={{ width: 82, flexShrink: 0 }}
                menuMinWidth={130}
                value={editorEngine === 'gemini_web' ? 'gemini_web' : 'antigravity'}
                options={[
                  { value: 'antigravity', label: '反重力' },
                  { value: 'gemini_web', label: '双Web编审' },
                ]}
                onChange={(v) => onChangeEditorEngine?.(v as EditorEngine)}
                title="切换编审引擎（反重力 / 双 Web 模式）"
              />
            )}
            {editorEngine === 'gemini_web' ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'nowrap', marginLeft: 'auto', minWidth: 0 }}>
                <button className="btn btn-ghost btn-sm" style={{ padding: '2px 4px' }} onClick={() => editorWebviewRef.current?.goBack?.()} title="后退">
                  <ArrowLeft size={12} />
                </button>
                <button className="btn btn-ghost btn-sm" style={{ padding: '2px 4px' }} onClick={() => editorWebviewRef.current?.reload?.()} title="刷新">
                  <RotateCw size={11} />
                </button>
                <button className="btn btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={fillEditorWebviewPromptBtn} title="填入最近审校指令">① 填</button>
                <button className="btn btn-primary btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={grabEditorWebviewReplyAndResume} title="抓回回复并自动合入补丁">② 抓回</button>
                <button
                  className="btn btn-sm"
                  style={{ padding: '2px 6px', fontSize: 11 }}
                  onClick={() => onOpenHandoff?.('antigravity')}
                  title="用 DeepSeek 总结当前进度并切回反重力"
                >
                  切回
                </button>
                {editorAutoWatch === 'watching' && (
                  <button
                    className="badge badge-accent"
                    style={{ border: 'none', cursor: 'pointer', padding: '2px 5px', gap: 3 }}
                    onClick={stopEditorWebCompletionWatch}
                    title="正在监听编审网页回复（点击取消）"
                  >
                    <span className="dot dot-pulse" style={{ width: 6, height: 6 }} />
                    监听
                  </button>
                )}
                <div ref={editorWebMoreWrapRef} style={{ position: 'relative', flexShrink: 0 }}>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 4px' }}
                    onClick={() => setShowEditorWebMoreMenu((v) => !v)}
                    title="更多编审网页操作"
                  >
                    <MoreHorizontal size={13} />
                  </button>
                  {showEditorWebMoreMenu && (
                    <div className="menubar-dropdown right" style={{ minWidth: 168 }}>
                      <button
                        className="menubar-item"
                        onClick={() => {
                          setShowEditorWebMoreMenu(false);
                          openFreshWebChatSpa(editorWebviewRef, setEditorWebviewUrl).catch(() => {});
                        }}
                      >
                        <Plus size={13} />
                        <span>新开干净审校页</span>
                      </button>
                      <button
                        className="menubar-item"
                        onClick={() => {
                          setShowEditorWebMoreMenu(false);
                          onOpenHandoff?.('antigravity');
                        }}
                      >
                        <Sparkles size={13} />
                        <span>总结并切回反重力/DeepSeek</span>
                      </button>
                      <button
                        className="menubar-item"
                        onClick={() => {
                          setShowEditorWebMoreMenu(false);
                          studio.openExternal(editorWebviewUrl);
                        }}
                      >
                        <ExternalLink size={13} />
                        <span>外置浏览器打开</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
          <>
            {IS_MCP ? (
              <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>MCP 插件直连</span>
            ) : (
              <AppleSelect
                size="sm"
                style={{ flex: 1, minWidth: 0 }}
                menuMinWidth={240}
                value={agyModel}
                options={toGroupedModelSelectOptions(agyStatus?.models, agyModel)}
                onChange={(v) => onChangeAgyModel(v)}
                title={orchestratorSummary || '切换反重力（编辑）模型'}
              />
            )}
            <button
              className={`btn btn-sm ${minQuotaPct !== null && minQuotaPct <= 15 ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '2px 6px', fontSize: 11, flexShrink: 0 }}
              onClick={() => onOpenHandoff?.()}
              title="额度不够？让 DeepSeek 生成交接总结并无缝切换至 Gemini 网页编审或 DeepSeek"
            >
              接棒
            </button>
            <button
              className="btn btn-ghost btn-sm"
              style={{ padding: '2px 4px', flexShrink: 0 }}
              onClick={onOpenSettings}
              title="模型与交响乐团设置（规划器 / 执行器 / 思考强度）"
            >
              <Settings2 size={13} />
            </button>
            <div style={{ display: 'flex', gap: 4, flexShrink: 0, alignItems: 'center' }}>
              {!IS_MCP && agyStatus?.installed && (
                <div className="quota-wrap" ref={quotaWrapRef}>
                  <button
                    className={`quota-pill ${quotaTone}`}
                    onClick={() => setShowQuotaPopover((v) => !v)}
                    title="查看 Antigravity 实时剩余额度（点击刷新或查看详情）"
                  >
                    {activeQuotaGroup ? (
                      <>
                        <span>5h {activeQuotaGroup.fiveHour ? `${activeQuotaGroup.fiveHour.percent}%` : '-'}</span>
                        <span style={{ opacity: 0.5 }}>·</span>
                        <span>周 {activeQuotaGroup.weekly ? `${activeQuotaGroup.weekly.percent}%` : '-'}</span>
                      </>
                    ) : agyUsage && !agyUsage.ok ? (
                      <span>额度未知</span>
                    ) : (
                      <span>额度…</span>
                    )}
                  </button>
                  {showQuotaPopover && (
                    <div className="quota-popover">
                      <div className="quota-popover-head">
                        <span>Antigravity 实时额度</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          {agyUsage?.fetchedAt && (
                            <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                              {new Date(agyUsage.fetchedAt).toTimeString().slice(0, 5)}
                            </span>
                          )}
                          <button
                            className="btn btn-ghost btn-sm"
                            style={{ padding: 2 }}
                            onClick={handleManualQuotaRefresh}
                            title="立即刷新额度"
                          >
                            <RotateCw size={12} className={refreshingQuota ? 'spin' : ''} />
                          </button>
                        </div>
                      </div>
                      {!agyUsage || (!agyUsage.ok && !agyUsage.groups.length) ? (
                        <div style={{ padding: '10px 4px', fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {agyUsage?.error || '尚未获取额度信息，点击右上角刷新重试。'}
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                          {agyUsage.groups.map((g) => {
                            const isCurrent = g.family === activeFamily;
                            const label =
                              g.family === 'gemini'
                                ? 'Gemini / 交响乐团模型组'
                                : g.family === 'claude_gpt'
                                ? 'Claude / GPT 模型组'
                                : g.name;
                            return (
                              <div key={g.name} className={`quota-group ${isCurrent ? 'current' : ''}`}>
                                <div className="quota-group-title">
                                  <span>{label}</span>
                                  {isCurrent && <span className="badge badge-info" style={{ padding: '0 4px', fontSize: 9.5 }}>当前</span>}
                                </div>
                                {(
                                  [
                                    { key: '5h', label: '5 小时剩余', data: g.fiveHour },
                                    { key: 'wk', label: '本周剩余', data: g.weekly },
                                  ] as const
                                ).map((row) => {
                                  const pct = row.data?.percent ?? null;
                                  const barTone =
                                    pct === null ? 'muted' : pct >= 40 ? 'ok' : pct >= 15 ? 'warn' : 'danger';
                                  return (
                                    <div key={row.key} className="quota-bar-row">
                                      <div className="quota-bar-meta">
                                        <span>{row.label}</span>
                                        <span style={{ fontWeight: 600 }}>{pct !== null ? `${pct}%` : '-'}</span>
                                      </div>
                                      <div className="quota-bar-track">
                                        <div
                                          className={`quota-bar-fill ${barTone}`}
                                          style={{ width: `${pct ?? 0}%` }}
                                        />
                                      </div>
                                      <div className="quota-reset-hint">{formatResetHint(row.data?.resetAt)}</div>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              {!IS_MCP && !agyStatus?.installed && (
                <button className="btn btn-sm" onClick={onOpenSettings}>配置</button>
              )}
              {!IS_MCP && agyStatus?.installed && (
                <button className="btn btn-ghost btn-sm" onClick={() => studio.openAgyLogin()}>登录</button>
              )}
            </div>
          </>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%', flexWrap: 'nowrap', minWidth: 0 }}>
            <AppleSelect
              size="sm"
              style={{ width: 78, flexShrink: 0 }}
              menuMinWidth={120}
              value={geminiMode}
              options={[
                { value: 'agy_clean', label: '干净agy' },
                { value: 'api', label: 'API' },
                { value: 'web', label: '网页版' },
              ]}
              onChange={(v) => onChangeGeminiMode(v as 'agy_clean' | 'api' | 'web')}
              title="切换 Gemini 接入模式"
            />
            {geminiMode === 'web' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'nowrap', marginLeft: 'auto', minWidth: 0 }}>
                <button className="btn btn-ghost btn-sm" style={{ padding: '2px 4px' }} onClick={() => webviewRef.current?.goBack?.()} title="后退">
                  <ArrowLeft size={12} />
                </button>
                <button className="btn btn-ghost btn-sm" style={{ padding: '2px 4px' }} onClick={() => webviewRef.current?.reload?.()} title="刷新">
                  <RotateCw size={11} />
                </button>
                <button className="btn btn-ghost btn-sm" style={{ padding: '2px 4px' }} onClick={handleBookmarkGeminiWeb} title="收藏当前网页对话 URL">
                  <Star size={12} />
                </button>
                <button className="btn btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={fillWebviewPromptBtn} title="填入最近 Prompt">① 填</button>
                <button className="btn btn-primary btn-sm" style={{ padding: '2px 6px', fontSize: 11 }} onClick={grabWebviewReplyAndResume} title="抓取网页最新回复并回传反重力">② 抓回</button>
                {webAutoWatch === 'watching' && (
                  <button
                    className="badge badge-accent"
                    style={{ border: 'none', cursor: 'pointer', padding: '2px 6px', gap: 3 }}
                    onClick={stopWebCompletionWatch}
                    title="正在监听 Gemini 网页回复，完成后将自动回传（点击取消监听）"
                  >
                    <span className="dot dot-pulse" style={{ width: 6, height: 6 }} />
                    监听中
                  </button>
                )}
                <div ref={webMoreWrapRef} style={{ position: 'relative', flexShrink: 0 }}>
                  <button
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 4px' }}
                    onClick={() => setShowWebMoreMenu((v) => !v)}
                    title="更多网页操作"
                  >
                    <MoreHorizontal size={13} />
                  </button>
                  {showWebMoreMenu && (
                    <div className="menubar-dropdown right" style={{ minWidth: 160 }}>
                      <button
                        className="menubar-item"
                        onClick={() => {
                          setShowWebMoreMenu(false);
                          studio.openGeminiWindow?.({ url: activeGm?.webUrl || webviewUrl, book: activeBook });
                        }}
                      >
                        <Globe size={13} />
                        <span>历史选窗</span>
                      </button>
                      <button
                        className="menubar-item"
                        onClick={() => {
                          setShowWebMoreMenu(false);
                          openFreshWebChatSpa(webviewRef, setWebviewUrl).catch(() => {});
                        }}
                      >
                        <Plus size={13} />
                        <span>新开干净页</span>
                      </button>
                      <button
                        className="menubar-item"
                        onClick={() => {
                          setShowWebMoreMenu(false);
                          studio.openExternal(webviewUrl);
                        }}
                      >
                        <ExternalLink size={13} />
                        <span>外置浏览器打开</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Carryover memory hint */}
      {activeDialog?.carryoverContext && !activeDialog?.carryoverInjected && !(tab === 'gemini' && geminiMode === 'web') && (
        <div className="alert-banner info" style={{ borderRadius: 0, padding: '5px 10px', fontSize: 11 }}>
          已载入历史接续记忆，发下一条消息时会自动带入上下文无缝续聊。
        </div>
      )}

      {/* Main Chat / Persistent Webview Body (never unmounts either webview on tab switch!) */}
      <div style={{ flex: 1, minHeight: 0, position: 'relative', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {isElectron && editorWebviewEverMounted && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              background: '#fff',
              visibility: showEditorWebview ? 'visible' : 'hidden',
              pointerEvents: showEditorWebview ? 'auto' : 'none',
              zIndex: showEditorWebview ? 2 : 0,
            }}
          >
            <webview
              ref={editorWebviewRef}
              src={initialEditorWebUrlRef.current}
              partition="persist:gemini-web"
              allowpopups={'true' as any}
              style={{ flex: 1, width: '100%', border: 'none' }}
            />
          </div>
        )}
        {isElectron && webviewEverMounted && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              background: '#fff',
              visibility: showWebview ? 'visible' : 'hidden',
              pointerEvents: showWebview ? 'auto' : 'none',
              zIndex: showWebview ? 2 : 0,
            }}
          >
            <webview
              ref={webviewRef}
              src={initialWebUrlRef.current}
              partition="persist:gemini-web"
              allowpopups={'true' as any}
              style={{ flex: 1, width: '100%', border: 'none' }}
            />
          </div>
        )}

        {!isElectron && showWebview ? (
          <div style={{ padding: 20, color: 'var(--text-secondary)', fontSize: 12.5 }}>
            当前为浏览器/插件模式，请点击右上角外置浏览器打开并配合 <code>bridge/gemini-web-bridge.user.js</code> 使用。
          </div>
        ) : (
          <div
            className="chat-scroll"
            ref={scrollRef}
            style={{ visibility: showWebview ? 'hidden' : 'visible' }}
          >
          {msgs.length === 0 && !streaming && (
            <div style={{ padding: '36px 12px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12, opacity: 0.65 }}>
              {tab === 'antigravity' ? '暂无对话' : '暂无执笔对话'}
            </div>
          )}

          {msgs.map((m) => (
            <div key={m.id} className={`chat-bubble ${m.role}`}>
              <div className="chat-bubble-head">
                <span>
                  {m.role === 'user'
                    ? m.meta?.from === 'antigravity'
                      ? '反重力自动转发的 Prompt'
                      : '我'
                    : tab === 'antigravity'
                    ? '反重力（编辑）'
                    : 'Gemini（执笔）'}
                </span>
                <span>{m.at ? m.at.slice(11, 16) : ''}</span>
              </div>
              <MarkdownMessage
                text={m.text}
                role={m.role}
                learningSummary={m.meta?.learningSummary as LearningSummary | undefined}
                biblePatch={m.meta?.biblePatch as { chapterKey: string; patch: string } | undefined}
                onCopy={async (txt) => {
                  await studio.copyText(txt);
                  onToast('已复制到剪贴板');
                }}
                onLoadToEditor={onLoadToEditor}
                onDiffWithEditor={onDiffWithEditor}
                onApplyBiblePatch={onApplyBiblePatch}
              />
              {tab === 'gemini' && m.role === 'assistant' && m.text.length > 100 && (
                <div style={{ marginTop: 6, display: 'flex', justifyContent: 'flex-end' }}>
                  <button className="btn btn-sm" onClick={() => onResumeWebGemini(m.text)}>
                    转回反重力审查
                  </button>
                </div>
              )}
            </div>
          ))}

          {streaming && (
            <div className="chat-bubble assistant" style={{ borderColor: 'var(--accent)' }}>
              <div className="chat-bubble-head">
                <span>{tab === 'antigravity' ? '编审正在生成…' : 'Gemini 正在执笔…'}</span>
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{streaming}</div>
            </div>
          )}

          {relayStatus.running && !streaming && relayStatus.stage !== 'waiting_prompt_confirm' && (
            <div className="chat-bubble assistant thinking-bubble">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, color: 'var(--text-secondary)' }}>
                <span className="dot dot-pulse" />
                <span>{relayStatus.message || '正在思考与处理…'}</span>
              </div>
            </div>
          )}

          {relayStatus.stage === 'waiting_prompt_confirm' && relayStatus.pendingPromptConfirm && (
            <div className="chat-bubble assistant" style={{ borderColor: 'var(--accent)' }}>
              <div className="chat-bubble-head">
                <span>确认执笔 Prompt（{relayStatus.pendingPromptConfirm.chapterKey}）</span>
              </div>
              <textarea
                className="textarea"
                rows={7}
                style={{ fontSize: 11.5, lineHeight: 1.5, marginBottom: 6 }}
                value={confirmPromptDraft}
                onChange={(e) => setConfirmPromptDraft(e.target.value)}
              />
              <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                <button className="btn btn-ghost btn-sm" onClick={onAbort}>取消</button>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() =>
                    onConfirmPrompt?.({
                      chapterKey: relayStatus.pendingPromptConfirm!.chapterKey,
                      writerPrompt: confirmPromptDraft,
                      cleanChat: relayStatus.pendingPromptConfirm!.cleanChat,
                    })
                  }
                >
                  确认发往执笔窗口
                </button>
              </div>
            </div>
          )}
        </div>
        )}
      </div>

      {/* Bottom Composer with Collapsible Editorial Capsule */}
      {anyWebviewActive && !webComposerOpen ? (
        <div className="composer-collapsed-bar">
          <button
            className="md-mini-btn"
            style={{ flex: 1, justifyContent: 'flex-start', color: 'var(--text-secondary)' }}
            onClick={() => setWebComposerOpen(true)}
            title="展开本地接力输入框（可一键发反重力生成 Prompt 并填入网页）"
          >
            <ChevronUp size={12} />
            <span>展开接力输入框（自动接力起草 / 编审胶囊）</span>
          </button>
          {onOpenKnowledge && (
            <button className="md-mini-btn" onClick={onOpenKnowledge} title="管理或挂载知识库">
              <Library size={11} />
            </button>
          )}
        </div>
      ) : (
      <div className="composer">
        {anyWebviewActive && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: -2 }}>
            <button
              className="md-mini-btn"
              onClick={() => setWebComposerOpen(false)}
              title="收起输入框，给 Gemini 网页留出更多阅读空间"
            >
              <ChevronDown size={11} />
              <span>收起</span>
            </button>
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
          <button className="md-mini-btn" onClick={() => setShowCapsule((v) => !v)}>
            {showCapsule ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
            <span>编审胶囊（{templateMode === 'auto' ? '自动' : templateMode} · {localQuota === 'mode2' ? '省额度F' : '直出'}）</span>
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {onOpenKnowledge && (
              <button
                className="md-mini-btn"
                onClick={onOpenKnowledge}
                title="管理或挂载知识库（反重力将自动检索）"
              >
                <Library size={11} />
                <span>
                  {kbSummary && kbSummary.totalDocs > 0
                    ? `知识库 ${kbSummary.mountedGlobalCount}库·${kbSummary.totalDocs}条`
                    : '挂载知识库'}
                </span>
              </button>
            )}
          </div>
        </div>

        {showCapsule && (
          <div className="capsule-box">
            <div className="form-grid" style={{ gap: 6 }}>
              <div>
                <label className="field-label" style={{ marginBottom: 2 }}>模板策略</label>
                <AppleSelect
                  size="sm"
                  style={{ width: '100%' }}
                  menuMinWidth={200}
                  value={templateMode}
                  options={[
                    { value: 'auto', label: '自动匹配' },
                    { value: 'A2', label: 'A2 · 同窗口精简续写' },
                    { value: 'A', label: 'A · 五胶囊自包含新开' },
                    { value: 'B', label: 'B · 局部场次重构' },
                    { value: 'C', label: 'C · 干净重写（防P6）' },
                    { value: 'E', label: 'E · 上下半场拆写(2200×2)' },
                  ]}
                  onChange={(v) => setTemplateMode(v)}
                />
              </div>
              <div>
                <label className="field-label" style={{ marginBottom: 2 }}>额度档位</label>
                <AppleSelect
                  size="sm"
                  style={{ width: '100%' }}
                  menuMinWidth={190}
                  value={localQuota}
                  options={[
                    { value: 'mode1', label: '模式一 · 精修直出' },
                    { value: 'mode2', label: '模式二 · 修改单F省额度' },
                  ]}
                  onChange={(v) => setLocalQuota(v as 'mode1' | 'mode2')}
                />
              </div>
            </div>

            {characters.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 3 }}>本场出场角色（留空则带摘要）：</div>
                <div className="chip-row">
                  {characters.slice(0, 14).map((c) => {
                    const on = selectedCharIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        className={`filter-pill ${on ? 'active' : ''}`}
                        style={{ flex: 'none', padding: '1px 7px', fontSize: 10.5 }}
                        onClick={() =>
                          setSelectedCharIds((prev) => (prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]))
                        }
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="composer-mode-bar">
          <div className="effort-pills">
            <button
              className={`effort-pill ${composerMode === 'chat' ? 'active' : ''}`}
              onClick={() => setComposerMode('chat')}
              title="Ctrl+Enter 直接发送给当前栏（对话 / 局部改稿）"
            >
              对话 / 改稿
            </button>
            <button
              className={`effort-pill ${composerMode === 'draft' ? 'active' : ''}`}
              onClick={() => setComposerMode('draft')}
              title="Ctrl+Enter 自动接力起草整章"
            >
              起草{draftTarget === 'next' && nextChapterInfo ? `（${nextChapterInfo.label}）` : '新章'}
            </button>
          </div>
          {composerMode === 'draft' && activeIsDraft && (
            <button
              className="md-mini-btn"
              onClick={() => setDraftTarget((t) => (t === 'next' ? 'current' : 'next'))}
              title="切换起草目标：自动新建下一章 / 重写当前草稿"
            >
              {draftTarget === 'next' ? '目标：新建下章' : '目标：当前草稿'}
            </button>
          )}
        </div>

        <textarea
          className="composer-textarea"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              if (composerMode === 'draft') handleRelaySubmit();
              else handleDirectSubmit();
            }
          }}
          placeholder={
            composerMode === 'draft'
              ? `描述${draftTarget === 'next' && nextChapterInfo ? nextChapterInfo.label : activeChapterKey}要写的剧情…（Ctrl+Enter 自动接力起草）`
              : `与「${tab === 'antigravity' ? '编审' : '执笔'}」对话或提局部修改意见…（Ctrl+Enter 发送）`
          }
        />
        <div className="composer-actions">
          <button
            className="btn btn-primary btn-sm"
            style={{ flex: 1 }}
            disabled={relayStatus.running || !input.trim()}
            onClick={handleRelaySubmit}
          >
            <Sparkles size={13} /> 自动接力起草
          </button>
          <button
            className="btn btn-sm"
            disabled={relayStatus.running || !input.trim()}
            onClick={handleDirectSubmit}
            title={tab === 'gemini' && geminiMode === 'web' ? '直接填入内嵌 Gemini 网页输入框' : `仅发送给当前选中的「${tab === 'antigravity' ? '反重力' : 'Gemini'}」对话框`}
          >
            <Send size={12} /> {tab === 'gemini' && geminiMode === 'web' ? '填入网页' : '仅发当前栏'}
          </button>
        </div>
      </div>
      )}
    </aside>
  );
});
