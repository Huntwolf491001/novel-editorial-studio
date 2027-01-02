import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  AlignLeft,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookmarkPlus,
  BookPlus,
  Camera,
  Check,
  CheckCheck,
  ClipboardCopy,
  Copy,
  Download,
  Edit3,
  FileCheck2,
  GitCompare,
  History,
  Lock,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Search,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Star,
  Unlock,
  X,
} from 'lucide-react';
import type {
  BookConfig,
  BookFileEntry,
  GuardrailDef,
  PrescanResult,
  PromptCharacter,
  PromptContextData,
  ReviewHunk,
  ReviewSession,
} from '../types/studio';
import { studio } from '../lib/transport';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';
import { PrescanDrawer } from './PrescanDrawer';
import { MarkdownViewer } from './MarkdownViewer';
import { SelectionToolPopover, type SelectionPopoverState } from './SelectionToolPopover';

interface CenterEditorProps {
  relPath: string;
  content: string;
  isFinal: boolean;
  isDoc: boolean;
  assetKind?: 'final' | 'draft' | 'outline' | 'prompt' | 'doc';
  dirty: boolean;
  cjkChars: number;
  editorFont: 'sans' | 'serif';
  editorFontSize: number;
  editorLineHeight: number;
  onToggleFont: () => void;
  onChangeFontSize: (size: number) => void;
  onChange: (value: string) => void;
  onSave: () => void;
  onExportCurrent?: (format: 'txt' | 'md' | 'docx') => void;
  otherPendingReview?: { relPath: string; name: string; count: number } | null;
  onJumpToPendingReview?: () => void;
  onNormalize: () => void;
  onCopyCodeblock: () => void;
  onCompleteReview: () => void;
  onDirectFinalize?: () => void;
  onOpenDiff: () => void;
  onOpenSnapshots: () => void;
  onOpenChunks: (cursorOffset?: number) => void;
  onRenameCurrent?: () => void;
  onOpenLogFix: (orig: string, revised: string) => void;
  verifying: boolean;
  prescan: PrescanResult | null;
  versions: BookFileEntry[];
  guardrails: GuardrailDef[];
  guardrailsChecked: Record<string, boolean>;
  onToggleGuardrail: (id: string) => void;
  onRunPrescan: (beforeRel?: string) => void;
  externalUpdateNotice: string | null;
  liveAiEdit?: { relPath: string; editCount: number; stage: 'auditing' | 'verifying' } | null;
  onReloadExternal: () => void;
  onDismissExternal: () => void;
  autosaveNotice: string | null;
  onRestoreAutosave: () => void;
  onDiscardAutosave: () => void;
  findOpenSignal: number;
  replaceOpenSignal: number;
  prescanOpenSignal: number;
  onCopyText: (text: string) => void;
  // Track-changes review session
  reviewSession: ReviewSession | null;
  onUpdateHunk: (id: string, patch: Partial<ReviewHunk>) => void;
  onBulkDecision: (decision: 'accept' | 'keep') => void;
  onApplyReview: (mode: 'edit' | 'accept_all_edit' | 'reverify' | 'finalize') => void;
  onCancelReview: () => void;
  prevFileLabel?: string;
  onGoBackFile?: () => void;
  book?: string;
  chapterKey?: string;
  baselineContent?: string;
  characters?: PromptCharacter[];
  editorEngine?: 'antigravity' | 'deepseek' | 'gemini_web';
  hasDeepseek?: boolean;
  agyModels?: { id: string; label: string }[];
  currentAgyModel?: string;
  onNotify?: (msg: string) => void;
  onSendCritiqueToChat?: (text: string) => void;
  onPromptContextUpdated?: (pc: PromptContextData) => void;
  onBookConfigUpdated?: (cfg: BookConfig) => void;
}

export function CenterEditor({
  relPath,
  content,
  isFinal,
  isDoc,
  assetKind = isFinal ? 'final' : isDoc ? 'doc' : 'draft',
  dirty,
  cjkChars,
  editorFont,
  editorFontSize,
  editorLineHeight,
  onToggleFont,
  onChangeFontSize,
  onChange,
  onSave,
  onExportCurrent,
  otherPendingReview = null,
  onJumpToPendingReview,
  onNormalize,
  onCopyCodeblock,
  onCompleteReview,
  onDirectFinalize,
  onOpenDiff,
  onOpenSnapshots,
  onOpenChunks,
  onRenameCurrent,
  onOpenLogFix,
  verifying,
  prescan,
  versions,
  guardrails,
  guardrailsChecked,
  onToggleGuardrail,
  onRunPrescan,
  externalUpdateNotice,
  liveAiEdit = null,
  onReloadExternal,
  onDismissExternal,
  autosaveNotice,
  onRestoreAutosave,
  onDiscardAutosave,
  findOpenSignal,
  replaceOpenSignal,
  prescanOpenSignal,
  onCopyText,
  reviewSession,
  onUpdateHunk,
  onBulkDecision,
  onApplyReview,
  onCancelReview,
  prevFileLabel,
  onGoBackFile,
  book = '',
  chapterKey = '',
  baselineContent = '',
  characters = [],
  editorEngine = 'antigravity',
  hasDeepseek = false,
  agyModels = [],
  currentAgyModel = '',
  onNotify,
  onSendCritiqueToChat,
  onPromptContextUpdated,
  onBookConfigUpdated,
}: CenterEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const reviewScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollMemoryRef = useRef<Record<string, { scrollTop: number; selectionStart: number }>>({});
  const [unlockedFinal, setUnlockedFinal] = useState(false);
  const readOnly = isFinal && !unlockedFinal;
  const [wide, setWide] = useState(false);
  const [showPrescan, setShowPrescan] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [beforeRelPath, setBeforeRelPath] = useState('');
  const [editingHunkId, setEditingHunkId] = useState<string | null>(null);
  const isMarkdownDoc = (isDoc || assetKind === 'outline' || assetKind === 'prompt') && /\.md$/i.test(relPath);
  const [viewMode, setViewMode] = useState<'preview' | 'edit'>(isMarkdownDoc ? 'preview' : 'edit');
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [activeReviewIdx, setActiveReviewIdx] = useState(0);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    start: number;
    end: number;
    text: string;
  } | null>(null);
  const [selectionPopover, setSelectionPopover] = useState<SelectionPopoverState | null>(null);

  const notify = (msg: string) => {
    if (onNotify) onNotify(msg);
  };

  const replaceRangeInEditor = (start: number, end: number, replacement: string, snapshotNote?: string) => {
    if (readOnly) return;
    const ta = textareaRef.current;
    const savedScroll = ta?.scrollTop ?? 0;
    if (book && relPath && !isDoc && content.trim()) {
      void studio
        .createSnapshot({
          book,
          relPath,
          content,
          note: snapshotNote || '局部替换前自动留痕',
          source: 'selection_replace',
        })
        .catch(() => {});
    }
    const next = content.slice(0, start) + replacement + content.slice(end);
    onChange(next);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(start, start + replacement.length);
      el.scrollTop = savedScroll;
      if (backdropRef.current) backdropRef.current.scrollTop = savedScroll;
    });
  };

  const handleTextareaContextMenu = (e: React.MouseEvent<HTMLTextAreaElement>) => {
    if (e.shiftKey) return; // Escape hatch for native browser menu
    e.preventDefault();
    const ta = e.currentTarget;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? start;
    const text = content.slice(start, end);
    setCtxMenu({ x: e.clientX, y: e.clientY, start, end, text });
  };

  const ctxMenuItems: ContextMenuItem[] = useMemo(() => {
    if (!ctxMenu) return [];
    const hasSel = ctxMenu.text.length > 0 && ctxMenu.text.trim().length > 0;
    const trimmed = ctxMenu.text.trim();
    const isShortWord = hasSel && !trimmed.includes('\n') && trimmed.length <= 12;

    const handleQuickTerm = async (mode: 'allowlist' | 'ban') => {
      if (!book) return;
      try {
        const res = await studio.quickAddBookTerm({ book, term: trimmed, mode });
        if (onBookConfigUpdated) onBookConfigUpdated(res.config);
        notify(res.message);
      } catch (err) {
        notify(`词库更新失败：${(err as Error).message}`);
      }
    };

    const handleCopy = async () => {
      if (hasSel) {
        await navigator.clipboard.writeText(ctxMenu.text).catch(() => onCopyText(ctxMenu.text));
        notify('已复制选中文字');
      }
    };
    const handleCut = async () => {
      if (!hasSel || readOnly) return;
      await navigator.clipboard.writeText(ctxMenu.text).catch(() => onCopyText(ctxMenu.text));
      replaceRangeInEditor(ctxMenu.start, ctxMenu.end, '', '剪切前留痕');
    };
    const handlePaste = async () => {
      if (readOnly) return;
      try {
        const clip = await navigator.clipboard.readText();
        if (clip) replaceRangeInEditor(ctxMenu.start, ctxMenu.end, clip, '粘贴前留痕');
      } catch {
        notify('请使用 Ctrl+V 粘贴');
      }
    };
    const handleSelectAll = () => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(0, content.length);
    };

    if (!hasSel) {
      const items: ContextMenuItem[] = [];
      if (!isDoc && content.trim() && book) {
        items.push({
          key: 'hist_cursor',
          label: '回退光标所在段到历史版本…',
          icon: <History size={13} />,
          onClick: () =>
            setSelectionPopover({
              mode: 'history',
              x: ctxMenu.x,
              y: ctxMenu.y,
              start: ctxMenu.start,
              end: ctxMenu.end,
              text: '',
            }),
        });
        items.push({
          key: 'split_cursor',
          label: '从此处拆分分块…',
          icon: <Scissors size={13} />,
          onClick: () => onOpenChunks(ctxMenu.start),
        });
        items.push({ key: 'sep_base', label: '', separator: true });
      }
      items.push({ key: 'paste', label: '粘贴', hint: 'Ctrl+V', disabled: readOnly, onClick: () => void handlePaste() });
      items.push({ key: 'select_all', label: '全选', hint: 'Ctrl+A', onClick: handleSelectAll });
      return items;
    }

    const items: ContextMenuItem[] = [];
    if (book) {
      items.push({
        key: 'ai_critique',
        label: '仅点评此段（省额度）',
        icon: <Sparkles size={13} />,
        onClick: () =>
          setSelectionPopover({
            mode: 'ai',
            subMode: 'critique',
            x: ctxMenu.x,
            y: ctxMenu.y,
            start: ctxMenu.start,
            end: ctxMenu.end,
            text: ctxMenu.text,
          }),
      });
      items.push({
        key: 'ai_rewrite',
        label: '按要求局部改写…',
        icon: <Edit3 size={13} />,
        onClick: () =>
          setSelectionPopover({
            mode: 'ai',
            subMode: 'rewrite',
            x: ctxMenu.x,
            y: ctxMenu.y,
            start: ctxMenu.start,
            end: ctxMenu.end,
            text: ctxMenu.text,
          }),
      });
      items.push({ key: 'sep1', label: '', separator: true });
      items.push({
        key: 'history',
        label: '回退此段到历史版本…',
        icon: <History size={13} />,
        onClick: () =>
          setSelectionPopover({
            mode: 'history',
            x: ctxMenu.x,
            y: ctxMenu.y,
            start: ctxMenu.start,
            end: ctxMenu.end,
            text: ctxMenu.text,
          }),
      });
      items.push({ key: 'sep2', label: '', separator: true });

      if (isShortWord) {
        items.push({
          key: 'term_allow',
          label: `将「${trimmed}」加入白名单`,
          icon: <ShieldCheck size={13} />,
          onClick: () => void handleQuickTerm('allowlist'),
        });
        items.push({
          key: 'term_ban',
          label: `将「${trimmed}」加入禁用词`,
          icon: <ShieldOff size={13} />,
          danger: true,
          onClick: () => void handleQuickTerm('ban'),
        });
        items.push({ key: 'sep_term', label: '', separator: true });
      }

      items.push({
        key: 'tpl_pos',
        label: '设为正面模板（标杆样文）…',
        icon: <Star size={13} />,
        onClick: () =>
          setSelectionPopover({
            mode: 'template',
            polarity: 'positive',
            x: ctxMenu.x,
            y: ctxMenu.y,
            start: ctxMenu.start,
            end: ctxMenu.end,
            text: ctxMenu.text,
          }),
      });
      items.push({
        key: 'tpl_neg',
        label: '设为反面模板（避雷样句）…',
        icon: <AlertTriangle size={13} />,
        onClick: () =>
          setSelectionPopover({
            mode: 'template',
            polarity: 'negative',
            x: ctxMenu.x,
            y: ctxMenu.y,
            start: ctxMenu.start,
            end: ctxMenu.end,
            text: ctxMenu.text,
          }),
      });
      items.push({
        key: 'log_fix',
        label: '记入错题表达库（带对照）…',
        icon: <BookPlus size={13} />,
        onClick: () => onOpenLogFix(ctxMenu.text, ''),
      });
      items.push({
        key: 'quick_note',
        label: '摘录到设定 / 角色声纹…',
        icon: <BookmarkPlus size={13} />,
        onClick: () =>
          setSelectionPopover({
            mode: 'note',
            x: ctxMenu.x,
            y: ctxMenu.y,
            start: ctxMenu.start,
            end: ctxMenu.end,
            text: ctxMenu.text,
          }),
      });
      items.push({ key: 'sep3', label: '', separator: true });
    }

    items.push({
      key: 'find_sel',
      label: '全章查找选中词',
      icon: <Search size={13} />,
      onClick: () => {
        const q = trimmed.split('\n')[0].slice(0, 40);
        setFindQuery(q);
        setMatchIdx(0);
        setShowFind(true);
        setTimeout(() => findInputRef.current?.focus(), 0);
      },
    });
    if (!isDoc) {
      items.push({
        key: 'split_sel',
        label: '从此处拆分分块…',
        icon: <Scissors size={13} />,
        onClick: () => onOpenChunks(ctxMenu.start),
      });
    }
    items.push({ key: 'sep4', label: '', separator: true });
    items.push({ key: 'copy', label: '复制', icon: <Copy size={13} />, hint: 'Ctrl+C', onClick: () => void handleCopy() });
    items.push({ key: 'cut', label: '剪切', hint: 'Ctrl+X', disabled: readOnly, onClick: () => void handleCut() });
    items.push({ key: 'paste', label: '粘贴', hint: 'Ctrl+V', disabled: readOnly, onClick: () => void handlePaste() });
    items.push({ key: 'select_all', label: '全选', hint: 'Ctrl+A', onClick: handleSelectAll });
    return items;
  }, [ctxMenu, book, isDoc, readOnly, content]);

  useEffect(() => {
    setViewMode((isDoc || assetKind === 'outline' || assetKind === 'prompt') && /\.md$/i.test(relPath) ? 'preview' : 'edit');
  }, [relPath, isDoc, assetKind]);

  useEffect(() => {
    if (!reviewSession) return;
    const total = reviewSession.hunks.length;
    const changed = reviewSession.hunks.filter((h) => h.type !== 'equal').length;
    setOnlyChanges(total > 12 && total - changed > changed);
    setActiveReviewIdx(0);
  }, [reviewSession?.savedRelPath, reviewSession?.sourceLabel]);

  // Restore scroll position when switching files, closing review, or returning to edit mode
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta || !relPath || reviewSession || (isMarkdownDoc && viewMode === 'preview')) return;
    const saved = scrollMemoryRef.current[relPath];
    if (saved) {
      ta.scrollTop = saved.scrollTop;
      if (backdropRef.current) backdropRef.current.scrollTop = saved.scrollTop;
    }
  }, [relPath, reviewSession, isMarkdownDoc, viewMode]);

  const rememberScroll = () => {
    const ta = textareaRef.current;
    if (!ta || !relPath) return;
    scrollMemoryRef.current[relPath] = { scrollTop: ta.scrollTop, selectionStart: ta.selectionStart || 0 };
    if (backdropRef.current) backdropRef.current.scrollTop = ta.scrollTop;
  };

  useEffect(() => {
    if (!showMoreMenu) return;
    const onDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) setShowMoreMenu(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showMoreMenu]);

  useEffect(() => {
    if (!showExportMenu) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) setShowExportMenu(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showExportMenu]);

  // Find & Replace
  const [showFind, setShowFind] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matchIdx, setMatchIdx] = useState(0);
  const [findJumpNonce, setFindJumpNonce] = useState(0);

  useEffect(() => {
    setUnlockedFinal(false);
    setShowPrescan(false);
    setBeforeRelPath('');
    setEditingHunkId(null);
  }, [relPath]);

  useEffect(() => {
    if (findOpenSignal > 0) {
      setShowFind(true);
      setTimeout(() => findInputRef.current?.focus(), 0);
    }
  }, [findOpenSignal]);

  useEffect(() => {
    if (replaceOpenSignal > 0) {
      setShowFind(true);
      setShowReplace(true);
      setTimeout(() => findInputRef.current?.focus(), 0);
    }
  }, [replaceOpenSignal]);

  useEffect(() => {
    if (prescanOpenSignal > 0 && !isDoc && relPath) {
      if (!prescan) onRunPrescan(beforeRelPath);
      setShowPrescan((v) => !v);
    }
  }, [prescanOpenSignal]);

  const matches = useMemo(() => {
    if (!findQuery) return [];
    const hay = caseSensitive ? content : content.toLowerCase();
    const needle = caseSensitive ? findQuery : findQuery.toLowerCase();
    const out: number[] = [];
    let pos = 0;
    while (pos <= hay.length - needle.length && out.length < 500) {
      const idx = hay.indexOf(needle, pos);
      if (idx === -1) break;
      out.push(idx);
      pos = idx + Math.max(1, needle.length);
    }
    return out;
  }, [content, findQuery, caseSensitive]);

  const safeMatchIdx = matches.length > 0 ? matchIdx % matches.length : 0;

  const selectMatch = (idx: number, stealFocus = false) => {
    if (!matches.length) return;
    const wrapped = (idx + matches.length) % matches.length;
    setMatchIdx(wrapped);
    setFindJumpNonce((n) => n + 1);
    const ta = textareaRef.current;
    if (ta && stealFocus) {
      const start = matches[wrapped];
      const end = start + findQuery.length;
      ta.focus();
      ta.setSelectionRange(start, end);
    }
  };

  // Scroll highlighted match into view inside synchronized backdrop without stealing focus from Find input
  useEffect(() => {
    if (!showFind || !findQuery || !matches.length) return;
    const raf = window.requestAnimationFrame(() => {
      const bd = backdropRef.current;
      const ta = textareaRef.current;
      if (!bd || !ta) return;
      const activeMark = bd.querySelector('[data-active-find="1"]') as HTMLElement | null;
      if (!activeMark) return;
      const targetTop = Math.max(0, activeMark.offsetTop - ta.clientHeight * 0.35);
      ta.scrollTop = targetTop;
      bd.scrollTop = targetTop;
      if (relPath) {
        scrollMemoryRef.current[relPath] = { scrollTop: targetTop, selectionStart: ta.selectionStart || 0 };
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [showFind, findQuery, safeMatchIdx, matches.length, findJumpNonce]);

  const highlightedBackdrop = useMemo(() => {
    if (!showFind || !findQuery || matches.length === 0) return null;
    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    for (let i = 0; i < matches.length; i++) {
      const start = matches[i];
      if (start < cursor) continue;
      if (start > cursor) {
        nodes.push(content.slice(cursor, start));
      }
      nodes.push(
        <mark
          key={`fm_${i}_${start}`}
          data-active-find={i === safeMatchIdx ? '1' : undefined}
          className={`find-hl ${i === safeMatchIdx ? 'active' : ''}`}
        >
          {content.slice(start, start + findQuery.length)}
        </mark>
      );
      cursor = start + findQuery.length;
    }
    if (cursor < content.length) {
      nodes.push(content.slice(cursor));
    }
    // Trailing newline prevents height mismatch on last empty line
    nodes.push('\n');
    return nodes;
  }, [showFind, findQuery, matches, content, safeMatchIdx]);

  useLayoutEffect(() => {
    if (backdropRef.current && textareaRef.current) {
      backdropRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  }, [highlightedBackdrop, content, editorFontSize, editorLineHeight, editorFont, wide]);

  const handleReplaceOne = () => {
    if (readOnly || !matches.length) return;
    const start = matches[safeMatchIdx];
    const next = content.slice(0, start) + replaceText + content.slice(start + findQuery.length);
    onChange(next);
  };

  const handleReplaceAll = () => {
    if (readOnly || !findQuery) return;
    if (caseSensitive) {
      onChange(content.split(findQuery).join(replaceText));
    } else {
      const esc = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      onChange(content.replace(new RegExp(esc, 'gi'), () => replaceText));
    }
  };

  const alertCounts = useMemo(() => {
    if (!prescan) return null;
    const pp = prescan.report.pain_points;
    let red = 0;
    let yellow = 0;
    if (pp.P3_precision.alert) red++;
    if (pp.P5_jargon.alert) red++;
    if (pp.P6_defensive_negation.alert) red++;
    if (pp.P1_contrast.alert) yellow++;
    if (pp.P2_compression.alert) yellow++;
    if (pp.P4_inflation.alert) yellow++;
    if (pp.M7_cliches.burst_alert) yellow++;
    return { red, yellow };
  }, [prescan]);

  const jumpToLine = (line: number) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const lines = content.split('\n');
    let offset = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length - 1); i++) {
      offset += lines[i].length + 1;
    }
    const end = offset + (lines[line - 1]?.length || 0);
    ta.focus();
    ta.setSelectionRange(offset, end);
    ta.scrollTop = Math.max(0, (line - 4) * editorFontSize * editorLineHeight);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (!readOnly) onSave();
    }
  };

  // Track-Changes Highlighted Review Mode
  if (reviewSession) {
    const actionable = reviewSession.hunks.filter((h) => h.type !== 'equal');
    const acceptedCount = actionable.filter((h) => h.decision === 'accept').length;
    const keptCount = actionable.filter((h) => h.decision === 'keep').length;
    const pendingCount = actionable.filter((h) => h.decision === 'pending').length;

    const visibleIndices = new Set<number>();
    if (!onlyChanges) {
      reviewSession.hunks.forEach((_, i) => visibleIndices.add(i));
    } else {
      reviewSession.hunks.forEach((h, i) => {
        if (h.type !== 'equal') {
          if (i > 0) visibleIndices.add(i - 1);
          visibleIndices.add(i);
          if (i + 1 < reviewSession.hunks.length) visibleIndices.add(i + 1);
        }
      });
    }

    const jumpReviewCard = (delta: number) => {
      if (!actionable.length) return;
      const next = (activeReviewIdx + delta + actionable.length) % actionable.length;
      setActiveReviewIdx(next);
      const targetId = actionable[next].id;
      const el = reviewScrollRef.current?.querySelector(`[data-hunk-id="${targetId}"]`) as HTMLElement | null;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };

    return (
      <section className="center-pane">
        <div className="review-banner">
          <div>
            <strong>{reviewSession.sourceLabel || 'AI 审校建议'}：{actionable.length} 处修改</strong>
            <span style={{ marginLeft: 8, color: 'var(--text-secondary)', fontSize: 11.5 }}>
              接受 {acceptedCount} · 保留 {keptCount} · 待确认 {pendingCount}
            </span>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
              原文仍安全保留，切换其他章节不会丢失本页审核进度
            </div>
          </div>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setOnlyChanges((v) => !v)} title="只显示修改段落及前后文">
              {onlyChanges ? '显示全文' : '仅看修改'}
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => jumpReviewCard(-1)} title="上一处修改">
              <ArrowUp size={12} />
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => jumpReviewCard(1)} title="下一处修改">
              <ArrowDown size={12} />
            </button>
            <button className="btn btn-sm" onClick={() => onBulkDecision('accept')}>
              <CheckCheck size={12} /> 全接受
            </button>
            <button className="btn btn-sm" onClick={() => onBulkDecision('keep')}>
              <RotateCcw size={12} /> 全保留
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => onApplyReview('accept_all_edit')} title="一键接受所有修改并保存">
              全部接受并应用
            </button>
            <button className="btn btn-sm" onClick={() => onApplyReview('edit')} title="仅应用已点「接受/手改」的段落，待确认的保留原文">
              应用已选
            </button>
            <button className="btn btn-ok btn-sm" onClick={() => onApplyReview('finalize')}>
              直接落入 Final
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onCancelReview}>
              取消
            </button>
          </div>
        </div>

        <div className="review-scroll" ref={reviewScrollRef}>
          <div className="review-inner">
            {reviewSession.hunks.map((h, i) => {
              if (!visibleIndices.has(i)) return null;
              if (h.type === 'equal') {
                return (
                  <div key={h.id} className="review-para-equal">
                    {h.newText}
                  </div>
                );
              }
              const isEditingThis = editingHunkId === h.id;
              return (
                <div key={h.id} data-hunk-id={h.id} className={`review-card ${h.decision}`}>
                  <div className="review-card-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="badge badge-warn">{h.category || '客观修改'}</span>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{h.reason}</span>
                    </div>
                    <span
                      className={`badge ${
                        h.decision === 'accept'
                          ? 'badge-ok'
                          : h.decision === 'keep'
                          ? 'badge-info'
                          : h.decision === 'custom'
                          ? 'badge-danger'
                          : 'badge-muted'
                      }`}
                    >
                      {h.decision === 'accept'
                        ? '已接受'
                        : h.decision === 'keep'
                        ? '保持原样'
                        : h.decision === 'custom'
                        ? '已自行修改'
                        : '待确认'}
                    </span>
                  </div>

                  {isEditingThis ? (
                    <textarea
                      className="textarea"
                      rows={4}
                      style={{ fontFamily: 'var(--font-serif)', fontSize: editorFontSize, lineHeight: 1.8 }}
                      value={h.customText}
                      onChange={(e) => onUpdateHunk(h.id, { customText: e.target.value, decision: 'custom' })}
                    />
                  ) : h.decision === 'custom' ? (
                    <div className="review-diff-body">{h.customText}</div>
                  ) : (
                    <div className="review-diff-body">
                      {h.inline.map((seg, idx) => (
                        <span
                          key={idx}
                          className={
                            seg.type === 'removed'
                              ? 'diff-del'
                              : seg.type === 'added'
                              ? 'diff-add'
                              : undefined
                          }
                        >
                          {seg.text}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="review-card-actions">
                    <button
                      className={`btn btn-sm ${h.decision === 'accept' ? 'btn-ok' : ''}`}
                      onClick={() => {
                        setEditingHunkId(null);
                        onUpdateHunk(h.id, { decision: 'accept' });
                      }}
                    >
                      <Check size={12} /> 接受修改
                    </button>
                    <button
                      className={`btn btn-sm ${h.decision === 'keep' ? 'btn-primary' : ''}`}
                      onClick={() => {
                        setEditingHunkId(null);
                        onUpdateHunk(h.id, { decision: 'keep' });
                      }}
                    >
                      <RotateCcw size={12} /> 保持原样
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        if (isEditingThis) {
                          setEditingHunkId(null);
                        } else {
                          if (!h.customText) onUpdateHunk(h.id, { customText: h.newText || h.oldText, decision: 'custom' });
                          setEditingHunkId(h.id);
                        }
                      }}
                    >
                      <Edit3 size={12} /> {isEditingThis ? '完成手改' : '自行修改'}
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => onOpenLogFix(h.oldText, h.decision === 'custom' ? h.customText : h.newText)}
                      title="把这处改动沉淀到错题表达库"
                    >
                      <BookPlus size={12} /> 记入错题
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="center-pane">
      {autosaveNotice && (
        <div className="alert-banner warn" style={{ borderRadius: 0 }}>
          <span>检测到未保存的本地自动恢复草稿：{autosaveNotice}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-sm btn-primary" onClick={onRestoreAutosave}>恢复草稿</button>
            <button className="btn btn-sm" onClick={onDiscardAutosave}>丢弃</button>
          </div>
        </div>
      )}

      {liveAiEdit && (
        <div className="live-ai-bar">
          <span className="dot dot-pulse" />
          <span>
            {liveAiEdit.stage === 'verifying'
              ? `反重力正在原地核查客观看错（已修订 ${liveAiEdit.editCount} 处）…`
              : `反重力正在直接修改文件（已修订 ${liveAiEdit.editCount} 处）…`}
          </span>
        </div>
      )}

      {externalUpdateNotice && !liveAiEdit && (
        <div className="alert-banner info" style={{ borderRadius: 0 }}>
          <span>磁盘文件已更新：{externalUpdateNotice}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-sm btn-primary" onClick={onReloadExternal}>
              <RefreshCw size={12} /> 重新加载
            </button>
            <button className="btn btn-sm" onClick={onDismissExternal}>
              忽略
            </button>
          </div>
        </div>
      )}

      {otherPendingReview && onJumpToPendingReview && (
        <div className="alert-banner warn" style={{ borderRadius: 0 }}>
          <span>
            本章版本「{otherPendingReview.name}」有 {otherPendingReview.count} 处待确认的 AI 修改
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-sm btn-primary" onClick={onJumpToPendingReview}>
              查看高亮修改
            </button>
          </div>
        </div>
      )}

      <div className="editor-bar">
        {relPath && (
          <span
            className={`badge ${
              assetKind === 'final'
                ? 'badge-ok'
                : assetKind === 'draft'
                ? 'badge-warn'
                : assetKind === 'outline'
                ? 'badge-info'
                : assetKind === 'prompt'
                ? 'badge-accent'
                : 'badge-muted'
            }`}
            style={{ flexShrink: 0 }}
          >
            {assetKind === 'final'
              ? 'FINAL 定稿'
              : assetKind === 'draft'
              ? '草稿'
              : assetKind === 'outline'
              ? '本章细纲'
              : assetKind === 'prompt'
              ? '执笔 Prompt'
              : '全书参考'}
          </span>
        )}
        <span style={{ fontWeight: 600, fontSize: 12.5, maxWidth: 230, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={relPath}>
          {relPath || '未选择章节'}
        </span>

        {!isDoc && relPath && onRenameCurrent && (
          <button className="btn btn-ghost btn-sm" style={{ padding: '2px 4px' }} onClick={onRenameCurrent} title="重命名当前文件 (F2)">
            <Pencil size={12} />
          </button>
        )}

        {assetKind === 'prompt' && content.trim() && (
          <button
            className="btn btn-sm"
            onClick={() => onCopyText(content)}
            title="复制当前执笔 Prompt"
          >
            复制 Prompt
          </button>
        )}

        {isFinal && (
          <button className="btn btn-sm" onClick={() => setUnlockedFinal((v) => !v)} title="FINAL 定稿默认只读保护">
            {unlockedFinal ? <Unlock size={12} /> : <Lock size={12} />}
            <span>{unlockedFinal ? '已解锁' : '只读'}</span>
          </button>
        )}

        <div style={{ flex: 1 }} />

        {onGoBackFile && prevFileLabel && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={onGoBackFile}
            title={`返回上一个文件：${prevFileLabel}`}
          >
            <ArrowLeft size={12} /> 返回
          </button>
        )}

        {isMarkdownDoc && (
          <div className="effort-pills">
            <button className={`effort-pill ${viewMode === 'preview' ? 'active' : ''}`} onClick={() => setViewMode('preview')}>
              阅读
            </button>
            <button className={`effort-pill ${viewMode === 'edit' ? 'active' : ''}`} onClick={() => setViewMode('edit')}>
              编辑
            </button>
          </div>
        )}

        {!isDoc && relPath && cjkChars > 5800 && (
          <button
            className="btn btn-sm"
            style={{ borderColor: 'var(--warn)', color: 'var(--warn)' }}
            onClick={() => onOpenChunks(textareaRef.current?.selectionStart ?? 0)}
            title="本章偏长，点击一键拆分"
          >
            <Scissors size={12} /> 分块
          </button>
        )}

        {!isDoc && relPath && (
          <button
            className="btn btn-sm"
            onClick={() => {
              if (!prescan) onRunPrescan(beforeRelPath);
              setShowPrescan((v) => !v);
            }}
            title="打开 prescan.py 完整预检面板 (Ctrl+Shift+P)"
          >
            <Activity size={12} />
            <span>
              {alertCounts ? `${alertCounts.red}红 ${alertCounts.yellow}黄` : '预检'}
            </span>
          </button>
        )}

        <button className="btn btn-sm" onClick={onSave} disabled={!dirty || readOnly} title="保存 (Ctrl+S)">
          <Save size={12} /> {dirty ? '保存*' : '已存'}
        </button>

        {onExportCurrent && relPath && (
          <div className="menubar-group" ref={exportMenuRef}>
            <button
              className="btn btn-sm"
              disabled={!content.trim()}
              onClick={() => setShowExportMenu((v) => !v)}
              title="将当前编辑区内容导出为 TXT、Markdown 或 Word (.docx)"
            >
              <Download size={12} /> 导出
            </button>
            {showExportMenu && (
              <div className="menubar-dropdown right" style={{ minWidth: 192 }}>
                <button
                  className="menubar-item"
                  onClick={() => {
                    setShowExportMenu(false);
                    onExportCurrent('txt');
                  }}
                >
                  <span className="menubar-icon"><Download size={13} /></span>
                  <span className="menubar-label">导出为纯文本 (.txt)</span>
                </button>
                <button
                  className="menubar-item"
                  onClick={() => {
                    setShowExportMenu(false);
                    onExportCurrent('md');
                  }}
                >
                  <span className="menubar-icon"><Download size={13} /></span>
                  <span className="menubar-label">导出为 Markdown (.md)</span>
                </button>
                <button
                  className="menubar-item"
                  onClick={() => {
                    setShowExportMenu(false);
                    onExportCurrent('docx');
                  }}
                >
                  <span className="menubar-icon"><Download size={13} /></span>
                  <span className="menubar-label">导出为 Word 文档 (.docx)</span>
                </button>
              </div>
            )}
          </div>
        )}

        {!isDoc && !isFinal && relPath && onDirectFinalize && (
          <button
            className="btn btn-sm"
            onClick={onDirectFinalize}
            disabled={verifying || !content.trim()}
            title="跳过反重力终审，直接将当前草稿落入 finals/ 定稿（不消耗额度）"
          >
            <FileCheck2 size={12} /> 落入定稿
          </button>
        )}

        {!isDoc && relPath && (
          <button
            className="btn btn-ok btn-sm"
            onClick={onCompleteReview}
            disabled={verifying || !content.trim()}
            title="发给反重力做客观问题终审；无误自动落入 final，有修改则在编辑区高亮待你确认"
          >
            <Check size={13} /> {verifying ? '终审中…' : '完成审查'}
          </button>
        )}

        {/* Minimal overflow menu for secondary editor tools */}
        <div className="menubar-group" ref={moreMenuRef}>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setShowMoreMenu((v) => !v)}
            title="更多编辑工具"
          >
            <MoreHorizontal size={15} />
          </button>
          {showMoreMenu && (
            <div className="menubar-dropdown right" style={{ minWidth: 196 }}>
              <button
                className="menubar-item"
                onClick={() => {
                  setShowMoreMenu(false);
                  setShowFind((v) => !v);
                  setTimeout(() => findInputRef.current?.focus(), 0);
                }}
              >
                <span className="menubar-icon"><Search size={13} /></span>
                <span className="menubar-label">查找与替换</span>
                <span className="menubar-kbd">Ctrl+F</span>
              </button>
              <button className="menubar-item" disabled={!relPath} onClick={() => { setShowMoreMenu(false); onOpenDiff(); }}>
                <span className="menubar-icon"><GitCompare size={13} /></span>
                <span className="menubar-label">版本对比…</span>
              </button>
              <button className="menubar-item" disabled={!relPath} onClick={() => { setShowMoreMenu(false); onOpenSnapshots(); }}>
                <span className="menubar-icon"><Camera size={13} /></span>
                <span className="menubar-label">本地快照备份…</span>
              </button>
              {!isDoc && relPath && (
                <button className="menubar-item" onClick={() => { setShowMoreMenu(false); onOpenChunks(textareaRef.current?.selectionStart ?? 0); }}>
                  <span className="menubar-icon"><Scissors size={13} /></span>
                  <span className="menubar-label">拆分章节分块…</span>
                </button>
              )}
              <div className="menubar-sep" />
              <button className="menubar-item" disabled={readOnly} onClick={() => { setShowMoreMenu(false); onNormalize(); }}>
                <span className="menubar-icon"><AlignLeft size={13} /></span>
                <span className="menubar-label">规范排版（段间空行）</span>
              </button>
              <button className="menubar-item" onClick={() => { setShowMoreMenu(false); onCopyCodeblock(); }}>
                <span className="menubar-icon"><ClipboardCopy size={13} /></span>
                <span className="menubar-label">复制为 text 代码块</span>
              </button>
              <div className="menubar-sep" />
              <button className="menubar-item" onClick={() => { setShowMoreMenu(false); setWide((v) => !v); }}>
                <span className="menubar-icon">{wide ? <Minimize2 size={13} /> : <Maximize2 size={13} />}</span>
                <span className="menubar-label">{wide ? '居中阅读宽度' : '铺满宽屏编辑'}</span>
              </button>
              <button className="menubar-item" onClick={() => { setShowMoreMenu(false); onToggleFont(); }}>
                <span className="menubar-label">切换字体（{editorFont === 'serif' ? '衬线 → 黑体' : '黑体 → 衬线'}）</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {assetKind === 'outline' && (
        <div className="asset-hint-bar info">
          <span>本章细纲 · 保存后反重力在组装 Prompt 与初稿审校时将自动读取本文件。</span>
        </div>
      )}
      {assetKind === 'prompt' && (
        <div className="asset-hint-bar accent">
          <span>执笔 Prompt · 每次在右侧「自动接力起草」生成后会自动归档最新版本到这里。</span>
        </div>
      )}

      {showFind && (
        <div className="find-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <input
              ref={findInputRef}
              className="input"
              style={{ width: 200, padding: '3px 7px', fontSize: 12 }}
              placeholder="查找内容…"
              value={findQuery}
              onChange={(e) => { setFindQuery(e.target.value); setMatchIdx(0); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  selectMatch(e.shiftKey ? safeMatchIdx - 1 : safeMatchIdx + 1, false);
                } else if (e.key === 'Escape') {
                  setShowFind(false);
                  if (matches.length > 0 && textareaRef.current) {
                    const start = matches[safeMatchIdx];
                    textareaRef.current.focus();
                    textareaRef.current.setSelectionRange(start, start + findQuery.length);
                  }
                }
              }}
            />
            <span style={{ fontSize: 11, color: 'var(--text-muted)', minWidth: 52 }}>
              {findQuery ? `${matches.length > 0 ? safeMatchIdx + 1 : 0} / ${matches.length}` : '0 / 0'}
            </span>
            <button className="btn btn-sm" disabled={!matches.length} onClick={() => selectMatch(safeMatchIdx - 1)} title="上一个"><ArrowUp size={12} /></button>
            <button className="btn btn-sm" disabled={!matches.length} onClick={() => selectMatch(safeMatchIdx + 1)} title="下一个"><ArrowDown size={12} /></button>
            <label style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 11, cursor: 'pointer' }}>
              <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} />
              区分大小写
            </label>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowReplace((v) => !v)}>
              {showReplace ? '隐藏替换' : '替换'}
            </button>
            <div style={{ flex: 1 }} />
            <button className="btn btn-ghost btn-sm" onClick={() => setShowFind(false)}><X size={13} /></button>
          </div>
          {showReplace && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 5, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ width: 200, padding: '3px 7px', fontSize: 12 }}
                placeholder="替换为…"
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
              />
              <button className="btn btn-sm" disabled={readOnly || !matches.length} onClick={handleReplaceOne}>替换当前</button>
              <button className="btn btn-sm btn-primary" disabled={readOnly || !matches.length} onClick={handleReplaceAll}>全部替换</button>
            </div>
          )}
        </div>
      )}

      <div className="editor-canvas-wrap" style={{ position: 'relative' }}>
        {isMarkdownDoc && viewMode === 'preview' ? (
          <div className={`md-doc-scroll ${wide ? 'wide' : ''}`}>
            <MarkdownViewer content={content} />
          </div>
        ) : (
          <div className="find-editor-stack">
            {highlightedBackdrop && (
              <div
                ref={backdropRef}
                aria-hidden="true"
                className={`prose-find-backdrop ${editorFont === 'serif' ? 'serif' : ''} ${wide ? 'wide' : ''}`}
                style={{ fontSize: editorFontSize, lineHeight: editorLineHeight }}
              >
                {highlightedBackdrop}
              </div>
            )}
            <textarea
              ref={textareaRef}
              className={`prose-textarea ${editorFont === 'serif' ? 'serif' : ''} ${wide ? 'wide' : ''} ${highlightedBackdrop ? 'has-find-backdrop' : ''}`}
              style={{ fontSize: editorFontSize, lineHeight: editorLineHeight }}
              value={content}
              readOnly={readOnly}
              spellCheck={false}
              onScroll={rememberScroll}
              onClick={rememberScroll}
              onKeyUp={rememberScroll}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={handleKeyDown}
              onContextMenu={handleTextareaContextMenu}
              placeholder="从左侧选择章节，或在右侧开始创作…"
            />
          </div>
        )}

        {showPrescan && !isDoc && (
          <PrescanDrawer
            prescan={prescan}
            versions={versions}
            activeRelPath={relPath}
            beforeRelPath={beforeRelPath}
            guardrails={guardrails}
            guardrailsChecked={guardrailsChecked}
            onToggleGuardrail={onToggleGuardrail}
            onChangeBefore={setBeforeRelPath}
            onRescan={onRunPrescan}
            onJumpToLine={jumpToLine}
            onCopyMarkdown={onCopyText}
            onClose={() => setShowPrescan(false)}
          />
        )}
      </div>

      <div className="statusbar">
        <span>{dirty ? '● 有未保存修改' : '✓ 与磁盘同步'} · UTF-8 无 BOM · LF · {editorFontSize}px</span>
        <span>{isFinal ? 'FINAL 定稿保护中' : 'Ctrl+S 保存 · Ctrl+F/H 查找替换 · Ctrl+Shift+P 预检'}</span>
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={ctxMenuItems}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {selectionPopover && book && (
        <SelectionToolPopover
          state={selectionPopover}
          book={book}
          relPath={relPath}
          chapterKey={chapterKey}
          content={content}
          baselineContent={baselineContent}
          readOnly={readOnly}
          characters={characters}
          editorEngine={editorEngine}
          hasDeepseek={hasDeepseek}
          agyModels={agyModels}
          currentAgyModel={currentAgyModel}
          onReplaceRange={replaceRangeInEditor}
          onOpenLogFix={onOpenLogFix}
          onSendCritiqueToChat={onSendCritiqueToChat}
          onPromptContextUpdated={onPromptContextUpdated}
          onNotify={notify}
          onClose={() => setSelectionPopover(null)}
        />
      )}
    </section>
  );
}
