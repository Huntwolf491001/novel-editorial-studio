import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CocreateFinalizeResult,
  KnowledgeBaseMeta,
  MustHaveSceneItem,
  PackInfo,
  StylePackInfo,
} from '../types/studio';
import { studio } from '../lib/transport';
import { MarkdownViewer } from './MarkdownViewer';

const SCENE_PLACEMENTS = ['自由安排', '开篇前3章', '第一卷中段', '第一卷高潮', '后续卷伏笔'];

interface NewBookModalProps {
  packs: PackInfo[];
  stylePacks?: StylePackInfo[];
  globalKbs?: KnowledgeBaseMeta[];
  onClose: () => void;
  onCreate: (payload: {
    slug: string;
    title: string;
    packs: string[];
    stylePack?: string;
    knowledgeBases?: string[];
    writerModel: string;
    platform: string;
    premise?: string;
    mustHaveScenes?: MustHaveSceneItem[];
  }) => Promise<void>;
  onCocreateDone?: (result: CocreateFinalizeResult, openTarget?: 'bible' | 'outline') => Promise<void>;
  onToast?: (msg: string) => void;
}

const PLATFORM_PACK_MAP: Record<string, string> = {
  番茄小说: 'tomato_webnovel',
  起点中文网: 'qidian_longform',
  晋江文学城: 'jinjiang_character',
};

export function NewBookModal({
  packs,
  stylePacks = [],
  globalKbs = [],
  onClose,
  onCreate,
  onCocreateDone,
  onToast,
}: NewBookModalProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // Step 1: Metadata & 3-tier packs
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [selectedPacks, setSelectedPacks] = useState<string[]>(['urban_realistic']);
  const [selectedStyle, setSelectedStyle] = useState<string>(stylePacks[0]?.name || 'crisp_realist');
  const [selectedKbs, setSelectedKbs] = useState<string[]>([]);
  const [writerModel, setWriterModel] = useState('Gemini Neon high (Gemini App)');
  const [platform, setPlatform] = useState('番茄小说');
  const [premise, setPremise] = useState('');
  const [mustHaveScenes, setMustHaveScenes] = useState<MustHaveSceneItem[]>([
    { placement: '自由安排', detail: '' },
  ]);
  const [autoScaffoldChapters, setAutoScaffoldChapters] = useState(true);

  const cleanMustHaveScenes = useMemo(
    () => mustHaveScenes.map((x) => ({ placement: x.placement || '自由安排', detail: x.detail.trim() })).filter((x) => x.detail.length > 0),
    [mustHaveScenes]
  );

  // Step 2: Co-creation chat
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatting, setChatting] = useState(false);

  // Step 3/4: Materializing & done
  const [submitting, setSubmitting] = useState(false);
  const [doneResult, setDoneResult] = useState<CocreateFinalizeResult | null>(null);
  const [error, setError] = useState('');

  const genrePacks = useMemo(() => packs.filter((p) => (p.category || 'genre') === 'genre'), [packs]);
  const relationPacks = useMemo(() => packs.filter((p) => p.category === 'relationship'), [packs]);
  const platformPacks = useMemo(() => packs.filter((p) => p.category === 'platform'), [packs]);
  const activeStyleObj = useMemo(
    () => stylePacks.find((s) => s.name === selectedStyle) || null,
    [stylePacks, selectedStyle]
  );

  const selectedQuestions = useMemo(() => {
    const out: string[] = [];
    for (const p of packs) {
      if (!selectedPacks.includes(p.name)) continue;
      for (const q of p.cocreateQuestions || []) {
        if (q && !out.includes(q)) out.push(q);
      }
    }
    return out;
  }, [packs, selectedPacks]);

  const togglePack = (name: string) => {
    setSelectedPacks((prev) => (prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name]));
  };

  const selectPlatformPack = (name: string) => {
    const platIds = new Set(platformPacks.map((p) => p.name));
    setSelectedPacks((prev) => {
      const has = prev.includes(name);
      const rest = prev.filter((p) => !platIds.has(p));
      return has ? rest : [...rest, name];
    });
  };

  const toggleKb = (kbSlug: string) => {
    setSelectedKbs((prev) => (prev.includes(kbSlug) ? prev.filter((s) => s !== kbSlug) : [...prev, kbSlug]));
  };

  const handlePlatformChange = (val: string) => {
    setPlatform(val);
    const mapped = PLATFORM_PACK_MAP[val];
    if (mapped && platformPacks.some((p) => p.name === mapped)) {
      const platIds = new Set(platformPacks.map((p) => p.name));
      setSelectedPacks((prev) => [...prev.filter((p) => !platIds.has(p)), mapped]);
    }
  };

  const validateBasic = () => {
    if (!/^[a-zA-Z0-9_-]+$/.test(slug.trim())) {
      setError('书目英文标识 slug 只能包含字母、数字、下划线或连字符');
      return false;
    }
    if (!title.trim()) {
      setError('请填写书名');
      return false;
    }
    setError('');
    return true;
  };

  const handleQuickCreate = async () => {
    if (!validateBasic()) return;
    setSubmitting(true);
    setError('');
    try {
      await onCreate({
        slug: slug.trim(),
        title: title.trim(),
        packs: selectedPacks,
        stylePack: selectedStyle,
        knowledgeBases: selectedKbs,
        writerModel,
        platform,
        premise: premise.trim(),
        mustHaveScenes: cleanMustHaveScenes,
      });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoCocreate = async () => {
    if (!validateBasic()) return;
    setStep(2);
    if (messages.length === 0 && premise.trim()) {
      await sendCocreateMsg(premise.trim(), true);
    }
  };

  const sendCocreateMsg = async (text: string, isInitialPremise = false) => {
    const clean = text.trim();
    if (!clean || chatting) return;
    setChatting(true);
    setError('');
    const nextHistory = isInitialPremise ? [] : messages;
    const displayUserMsg = isInitialPremise ? `我的初始脑洞：\n${clean}` : clean;
    setMessages((prev) => [...prev, { role: 'user', text: displayUserMsg }]);
    if (!isInitialPremise) setChatInput('');
    try {
      const res = await studio.cocreateChat({
        title: title.trim(),
        packs: selectedPacks,
        stylePack: selectedStyle,
        knowledgeBases: selectedKbs,
        premise: premise.trim() || clean,
        mustHaveScenes: cleanMustHaveScenes,
        history: nextHistory,
        userMessage: clean,
      });
      setMessages((prev) => [...prev, { role: 'assistant', text: res.reply }]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setChatting(false);
    }
  };

  const handleMaterialize = async () => {
    if (!validateBasic()) return;
    setStep(3);
    setSubmitting(true);
    setError('');
    try {
      const res = await studio.cocreateFinalize({
        slug: slug.trim(),
        title: title.trim(),
        packs: selectedPacks,
        stylePack: selectedStyle,
        knowledgeBases: selectedKbs,
        writerModel,
        platform,
        premise: premise.trim(),
        mustHaveScenes: cleanMustHaveScenes,
        autoScaffoldChapters,
        conversation: messages,
      });
      setDoneResult(res);
      setStep(4);
      onToast?.(`已生成《${res.title}》全套开书工程`);
    } catch (err) {
      setError((err as Error).message);
      setStep(2);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(880px, 96vw)', maxHeight: '92vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sparkles size={16} color="var(--accent)" />
            <span>新建书目与开书共创向导</span>
            <span className="badge badge-muted" style={{ fontSize: 10.5 }}>
              {step === 1 ? '1/4 三层配置' : step === 2 ? '2/4 共创大纲' : step === 3 ? '3/4 自动落盘' : '4/4 开书就绪'}
            </span>
          </div>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body" style={{ overflowY: 'auto' }}>
          {error && <div className="alert-banner danger" style={{ borderRadius: 6 }}>{error}</div>}

          {step === 1 && (
            <>
              <div className="form-grid">
                <div>
                  <label className="field-label">目录标识 slug *</label>
                  <input className="input" placeholder="如：city_case" value={slug} onChange={(e) => setSlug(e.target.value)} />
                </div>
                <div>
                  <label className="field-label">书名 *</label>
                  <input className="input" placeholder="如：示例新书名" value={title} onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div>
                  <label className="field-label">执笔 AI 模型</label>
                  <input className="input" value={writerModel} onChange={(e) => setWriterModel(e.target.value)} />
                </div>
                <div>
                  <label className="field-label">目标平台（自动联动节奏包）</label>
                  <input className="input" list="moshu-platforms" value={platform} onChange={(e) => handlePlatformChange(e.target.value)} />
                  <datalist id="moshu-platforms">
                    <option value="番茄小说" />
                    <option value="起点中文网" />
                    <option value="晋江文学城" />
                  </datalist>
                </div>
              </div>

              <div>
                <label className="field-label">第二层｜世界观与题材约束包（可多选叠加，管常识边界与冲突源）</label>
                <div className="pack-grid">
                  {genrePacks.map((p) => {
                    const selected = selectedPacks.includes(p.name);
                    return (
                      <div key={p.name} className={`pack-card ${selected ? 'selected' : ''}`} onClick={() => togglePack(p.name)}>
                        <input type="checkbox" checked={selected} readOnly style={{ marginTop: 2 }} />
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 12 }}>{p.label}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{p.description}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {relationPacks.length > 0 && (
                <div>
                  <label className="field-label">第二层｜情感 / 关系线子包（可选叠加）</label>
                  <div className="pack-grid">
                    {relationPacks.map((p) => {
                      const selected = selectedPacks.includes(p.name);
                      return (
                        <div key={p.name} className={`pack-card ${selected ? 'selected' : ''}`} onClick={() => togglePack(p.name)}>
                          <input type="checkbox" checked={selected} readOnly style={{ marginTop: 2 }} />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 12 }}>{p.label}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{p.description}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {platformPacks.length > 0 && (
                <div>
                  <label className="field-label">第二层｜平台节奏包（单选，管章长/开局/段落结构）</label>
                  <div className="pack-grid">
                    {platformPacks.map((p) => {
                      const selected = selectedPacks.includes(p.name);
                      return (
                        <div key={p.name} className={`pack-card ${selected ? 'selected' : ''}`} onClick={() => selectPlatformPack(p.name)}>
                          <input type="radio" checked={selected} readOnly style={{ marginTop: 2 }} />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 12 }}>{p.label}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{p.description}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {stylePacks.length > 0 && (
                <div>
                  <label className="field-label">第三层｜文风语感包（单选，管文字质感与软阈值；你改稿后自动让位给个人风格）</label>
                  <div className="pack-grid">
                    {stylePacks.map((s) => {
                      const selected = selectedStyle === s.name;
                      return (
                        <div key={s.name} className={`pack-card ${selected ? 'selected' : ''}`} onClick={() => setSelectedStyle(s.name)}>
                          <input type="radio" checked={selected} readOnly style={{ marginTop: 2 }} />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 12 }}>{s.label}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.description}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {activeStyleObj?.microSample && (
                    <div className="card" style={{ marginTop: 8, padding: '8px 10px', fontSize: 11.5, background: 'var(--bg-subtle)' }}>
                      <div style={{ fontWeight: 600, marginBottom: 4, color: 'var(--text-secondary)' }}>
                        冷启动微样本预览（{activeStyleObj.label}）
                      </div>
                      <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65, color: 'var(--text-primary)' }}>
                        {activeStyleObj.microSample.text}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {globalKbs.length > 0 && (
                <div>
                  <label className="field-label">挂载全局知识库（可选，可多选）</label>
                  <div className="pack-grid">
                    {globalKbs.map((kb) => {
                      const selected = selectedKbs.includes(kb.slug);
                      return (
                        <div key={kb.slug} className={`pack-card ${selected ? 'selected' : ''}`} onClick={() => toggleKb(kb.slug)}>
                          <input type="checkbox" checked={selected} readOnly style={{ marginTop: 2 }} />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 12 }}>{kb.name}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {kb.description || `${kb.docCount} 词条`}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="field-label">一句话脑洞 / 核心梗（可选，填了进下一步直接和反重力开聊）</label>
                <textarea
                  className="textarea"
                  rows={2}
                  placeholder="例如：写一个双男主都市悬疑搭档，一人是退居幕后的旧物修复师，一人是查案碰壁的基层干警……"
                  value={premise}
                  onChange={(e) => setPremise(e.target.value)}
                />
              </div>

              <div>
                <label className="field-label">核心「饺子醋」/ 必写名场面（可选）</label>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>
                  填你最上头、最想写出来的具体名场面 / 反转 / 名台词（为了这碟醋才包这顿饺子），共创时 AI 会专门为它们铺路并排进大纲，不会漏掉。
                </div>
                <div className="vinegar-list">
                  {mustHaveScenes.map((row, idx) => (
                    <div key={idx} className="vinegar-row">
                      <select
                        className="selection-mini-select"
                        value={row.placement}
                        onChange={(e) =>
                          setMustHaveScenes((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, placement: e.target.value } : it))
                          )
                        }
                      >
                        {SCENE_PLACEMENTS.map((p) => (
                          <option key={p} value={p}>{p}</option>
                        ))}
                      </select>
                      <input
                        className="input"
                        style={{ flex: 1, fontSize: 12, padding: '5px 8px' }}
                        placeholder="如：停电夜里两人背靠背修一盏旧台灯，主角不小心漏出真身份……"
                        value={row.detail}
                        onChange={(e) =>
                          setMustHaveScenes((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, detail: e.target.value } : it))
                          )
                        }
                      />
                      {mustHaveScenes.length > 1 && (
                        <button
                          className="btn btn-ghost btn-sm"
                          title="删除此条"
                          onClick={() => setMustHaveScenes((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                  <div>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => setMustHaveScenes((prev) => [...prev, { placement: '自由安排', detail: '' }])}
                    >
                      <Plus size={12} /> 再加一碟醋
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {cleanMustHaveScenes.length > 0 && (
                <div className="card" style={{ padding: '7px 11px', fontSize: 11.5, background: 'var(--accent-soft)' }}>
                  <strong>已带入 {cleanMustHaveScenes.length} 条「饺子醋」必写名场面</strong>：
                  {cleanMustHaveScenes.map((s) => ` [${s.placement}] ${s.detail.slice(0, 26)}${s.detail.length > 26 ? '…' : ''}`).join('；')}
                </div>
              )}
              {selectedQuestions.length > 0 && (
                <div className="card" style={{ padding: '8px 11px', fontSize: 11.5, background: 'var(--bg-subtle)' }}>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>已选外挂包建议敲定的设计问题：</div>
                  <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                    {selectedQuestions.slice(0, 6).map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  padding: 10,
                  minHeight: 220,
                  maxHeight: 360,
                  overflowY: 'auto',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {messages.length === 0 ? (
                  <div style={{ color: 'var(--text-muted)', fontSize: 12, textAlign: 'center', margin: 'auto' }}>
                    在下方输入你的灵感或回答上面任意问题，反重力会帮你收拢成大纲骨架、角色关系与黄金三章。
                  </div>
                ) : (
                  messages.map((m, idx) => (
                    <div
                      key={idx}
                      style={{
                        alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                        maxWidth: m.role === 'user' ? '82%' : '94%',
                        padding: '8px 12px',
                        borderRadius: 8,
                        fontSize: 12.5,
                        lineHeight: 1.6,
                        whiteSpace: m.role === 'user' ? 'pre-wrap' : 'normal',
                        background: m.role === 'user' ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {m.role === 'assistant' ? (
                        <div className="cocreate-md-bubble">
                          <MarkdownViewer content={m.text} />
                        </div>
                      ) : (
                        m.text
                      )}
                    </div>
                  ))
                )}
                {chatting && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)' }}>
                    <Loader2 size={13} className="spin" /> 反重力正在推演大纲骨架…
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <textarea
                  className="textarea"
                  rows={2}
                  style={{ flex: 1 }}
                  placeholder="继续补充设定、调整冲突或回答反重力的提问…（Ctrl+Enter 发送）"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      sendCocreateMsg(chatInput);
                    }
                  }}
                />
                <button className="btn btn-primary" disabled={chatting || !chatInput.trim()} onClick={() => sendCocreateMsg(chatInput)}>
                  <Send size={13} /> 发送
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div style={{ padding: '48px 16px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <Loader2 size={28} className="spin" color="var(--accent)" />
              <div style={{ fontWeight: 600 }}>正在汇总共创定案并生成《{title}》整套工程…</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                将自动写入 story_bible.md、character_voices.md、volumes.json、前 3 章细纲、初始记忆与 Gemini 笔记本源包。
              </div>
            </div>
          )}

          {step === 4 && doneResult && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="alert-banner ok" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle2 size={16} />
                <span>
                  新书《{doneResult.title}》开书就绪！{doneResult.blueprintSummary}
                  {(doneResult.volumeCount || doneResult.plannedChapterCount)
                    ? `（已建 ${doneResult.volumeCount || 1} 卷 / ${doneResult.plannedChapterCount || 0} 章细纲）`
                    : ''}
                  {doneResult.engine === 'deepseek' ? ' · 落盘由 DeepSeek 完成，未耗反重力额度' : ''}
                </span>
              </div>
              <div className="card" style={{ padding: '10px 12px', fontSize: 12 }}>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>已自动生成文件：</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {doneResult.createdFiles.map((f) => (
                    <code key={f} style={{ fontSize: 11, padding: '2px 6px', borderRadius: 4, background: 'var(--bg-subtle)' }}>
                      {f}
                    </code>
                  ))}
                </div>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Gemini 网页版笔记本源包已同步导出至：<code>{doneResult.notebookPackPath}</code>
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          {step === 1 && (
            <>
              <button className="btn" onClick={onClose}>取消</button>
              <button className="btn" onClick={handleQuickCreate} disabled={submitting}>
                {submitting ? '创建中...' : '快速建空白书'}
              </button>
              <button className="btn btn-primary" onClick={handleGoCocreate}>
                下一步：共创大纲 <ArrowRight size={13} />
              </button>
            </>
          )}

          {step === 2 && (
            <>
              <button className="btn" onClick={() => setStep(1)}>
                <ArrowLeft size={13} /> 返回改配置
              </button>
              <label className="apple-switch-label" style={{ marginRight: 'auto', marginLeft: 8, fontSize: 12 }}>
                <input
                  type="checkbox"
                  className="apple-switch"
                  checked={autoScaffoldChapters}
                  onChange={(e) => setAutoScaffoldChapters(e.target.checked)}
                />
                <span>自动分卷并预建已定章节目录</span>
              </label>
              <button className="btn btn-primary" disabled={submitting || chatting} onClick={handleMaterialize}>
                <Sparkles size={13} /> 确认骨架，一键落盘整书
              </button>
            </>
          )}

          {step === 4 && doneResult && (
            <>
              <button className="btn" onClick={() => studio.revealInFolder(doneResult.notebookPackPath)}>
                <FolderOpen size={13} /> 显示 Gemini 笔记本源包
              </button>
              {doneResult.createdFiles.some((f) => f.startsWith('outlines/')) && (
                <button
                  className="btn"
                  onClick={async () => {
                    await onCocreateDone?.(doneResult, 'outline');
                    onClose();
                  }}
                >
                  看第 1 章细纲
                </button>
              )}
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await onCocreateDone?.(doneResult, 'bible');
                  onClose();
                }}
              >
                进入新书并查看全书大纲
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
