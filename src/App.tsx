import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BookDialogs,
  BookFileEntry,
  BootstrapData,
  DialogItem,
  EditorEngine,
  PrescanResult,
  QuotaExhaustedEvent,
  RelayStatus,
  ReviewHunk,
  ReviewReadyToFinalize,
  ReviewSession,
  VolumeDef,
} from './types/studio';
import { studio } from './lib/transport';
import { applyStudioTheme } from './lib/theme';
import type { ChapterNode } from './lib/volumes';
import { TopBar } from './components/TopBar';
import { LeftChapterSidebar } from './components/LeftChapterSidebar';
import { CenterEditor } from './components/CenterEditor';
import { RightAiDock, type RightAiDockHandle } from './components/RightAiDock';
import { SettingsModal } from './components/SettingsModal';
import { NewBookModal } from './components/NewBookModal';
import { DialogTransferModal } from './components/DialogTransferModal';
import { PromptDialogModal, type PromptModalState } from './components/PromptDialogModal';
import { RefSplitDrawer } from './components/RefSplitDrawer';
import { VersionDiffModal } from './components/VersionDiffModal';
import { LogFixModal } from './components/LogFixModal';
import { BookAuditModal } from './components/BookAuditModal';
import { SnapshotModal } from './components/SnapshotModal';
import { StoryBiblePatchModal } from './components/StoryBiblePatchModal';
import { KnowledgeBaseModal } from './components/KnowledgeBaseModal';
import { VolumeManagerModal } from './components/VolumeManagerModal';
import { BookPlannerModal } from './components/BookPlannerModal';
import { ImportManuscriptModal } from './components/ImportManuscriptModal';
import { SplitChapterModal } from './components/SplitChapterModal';
import { FinalizeTitleModal } from './components/FinalizeTitleModal';
import { BookPacksModal } from './components/BookPacksModal';
import { HandoffModal } from './components/HandoffModal';

const CJK_RE = /[\u4e00-\u9fff]/g;
function countCjk(text: string) {
  return (text.match(CJK_RE) || []).length;
}

const IDLE_RELAY: RelayStatus = {
  running: false,
  stage: 'idle',
  message: '就绪',
  book: '',
  chapterKey: '',
  updatedAt: null,
};

function mergeReviewHunks(hunks: ReviewHunk[], pendingFallback: 'keep' | 'accept' = 'keep'): string {
  const out: string[] = [];
  for (const h of hunks) {
    if (h.type === 'equal') {
      if (h.newText) out.push(h.newText);
    } else if (h.decision === 'keep') {
      if (h.oldText) out.push(h.oldText);
    } else if (h.decision === 'custom') {
      if (h.customText.trim()) out.push(h.customText.trim());
    } else if (h.decision === 'accept') {
      if (h.newText) out.push(h.newText);
    } else {
      const chosen = pendingFallback === 'accept' ? h.newText : h.oldText;
      if (chosen) out.push(chosen);
    }
  }
  return out.join('\n\n');
}

function autosaveKey(book: string, relPath: string) {
  return `moshu_autosave::${book}::${relPath}`;
}

export default function App() {
  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showLeft, setShowLeft] = useState(() => (typeof window !== 'undefined' ? window.innerWidth > 860 : true));
  const [showRight, setShowRight] = useState(() => (typeof window !== 'undefined' ? window.innerWidth > 760 : true));
  const [leftWidth, setLeftWidth] = useState(268);
  const [rightWidth, setRightWidth] = useState(430);

  const [activeRelPath, setActiveRelPath] = useState('');
  const [liveAiEdit, setLiveAiEdit] = useState<{ relPath: string; editCount: number; stage: 'auditing' | 'verifying' } | null>(null);
  const activeRelPathRef = useRef(activeRelPath);
  const bootRef = useRef(boot);
  const liveAiEditRef = useRef(liveAiEdit);
  useEffect(() => {
    activeRelPathRef.current = activeRelPath;
  }, [activeRelPath]);
  useEffect(() => {
    bootRef.current = boot;
  }, [boot]);
  useEffect(() => {
    liveAiEditRef.current = liveAiEdit;
  }, [liveAiEdit]);

  const [activeChapterKey, setActiveChapterKey] = useState('ch_new');
  const [isFinal, setIsFinal] = useState(false);
  const [isDoc, setIsDoc] = useState(false);
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [baselineContent, setBaselineContent] = useState('');
  const [syncEditorContext, setSyncEditorContext] = useState(true);
  const [analyzingImpact, setAnalyzingImpact] = useState(false);
  const [distillBanner, setDistillBanner] = useState<{ book: string; total: number } | null>(null);
  const [prescan, setPrescan] = useState<PrescanResult | null>(null);
  const [externalUpdateNotice, setExternalUpdateNotice] = useState<string | null>(null);
  const [autosaveDraft, setAutosaveDraft] = useState<{ text: string; at: string } | null>(null);

  const [relayStatus, setRelayStatus] = useState<RelayStatus>(IDLE_RELAY);
  const [streamingAg, setStreamingAg] = useState('');
  const [streamingGm, setStreamingGm] = useState('');
  const PENDING_REVIEWS_KEY = 'moshu_pending_reviews_v1';
  const makeReviewKey = (book: string, relPath: string) => `${book}::${relPath.replace(/\\/g, '/')}`;
  const [reviewSessions, setReviewSessions] = useState<Record<string, ReviewSession>>(() => {
    try {
      const raw = localStorage.getItem(PENDING_REVIEWS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  });
  const reviewSessionsRef = useRef(reviewSessions);
  useEffect(() => {
    reviewSessionsRef.current = reviewSessions;
    try {
      const keys = Object.keys(reviewSessions);
      const trimmed =
        keys.length > 20
          ? Object.fromEntries(keys.slice(-20).map((k) => [k, reviewSessions[k]]))
          : reviewSessions;
      localStorage.setItem(PENDING_REVIEWS_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore localStorage quota errors
    }
  }, [reviewSessions]);

  const activeReviewKey = boot?.activeBook && activeRelPath ? makeReviewKey(boot.activeBook, activeRelPath) : '';
  const reviewSession = activeReviewKey ? reviewSessions[activeReviewKey] || null : null;

  const setFileReviewSession = useCallback((book: string, relPath: string, session: ReviewSession | null) => {
    if (!book || !relPath) return;
    const key = makeReviewKey(book, relPath);
    setReviewSessions((prev) => {
      if (!session) {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: { ...session, book } };
    });
  }, []);

  const clearFileReviewSession = useCallback((book: string, relPath: string) => {
    setFileReviewSession(book, relPath, null);
  }, [setFileReviewSession]);

  const pendingReviewRelPaths = useMemo(() => {
    const prefix = boot?.activeBook ? `${boot.activeBook}::` : '';
    const out = new Set<string>();
    if (!prefix) return out;
    for (const k of Object.keys(reviewSessions)) {
      if (k.startsWith(prefix)) out.add(k.slice(prefix.length));
    }
    return out;
  }, [reviewSessions, boot?.activeBook]);

  // Side-by-side split reference drawer
  const [refSplitRelPath, setRefSplitRelPath] = useState<string | null>(null);

  // Modals & signals
  const [showSettings, setShowSettings] = useState(false);
  const [showNewBook, setShowNewBook] = useState(false);
  const [showBookPacks, setShowBookPacks] = useState(false);
  const [showKbModal, setShowKbModal] = useState(false);
  const [showVolumeModal, setShowVolumeModal] = useState(false);
  const [bookPlanner, setBookPlanner] = useState<{ tab: 'vinegar' | 'scaffold'; volumeId?: string } | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showAudit, setShowAudit] = useState(false);
  const [showSnapshots, setShowSnapshots] = useState(false);
  const [splitCursorOffset, setSplitCursorOffset] = useState<number | null>(null);
  const [readyToFinalize, setReadyToFinalize] = useState<ReviewReadyToFinalize | null>(null);
  const [diffModal, setDiffModal] = useState<{
    compareContent?: string;
    compareLabel?: string;
    initialRelPath?: string;
  } | null>(null);
  const [logFixModal, setLogFixModal] = useState<{ chapter: string; orig: string; revised: string } | null>(null);
  const [biblePatchModal, setBiblePatchModal] = useState<{ chapterKey: string; summary: string; patch: string } | null>(null);
  const [postFinalizeBanner, setPostFinalizeBanner] = useState<{ chapterKey: string; content: string } | null>(null);
  const [promptModal, setPromptModal] = useState<PromptModalState | null>(null);

  const [activeDialogs, setActiveDialogs] = useState<BookDialogs | null>(null);
  const [transferModal, setTransferModal] = useState<{
    lane: 'antigravity' | 'gemini';
    tab: 'gemini_web' | 'desktop' | 'cli' | 'paste';
  } | null>(null);
  const [forceRightTab, setForceRightTab] = useState<'antigravity' | 'gemini' | null>(null);
  const [pendingWebFill, setPendingWebFill] = useState<{ prompt: string; autoSend?: boolean; cleanChat?: boolean; at: number } | null>(null);
  const [previousFile, setPreviousFile] = useState<{ relPath: string; chapterKey: string } | null>(null);
  const [pendingEditorWebFill, setPendingEditorWebFill] = useState<{ prompt: string; autoSend?: boolean; openFreshChat?: boolean; kind?: string; at: number } | null>(null);
  const [handoffModal, setHandoffModal] = useState<{
    defaultTarget?: EditorEngine;
    webTranscript?: { role: 'user' | 'assistant'; text: string }[] | null;
    quotaEvent?: QuotaExhaustedEvent | null;
  } | null>(null);

  const [findOpenSignal, setFindOpenSignal] = useState(0);
  const [replaceOpenSignal, setReplaceOpenSignal] = useState(0);
  const [prescanOpenSignal, setPrescanOpenSignal] = useState(0);

  const [overwritePrompt, setOverwritePrompt] = useState<{
    book: string;
    chapterKey: string;
    sourceRelPath: string;
    targetFilename: string;
    content: string;
    existingPath: string;
    diffSummary?: { charDelta: number; modified: number; added: number; removed: number };
  } | null>(null);

  const rightDockRef = useRef<RightAiDockHandle | null>(null);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 3400);
  }, []);

  const dirty = content !== savedContent;
  const cjkChars = useMemo(() => countCjk(content), [content]);

  const liveChangedCount = useMemo(() => {
    if (!baselineContent || baselineContent === content) return 0;
    const norm = (s: string) => s.replace(/\r\n/g, '\n').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    const a = norm(baselineContent);
    const b = norm(content);
    if (a.length === b.length) {
      let diff = 0;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
      return diff;
    }
    const setA = new Set(a);
    const setB = new Set(b);
    let count = 0;
    for (const p of a) if (!setB.has(p)) count++;
    for (const p of b) if (!setA.has(p)) count++;
    return Math.max(1, Math.ceil(count / 2));
  }, [baselineContent, content]);

  const buildEditorContext = useCallback(
    () => ({
      enabled: syncEditorContext && Boolean(activeRelPath),
      relPath: activeRelPath,
      chapterKey: activeChapterKey,
      isFinal,
      isDoc,
      dirty,
      content,
      baselineContent,
    }),
    [syncEditorContext, activeRelPath, activeChapterKey, isFinal, isDoc, dirty, content, baselineContent]
  );

  const applyTheme = useCallback(
    (t: 'light' | 'dark', extra?: { accentPreset?: string; accentCustomHex?: string; surfaceStyle?: string; reducedMotion?: boolean }) => {
      const s = bootRef.current?.state;
      applyStudioTheme({
        theme: t,
        accentPreset: extra?.accentPreset ?? s?.accentPreset ?? 'apple_blue',
        accentCustomHex: extra?.accentCustomHex ?? s?.accentCustomHex ?? '#0071e3',
        surfaceStyle: extra?.surfaceStyle ?? s?.surfaceStyle ?? 'apple',
        reducedMotion: extra?.reducedMotion ?? s?.reducedMotion ?? false,
      });
    },
    []
  );

  // Unsaved-changes beforeunload guard (Electron intercepts via will-prevent-unload)
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty && !isFinal) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty, isFinal]);

  // Local crash-recovery autosave
  useEffect(() => {
    if (!boot?.activeBook || !activeRelPath || isFinal) return;
    const key = autosaveKey(boot.activeBook, activeRelPath);
    if (!dirty) {
      try {
        localStorage.removeItem(key);
      } catch {
        // ignore
      }
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(key, JSON.stringify({ text: content, at: new Date().toISOString() }));
      } catch {
        // ignore
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [boot?.activeBook, activeRelPath, content, dirty, isFinal]);

  const openFile = useCallback(
    async (book: string, relPath: string, chapterKey?: string, autoScan = true) => {
      try {
        const curRel = activeRelPathRef.current;
        if (curRel && curRel !== relPath) {
          setPreviousFile({ relPath: curRel, chapterKey: activeChapterKey });
        }
        const f = await studio.readFile(book, relPath);
        const docFlag = !relPath.startsWith('drafts/') && !relPath.startsWith('finals/');
        setActiveRelPath(f.relPath);
        setActiveChapterKey(chapterKey && chapterKey !== 'doc' ? chapterKey : f.chapterKey);
        setIsFinal(f.isFinal);
        setIsDoc(docFlag);
        const pending = reviewSessionsRef.current[makeReviewKey(book, f.relPath)];
        const baseText = pending?.originalContent ?? f.content;
        setContent(baseText);
        setSavedContent(baseText);
        setBaselineContent(baseText);
        setExternalUpdateNotice(null);
        setPrescan(null);

        // Check crash-recovery draft
        let recovered: { text: string; at: string } | null = null;
        if (!f.isFinal) {
          try {
            const raw = localStorage.getItem(autosaveKey(book, f.relPath));
            if (raw) {
              const parsed = JSON.parse(raw);
              if (parsed?.text && parsed.text !== f.content) recovered = parsed;
              else localStorage.removeItem(autosaveKey(book, f.relPath));
            }
          } catch {
            // ignore
          }
        }
        setAutosaveDraft(recovered);

        if (autoScan && !docFlag) {
          studio
            .runPrescan(book, f.relPath)
            .then((res) => setPrescan(res))
            .catch(() => {});
        }
      } catch (err) {
        showToast(`打开失败：${(err as Error).message}`);
      }
    },
    [showToast]
  );

  const refreshBootstrap = useCallback(
    async (openDefault = false) => {
      try {
        const data = await studio.bootstrap();
        setBoot(data);
        setActiveDialogs(data.dialogs || null);
        setDistillBanner(data.expressionLog?.needsDistill ? { book: data.activeBook, total: data.expressionLog.total } : null);
        if (data.state.layoutPrefs) {
          setLeftWidth(data.state.layoutPrefs.leftWidth || 268);
          setRightWidth(data.state.layoutPrefs.rightWidth || 430);
        }
        if (data.relayStatus) setRelayStatus(data.relayStatus);
        if (typeof data.state.syncEditorContext === 'boolean') {
          setSyncEditorContext(data.state.syncEditorContext);
        }
        applyTheme(data.state.theme || 'light', {
          accentPreset: data.state.accentPreset,
          accentCustomHex: data.state.accentCustomHex,
          surfaceStyle: data.state.surfaceStyle,
          reducedMotion: data.state.reducedMotion,
        });
        if (openDefault && data.activeBook) {
          const defaultFile =
            data.chapters[0]?.defaultFile ||
            data.files.finals[data.files.finals.length - 1] ||
            data.files.drafts[data.files.drafts.length - 1];
          if (defaultFile) {
            await openFile(data.activeBook, defaultFile.relPath, data.chapters[0]?.chapterKey, true);
          }
        }
        setError('');
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [applyTheme, openFile]
  );

  useEffect(() => {
    studio.setEvents({
      onHostThemeChange: (t) => applyTheme(t),
      onFileChanged: (info) => {
        const cur = activeRelPathRef.current;
        const activeBookSlug = bootRef.current?.activeBook || '';
        const hasPendingOnCur = Boolean(
          cur && activeBookSlug && reviewSessionsRef.current[makeReviewKey(activeBookSlug, cur)]
        );
        if (cur && info.filename.endsWith(cur) && !liveAiEditRef.current && !hasPendingOnCur) {
          setExternalUpdateNotice(cur);
        }
        if (info.filename.includes('/prompts/') || info.filename.includes('/outlines/')) {
          const bookSlug = bootRef.current?.activeBook;
          if (bookSlug) {
            studio.refreshChapters(bookSlug).then((refreshed) => {
              setBoot((prev) =>
                prev
                  ? {
                      ...prev,
                      chapters: refreshed.chapters,
                      files: refreshed.files,
                      volumeConfig: refreshed.volumeConfig ?? prev.volumeConfig,
                    }
                  : prev
              );
            }).catch(() => {});
          }
        }
      },
      onRelayState: (status) => {
        setRelayStatus(status);
        if (!status.running) {
          setStreamingAg('');
          setStreamingGm('');
          setLiveAiEdit(null);
        }
      },
      onChatChunk: (info) => {
        if (info.lane === 'antigravity') setStreamingAg(info.text);
        else setStreamingGm(info.text);
      },
      onChatMessage: (info) => {
        if (info.lane === 'antigravity') setStreamingAg('');
        else setStreamingGm('');
      },
      onDialogsUpdated: (info) => {
        setActiveDialogs(info.dialogs);
      },
      onAgyModelsUpdated: (info) => {
        setBoot((prev) =>
          prev && prev.agyStatus
            ? { ...prev, agyStatus: { ...prev.agyStatus, models: info.models } }
            : prev
        );
      },
      onAgyUsageUpdated: (usage) => {
        setBoot((prev) => (prev ? { ...prev, agyUsage: usage } : prev));
      },
      onGeminiWebNavigate: (info) => {
        setForceRightTab('gemini');
        if (info.url) {
          setTimeout(() => rightDockRef.current?.navigateWeb(info.url), 120);
        }
      },
      onGeminiWebFill: (info) => {
        setForceRightTab('gemini');
        setPendingWebFill({ prompt: info.prompt, autoSend: info.autoSend, cleanChat: info.cleanChat, at: Date.now() });
      },
      onEditorWebNavigate: (info) => {
        setForceRightTab('antigravity');
        if (info.url) {
          setTimeout(() => rightDockRef.current?.navigateEditorWeb(info.url), 120);
        }
      },
      onEditorWebFill: (info) => {
        setForceRightTab('antigravity');
        setPendingEditorWebFill({
          prompt: info.prompt,
          autoSend: info.autoSend,
          openFreshChat: info.openFreshChat,
          kind: info.kind,
          at: Date.now(),
        });
      },
      onAgyQuotaExhausted: async (ev) => {
        showToast('检测到反重力额度已耗尽，准备交接至双 Web 模式…');
        if (ev.autoHandoff) {
          try {
            const res = await studio.executeHandoff({
              book: ev.book || bootRef.current?.activeBook || '',
              chapterKey: ev.chapterKey,
              fromEngine: 'antigravity',
              targetEngine: 'gemini_web',
              openFreshWebChat: true,
              resumeInterrupted: true,
            });
            if (res.bootstrap) setBoot(res.bootstrap);
            setForceRightTab('antigravity');
            showToast('反重力额度耗尽，已用交接总结自动切换至双 Web 模式！');
            return;
          } catch (err) {
            showToast(`自动交接失败：${(err as Error).message}`);
          }
        }
        setHandoffModal({ defaultTarget: 'gemini_web', quotaEvent: ev });
      },
      onEditorLoad: async (info) => {
        setActiveRelPath(info.relPath);
        setActiveChapterKey(info.chapterKey);
        setIsFinal(false);
        setIsDoc(false);
        setExternalUpdateNotice(null);
        setPrescan(info.prescan);
        if (info.liveEditing) {
          setContent(info.content);
          setSavedContent(info.content);
          setBaselineContent(info.content);
          clearFileReviewSession(info.book, info.relPath);
          setLiveAiEdit({ relPath: info.relPath, editCount: 0, stage: 'auditing' });
          const refreshed = await studio.refreshChapters(info.book).catch(() => null);
          if (refreshed) {
            setBoot((prev) =>
              prev
                ? {
                    ...prev,
                    chapters: refreshed.chapters,
                    files: refreshed.files,
                    volumeConfig: refreshed.volumeConfig || prev.volumeConfig,
                  }
                : prev
            );
          }
          showToast(`Gemini 初稿已写入编辑区（${info.relPath}），反重力开始原地审查…`);
          return;
        }
        setLiveAiEdit(null);
        const refreshed = await studio.refreshChapters(info.book).catch(() => null);
        if (refreshed) {
          setBoot((prev) => (prev ? { ...prev, chapters: refreshed.chapters, files: refreshed.files } : prev));
        }
        const changedHunks = (info.initialDiff?.hunks || []).filter((h) => h.type !== 'equal');
        if (info.book && bootRef.current?.activeBook && info.book !== bootRef.current.activeBook) {
          if (info.initialDiff && changedHunks.length > 0) {
            const base = info.beforeContent ?? info.content;
            setFileReviewSession(info.book, info.relPath, {
              chapterKey: info.chapterKey,
              sourceLabel: `AI 审校修改（${info.relPath}）`,
              savedRelPath: info.relPath,
              originalContent: base,
              summary: info.initialDiff.summary,
              hunks: info.initialDiff.hunks,
            });
          }
          return;
        }
        if (info.initialDiff && changedHunks.length > 0) {
          const base = info.beforeContent ?? info.content;
          setContent(base);
          setSavedContent(base);
          setBaselineContent(base);
          setFileReviewSession(info.book, info.relPath, {
            chapterKey: info.chapterKey,
            sourceLabel: `AI 审校修改（${info.relPath}）`,
            savedRelPath: info.relPath,
            originalContent: base,
            summary: info.initialDiff.summary,
            hunks: info.initialDiff.hunks,
          });
          showToast(`AI 已提出 ${changedHunks.length} 处修改，已在编辑区高亮等待你逐处确认`);
          return;
        }
        setContent(info.content);
        setSavedContent(info.content);
        setBaselineContent(info.content);
        clearFileReviewSession(info.book, info.relPath);
        showToast(`反重力原地审查完成，无须改动（${info.relPath}）`);
      },
      onEditorLivePatch: (info) => {
        setLiveAiEdit({ relPath: info.relPath, editCount: info.editCount, stage: info.stage });
        setExternalUpdateNotice(null);
        if (info.stage === 'auditing') {
          setContent(info.content);
          setSavedContent(info.content);
        }
      },
      onReviewRevisions: async (info) => {
        setLiveAiEdit(null);
        const changedCount = (info.diff?.hunks || []).filter((h) => h.type !== 'equal').length;
        if (changedCount === 0) {
          showToast('AI 提示需修改，但未检测到正文差异，请查看右侧说明');
          return;
        }
        const revBook = info.book || bootRef.current?.activeBook || '';
        const targetRelPath = info.savedRelPath || activeRelPathRef.current;
        if (!revBook || !targetRelPath) return;
        setFileReviewSession(revBook, targetRelPath, {
          chapterKey: info.chapterKey,
          sourceLabel: info.sourceLabel || targetRelPath,
          savedRelPath: targetRelPath,
          originalContent: info.userContent,
          targetFinalFilename: info.targetFinalFilename || `${info.chapterKey}.md`,
          summary: info.diff.summary,
          hunks: info.diff.hunks,
        });
        const refreshed = await studio.refreshChapters(revBook).catch(() => null);
        if (refreshed && revBook === bootRef.current?.activeBook) {
          setBoot((prev) =>
            prev
              ? {
                  ...prev,
                  chapters: refreshed.chapters,
                  files: refreshed.files,
                  volumeConfig: refreshed.volumeConfig || prev.volumeConfig,
                }
              : prev
          );
        }
        if (revBook === bootRef.current?.activeBook) {
          setActiveRelPath(targetRelPath);
          if (info.chapterKey) setActiveChapterKey(info.chapterKey);
          setIsFinal(targetRelPath.startsWith('finals/'));
          setIsDoc(!targetRelPath.startsWith('drafts/') && !targetRelPath.startsWith('finals/'));
          setExternalUpdateNotice(null);
          if (typeof info.userContent === 'string') {
            setContent(info.userContent);
            setSavedContent(info.userContent);
            setBaselineContent(info.userContent);
          }
          if (info.prescan) setPrescan(info.prescan);
          showToast(`AI 提出 ${changedCount} 处修改，已切至 ${targetRelPath} 高亮等待确认`);
        } else {
          showToast(`后台书目提出 ${changedCount} 处修改，切回后可见「待确认」提示`);
        }
      },
      onReviewPassed: async (info) => {
        setLiveAiEdit(null);
        if (info.book) {
          if (info.sourceRelPath) clearFileReviewSession(info.book, info.sourceRelPath);
          if (activeRelPathRef.current) clearFileReviewSession(info.book, activeRelPathRef.current);
          if (info.chapterKey) {
            setReviewSessions((prev) => {
              const prefix = `${info.book}::`;
              let changed = false;
              const next = { ...prev };
              for (const [k, v] of Object.entries(prev)) {
                if (k.startsWith(prefix) && v.chapterKey === info.chapterKey) {
                  delete next[k];
                  changed = true;
                }
              }
              return changed ? next : prev;
            });
          }
        }
        setReadyToFinalize(null);
        setActiveRelPath(info.finalRelPath);
        setIsFinal(true);
        setIsDoc(false);
        setContent(info.content);
        setSavedContent(info.content);
        setBaselineContent(info.content);
        setPostFinalizeBanner({ chapterKey: info.chapterKey, content: info.content });
        const refreshed = await studio.refreshChapters(info.book).catch(() => null);
        if (refreshed) {
          setBoot((prev) => (prev ? { ...prev, chapters: refreshed.chapters, files: refreshed.files } : prev));
        }
        showToast(`终审通过！已落入 ${info.finalRelPath}`);
      },
      onReviewReadyToFinalize: (info) => {
        setLiveAiEdit(null);
        if (info.book) {
          if (info.savedRelPath) clearFileReviewSession(info.book, info.savedRelPath);
          if (info.chapterKey) {
            setReviewSessions((prev) => {
              const prefix = `${info.book}::`;
              let changed = false;
              const next = { ...prev };
              for (const [k, v] of Object.entries(prev)) {
                if (k.startsWith(prefix) && v.chapterKey === info.chapterKey) {
                  delete next[k];
                  changed = true;
                }
              }
              return changed ? next : prev;
            });
          }
        }
        setReadyToFinalize(info);
        showToast(`终审通过！请挑选或输入定稿章名入库 ${info.nextSeq}`);
      },
      onDesktopOverwriteConfirm: (info) => {
        setOverwritePrompt(info);
      },
      onRelayError: (info) => {
        showToast(`接力出错：${info.error}`);
      },
      onDistillRecommended: (info) => {
        setDistillBanner(info);
      },
    });
    studio
      .init()
      .then(() => refreshBootstrap(true))
      .catch((err) => {
        setError(String(err));
        setLoading(false);
      });
  }, []);

  const handleRenameFile = useCallback(
    (entry: BookFileEntry) => {
      if (!boot?.activeBook) return;
      const oldStem = entry.name.replace(/\.(md|txt)$/i, '');
      setPromptModal({
        kind: 'input',
        title: '重命名文件',
        label: `为「${entry.name}」输入新名称（自动保留后缀）`,
        initialValue: oldStem,
        confirmLabel: '确认重命名',
        onConfirm: async (raw) => {
          try {
            const res = await studio.renameFile(boot.activeBook, entry.relPath, raw);
            setBoot((prev) =>
              prev
                ? {
                    ...prev,
                    chapters: res.chapters ?? prev.chapters,
                    files: res.files ?? prev.files,
                    volumeConfig: res.volumeConfig ?? prev.volumeConfig,
                  }
                : prev
            );
            if (activeRelPath === res.oldRelPath) {
              setActiveRelPath(res.newRelPath);
              setActiveChapterKey(res.newChapterKey);
            }
            const oldRKey = makeReviewKey(boot.activeBook, res.oldRelPath);
            const newRKey = makeReviewKey(boot.activeBook, res.newRelPath);
            setReviewSessions((prev) => {
              if (!(oldRKey in prev)) return prev;
              const next = { ...prev };
              next[newRKey] = { ...prev[oldRKey], savedRelPath: res.newRelPath, chapterKey: res.newChapterKey };
              delete next[oldRKey];
              return next;
            });
            showToast(`已重命名为 ${res.newName}`);
          } catch (err) {
            showToast(`重命名失败：${(err as Error).message}`);
          }
        },
      });
    },
    [boot?.activeBook, activeRelPath, showToast]
  );

  const handleDeleteAsset = useCallback(
    (entry: BookFileEntry) => {
      if (!boot?.activeBook) return;
      const isFinalEntry = entry.group === 'final' || entry.relPath.startsWith('finals/');
      setPromptModal({
        kind: 'confirm',
        title: isFinalEntry ? '删除定稿（FINAL）' : '删除文件',
        description: isFinalEntry
          ? `确定删除定稿「${entry.name}」吗？删除前会自动备份一份到本地快照（右上相机图标可找回），且不会影响桌面小说文稿目录。`
          : `确定永久删除「${entry.relPath}」吗？`,
        confirmLabel: '确认删除',
        danger: true,
        onConfirm: async () => {
          try {
            const res = await studio.deleteFile(boot.activeBook, entry.relPath);
            clearFileReviewSession(boot.activeBook, entry.relPath);
            const refreshed = await studio.refreshChapters(boot.activeBook);
            setBoot((prev) =>
              prev
                ? {
                    ...prev,
                    chapters: refreshed.chapters,
                    files: refreshed.files,
                    volumeConfig: refreshed.volumeConfig ?? prev.volumeConfig,
                  }
                : prev
            );
            if (activeRelPath === entry.relPath) {
              const nextCh = refreshed.chapters[0];
              if (nextCh?.defaultFile) {
                await openFile(boot.activeBook, nextCh.defaultFile.relPath, nextCh.chapterKey, false);
              } else {
                setActiveRelPath('');
                setActiveChapterKey('ch01');
                setIsFinal(false);
                setIsDoc(false);
                setContent('');
                setSavedContent('');
                setBaselineContent('');
              }
            }
            showToast(`已删除 ${entry.name}${res.backedUp ? '（已自动备份至快照）' : ''}`);
          } catch (err) {
            showToast(`删除失败：${(err as Error).message}`);
          }
        },
      });
    },
    [boot?.activeBook, activeRelPath, openFile, showToast]
  );

  // Global keyboard shortcuts (including Delete / F2 / Escape guarded away from text inputs!)
  useEffect(() => {
    const anyModalOpen = Boolean(
      showSettings ||
        showNewBook ||
        showBookPacks ||
        showKbModal ||
        showVolumeModal ||
        bookPlanner ||
        showImportModal ||
        showAudit ||
        showSnapshots ||
        splitCursorOffset !== null ||
        readyToFinalize ||
        diffModal ||
        logFixModal ||
        biblePatchModal ||
        promptModal ||
        transferModal ||
        handoffModal ||
        overwritePrompt
    );
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setShowSettings(true);
        return;
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpenSignal((n) => n + 1);
        return;
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setReplaceOpenSignal((n) => n + 1);
        return;
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPrescanOpenSignal((n) => n + 1);
        return;
      } else if (e.altKey && e.key === '1') {
        e.preventDefault();
        setShowRight(true);
        setForceRightTab('antigravity');
        return;
      } else if (e.altKey && e.key === '2') {
        e.preventDefault();
        setShowRight(true);
        setForceRightTab('gemini');
        return;
      }

      const activeEl = document.activeElement as HTMLElement | null;
      const isTyping = Boolean(
        activeEl &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            activeEl.tagName === 'SELECT' ||
            activeEl.isContentEditable)
      );
      if (isTyping || anyModalOpen || !activeRelPath || isDoc) return;

      const makeEntry = (): BookFileEntry => ({
        name: activeRelPath.split('/').pop() || activeRelPath,
        relPath: activeRelPath,
        group: activeRelPath.startsWith('finals/')
          ? 'final'
          : activeRelPath.startsWith('outlines/')
          ? 'outline'
          : activeRelPath.startsWith('prompts/')
          ? 'prompt'
          : 'draft',
        chapterKey: activeChapterKey,
        bytes: 0,
        mtimeMs: 0,
      });

      if (e.key === 'Delete') {
        e.preventDefault();
        handleDeleteAsset(makeEntry());
      } else if (e.key === 'F2') {
        e.preventDefault();
        handleRenameFile(makeEntry());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    showSettings,
    showNewBook,
    showBookPacks,
    showKbModal,
    showVolumeModal,
    bookPlanner,
    showImportModal,
    showAudit,
    showSnapshots,
    splitCursorOffset,
    readyToFinalize,
    diffModal,
    logFixModal,
    biblePatchModal,
    promptModal,
    transferModal,
    handoffModal,
    overwritePrompt,
    activeRelPath,
    activeChapterKey,
    isDoc,
    handleDeleteAsset,
    handleRenameFile,
  ]);

  // Zero-reflow drag resizers (transform-only guide line during drag, 1 commit on release)
  const startResize = (side: 'left' | 'right', e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = side === 'left' ? leftWidth : rightWidth;
    let latestW = startW;
    let rafId: number | null = null;

    document.body.classList.add('is-resizing');
    const guide = document.createElement('div');
    guide.className = 'resize-guide-line';
    const badge = document.createElement('div');
    badge.className = 'resize-guide-badge';
    badge.textContent = `${startW} px`;
    guide.appendChild(badge);
    guide.style.transform = `translate3d(${startX}px, 0, 0)`;
    document.body.appendChild(guide);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      latestW = side === 'left'
        ? Math.min(460, Math.max(190, Math.round(startW + dx)))
        : Math.min(860, Math.max(320, Math.round(startW - dx)));
      const guideX = side === 'left' ? startX + (latestW - startW) : startX - (latestW - startW);
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        guide.style.transform = `translate3d(${guideX}px, 0, 0)`;
        badge.textContent = `${latestW} px`;
        rafId = null;
      });
    };

    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      guide.remove();
      document.body.classList.remove('is-resizing');
    };

    const onUp = () => {
      cleanup();
      if (latestW !== startW) {
        if (side === 'left') setLeftWidth(latestW);
        else setRightWidth(latestW);
        const nextLayout = {
          leftWidth: side === 'left' ? latestW : leftWidth,
          rightWidth: side === 'right' ? latestW : rightWidth,
        };
        studio.updateSettings({ layoutPrefs: nextLayout }).catch(() => {});
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const resetPaneWidth = (side: 'left' | 'right') => {
    const defW = side === 'left' ? 268 : 430;
    if (side === 'left') setLeftWidth(defW);
    else setRightWidth(defW);
    studio.updateSettings({
      layoutPrefs: {
        leftWidth: side === 'left' ? defW : leftWidth,
        rightWidth: side === 'right' ? defW : rightWidth,
      },
    }).catch(() => {});
    showToast(`已重置${side === 'left' ? '左侧目录' : '右侧 AI 栏'}宽度为 ${defW} px`);
  };

  const handleRenameBook = () => {
    if (!boot?.activeBook) return;
    const current = boot.books.find((b) => b.slug === boot.activeBook);
    setPromptModal({
      kind: 'input',
      title: '重命名当前书名',
      label: `新书名（目录标识：${boot.activeBook}）`,
      initialValue: current?.title || boot.activeBook,
      confirmLabel: '保存书名',
      onConfirm: async (val) => {
        const nextTitle = val.trim();
        if (!nextTitle) return;
        try {
          const res = await studio.renameBook({ book: boot.activeBook, title: nextTitle });
          setBoot((prev) =>
            prev
              ? {
                  ...prev,
                  books: res.books,
                  bookConfig: prev.bookConfig ? { ...prev.bookConfig, title: res.title } : prev.bookConfig,
                }
              : prev
          );
          showToast(`书名已更新为《${res.title}》`);
        } catch (err) {
          showToast(`重命名失败：${(err as Error).message}`);
        }
      },
    });
  };

  const handleDeleteBook = () => {
    if (!boot?.activeBook) return;
    const current = boot.books.find((b) => b.slug === boot.activeBook);
    const label = current ? `《${current.title}》（${current.slug}）` : boot.activeBook;
    setPromptModal({
      kind: 'confirm',
      title: '删除当前书目',
      description: `确定删除 ${label} 吗？\n\n本书将被安全移至 books/.trash/ 回收目录（可随时手动找回，不会影响桌面文稿目录），含 ${current?.finalCount ?? 0} 章定稿、${current?.draftCount ?? 0} 份草稿。`,
      confirmLabel: '确认移入回收站',
      danger: true,
      onConfirm: async () => {
        try {
          const res = await studio.deleteBook(boot.activeBook);
          setBoot(res.bootstrap);
          setActiveDialogs(res.bootstrap.dialogs || null);
          if (res.nextActiveBook) {
            const firstCh = res.bootstrap.chapters?.[0]?.defaultFile;
            if (firstCh) {
              await openFile(res.nextActiveBook, firstCh.relPath, res.bootstrap.chapters[0].chapterKey, false);
            } else {
              setActiveRelPath('');
              setContent('');
              setSavedContent('');
              setBaselineContent('');
            }
          } else {
            setActiveRelPath('');
            setContent('');
            setSavedContent('');
            setBaselineContent('');
          }
          showToast(`已将 ${label} 移至 books/.trash/ 回收目录`);
        } catch (err) {
          showToast(`删除书目失败：${(err as Error).message}`);
        }
      },
    });
  };

  const handleExportFullBook = async () => {
    if (!boot?.activeBook) return;
    try {
      const res = await studio.exportFullBook(boot.activeBook);
      await studio.revealInFolder(res.filePath);
      showToast(`已导出全书定稿合集：${res.filename}（${res.chapterCount} 章 · ${res.cjkChars.toLocaleString()} 字）`);
    } catch (err) {
      showToast(`导出失败：${(err as Error).message}`);
    }
  };

  const handleRevealBookFolder = async () => {
    if (!boot?.activeBook) return;
    try {
      const res = await studio.getBookFolder(boot.activeBook);
      await studio.revealInFolder(res.bookDir);
    } catch (err) {
      showToast(`打开目录失败：${(err as Error).message}`);
    }
  };

  const chapterMetaKey = boot?.activeBook ? `${boot.activeBook}::${activeChapterKey}` : '';
  const guardrailsChecked = (chapterMetaKey && boot?.state.chapterMeta?.[chapterMetaKey]?.guardrails) || {};

  const handleToggleGuardrail = async (id: string) => {
    if (!chapterMetaKey) return;
    const next = { ...guardrailsChecked, [id]: !guardrailsChecked[id] };
    const res = await studio.updateSettings({
      chapterMetaPatch: { key: chapterMetaKey, value: { guardrails: next } },
    });
    setBoot(res.bootstrap);
  };

  const handleSelectBook = async (slug: string) => {
    try {
      const res = await studio.loadBook(slug);
      const dlgRes = await studio.getDialogs(slug).catch(() => null);
      if (dlgRes) setActiveDialogs(dlgRes.dialogs);
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              activeBook: slug,
              files: res.files,
              chapters: res.chapters,
              bookConfig: res.bookConfig,
              expressionLog: res.expressionLog,
              promptContext: res.promptContext ?? prev.promptContext,
              knowledge: res.knowledge ?? prev.knowledge,
              volumeConfig: res.volumeConfig ?? prev.volumeConfig,
            }
          : prev
      );
      setRefSplitRelPath(null);
      setPostFinalizeBanner(null);
      setPreviousFile(null);
      setReadyToFinalize(null);
      setLiveAiEdit(null);
      setExternalUpdateNotice(null);
      setAutosaveDraft(null);
      const first = res.chapters[0]?.defaultFile;
      if (first) await openFile(slug, first.relPath, res.chapters[0]?.chapterKey, true);
      else {
        setActiveRelPath('');
        setActiveChapterKey('ch01');
        setIsFinal(false);
        setIsDoc(false);
        setContent('');
        setSavedContent('');
        setBaselineContent('');
        setPrescan(null);
        setLiveAiEdit(null);
        setExternalUpdateNotice(null);
        setAutosaveDraft(null);
      }
    } catch (err) {
      showToast(`切换书目失败：${(err as Error).message}`);
    }
  };

  const handleNewChapter = (targetVolumeId?: string | null, explicitKey?: string) => {
    const computeNextNum = () => {
      let maxNum = 0;
      for (const ch of boot?.chapters || []) {
        if (ch.status === 'planned') continue;
        const m = String(ch.chapterKey || '').match(/^ch(\d{1,4})/i);
        if (m) maxNum = Math.max(maxNum, Number(m[1]));
      }
      return maxNum + 1;
    };

    const createDraftAndAssignVolume = async (rawKey: string) => {
      const key = rawKey.replace(/[^a-zA-Z0-9_-]/g, '_');
      const lowerKey = key.toLowerCase();
      const numMatch = key.match(/(\d{1,5})/);
      const chNum = numMatch ? Number(numMatch[1]) : null;
      const draftRel = `drafts/${key}_raw.md`;

      if (boot?.activeBook) {
        const curVols = boot.volumeConfig?.volumes || [];
        let chosenVolId = targetVolumeId || '';
        let nextVols = curVols.map((v) => ({ ...v, chapterKeys: [...v.chapterKeys] }));

        if (nextVols.length === 0) {
          chosenVolId = 'vol_1';
          nextVols = [{ id: 'vol_1', title: '第一卷', rangeStart: 1, rangeEnd: null, chapterKeys: [] }];
        } else if (!chosenVolId) {
          if (chNum !== null) {
            const byRange = nextVols.find(
              (v) =>
                (v.rangeStart !== null || v.rangeEnd !== null) &&
                (v.rangeStart === null || chNum >= v.rangeStart) &&
                (v.rangeEnd === null || chNum <= v.rangeEnd)
            );
            chosenVolId = byRange ? byRange.id : nextVols[0].id;
          } else {
            chosenVolId = nextVols[0].id;
          }
        }

        const targetVol = nextVols.find((v) => v.id === chosenVolId);
        const coveredByRange =
          targetVol &&
          chNum !== null &&
          (targetVol.rangeStart !== null || targetVol.rangeEnd !== null) &&
          (targetVol.rangeStart === null || chNum >= targetVol.rangeStart) &&
          (targetVol.rangeEnd === null || chNum <= targetVol.rangeEnd);

        const volCreated = curVols.length === 0;
        if (targetVol && (volCreated || (!coveredByRange && !targetVol.chapterKeys.includes(lowerKey)))) {
          if (!coveredByRange && !targetVol.chapterKeys.includes(lowerKey)) {
            targetVol.chapterKeys.push(lowerKey);
          }
          const resVol = await studio.saveVolumes(boot.activeBook, nextVols).catch(() => null);
          if (resVol) setBoot((prev) => (prev ? { ...prev, volumeConfig: resVol.volumeConfig } : prev));
        }

        try {
          await studio.saveFile(boot.activeBook, draftRel, '', { normalize: false });
          const refreshed = await studio.refreshChapters(boot.activeBook).catch(() => null);
          if (refreshed) {
            setBoot((prev) => (prev ? { ...prev, chapters: refreshed.chapters, files: refreshed.files } : prev));
          }
        } catch {
          // still open in editor even if initial save failed
        }
      }

      setActiveChapterKey(key);
      setActiveRelPath(draftRel);
      setIsFinal(false);
      setIsDoc(false);
      setContent('');
      setSavedContent('');
      setBaselineContent('');
      setPrescan(null);
      showToast(`已创建新章 ${key}，请在右侧说出要求开始自动接力起草`);
    };

    if (explicitKey) {
      void createDraftAndAssignVolume(explicitKey);
      return;
    }

    const nextNum = computeNextNum();
    const suggested = `ch${String(nextNum).padStart(2, '0')}`;
    const curVols = boot?.volumeConfig?.volumes || [];
    const matchedVol = targetVolumeId
      ? curVols.find((v) => v.id === targetVolumeId)
      : curVols.find(
          (v) =>
            (v.rangeStart !== null || v.rangeEnd !== null) &&
            (v.rangeStart === null || nextNum >= v.rangeStart) &&
            (v.rangeEnd === null || nextNum <= v.rangeEnd)
        ) || curVols[0];
    const volHint = matchedVol ? `（自动归入「${matchedVol.title}」）` : '（将自动创建「第一卷」）';

    setPromptModal({
      kind: 'input',
      title: targetVolumeId ? '在当前分卷新建章节' : '新建章节',
      label: `输入新章节标识（如 ch01、ch02 或 202）${volHint}`,
      initialValue: suggested,
      onConfirm: async (raw) => {
        await createDraftAndAssignVolume(raw);
      },
    });
  };

  const handleSaveVolumes = async (volumes: VolumeDef[]) => {
    if (!boot?.activeBook) return;
    try {
      const res = await studio.saveVolumes(boot.activeBook, volumes);
      setBoot((prev) => (prev ? { ...prev, volumeConfig: res.volumeConfig } : prev));
      showToast('已更新分卷结构');
    } catch (err) {
      showToast(`保存分卷失败：${(err as Error).message}`);
    }
  };

  const handleOpenOrCreateAsset = async (ch: ChapterNode, kind: 'outline' | 'prompt') => {
    if (!boot?.activeBook) return;
    const existing = kind === 'outline' ? ch.outline : ch.prompt;
    if (existing) {
      await openFile(boot.activeBook, existing.relPath, ch.chapterKey, false);
      return;
    }
    const relPath = kind === 'outline' ? `outlines/${ch.chapterKey}.md` : `prompts/${ch.chapterKey}.md`;
    const template =
      kind === 'outline'
        ? `# ${ch.title} · 本章细纲\n\n- **视角人物**：\n- **承接硬状态**：\n- **核心事件与冲突**：\n- **不可逆代价**：\n- **章尾落点 / 钩子**：\n`
        : `# ${ch.title} · 执笔 Prompt\n\n`;
    try {
      await studio.saveFile(boot.activeBook, relPath, template, { normalize: false });
      const refreshed = await studio.refreshChapters(boot.activeBook);
      setBoot((prev) =>
        prev
          ? {
              ...prev,
              chapters: refreshed.chapters,
              files: refreshed.files,
              volumeConfig: refreshed.volumeConfig ?? prev.volumeConfig,
            }
          : prev
      );
      await openFile(boot.activeBook, relPath, ch.chapterKey, false);
      showToast(kind === 'outline' ? `已创建细纲 ${relPath}` : `已创建 Prompt ${relPath}`);
    } catch (err) {
      showToast(`创建失败：${(err as Error).message}`);
    }
  };

  const handleSave = useCallback(async () => {
    if (!boot?.activeBook || !activeRelPath) return;
    try {
      const saved = await studio.saveFile(boot.activeBook, activeRelPath, content, { normalize: false });
      setSavedContent(saved.content);
      try {
        localStorage.removeItem(autosaveKey(boot.activeBook, activeRelPath));
      } catch {
        // ignore
      }
      setAutosaveDraft(null);
      const refreshed = await studio.refreshChapters(boot.activeBook).catch(() => null);
      if (refreshed) setBoot((prev) => (prev ? { ...prev, chapters: refreshed.chapters, files: refreshed.files } : prev));
      showToast(`已保存 ${activeRelPath}`);
    } catch (err) {
      showToast(`保存失败：${(err as Error).message}`);
    }
  }, [boot?.activeBook, activeRelPath, content, showToast]);

  const handleNormalize = async () => {
    const res = await studio.normalizeText(content);
    setContent(res.content);
    showToast('已规范化排版（段间严格空一行）');
  };

  const handleCopyCodeblock = async () => {
    const res = await studio.normalizeText(content);
    await studio.copyText(res.codeblock);
    showToast('已复制为 text 代码块');
  };

  const handleRunPrescan = async (beforeRel?: string) => {
    if (!boot?.activeBook || !activeRelPath || isDoc) return;
    if (dirty && !isFinal) await handleSave();
    try {
      const res = await studio.runPrescan(boot.activeBook, activeRelPath, beforeRel || null);
      setPrescan(res);
      showToast('预检完成');
    } catch (err) {
      showToast(`预检失败：${(err as Error).message}`);
    }
  };

  const handleCompleteReview = async () => {
    if (!boot?.activeBook || !content.trim()) return;
    showToast('已提交反重力终审；确认无误后将给出章名建议再入库 Final');
    try {
      const existingFinalName = isFinal
        ? activeRelPath.split('/').pop()
        : activeChapterBanner?.versions?.find((v) => v.group === 'final' || v.relPath.startsWith('finals/'))?.name;
      await studio.submitUserReview({
        book: boot.activeBook,
        chapterKey: activeChapterKey,
        content,
        prevRelPath: activeRelPath,
        targetFinalFilename: existingFinalName || undefined,
        guardrailsChecked,
        baselineContent,
        deferFinalize: true,
      });
    } catch (err) {
      showToast(`提交审查失败：${(err as Error).message}`);
    }
  };

  const handleDirectFinalize = async () => {
    if (!boot?.activeBook || !content.trim()) return;
    if (dirty && !isFinal) {
      await handleSave().catch(() => {});
    }
    try {
      const seq = await studio.getNextFinalSeq(boot.activeBook);
      setReadyToFinalize({
        book: boot.activeBook,
        chapterKey: activeChapterKey,
        savedRelPath: activeRelPath,
        content,
        nextSeq: seq.padded,
        suggestedTitles: [],
        defaultFilename: `${seq.padded}.md`,
        alsoExportDesktop: Boolean(boot.state.autoExportDesktop),
        manual: true,
      });
    } catch (err) {
      showToast(`获取定稿序号失败：${(err as Error).message}`);
    }
  };

  const handleUpdateHunk = (id: string, patch: Partial<ReviewHunk>) => {
    if (!activeReviewKey) return;
    setReviewSessions((prev) => {
      const cur = prev[activeReviewKey];
      if (!cur) return prev;
      return {
        ...prev,
        [activeReviewKey]: {
          ...cur,
          hunks: cur.hunks.map((h) => (h.id === id ? { ...h, ...patch } : h)),
        },
      };
    });
  };

  const handleBulkDecision = (decision: 'accept' | 'keep') => {
    if (!activeReviewKey) return;
    setReviewSessions((prev) => {
      const cur = prev[activeReviewKey];
      if (!cur) return prev;
      return {
        ...prev,
        [activeReviewKey]: {
          ...cur,
          hunks: cur.hunks.map((h) => (h.type === 'equal' ? h : { ...h, decision })),
        },
      };
    });
  };

  const openDiffReviewFromTexts = useCallback(
    async ({
      beforeText,
      afterText,
      relPath,
      chapterKey,
      sourceLabel,
    }: {
      beforeText: string;
      afterText: string;
      relPath: string;
      chapterKey: string;
      sourceLabel: string;
    }) => {
      if (!boot?.activeBook) return;
      try {
        const d = await studio.diffContent({
          book: boot.activeBook,
          leftContent: beforeText,
          rightContent: afterText,
        });
        const hunks: ReviewHunk[] = d.hunks.map((h, idx) => ({
          ...h,
          id: `h_${idx}`,
          category: h.type === 'modified' ? '建议修改' : h.type === 'added' ? '新增' : h.type === 'removed' ? '删减' : '',
          reason: h.type === 'equal' ? '' : `${sourceLabel}（请确认是否接受）`,
          decision: h.type === 'equal' ? 'equal' : 'pending',
          customText: h.newText || h.oldText,
        }));
        const changedCount = hunks.filter((h) => h.type !== 'equal').length;
        if (changedCount === 0) {
          showToast('对比无差异，无需修改');
          return;
        }
        setFileReviewSession(boot.activeBook, relPath, {
          chapterKey,
          sourceLabel,
          savedRelPath: relPath,
          originalContent: beforeText,
          targetFinalFilename: `${chapterKey}.md`,
          summary: d.summary,
          hunks,
        });
        showToast(`AI 提出 ${changedCount} 处修改，已在编辑区高亮等待你逐处确认`);
      } catch (err) {
        showToast(`生成修改高亮对比失败：${(err as Error).message}`);
      }
    },
    [boot?.activeBook, showToast]
  );

  const handleApplyReview = async (mode: 'edit' | 'accept_all_edit' | 'reverify' | 'finalize') => {
    if (!reviewSession || !boot?.activeBook) return;
    const pendingFallback = mode === 'accept_all_edit' || mode === 'finalize' ? 'accept' : 'keep';
    const merged = mergeReviewHunks(reviewSession.hunks, pendingFallback);
    const preservedFinal = reviewSession.targetFinalFilename || `${reviewSession.chapterKey}.md`;
    setContent(merged);
    clearFileReviewSession(boot.activeBook, reviewSession.savedRelPath || activeRelPath);

    if (mode === 'edit' || mode === 'accept_all_edit') {
      const saveTarget = reviewSession.savedRelPath || activeRelPath;
      if (saveTarget && (saveTarget.startsWith('drafts/') || saveTarget.startsWith('finals/'))) {
        try {
          await studio.saveFile(boot.activeBook, saveTarget, merged, {
            normalize: false,
            snapshotNote: '应用审查修订前自动留痕',
            snapshotSource: 'review_apply',
          });
          setSavedContent(merged);
          setBaselineContent(merged);
        } catch {
          // ignore auto-save failure, user still has merged text in editor
        }
      }
      showToast(mode === 'accept_all_edit' ? '已接受全部修改并保存' : '已应用你选择的修改并保存（待确认段已保留原文）');
      return;
    }

    if (mode === 'reverify') {
      try {
        await studio.submitUserReview({
          book: boot.activeBook,
          chapterKey: reviewSession.chapterKey,
          content: merged,
          prevRelPath: reviewSession.savedRelPath,
          targetFinalFilename: preservedFinal,
          guardrailsChecked,
        });
      } catch (err) {
        showToast(`重新审查失败：${(err as Error).message}`);
      }
      return;
    }

    setPromptModal({
      kind: 'input',
      title: '直接落入 Finals',
      label: '确认定稿文件名',
      initialValue: preservedFinal,
      confirmLabel: '落入 Final',
      onConfirm: async (finalName) => {
        try {
          const fin = await studio.finalizeChapter({
            book: boot.activeBook,
            chapterKey: reviewSession.chapterKey,
            sourceRelPath: reviewSession.savedRelPath,
            targetFilename: finalName,
            contentOverride: merged,
            stripLeadingTitle: true,
            alsoExportDesktop: Boolean(boot.state.autoExportDesktop),
            overwriteDesktop: false,
          });
          if (fin.needsOverwriteConfirm) {
            setOverwritePrompt({
              book: boot.activeBook,
              chapterKey: reviewSession.chapterKey,
              sourceRelPath: reviewSession.savedRelPath,
              targetFilename: finalName,
              content: merged,
              existingPath: (fin as any).existingPath || finalName,
            });
            return;
          }
          setActiveRelPath(fin.finalRelPath || `finals/${finalName}`);
          setIsFinal(true);
          setSavedContent(merged);
          setPostFinalizeBanner({ chapterKey: reviewSession.chapterKey, content: merged });
          const refreshed = await studio.refreshChapters(boot.activeBook).catch(() => null);
          if (refreshed) setBoot((prev) => (prev ? { ...prev, chapters: refreshed.chapters, files: refreshed.files } : prev));
          showToast(`已直接落入 ${fin.finalRelPath}`);
        } catch (err) {
          showToast(`定稿失败：${(err as Error).message}`);
        }
      },
    });
  };

  const handleSuggestBiblePatch = async () => {
    if (!boot?.activeBook || !postFinalizeBanner) return;
    showToast('正在让反重力提取 story_bible.md 增量更新建议…');
    try {
      const res = await studio.suggestStoryBible({
        book: boot.activeBook,
        chapterKey: postFinalizeBanner.chapterKey,
        content: postFinalizeBanner.content,
      });
      setBiblePatchModal({
        chapterKey: postFinalizeBanner.chapterKey,
        summary: res.summary,
        patch: res.patch,
      });
    } catch (err) {
      showToast(`生成大纲更新失败：${(err as Error).message}`);
    }
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--text-muted)' }}>
        正在打开墨枢小说编审工作台……
      </div>
    );
  }

  if (error || !boot) {
    return (
      <div style={{ padding: 28, maxWidth: 640 }}>
        <h2>工作台启动失败</h2>
        <p style={{ color: 'var(--danger)' }}>{error || '未能读取本地编审底座'}</p>
        <button className="btn btn-primary" onClick={() => refreshBootstrap(true)}>重试</button>
      </div>
    );
  }

  const activeAssetKind: 'final' | 'draft' | 'outline' | 'prompt' | 'doc' = activeRelPath.startsWith('finals/')
    ? 'final'
    : activeRelPath.startsWith('drafts/')
    ? 'draft'
    : activeRelPath.startsWith('outlines/')
    ? 'outline'
    : activeRelPath.startsWith('prompts/')
    ? 'prompt'
    : 'doc';

  const activeChapterBanner = boot.chapters.find((c) => c.chapterKey === activeChapterKey || c.versions.some((v) => v.relPath === activeRelPath));
  const currentVersions: BookFileEntry[] = activeChapterBanner?.versions || [...boot.files.finals, ...boot.files.drafts];
  const otherPendingVersion =
    !reviewSession && boot.activeBook && activeChapterBanner
      ? activeChapterBanner.versions.find(
          (v) => pendingReviewRelPaths.has(v.relPath) && v.relPath !== activeRelPath
        ) || null
      : null;
  const otherPendingReview = (() => {
    if (!otherPendingVersion || !boot.activeBook) return null;
    const sess = reviewSessions[makeReviewKey(boot.activeBook, otherPendingVersion.relPath)];
    if (!sess) return null;
    const count = (sess.hunks || []).filter((h) => h.type !== 'equal').length;
    if (count === 0) return null;
    return { relPath: otherPendingVersion.relPath, name: otherPendingVersion.name, count };
  })();

  const handleExportCurrent = async (format: 'txt' | 'md' | 'docx') => {
    if (!content.trim()) {
      showToast('当前编辑区为空，无法导出');
      return;
    }
    const baseName =
      activeChapterBanner && !isDoc && activeAssetKind !== 'outline' && activeAssetKind !== 'prompt'
        ? activeChapterBanner.title || activeRelPath.split('/').pop()?.replace(/\.(md|txt)$/i, '') || 'chapter'
        : activeRelPath.split('/').pop()?.replace(/\.(md|txt)$/i, '') || 'export';
    const isMdDoc = isDoc || activeAssetKind === 'outline' || activeAssetKind === 'prompt';
    try {
      const res = await studio.exportEditorContent({
        content,
        format,
        filenameBase: baseName,
        title: isMdDoc ? '' : baseName,
        isMarkdown: isMdDoc,
      });
      if (res.canceled) return;
      showToast(res.filePath ? `已导出至 ${res.filePath}` : `已开始下载 ${res.filename}`);
    } catch (err) {
      showToast(`导出失败：${(err as Error).message}`);
    }
  };
  const activeChapterLabel = activeRelPath
    ? isDoc
      ? activeRelPath
      : `${activeChapterKey} · ${isFinal ? 'FINAL' : activeRelPath.split('/').pop()}`
    : '';

  return (
    <div className="studio-shell">
      <TopBar
        books={boot.books}
        activeBook={boot.activeBook}
        activePacksCount={(boot.bookConfig?.packs || []).length}
        activeStylePack={(boot.stylePacks || []).find((s) => s.name === boot.bookConfig?.style_pack) || null}
        onSelectBook={handleSelectBook}
        onNewBook={() => setShowNewBook(true)}
        onOpenBookPacks={() => setShowBookPacks(true)}
        onRenameBook={handleRenameBook}
        onDeleteBook={handleDeleteBook}
        onExportFullBook={handleExportFullBook}
        onRevealBookFolder={handleRevealBookFolder}
        liveChangedCount={liveChangedCount}
        onAnalyzeEditImpact={async () => {
          if (!boot?.activeBook || !activeRelPath) return;
          setAnalyzingImpact(true);
          try {
            const res = await studio.analyzeEditImpact({
              book: boot.activeBook,
              editorContext: buildEditorContext(),
            });
            showToast(`已完成跨章联动排查（分析 ${res.editCount} 处修改）`);
          } catch (err) {
            showToast(`联动排查失败：${(err as Error).message}`);
          } finally {
            setAnalyzingImpact(false);
          }
        }}
        kbMountedCount={boot.knowledge?.activeSummary.mountedGlobalCount || 0}
        kbDocCount={boot.knowledge?.activeSummary.totalDocs || 0}
        onOpenKnowledge={() => setShowKbModal(true)}
        onOpenImport={() => setShowImportModal(true)}
        onOpenVolumes={() => setShowVolumeModal(true)}
        onOpenBookPlanner={() => setBookPlanner({ tab: 'vinegar' })}
        onOpenAudit={() => setShowAudit(true)}
        onNewChapter={() => handleNewChapter(null)}
        onRenameChapter={
          activeRelPath && !isDoc
            ? () =>
                handleRenameFile({
                  name: activeRelPath.split('/').pop() || activeRelPath,
                  relPath: activeRelPath,
                  group: isFinal ? 'final' : 'draft',
                  chapterKey: activeChapterKey,
                  bytes: 0,
                  mtimeMs: 0,
                })
            : undefined
        }
        onOpenFind={() => setFindOpenSignal((n) => n + 1)}
        onSplitChapter={() => setSplitCursorOffset(0)}
        onNormalize={handleNormalize}
        onOpenDiff={() => setDiffModal({})}
        onOpenSnapshots={() => setShowSnapshots(true)}
        onCopyCodeblock={handleCopyCodeblock}
        onToggleFont={async () => {
          const next = boot.state.editorFont === 'serif' ? 'sans' : 'serif';
          const res = await studio.updateSettings({ editorFont: next });
          setBoot(res.bootstrap);
        }}
        onFontSizeDelta={async (delta) => {
          const next = Math.min(26, Math.max(12, (boot.state.editorFontSize || 16) + delta));
          const res = await studio.updateSettings({ editorFontSize: next });
          setBoot(res.bootstrap);
        }}
        activeChapterLabel={activeChapterLabel}
        isFinal={isFinal}
        cjkChars={cjkChars}
        theme={boot.state.theme}
        accentPreset={boot.state.accentPreset || 'apple_blue'}
        surfaceStyle={boot.state.surfaceStyle || 'apple'}
        onToggleTheme={async () => {
          const next = boot.state.theme === 'light' ? 'dark' : 'light';
          applyTheme(next);
          const res = await studio.updateSettings({ theme: next });
          setBoot(res.bootstrap);
        }}
        onQuickAccent={async (presetId) => {
          applyTheme(boot.state.theme, { accentPreset: presetId });
          const res = await studio.updateSettings({ accentPreset: presetId });
          setBoot(res.bootstrap);
        }}
        onQuickSurface={async (sf) => {
          applyTheme(boot.state.theme, { surfaceStyle: sf });
          const res = await studio.updateSettings({ surfaceStyle: sf });
          setBoot(res.bootstrap);
        }}
        showLeft={showLeft}
        onToggleLeft={() => setShowLeft((v) => !v)}
        showRight={showRight}
        onToggleRight={() => setShowRight((v) => !v)}
        onOpenSettings={() => setShowSettings(true)}
      />

      {distillBanner && (
        <div className="alert-banner warn" style={{ borderRadius: 0, padding: '5px 14px' }}>
          <span>错题表达库已累计 <strong>{distillBanner.total}</strong> 条，建议蒸馏 3–5 条正向个人文风规则沉淀到 <code>style_anchors.md</code>！</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => {
                setRefSplitRelPath('expression_log.md');
                setDistillBanner(null);
              }}
            >
              打开并蒸馏规则
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setDistillBanner(null)}>稍后</button>
          </div>
        </div>
      )}

      {postFinalizeBanner && (
        <div className="alert-banner ok" style={{ borderRadius: 0, padding: '5px 14px' }}>
          <span>章节 <strong>{postFinalizeBanner.chapterKey}</strong> 已定稿归档！要不要顺手更新 <code>story_bible.md</code> 防止后续吃书？</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-sm btn-primary" onClick={handleSuggestBiblePatch}>生成大纲增量建议</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setPostFinalizeBanner(null)}>忽略</button>
          </div>
        </div>
      )}

      <div className="workspace">
        <LeftChapterSidebar
          pendingReviewRelPaths={pendingReviewRelPaths}
          visible={showLeft}
          width={leftWidth}
          chapters={boot.chapters}
          files={boot.files}
          docs={boot.files.docs}
          volumeConfig={boot.volumeConfig}
          sidebarPrefs={boot.state.sidebarPrefs}
          activeRelPath={activeRelPath}
          onSelectFile={(entry, chKey) => {
            if (dirty && !isFinal) {
              setPromptModal({
                kind: 'confirm',
                title: '有未保存的修改',
                description: `当前稿件「${activeRelPath}」尚未保存，确定切换至「${entry.name}」吗？`,
                confirmLabel: '放弃并切换',
                danger: true,
                onConfirm: () => openFile(boot.activeBook, entry.relPath, chKey, true),
              });
              return;
            }
            openFile(boot.activeBook, entry.relPath, chKey, true);
          }}
          onOpenOrCreateAsset={handleOpenOrCreateAsset}
          onOpenRefSplit={(relPath) => setRefSplitRelPath((cur) => (cur === relPath ? null : relPath))}
          onDiffFile={(entry) => setDiffModal({ initialRelPath: entry.relPath })}
          onLinkChapter={(chKey) => {
            setPromptModal({
              kind: 'link-chapter',
              title: '手动绑定草稿归组',
              chapterKey: chKey,
              finals: boot.files.finals.map((f) => f.name),
              currentLink: boot.state.chapterLinks?.[boot.activeBook]?.[chKey] || '',
              onConfirm: async (finalFilename) => {
                const res = await studio.linkChapter({ book: boot.activeBook, chapterKey: chKey, finalFilename });
                setBoot((prev) => (prev ? { ...prev, chapters: res.chapters, files: res.files || prev.files } : prev));
                showToast(finalFilename ? `已绑定到 ${finalFilename}` : '已取消绑定');
              },
            });
          }}
          onDeleteDraft={(entry) => {
            setPromptModal({
              kind: 'confirm',
              title: '删除草稿',
              description: `确定永久删除草稿文件「${entry.relPath}」吗？（不影响 FINAL 定稿）`,
              confirmLabel: '确认删除',
              danger: true,
              onConfirm: async () => {
                try {
                  await studio.deleteDraft(boot.activeBook, entry.relPath);
                  const refreshed = await studio.refreshChapters(boot.activeBook);
                  setBoot((prev) => (prev ? { ...prev, chapters: refreshed.chapters, files: refreshed.files } : prev));
                  showToast(`已删除 ${entry.name}`);
                } catch (err) {
                  showToast(`删除失败：${(err as Error).message}`);
                }
              },
            });
          }}
          onDeleteFile={handleDeleteAsset}
          onRenameFile={handleRenameFile}
          onOpenAudit={() => setShowAudit(true)}
          onOpenImport={() => setShowImportModal(true)}
          onOpenVolumeManager={() => setShowVolumeModal(true)}
          onSaveVolumes={handleSaveVolumes}
          onNewChapter={handleNewChapter}
          onStartDraftChapter={(chKey, volId) => handleNewChapter(volId, chKey)}
          onOpenVolumeScaffold={(volId) => setBookPlanner({ tab: 'scaffold', volumeId: volId })}
          onOpenSettings={() => setShowSettings(true)}
        />

        {showLeft && (
          <div
            className="pane-resizer"
            onPointerDown={(e) => startResize('left', e)}
            onDoubleClick={() => resetPaneWidth('left')}
            title="拖拽调整左侧栏宽度（双击重置）"
          />
        )}

        <div className="center-cluster">
          <CenterEditor
            relPath={activeRelPath}
            content={content}
            isFinal={isFinal}
            isDoc={isDoc}
            assetKind={activeAssetKind}
            dirty={dirty}
            cjkChars={cjkChars}
            editorFont={boot.state.editorFont}
            editorFontSize={boot.state.editorFontSize || 16}
            editorLineHeight={boot.state.editorLineHeight || 1.95}
            onToggleFont={async () => {
              const next = boot.state.editorFont === 'serif' ? 'sans' : 'serif';
              const res = await studio.updateSettings({ editorFont: next });
              setBoot(res.bootstrap);
            }}
            onChangeFontSize={async (size) => {
              const res = await studio.updateSettings({ editorFontSize: size });
              setBoot(res.bootstrap);
            }}
            onChange={setContent}
            onSave={handleSave}
            onExportCurrent={handleExportCurrent}
            otherPendingReview={otherPendingReview}
            onJumpToPendingReview={
              otherPendingReview
                ? () => openFile(boot.activeBook, otherPendingReview.relPath, activeChapterBanner?.chapterKey, false)
                : undefined
            }
            onNormalize={handleNormalize}
            onCopyCodeblock={handleCopyCodeblock}
            onCompleteReview={handleCompleteReview}
            onDirectFinalize={handleDirectFinalize}
            onOpenDiff={() => setDiffModal({})}
            onOpenSnapshots={() => setShowSnapshots(true)}
            onOpenChunks={(cursorPos) => setSplitCursorOffset(cursorPos ?? 0)}
            onRenameCurrent={
              activeRelPath && !isDoc
                ? () =>
                    handleRenameFile({
                      name: activeRelPath.split('/').pop() || activeRelPath,
                      relPath: activeRelPath,
                      group: isFinal ? 'final' : 'draft',
                      chapterKey: activeChapterKey,
                      bytes: 0,
                      mtimeMs: 0,
                    })
                : undefined
            }
            onOpenLogFix={(orig, revised) => setLogFixModal({ chapter: activeChapterKey, orig, revised })}
            book={boot.activeBook}
            chapterKey={activeChapterKey}
            baselineContent={baselineContent}
            characters={boot.promptContext?.characters || []}
            editorEngine={boot.state.editorEngine || 'antigravity'}
            hasDeepseek={Boolean(boot.state.hasDeepseekApiKey)}
            agyModels={boot.agyStatus?.models || []}
            currentAgyModel={boot.state.agyModel || ''}
            onNotify={showToast}
            onSendCritiqueToChat={(txt) =>
              void studio
                .sendDirectChat({ book: boot.activeBook, target: 'antigravity', message: txt })
                .catch((err) => showToast(`发送失败：${(err as Error).message}`))
            }
            onPromptContextUpdated={(pc) => setBoot((prev) => (prev ? { ...prev, promptContext: pc } : prev))}
            onBookConfigUpdated={(cfg) => setBoot((prev) => (prev ? { ...prev, bookConfig: cfg } : prev))}
            verifying={relayStatus.stage === 'antigravity_verifying'}
            prescan={prescan}
            versions={currentVersions}
            guardrails={boot.guardrailDefs || []}
            guardrailsChecked={guardrailsChecked}
            onToggleGuardrail={handleToggleGuardrail}
            onRunPrescan={handleRunPrescan}
            externalUpdateNotice={externalUpdateNotice}
            liveAiEdit={liveAiEdit}
            onReloadExternal={async () => {
              if (!boot?.activeBook || !activeRelPath) return;
              try {
                const disk = await studio.readFile(boot.activeBook, activeRelPath);
                setExternalUpdateNotice(null);
                if (content.trim() && disk.content.trim() !== content.trim()) {
                  await openDiffReviewFromTexts({
                    beforeText: content,
                    afterText: disk.content,
                    relPath: activeRelPath,
                    chapterKey: activeChapterKey,
                    sourceLabel: '外部文件修改（待确认）',
                  });
                } else {
                  await openFile(boot.activeBook, activeRelPath, activeChapterKey, true);
                }
              } catch (err) {
                showToast(`读取外部修改失败：${(err as Error).message}`);
              }
            }}
            onDismissExternal={() => setExternalUpdateNotice(null)}
            autosaveNotice={autosaveDraft ? autosaveDraft.at.slice(11, 19) : null}
            onRestoreAutosave={() => {
              if (autosaveDraft) setContent(autosaveDraft.text);
              setAutosaveDraft(null);
              showToast('已恢复自动暂存草稿');
            }}
            onDiscardAutosave={() => {
              if (boot.activeBook && activeRelPath) {
                try { localStorage.removeItem(autosaveKey(boot.activeBook, activeRelPath)); } catch {}
              }
              setAutosaveDraft(null);
            }}
            findOpenSignal={findOpenSignal}
            replaceOpenSignal={replaceOpenSignal}
            prescanOpenSignal={prescanOpenSignal}
            onCopyText={async (txt) => {
              await studio.copyText(txt);
              showToast('已复制');
            }}
            reviewSession={reviewSession}
            onUpdateHunk={handleUpdateHunk}
            onBulkDecision={handleBulkDecision}
            onApplyReview={handleApplyReview}
            onCancelReview={async () => {
              const rs = reviewSession;
              if (!rs || !boot?.activeBook) return;
              const origText = rs.originalContent ?? mergeReviewHunks(rs.hunks, 'keep');
              setContent(origText);
              setSavedContent(origText);
              clearFileReviewSession(boot.activeBook, rs.savedRelPath || activeRelPath);
              if (rs.savedRelPath && !isFinal && !isDoc && origText.trim()) {
                try {
                  await studio.saveFile(boot.activeBook, rs.savedRelPath, origText, { normalize: false });
                  setSavedContent(origText);
                } catch {
                  // ignore restore error
                }
              }
              showToast('已放弃本次 AI 修改，保留原文');
            }}
            prevFileLabel={previousFile?.relPath ? previousFile.relPath.split('/').pop() : undefined}
            onGoBackFile={
              previousFile
                ? () => {
                    const prev = previousFile;
                    setPreviousFile(null);
                    openFile(boot.activeBook, prev.relPath, prev.chapterKey, false);
                  }
                : undefined
            }
          />

          {refSplitRelPath && (
            <RefSplitDrawer
              book={boot.activeBook}
              docs={boot.files.docs}
              activeDocRelPath={refSplitRelPath}
              expressionLog={boot.expressionLog}
              onSelectDoc={setRefSplitRelPath}
              onClose={() => setRefSplitRelPath(null)}
              onToast={showToast}
            />
          )}
        </div>

        {showRight && (
          <div
            className="pane-resizer"
            onPointerDown={(e) => startResize('right', e)}
            onDoubleClick={() => resetPaneWidth('right')}
            title="拖拽调整右侧 AI 栏宽度（双击重置）"
          />
        )}

        <RightAiDock
          ref={rightDockRef}
          visible={showRight}
          width={rightWidth}
          activeBook={boot.activeBook}
          activeChapterKey={activeChapterKey}
          dialogs={activeDialogs}
          streamingAg={streamingAg}
          streamingGm={streamingGm}
          relayStatus={relayStatus}
          agyStatus={boot.agyStatus}
          agyUsage={boot.agyUsage || null}
          onRefreshAgyUsage={async () => {
            try {
              const usage = await studio.getAgyUsage(true);
              setBoot((prev) => (prev ? { ...prev, agyUsage: usage } : prev));
            } catch (err) {
              showToast(`刷新额度失败：${(err as Error).message}`);
            }
          }}
          kbSummary={boot.knowledge?.activeSummary}
          onOpenKnowledge={() => setShowKbModal(true)}
          agyModel={boot.state.agyModel || 'gemini-pro-orchestrator-neon'}
          orchestratorSummary={
            /orchestrator/i.test(boot.state.agyModel || '')
              ? `规划：${boot.state.orchestratorPlanner || '默认'} → 执行：${boot.state.orchestratorExecutor || '默认'}`
              : undefined
          }
          onChangeAgyModel={async (model) => {
            const res = await studio.updateSettings({ agyModel: model });
            setBoot(res.bootstrap);
            const found = res.bootstrap.agyStatus?.models?.find((m) => m.id === model);
            showToast(`反重力模型已切至：${found?.label || model}`);
          }}
          editorEngine={boot.state.editorEngine || 'antigravity'}
          deepseekModel={boot.state.deepseekModel || 'deepseek-chat'}
          hasDeepseekApiKey={Boolean(boot.state.hasDeepseekApiKey)}
          onChangeEditorEngine={async (engine) => {
            const res = await studio.updateSettings({ editorEngine: engine });
            setBoot(res.bootstrap);
            showToast(
              engine === 'gemini_web'
                ? '已切至：双 Web 模式（Gemini 编审网页 + 执笔网页）'
                : '编审引擎已切回：反重力 CLI'
            );
          }}
          onChangeDeepseekModel={async (model) => {
            const res = await studio.updateSettings({ deepseekModel: model });
            setBoot(res.bootstrap);
            showToast(`DeepSeek 模型已切至：${model}`);
          }}
          onOpenHandoff={async (defaultTarget) => {
            let webTranscript: { role: 'user' | 'assistant'; text: string }[] | null = null;
            if ((boot.state.editorEngine || 'antigravity') === 'gemini_web') {
              webTranscript = await rightDockRef.current?.extractEditorWebTranscript().catch(() => null) || null;
            }
            setHandoffModal({ defaultTarget, webTranscript });
          }}
          onResumeEditorWeb={async (text) => {
            try {
              await studio.resumeEditorWeb({ book: boot.activeBook, chapterKey: activeChapterKey, text });
            } catch (err) {
              showToast(`处理编审网页回复失败：${(err as Error).message}`);
            }
          }}
          pendingEditorWebFill={pendingEditorWebFill}
          onClearPendingEditorWebFill={() => setPendingEditorWebFill(null)}
          geminiMode={boot.state.geminiMode || 'agy_clean'}
          geminiWebPreferredModel={boot.state.geminiWebPreferredModel || ''}
          autoRelay={boot.state.autoRelay !== false}
          defaultCleanChat={Boolean(boot.state.defaultCleanChat)}
          quotaMode={boot.state.quotaMode || 'mode1'}
          quickPrompts={boot.state.quickPrompts || []}
          promptContext={boot.promptContext}
          onChangeGeminiMode={async (mode) => {
            const res = await studio.updateSettings({ geminiMode: mode });
            setBoot(res.bootstrap);
            showToast(
              mode === 'agy_clean'
                ? 'Gemini 已切至：独立干净 agy 会话'
                : mode === 'api'
                ? 'Gemini 已切至：API Key 流式直连'
                : 'Gemini 已切至：网页版内嵌/宽屏连接'
            );
          }}
          onToggleAutoRelay={async () => {
            const res = await studio.updateSettings({ autoRelay: !boot.state.autoRelay });
            setBoot(res.bootstrap);
          }}
          activeIsDraft={Boolean(activeRelPath && !isFinal && !isDoc)}
          nextChapterInfo={(() => {
            let maxNum = 0;
            for (const f of [...boot.files.finals, ...boot.files.drafts]) {
              const m = String(f.chapterKey || '').match(/^ch(\d{1,4})/i);
              if (m) maxNum = Math.max(maxNum, Number(m[1]));
            }
            const nextNum = maxNum + 1;
            return {
              num: nextNum,
              chapterKey: `ch${String(nextNum).padStart(2, '0')}`,
              label: `第 ${nextNum} 章`,
            };
          })()}
          onConfirmPrompt={async (opts) => {
            try {
              await studio.confirmPrompt({ book: boot.activeBook, ...opts });
            } catch (err) {
              showToast(`确认发送失败：${(err as Error).message}`);
            }
          }}
          onStartRelay={async (opts) => {
            try {
              await studio.startRelay({
                book: boot.activeBook,
                chapterKey: activeChapterKey,
                ...opts,
                editorContext: buildEditorContext(),
              });
            } catch (err) {
              showToast(`启动接力失败：${(err as Error).message}`);
            }
          }}
          onSendDirect={async (lane, msg) => {
            try {
              await studio.sendDirectChat({
                book: boot.activeBook,
                target: lane,
                message: msg,
                editorContext: lane === 'antigravity' ? buildEditorContext() : null,
              });
            } catch (err) {
              showToast(`发送失败：${(err as Error).message}`);
            }
          }}
          onApplyBiblePatch={(bp) => {
            setBiblePatchModal({
              chapterKey: bp.chapterKey || activeChapterKey,
              summary: '反重力建议同步更新 story_bible.md',
              patch: bp.patch,
            });
          }}
          syncEditorContext={syncEditorContext}
          onToggleSyncEditorContext={() => setSyncEditorContext((v) => !v)}
          liveEditorSummary={{
            relPath: activeRelPath,
            isFinal,
            changedCount: liveChangedCount,
            dirty,
          }}
          analyzingImpact={analyzingImpact}
          onAnalyzeEditImpact={async () => {
            if (!boot?.activeBook || !activeRelPath) return;
            setAnalyzingImpact(true);
            try {
              const res = await studio.analyzeEditImpact({
                book: boot.activeBook,
                editorContext: buildEditorContext(),
              });
              showToast(`已完成跨章联动排查（分析 ${res.editCount} 处修改）`);
            } catch (err) {
              showToast(`联动排查失败：${(err as Error).message}`);
            } finally {
              setAnalyzingImpact(false);
            }
          }}
          onResumeWebGemini={async (text) => {
            try {
              await studio.resumeRelayWithGemini({ book: boot.activeBook, chapterKey: activeChapterKey, text });
            } catch (err) {
              showToast(`转回审查失败：${(err as Error).message}`);
            }
          }}
          onRequestPasteGemini={() => {
            setPromptModal({
              kind: 'paste-gemini',
              title: '手动粘贴回传 Gemini 回复',
              hint: '自动抓取未获取到内容时，可在这里粘贴 Gemini 网页版最新回复，自动转回反重力审查。',
              onConfirm: async (text) => {
                await studio.resumeRelayWithGemini({ book: boot.activeBook, chapterKey: activeChapterKey, text });
              },
            });
          }}
          onLoadToEditor={async (text) => {
            const headLine = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
            const mZh = headLine.replace(/^[#>*\s【\[]+/, '').match(/^第\s*(\d{1,4})\s*章/);
            const headingKey = mZh ? `ch${String(Number(mZh[1])).padStart(2, '0')}` : '';
            const isDifferentChapter = Boolean(headingKey && headingKey.toLowerCase() !== activeChapterKey.toLowerCase());
            if ((isFinal || isDoc || !activeRelPath || isDifferentChapter) && boot?.activeBook && text.trim().length > 20) {
              let maxNum = 0;
              for (const f of [...boot.files.finals, ...boot.files.drafts]) {
                const m = String(f.chapterKey || '').match(/^ch(\d{1,4})/i);
                if (m) maxNum = Math.max(maxNum, Number(m[1]));
              }
              const nextKey = isDifferentChapter ? headingKey : `ch${String(maxNum + 1).padStart(2, '0')}`;
              const rawRel = `drafts/${nextKey}_raw.md`;
              try {
                await studio.saveFile(boot.activeBook, rawRel, text, { normalize: true });
                const refreshed = await studio.refreshChapters(boot.activeBook).catch(() => null);
                if (refreshed) {
                  setBoot((prev) =>
                    prev
                      ? {
                          ...prev,
                          chapters: refreshed.chapters,
                          files: refreshed.files,
                          volumeConfig: refreshed.volumeConfig || prev.volumeConfig,
                        }
                      : prev
                  );
                }
                setActiveChapterKey(nextKey);
                setActiveRelPath(rawRel);
                setIsFinal(false);
                setIsDoc(false);
                setContent(text);
                setSavedContent(text);
                setBaselineContent(text);
                showToast(`已自动识别为新章并写入 ${rawRel}`);
                return;
              } catch {
                // fall through to editor load
              }
            }
            if (content.trim() && text.trim() !== content.trim()) {
              openDiffReviewFromTexts({
                beforeText: content,
                afterText: text,
                relPath: activeRelPath,
                chapterKey: activeChapterKey,
                sourceLabel: 'AI 回复建议修改',
              });
              return;
            }
            setContent(text);
            showToast('已载入中间编辑区（记得 Ctrl+S 保存或点完成审查）');
          }}
          onDiffWithEditor={(text) => {
            setDiffModal({ compareContent: text, compareLabel: 'AI 对话回复版本' });
          }}
          onRequestCreateDialog={(lane, webUrl) => {
            setPromptModal({
              kind: 'input',
              title: lane === 'gemini' ? '新建 Gemini 对话框' : '新建反重力对话框',
              label: '对话框名称',
              initialValue: lane === 'gemini' ? '新 Gemini 对话' : '新反重力对话',
              onConfirm: async (title) => {
                const res = await studio.createDialog({ book: boot.activeBook, lane, title, webUrl });
                setActiveDialogs(res.dialogs);
                showToast(`已创建并切换到「${res.dialog.title}」`);
              },
            });
          }}
          onRequestRenameDialog={(lane, dlg: DialogItem) => {
            setPromptModal({
              kind: 'input',
              title: '重命名对话框',
              label: '新名称',
              initialValue: dlg.title,
              onConfirm: async (title) => {
                const res = await studio.renameDialog({ book: boot.activeBook, lane, dialogId: dlg.id, title });
                setActiveDialogs(res.dialogs);
                showToast('已重命名');
              },
            });
          }}
          onRequestDeleteDialog={(lane, dlg: DialogItem) => {
            setPromptModal({
              kind: 'confirm',
              title: '移除对话框',
              description: `确定移除对话框「${dlg.title}」吗？（不会删除 Antigravity 桌面端或 Gemini 网页里的原对话）`,
              confirmLabel: '移除',
              danger: true,
              onConfirm: async () => {
                const res = await studio.deleteDialog({ book: boot.activeBook, lane, dialogId: dlg.id });
                setActiveDialogs(res.dialogs);
                showToast('已移除对话框');
              },
            });
          }}
          onRequestBookmarkWeb={(title, url) => {
            setPromptModal({
              kind: 'input',
              title: '收藏当前 Gemini 网页对话',
              label: '书签名称',
              initialValue: title || 'Gemini 网页对话',
              hint: url,
              confirmLabel: '收藏',
              onConfirm: async (name) => {
                const res = await studio.bindWebDialogUrl({ book: boot.activeBook, title: name, webUrl: url });
                setActiveDialogs(res.dialogs);
                showToast(`已收藏「${name}」，可在下拉框一键切回`);
              },
            });
          }}
          onAbort={() => studio.abortRelay()}
          onDialogsChanged={(nextDialogs, msg) => {
            setActiveDialogs(nextDialogs);
            if (msg) showToast(msg);
          }}
          onOpenTransfer={(lane, tab) => setTransferModal({ lane, tab: tab || (lane === 'gemini' ? 'gemini_web' : 'desktop') })}
          onOpenSettings={() => setShowSettings(true)}
          onToast={showToast}
          forceTab={forceRightTab}
          onClearForceTab={() => setForceRightTab(null)}
          pendingWebFill={pendingWebFill}
          onClearPendingWebFill={() => setPendingWebFill(null)}
        />
      </div>

      {promptModal && <PromptDialogModal modal={promptModal} onClose={() => setPromptModal(null)} />}

      {transferModal && (
        <DialogTransferModal
          activeBook={boot.activeBook}
          initialTab={transferModal.tab}
          defaultLane={transferModal.lane}
          savedGeminiDialogs={activeDialogs?.gemini || []}
          onScanWebHistory={() => rightDockRef.current?.scanWebHistory() || Promise.resolve([])}
          onSyncCurrentWebChat={
            rightDockRef.current ? () => rightDockRef.current!.syncCurrentWebChat() : undefined
          }
          onClose={() => setTransferModal(null)}
          onUpdated={(nextDialogs, switchLane, msg) => {
            setActiveDialogs(nextDialogs);
            setForceRightTab(switchLane);
            showToast(msg);
          }}
        />
      )}

      {diffModal && (
        <VersionDiffModal
          book={boot.activeBook}
          chapterKey={activeChapterKey}
          currentLabel={activeRelPath || '当前编辑区'}
          currentContent={content}
          versions={
            diffModal.initialRelPath
              ? currentVersions.some((v) => v.relPath === diffModal.initialRelPath)
                ? [currentVersions.find((v) => v.relPath === diffModal.initialRelPath)!, ...currentVersions.filter((v) => v.relPath !== diffModal.initialRelPath)]
                : [...boot.files.finals, ...boot.files.drafts]
              : currentVersions.filter((v) => v.relPath !== activeRelPath)
          }
          initialCompareContent={diffModal.compareContent}
          initialCompareLabel={diffModal.compareLabel}
          onApplyRight={(next) => {
            setContent(next);
            showToast('已应用对比版本到编辑区');
          }}
          onLogFix={(p) => setLogFixModal(p)}
          onClose={() => setDiffModal(null)}
        />
      )}

      {logFixModal && (
        <LogFixModal
          book={boot.activeBook}
          initialChapter={logFixModal.chapter}
          initialOrig={logFixModal.orig}
          initialRevised={logFixModal.revised}
          onLogged={(msg, needsDistill) => {
            showToast(needsDistill ? `${msg}（已满 15 条，可在错题库分屏蒸馏规则！）` : msg);
            refreshBootstrap(false);
          }}
          onClose={() => setLogFixModal(null)}
        />
      )}

      {showAudit && (
        <BookAuditModal
          book={boot.activeBook}
          onJumpToFile={(relPath, chKey) => openFile(boot.activeBook, relPath, chKey, true)}
          onClose={() => setShowAudit(false)}
        />
      )}

      {showSnapshots && (
        <SnapshotModal
          book={boot.activeBook}
          relPath={activeRelPath}
          currentContent={content}
          onRestore={(txt, label) => {
            setContent(txt);
            showToast(`已恢复快照「${label}」（记得保存）`);
          }}
          onDiff={(txt, label) => setDiffModal({ compareContent: txt, compareLabel: label })}
          onToast={showToast}
          onClose={() => setShowSnapshots(false)}
        />
      )}

      {biblePatchModal && (
        <StoryBiblePatchModal
          book={boot.activeBook}
          chapterKey={biblePatchModal.chapterKey}
          summary={biblePatchModal.summary}
          initialPatch={biblePatchModal.patch}
          onApplied={() => setPostFinalizeBanner(null)}
          onOpenBibleSplit={() => setRefSplitRelPath('story_bible.md')}
          onToast={showToast}
          onClose={() => setBiblePatchModal(null)}
        />
      )}

      {splitCursorOffset !== null && activeRelPath && (
        <SplitChapterModal
          book={boot.activeBook}
          sourceRelPath={activeRelPath}
          content={content}
          cursorOffset={splitCursorOffset}
          onSplitDone={async (res) => {
            setBoot((prev) =>
              prev
                ? {
                    ...prev,
                    chapters: res.chapters,
                    files: res.files,
                    volumeConfig: res.volumeConfig,
                  }
                : prev
            );
            const firstPart = res.created[0];
            if (firstPart) {
              await openFile(boot.activeBook, firstPart.relPath, firstPart.chapterKey, false);
            }
            showToast(`已成功拆分为 ${res.created.length} 个独立文件`);
          }}
          onClose={() => setSplitCursorOffset(null)}
          onToast={showToast}
        />
      )}

      {readyToFinalize && (
        <FinalizeTitleModal
          info={readyToFinalize}
          onConfirm={async ({ targetFinalFilename, alsoExportDesktop }) => {
            const fin = await studio.finalizeChapter({
              book: readyToFinalize.book,
              chapterKey: readyToFinalize.chapterKey,
              sourceRelPath: readyToFinalize.savedRelPath,
              targetFilename: targetFinalFilename,
              contentOverride: readyToFinalize.content,
              stripLeadingTitle: true,
              alsoExportDesktop,
              overwriteDesktop: false,
            });
            if (fin.needsOverwriteConfirm) {
              setOverwritePrompt({
                book: readyToFinalize.book,
                chapterKey: readyToFinalize.chapterKey,
                sourceRelPath: readyToFinalize.savedRelPath,
                targetFilename: targetFinalFilename,
                content: readyToFinalize.content,
                existingPath: (fin as any).existingPath || targetFinalFilename,
              });
              return;
            }
            setActiveRelPath(fin.finalRelPath || `finals/${targetFinalFilename}`);
            setIsFinal(true);
            setIsDoc(false);
            setContent(readyToFinalize.content);
            setSavedContent(readyToFinalize.content);
            setBaselineContent(readyToFinalize.content);
            setPostFinalizeBanner({ chapterKey: readyToFinalize.chapterKey, content: readyToFinalize.content });
            const refreshed = await studio.refreshChapters(readyToFinalize.book).catch(() => null);
            if (refreshed) {
              setBoot((prev) => (prev ? { ...prev, chapters: refreshed.chapters, files: refreshed.files } : prev));
            }
            showToast(`已落入 ${fin.finalRelPath || `finals/${targetFinalFilename}`}`);
          }}
          onClose={() => setReadyToFinalize(null)}
        />
      )}

      {showSettings && (
        <SettingsModal
          state={boot.state}
          agyStatus={boot.agyStatus}
          bridge={boot.bridge}
          onClose={() => setShowSettings(false)}
          onSaved={() => refreshBootstrap(false)}
          onToast={showToast}
        />
      )}

      {showBookPacks && boot.bookConfig && (
        <BookPacksModal
          book={boot.activeBook}
          bookConfig={boot.bookConfig}
          packs={boot.packs}
          stylePacks={boot.stylePacks || []}
          globalKbs={boot.knowledge?.globalKbs || []}
          mountedKbSlugs={boot.knowledge?.mountedSlugs || []}
          onSaved={(res) => {
            setBoot((prev) =>
              prev
                ? {
                    ...prev,
                    bookConfig: res.config,
                    promptContext: res.promptContext ?? prev.promptContext,
                    knowledge: res.knowledge ?? prev.knowledge,
                    books: prev.books.map((b) =>
                      b.slug === boot.activeBook ? { ...b, packs: res.config.packs, platform: res.config.platform } : b
                    ),
                  }
                : prev
            );
          }}
          onClose={() => setShowBookPacks(false)}
          onToast={showToast}
        />
      )}

      {showNewBook && (
        <NewBookModal
          packs={boot.packs}
          stylePacks={boot.stylePacks || []}
          globalKbs={boot.knowledge?.globalKbs || []}
          onClose={() => setShowNewBook(false)}
          onToast={showToast}
          onCreate={async (payload) => {
            await studio.initBook(payload);
            await refreshBootstrap(false);
            await handleSelectBook(payload.slug);
            await openFile(payload.slug, 'story_bible.md', '', false);
            showToast(`已创建新书《${payload.title}》`);
          }}
          onCocreateDone={async (res, openTarget = 'bible') => {
            await refreshBootstrap(false);
            await handleSelectBook(res.slug);
            if (openTarget === 'outline') {
              const firstOutline = res.createdFiles.find((f) => f.startsWith('outlines/'));
              if (firstOutline) {
                await openFile(res.slug, firstOutline, firstOutline.replace(/^outlines\/|\.md$/g, ''), false);
                return;
              }
            }
            await openFile(res.slug, 'story_bible.md', '', false);
          }}
        />
      )}

      {showKbModal && boot.knowledge && (
        <KnowledgeBaseModal
          book={boot.activeBook}
          bookTitle={boot.bookConfig?.title || boot.activeBook}
          overview={boot.knowledge}
          onOverviewChange={(next) =>
            setBoot((prev) => (prev ? { ...prev, knowledge: next } : prev))
          }
          onClose={() => setShowKbModal(false)}
          onToast={showToast}
        />
      )}

      {showVolumeModal && (
        <VolumeManagerModal
          bookTitle={boot.bookConfig?.title || boot.activeBook}
          initialVolumes={boot.volumeConfig?.volumes || []}
          onSave={handleSaveVolumes}
          onClose={() => setShowVolumeModal(false)}
        />
      )}

      {bookPlanner && boot.activeBook && (
        <BookPlannerModal
          book={boot.activeBook}
          bookTitle={boot.bookConfig?.title || boot.activeBook}
          volumes={boot.volumeConfig?.volumes || []}
          suggestedStartChapter={
            Math.max(
              0,
              ...(boot.chapters || []).map((c) => {
                const m = String(c.chapterKey || '').match(/^ch(\d{1,4})/i);
                return m ? Number(m[1]) : 0;
              })
            ) + 1
          }
          initialTab={bookPlanner.tab}
          initialVolumeId={bookPlanner.volumeId}
          onBibleUpdated={async () => {
            if (activeRelPath === 'story_bible.md') {
              await openFile(boot.activeBook, 'story_bible.md', '', false);
            }
          }}
          onStructureUpdated={(res) => {
            setBoot((prev) =>
              prev
                ? {
                    ...prev,
                    chapters: res.chapters,
                    files: res.files,
                    volumeConfig: res.volumeConfig,
                  }
                : prev
            );
          }}
          onToast={showToast}
          onClose={() => setBookPlanner(null)}
        />
      )}

      {showImportModal && (
        <ImportManuscriptModal
          book={boot.activeBook}
          bookTitle={boot.bookConfig?.title || boot.activeBook}
          volumes={boot.volumeConfig?.volumes || []}
          onImported={async (res) => {
            setBoot((prev) =>
              prev
                ? {
                    ...prev,
                    chapters: res.chapters,
                    files: res.files,
                    volumeConfig: res.volumeConfig,
                  }
                : prev
            );
            const last = res.imported[res.imported.length - 1];
            if (last) {
              await openFile(boot.activeBook, last.relPath, last.chapterKey, false);
            }
            showToast(`已导入 ${res.imported.length} 章`);
          }}
          onAnalyzeImported={async (imported) => {
            setShowRight(true);
            setForceRightTab('antigravity');
            const latestTwo = imported.slice(-2);
            const snippets: string[] = [];
            for (const item of latestTwo) {
              const f = await studio.readFile(boot.activeBook, item.relPath).catch(() => null);
              if (f) {
                snippets.push(`### ${item.filename}\n\`\`\`text\n${f.content.slice(0, 3500)}\n\`\`\``);
              }
            }
            const prompt = [
              `我刚刚把之前写到一半的 ${imported.length} 章文稿导入到了《${boot.bookConfig?.title || boot.activeBook}》（文件列表：${imported.map((x) => x.filename).slice(0, 20).join('、')}${imported.length > 20 ? ' 等' : ''}）。`,
              `请先通读下面最新章节节选，帮我提炼：`,
              `1. **当前剧情进度、核心人物状态与未收伏笔**`,
              `2. **作者现有文风特征（3 条正向描述，用于后续 Gemini 执笔对齐）**`,
              `3. 把可直接追加到 \`story_bible.md\` 的初始档案放在 \`<BIBLE_PATCH>...</BIBLE_PATCH>\` 标签内。`,
              '',
              snippets.join('\n\n'),
            ].join('\n');
            studio.sendDirectChat({ book: boot.activeBook, target: 'antigravity', message: prompt }).catch((err) => {
              showToast(`发起通读失败：${(err as Error).message}`);
            });
          }}
          onClose={() => setShowImportModal(false)}
          onToast={showToast}
        />
      )}

      {overwritePrompt && (
        <div className="modal-backdrop" onClick={() => setOverwritePrompt(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">桌面底本同名文件确认</div>
            <div className="modal-body">
              <div className="alert-banner warn">
                桌面目录已存在同名文件：<code>{overwritePrompt.existingPath}</code>
              </div>
              {overwritePrompt.diffSummary && (
                <div style={{ fontSize: 12 }}>
                  差异：字数变化 {overwritePrompt.diffSummary.charDelta} · 修改 {overwritePrompt.diffSummary.modified} 段 · 新增 {overwritePrompt.diffSummary.added} · 删除 {overwritePrompt.diffSummary.removed}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn" onClick={() => setOverwritePrompt(null)}>保留桌面旧版</button>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await studio.finalizeChapter({
                    book: overwritePrompt.book,
                    chapterKey: overwritePrompt.chapterKey,
                    sourceRelPath: overwritePrompt.sourceRelPath,
                    targetFilename: overwritePrompt.targetFilename,
                    contentOverride: overwritePrompt.content,
                    stripLeadingTitle: true,
                    alsoExportDesktop: true,
                    overwriteDesktop: true,
                  });
                  setOverwritePrompt(null);
                  setPostFinalizeBanner({ chapterKey: overwritePrompt.chapterKey, content: overwritePrompt.content });
                  await refreshBootstrap(false);
                  showToast(`已覆盖同步桌面底本 ${overwritePrompt.targetFilename}`);
                }}
              >
                确认覆盖并落入 Final
              </button>
            </div>
          </div>
        </div>
      )}

      {handoffModal && boot?.activeBook && (
        <HandoffModal
          book={boot.activeBook}
          chapterKey={activeChapterKey}
          currentEngine={boot.state.editorEngine || 'antigravity'}
          defaultTarget={handoffModal.defaultTarget}
          hasDeepseekApiKey={Boolean(boot.state.hasDeepseekApiKey)}
          interruptedTask={relayStatus.interruptedTask || null}
          webTranscript={handoffModal.webTranscript || null}
          editorContext={buildEditorContext()}
          onClose={() => setHandoffModal(null)}
          onOpenSettings={() => {
            setHandoffModal(null);
            setShowSettings(true);
          }}
          onCompleted={(res) => {
            if (res.bootstrap) setBoot(res.bootstrap);
            setForceRightTab('antigravity');
            showToast(
              res.resumed
                ? `已无缝交接至 ${res.targetEngine} 并自动续跑中断任务！`
                : `已无缝交接至 ${res.targetEngine}（交接总结已注入）`
            );
          }}
          onToast={showToast}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
