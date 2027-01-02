import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  BookPlus,
  Check,
  Edit3,
  History,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { studio } from '../lib/transport';
import type {
  PromptCharacter,
  PromptContextData,
  SelectionAiResult,
  SelectionHistoryCandidate,
  SelectionInlineSegment,
} from '../types/studio';

export type SelectionPopoverMode = 'history' | 'ai' | 'template' | 'note';

export interface SelectionPopoverState {
  mode: SelectionPopoverMode;
  subMode?: 'critique' | 'rewrite';
  polarity?: 'positive' | 'negative';
  x: number;
  y: number;
  start: number;
  end: number;
  text: string;
}

interface SelectionToolPopoverProps {
  state: SelectionPopoverState;
  book: string;
  relPath: string;
  chapterKey: string;
  content: string;
  baselineContent?: string;
  readOnly: boolean;
  characters: PromptCharacter[];
  editorEngine: 'antigravity' | 'deepseek' | 'gemini_web';
  hasDeepseek: boolean;
  agyModels: { id: string; label: string }[];
  currentAgyModel: string;
  onReplaceRange: (start: number, end: number, replacement: string, snapshotNote?: string) => void;
  onOpenLogFix: (orig: string, revised: string) => void;
  onSendCritiqueToChat?: (text: string) => void;
  onPromptContextUpdated?: (pc: PromptContextData) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

const REWRITE_PRESETS = ['去AI味', '压字精简', '改口语', '补画面动作', '降说教感'];
const POS_TAGS = ['对话节奏', '动作细节', '情绪留白', '环境镜头', '活人感金句'];
const NEG_TAGS = ['塑料书面腔', '强行总结', '比喻堆砌', '情绪八股', '读心说教'];
const BIBLE_SECTIONS = ['伏笔与悬念', '物品与道具', '世界观设定', '时间线与地点', '人物关系'];

function sourceBadgeLabel(source: string): { text: string; cls: string } {
  if (source === 'ai_before') return { text: '反重力改前', cls: 'warn' };
  if (source === 'ai_after') return { text: '反重力改后', cls: 'accent' };
  if (source === 'baseline') return { text: '打开前原样', cls: 'info' };
  if (source === 'sibling') return { text: '同章版本', cls: 'neutral' };
  if (source === 'selection_replace') return { text: '局部替换前', cls: 'neutral' };
  if (source === 'review_apply') return { text: '应用修订前', cls: 'neutral' };
  if (source === 'user_save') return { text: '保存前', cls: 'neutral' };
  return { text: '手动快照', cls: 'neutral' };
}

function formatShortTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function extractLocalContextSentences(content: string, s: number, e: number, maxChars = 150) {
  const rawBefore = content.slice(Math.max(0, s - maxChars * 2), s).trimEnd();
  const rawAfter = content.slice(e, Math.min(content.length, e + maxChars * 2)).trimStart();
  let beforeContext = rawBefore;
  if (rawBefore) {
    const parts = rawBefore.split(/(?<=[。！？!?；;\n])/);
    beforeContext = (parts[parts.length - 1] || rawBefore).trim();
    if (beforeContext.length < 8 && parts.length > 1) {
      beforeContext = (parts[parts.length - 2] + parts[parts.length - 1]).trim();
    }
    if (beforeContext.length > maxChars) beforeContext = beforeContext.slice(-maxChars).trim();
  }
  let afterContext = rawAfter;
  if (rawAfter) {
    const parts = rawAfter.split(/(?<=[。！？!?；;\n])/);
    afterContext = (parts[0] || rawAfter).trim();
    if (afterContext.length < 8 && parts.length > 1) {
      afterContext = (parts[0] + parts[1]).trim();
    }
    if (afterContext.length > maxChars) afterContext = afterContext.slice(0, maxChars).trim();
  }
  return { beforeContext, afterContext };
}

function InlineDiffView({ segments }: { segments: SelectionInlineSegment[] }) {
  return (
    <div className="selection-diff-view">
      {segments.map((seg, i) => {
        if (seg.type === 'added') return <ins key={i} className="sel-ins">{seg.text}</ins>;
        if (seg.type === 'removed') return <del key={i} className="sel-del">{seg.text}</del>;
        return <span key={i}>{seg.text}</span>;
      })}
    </div>
  );
}

export function SelectionToolPopover({
  state,
  book,
  relPath,
  chapterKey,
  content,
  baselineContent,
  readOnly,
  characters,
  editorEngine,
  hasDeepseek,
  agyModels,
  currentAgyModel,
  onReplaceRange,
  onOpenLogFix,
  onSendCritiqueToChat,
  onPromptContextUpdated,
  onNotify,
  onClose,
}: SelectionToolPopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: state.x, top: state.y });

  // History state
  const [histLoading, setHistLoading] = useState(false);
  const [histError, setHistError] = useState('');
  const [histSpan, setHistSpan] = useState<{ start: number; end: number; currentText: string }>({
    start: state.start,
    end: state.end,
    currentText: state.text,
  });
  const [candidates, setCandidates] = useState<SelectionHistoryCandidate[]>([]);

  // AI state
  const [aiSubMode, setAiSubMode] = useState<'critique' | 'rewrite'>(state.subMode || 'critique');
  const [includeContext, setIncludeContext] = useState(true);
  const [useSession, setUseSession] = useState(false);
  const [engineChoice, setEngineChoice] = useState<'auto' | 'antigravity' | 'deepseek'>('auto');
  const [modelChoice, setModelChoice] = useState<string>(currentAgyModel || '');
  const [instruction, setInstruction] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<SelectionAiResult | null>(null);
  const [manualEditMode, setManualEditMode] = useState(false);
  const [manualRevised, setManualRevised] = useState('');

  // Template state
  const [polarity, setPolarity] = useState<'positive' | 'negative'>(state.polarity || 'positive');
  const [tplText, setTplText] = useState(state.text.trim());
  const [tplTag, setTplTag] = useState(state.polarity === 'negative' ? NEG_TAGS[0] : POS_TAGS[0]);
  const [tplNote, setTplNote] = useState('');
  const [tplSaving, setTplSaving] = useState(false);

  // Note state
  const [noteTarget, setNoteTarget] = useState<'character_voices' | 'story_bible'>('character_voices');
  const [charName, setCharName] = useState(characters[0]?.name || '');
  const [sectionTitle, setSectionTitle] = useState(BIBLE_SECTIONS[0]);
  const [noteText, setNoteText] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = rect.width || 440;
    const height = rect.height || 300;
    const left = Math.max(12, Math.min(state.x, window.innerWidth - width - 16));
    const top = Math.max(54, Math.min(state.y + 8, window.innerHeight - height - 16));
    setPos({ left, top });
  }, [state.x, state.y, state.mode, aiResult, candidates.length, histLoading, aiLoading]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (state.mode !== 'history') return;
    let cancelled = false;
    setHistLoading(true);
    setHistError('');
    studio
      .getSelectionHistory({
        book,
        relPath,
        chapterKey,
        content,
        baselineContent,
        selectionStart: state.start,
        selectionEnd: state.end,
      })
      .then((res) => {
        if (cancelled) return;
        setHistSpan({ start: res.replaceStart, end: res.replaceEnd, currentText: res.currentText });
        setCandidates(res.candidates || []);
      })
      .catch((err) => {
        if (cancelled) return;
        setHistError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setHistLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [state.mode, state.start, state.end]);

  const runAi = async (modeOverride?: 'critique' | 'rewrite', instrOverride?: string) => {
    const m = modeOverride || aiSubMode;
    const instr = instrOverride !== undefined ? instrOverride : instruction;
    setAiLoading(true);
    setAiError('');
    setManualEditMode(false);
    try {
      const { beforeContext, afterContext } = extractLocalContextSentences(content, state.start, state.end, 150);
      const res = await studio.runSelectionAi({
        book,
        relPath,
        chapterKey,
        mode: m,
        selectedText: state.text,
        beforeContext,
        afterContext,
        instruction: instr,
        includeContext,
        useSession,
        engine: engineChoice,
        model: engineChoice === 'antigravity' ? modelChoice : undefined,
      });
      setAiResult(res);
      if (res.mode === 'rewrite' && res.revisedText) {
        setManualRevised(res.revisedText);
      }
    } catch (err) {
      setAiError((err as Error).message);
    } finally {
      setAiLoading(false);
    }
  };

  // Auto-run critique on open for 1-click zero-friction UX
  useEffect(() => {
    if (state.mode === 'ai' && (state.subMode || 'critique') === 'critique') {
      void runAi('critique', '');
    }
  }, [state.mode, state.subMode, state.start, state.end]);

  const handleSaveTemplate = async () => {
    if (!tplText.trim()) return;
    setTplSaving(true);
    try {
      const res = await studio.saveStyleTemplate({
        book,
        polarity,
        text: tplText,
        tag: tplTag,
        note: tplNote,
        chapterKey,
      });
      if (res.promptContext && onPromptContextUpdated) onPromptContextUpdated(res.promptContext);
      onNotify(res.message);
      onClose();
    } catch (err) {
      onNotify(`写入失败：${(err as Error).message}`);
    } finally {
      setTplSaving(false);
    }
  };

  const handleSaveNote = async () => {
    setNoteSaving(true);
    try {
      const res = await studio.appendQuickBookNote({
        book,
        target: noteTarget,
        characterName: noteTarget === 'character_voices' ? charName : undefined,
        sectionTitle: noteTarget === 'story_bible' ? sectionTitle : undefined,
        quote: state.text,
        note: noteText,
        chapterKey,
      });
      if (res.promptContext && onPromptContextUpdated) onPromptContextUpdated(res.promptContext);
      onNotify(res.message);
      onClose();
    } catch (err) {
      onNotify(`摘录失败：${(err as Error).message}`);
    } finally {
      setNoteSaving(false);
    }
  };

  return (
    <div className="selection-popover" ref={panelRef} style={{ left: pos.left, top: pos.top }}>
      <div className="selection-popover-header">
        <span className="selection-popover-title">
          {state.mode === 'history' && <><History size={14} /> 回退此段到历史版本</>}
          {state.mode === 'ai' && <><Sparkles size={14} /> 省额度局部审改</>}
          {state.mode === 'template' && (
            polarity === 'positive'
              ? <><Star size={14} /> 设为正面标杆模板</>
              : <><AlertTriangle size={14} /> 设为反面避雷样句</>
          )}
          {state.mode === 'note' && <><BookmarkPlus size={14} /> 摘录到设定 / 角色声纹</>}
        </span>
        <button className="btn btn-ghost btn-sm" onClick={onClose} title="关闭 (Esc)"><X size={14} /></button>
      </div>

      <div className="selection-popover-body">
        {state.mode === 'history' && (
          <>
            {histLoading && (
              <div className="selection-empty"><Loader2 size={14} className="spin" /> 正在检索历史快照与同章版本…</div>
            )}
            {histError && <div className="alert-banner danger">{histError}</div>}
            {!histLoading && !histError && candidates.length === 0 && (
              <div className="selection-empty">未找到与当前段落不同的历史版本（后续每次保存和反重力改稿都会自动留痕）。</div>
            )}
            {!histLoading && candidates.length > 0 && (
              <div className="history-list">
                {candidates.map((cand) => {
                  const badge = sourceBadgeLabel(cand.source);
                  return (
                    <div key={cand.id} className="history-card">
                      <div className="history-card-top">
                        <span className={`history-badge ${badge.cls}`}>{badge.text}</span>
                        <span className="history-label">{cand.label}</span>
                        {cand.createdAt && <span className="history-time">{formatShortTime(cand.createdAt)}</span>}
                      </div>
                      <InlineDiffView segments={cand.inline} />
                      <div className="history-card-actions">
                        <button
                          className="btn btn-sm btn-primary"
                          disabled={readOnly}
                          onClick={() => {
                            onReplaceRange(histSpan.start, histSpan.end, cand.text, `局部回退至：${cand.label}`);
                            onNotify(`已将选中段落回退至「${cand.label}」`);
                            onClose();
                          }}
                        >
                          仅替换此段
                        </button>
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={() => {
                            onOpenLogFix(cand.text, histSpan.currentText);
                            onClose();
                          }}
                        >
                          <BookPlus size={12} /> 记入错题对照
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {state.mode === 'ai' && (
          <>
            <div className="effort-pills" style={{ width: '100%' }}>
              <button
                className={`effort-pill ${aiSubMode === 'critique' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setAiSubMode('critique');
                  setAiResult(null);
                  setAiError('');
                }}
              >
                仅点评建议
              </button>
              <button
                className={`effort-pill ${aiSubMode === 'rewrite' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setAiSubMode('rewrite');
                  setAiResult(null);
                  setAiError('');
                }}
              >
                按要求局部改写
              </button>
            </div>

            <div className="selection-toggle-row">
              <label className="apple-switch-label" title="关闭后仅发送你选中的那句话，绝对零上下文最省额度">
                <input
                  type="checkbox"
                  className="apple-switch"
                  checked={includeContext}
                  onChange={(e) => setIncludeContext(e.target.checked)}
                />
                <span>带前后各 1 句</span>
              </label>
              <label className="apple-switch-label" title="默认单次无历史调用，省去整段聊天记录 Token">
                <input
                  type="checkbox"
                  className="apple-switch"
                  checked={useSession}
                  onChange={(e) => setUseSession(e.target.checked)}
                />
                <span>沿用当前对话</span>
              </label>
            </div>

            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <select
                className="selection-mini-select"
                value={engineChoice}
                onChange={(e) => setEngineChoice(e.target.value as 'auto' | 'antigravity' | 'deepseek')}
              >
                <option value="auto">
                  自动（
                  {aiSubMode === 'critique' && hasDeepseek
                    ? 'DeepSeek 省额度'
                    : editorEngine === 'deepseek'
                      ? 'DeepSeek'
                      : editorEngine === 'antigravity'
                        ? '反重力 高质改写'
                        : hasDeepseek
                          ? 'DeepSeek'
                          : '反重力'}
                  ）
                </option>
                <option value="antigravity">反重力</option>
                {hasDeepseek && <option value="deepseek">DeepSeek</option>}
              </select>
              {engineChoice === 'antigravity' && agyModels.length > 0 && (
                <select
                  className="selection-mini-select"
                  style={{ flex: 1 }}
                  value={modelChoice}
                  onChange={(e) => setModelChoice(e.target.value)}
                >
                  {agyModels.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              )}
              {aiResult?.estimatedInputChars ? (
                <span className="selection-quota-pill">仅发 {aiResult.estimatedInputChars} 字</span>
              ) : null}
            </div>

            <div className="selection-quote-preview" title={state.text}>
              {state.text.length > 140 ? `${state.text.slice(0, 140)}…` : state.text}
            </div>

            {aiSubMode === 'rewrite' && (
              <div className="selection-chip-row">
                {REWRITE_PRESETS.map((p) => (
                  <button
                    key={p}
                    className={`selection-chip ${instruction === p ? 'active' : ''}`}
                    onClick={() => setInstruction((prev) => (prev ? `${prev}，${p}` : p))}
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="input"
                style={{ flex: 1, fontSize: 12, padding: '6px 9px' }}
                placeholder={aiSubMode === 'critique' ? '可选：想重点看什么问题？' : '输入改写要求（留空默认自然去AI味）'}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !aiLoading) {
                    e.preventDefault();
                    void runAi();
                  }
                }}
              />
              <button className="btn btn-sm btn-primary" disabled={aiLoading} onClick={() => void runAi()}>
                {aiLoading ? <Loader2 size={12} className="spin" /> : aiSubMode === 'critique' ? '点评' : '生成改写'}
              </button>
            </div>

            {aiError && <div className="alert-banner danger">{aiError}</div>}

            {aiResult && aiResult.mode === 'critique' && (
              <div className="selection-result-card">
                <div className="selection-critique-text">{aiResult.critique}</div>
                <div className="history-card-actions">
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      setAiSubMode('rewrite');
                      void runAi('rewrite', instruction || '按以上编辑建议自然改写');
                    }}
                  >
                    转成局部改写
                  </button>
                  {onSendCritiqueToChat && (
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        onSendCritiqueToChat(`针对这段文字的修改建议：\n> ${state.text.slice(0, 120)}\n\n${aiResult.critique || ''}`);
                        onClose();
                      }}
                    >
                      <Send size={12} /> 发到右侧对话
                    </button>
                  )}
                  <button className="btn btn-sm btn-ghost" onClick={() => void runAi('critique')}>
                    <RefreshCw size={12} /> 重评
                  </button>
                </div>
              </div>
            )}

            {aiResult && aiResult.mode === 'rewrite' && (
              <div className="selection-result-card">
                {aiResult.reason && <div className="selection-reason-pill">改动理由：{aiResult.reason}</div>}
                {manualEditMode ? (
                  <textarea
                    className="textarea"
                    rows={4}
                    style={{ fontSize: 12.5, lineHeight: 1.7 }}
                    value={manualRevised}
                    onChange={(e) => setManualRevised(e.target.value)}
                  />
                ) : (
                  <InlineDiffView segments={aiResult.inline || []} />
                )}
                <div className="history-card-actions">
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={readOnly}
                    onClick={() => {
                      onReplaceRange(state.start, state.end, manualRevised || aiResult.revisedText || state.text, '局部AI改写前留痕');
                      onNotify('已替换选中原文');
                      onClose();
                    }}
                  >
                    <Check size={12} /> 替换选中原文
                  </button>
                  <button className="btn btn-sm" onClick={() => setManualEditMode((v) => !v)}>
                    <Edit3 size={12} /> {manualEditMode ? '看对比' : '手改'}
                  </button>
                  <button className="btn btn-sm" onClick={() => void runAi('rewrite')}>
                    <RefreshCw size={12} /> 重生
                  </button>
                  <button
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      onOpenLogFix(state.text, manualRevised || aiResult.revisedText || '');
                      onClose();
                    }}
                  >
                    <BookPlus size={12} /> 记错题
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {state.mode === 'template' && (
          <>
            <div className="effort-pills" style={{ width: '100%' }}>
              <button
                className={`effort-pill ${polarity === 'positive' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setPolarity('positive');
                  setTplTag(POS_TAGS[0]);
                }}
              >
                ★ 正面标杆样文
              </button>
              <button
                className={`effort-pill ${polarity === 'negative' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => {
                  setPolarity('negative');
                  setTplTag(NEG_TAGS[0]);
                }}
              >
                ✕ 反面避雷样句
              </button>
            </div>
            <textarea
              className="textarea"
              rows={3}
              style={{ fontSize: 12.5, lineHeight: 1.7 }}
              value={tplText}
              onChange={(e) => setTplText(e.target.value)}
            />
            <div className="selection-chip-row">
              {(polarity === 'positive' ? POS_TAGS : NEG_TAGS).map((t) => (
                <button
                  key={t}
                  className={`selection-chip ${tplTag === t ? 'active' : ''}`}
                  onClick={() => setTplTag(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <input
              className="input"
              style={{ fontSize: 12, padding: '6px 9px' }}
              placeholder={polarity === 'positive' ? '可选：这句好在哪里（如：收尾克制有余韵）' : '可选：具体雷点（如：塑料书面腔，以后别这么写）'}
              value={tplNote}
              onChange={(e) => setTplNote(e.target.value)}
            />
            <div className="history-card-actions" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-sm" onClick={onClose}>取消</button>
              <button className="btn btn-sm btn-primary" disabled={tplSaving || !tplText.trim()} onClick={handleSaveTemplate}>
                {tplSaving ? '写入中…' : '写入文风锚点'}
              </button>
            </div>
          </>
        )}

        {state.mode === 'note' && (
          <>
            <div className="effort-pills" style={{ width: '100%' }}>
              <button
                className={`effort-pill ${noteTarget === 'character_voices' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => setNoteTarget('character_voices')}
              >
                角色声纹
              </button>
              <button
                className={`effort-pill ${noteTarget === 'story_bible' ? 'active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => setNoteTarget('story_bible')}
              >
                故事圣经
              </button>
            </div>
            <div className="selection-quote-preview" title={state.text}>
              {state.text.length > 140 ? `${state.text.slice(0, 140)}…` : state.text}
            </div>
            {noteTarget === 'character_voices' ? (
              <>
                {characters.length > 0 && (
                  <div className="selection-chip-row">
                    {characters.slice(0, 10).map((c) => (
                      <button
                        key={c.id}
                        className={`selection-chip ${charName === c.name ? 'active' : ''}`}
                        onClick={() => setCharName(c.name)}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  className="input"
                  style={{ fontSize: 12, padding: '6px 9px' }}
                  placeholder="角色名（不存在时自动新建小节）"
                  value={charName}
                  onChange={(e) => setCharName(e.target.value)}
                />
              </>
            ) : (
              <div className="selection-chip-row">
                {BIBLE_SECTIONS.map((s) => (
                  <button
                    key={s}
                    className={`selection-chip ${sectionTitle === s ? 'active' : ''}`}
                    onClick={() => setSectionTitle(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            <input
              className="input"
              style={{ fontSize: 12, padding: '6px 9px' }}
              placeholder="可选：一句备注说明"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
            />
            <div className="history-card-actions" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-sm" onClick={onClose}>取消</button>
              <button className="btn btn-sm btn-primary" disabled={noteSaving} onClick={handleSaveNote}>
                {noteSaving ? '摘录中…' : '一键摘录'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
