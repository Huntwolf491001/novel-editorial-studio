import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlignLeft,
  ArrowDown,
  ArrowUp,
  BookPlus,
  Camera,
  Check,
  CheckCheck,
  ClipboardCopy,
  Edit3,
  FileCheck2,
  GitCompare,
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
  Unlock,
  X,
} from 'lucide-react';
import type { BookFileEntry, GuardrailDef, PrescanResult, ReviewHunk, ReviewSession } from '../types/studio';
import { PrescanDrawer } from './PrescanDrawer';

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
  onApplyReview: (mode: 'edit' | 'reverify' | 'finalize') => void;
  onCancelReview: () => void;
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
}: CenterEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const [unlockedFinal, setUnlockedFinal] = useState(false);
  const [wide, setWide] = useState(false);
  const [showPrescan, setShowPrescan] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const [beforeRelPath, setBeforeRelPath] = useState('');
  const [editingHunkId, setEditingHunkId] = useState<string | null>(null);

  useEffect(() => {
    if (!showMoreMenu) return;
    const onDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) setShowMoreMenu(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showMoreMenu]);

  // Find & Replace
  const [showFind, setShowFind] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matchIdx, setMatchIdx] = useState(0);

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

  const readOnly = isFinal && !unlockedFinal;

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

  const selectMatch = (idx: number) => {
    if (!matches.length || !textareaRef.current) return;
    const wrapped = (idx + matches.length) % matches.length;
    setMatchIdx(wrapped);
    const start = matches[wrapped];
    const end = start + findQuery.length;
    const ta = textareaRef.current;
    ta.focus();
    ta.setSelectionRange(start, end);
    const approxLine = content.slice(0, start).split('\n').length;
    ta.scrollTop = Math.max(0, (approxLine - 4) * editorFontSize * editorLineHeight);
  };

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
    const decided = actionable.filter((h) => h.decision !== 'pending').length;

    return (
      <section className="center-pane">
        <div className="review-banner">
          <div>
            <strong>反重力审校建议：{actionable.length} 处修改</strong>
            <span style={{ marginLeft: 8, color: 'var(--text-secondary)' }}>
              已确认 {decided} / {actionable.length}
              {reviewSession.targetFinalFilename ? ` · 目标：${reviewSession.targetFinalFilename}` : ''}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={() => onBulkDecision('accept')}>
              <CheckCheck size={12} /> 全部接受
            </button>
            <button className="btn btn-sm" onClick={() => onBulkDecision('keep')}>
              <RotateCcw size={12} /> 全部保持原样
            </button>
            <button className="btn btn-sm" onClick={() => onApplyReview('edit')}>
              应用并返回编辑
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => onApplyReview('reverify')}>
              应用并重新审查
            </button>
            <button className="btn btn-ok btn-sm" onClick={() => onApplyReview('finalize')}>
              直接落入 Final
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onCancelReview}>
              取消
            </button>
          </div>
        </div>

        <div className="review-scroll">
          <div className="review-inner">
            {reviewSession.hunks.map((h) => {
              if (h.type === 'equal') {
                return (
                  <div key={h.id} className="review-para-equal">
                    {h.newText}
                  </div>
                );
              }
              const isEditingThis = editingHunkId === h.id;
              return (
                <div key={h.id} className={`review-card ${h.decision}`}>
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
                  selectMatch(e.shiftKey ? safeMatchIdx - 1 : safeMatchIdx + 1);
                } else if (e.key === 'Escape') {
                  setShowFind(false);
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
        <textarea
          ref={textareaRef}
          className={`prose-textarea ${editorFont === 'serif' ? 'serif' : ''} ${wide ? 'wide' : ''}`}
          style={{ fontSize: editorFontSize, lineHeight: editorLineHeight }}
          value={content}
          readOnly={readOnly}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="从左侧选择章节，或在右侧开始创作…"
        />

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
    </section>
  );
}
