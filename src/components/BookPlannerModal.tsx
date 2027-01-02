import { useEffect, useState } from 'react';
import { Layers, Loader2, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { studio } from '../lib/transport';
import type {
  MustHaveSceneItem,
  ScaffoldStructureResult,
  VolumeDef,
} from '../types/studio';

interface BookPlannerModalProps {
  book: string;
  bookTitle: string;
  volumes: VolumeDef[];
  suggestedStartChapter: number;
  initialTab?: 'vinegar' | 'scaffold';
  initialVolumeId?: string;
  onBibleUpdated: () => Promise<void>;
  onStructureUpdated: (res: ScaffoldStructureResult) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const SCENE_PLACEMENTS = ['自由安排', '开篇前3章', '第一卷中段', '第一卷高潮', '后续卷伏笔'];

export function BookPlannerModal({
  book,
  bookTitle,
  volumes,
  suggestedStartChapter,
  initialTab = 'vinegar',
  initialVolumeId = '',
  onBibleUpdated,
  onStructureUpdated,
  onToast,
  onClose,
}: BookPlannerModalProps) {
  const [tab, setTab] = useState<'vinegar' | 'scaffold'>(initialTab);

  // Tab 1: Must-have "饺子醋" scenes
  const [loadingScenes, setLoadingScenes] = useState(true);
  const [scenes, setScenes] = useState<MustHaveSceneItem[]>([]);
  const [schedNote, setSchedNote] = useState('');
  const [savingScenes, setSavingScenes] = useState(false);
  const [scheduling, setScheduling] = useState(false);

  // Tab 2: Scaffold subsequent volumes & planned outlines
  const [mode, setMode] = useState<'new_volume' | 'existing_volume'>(
    initialVolumeId ? 'existing_volume' : 'new_volume'
  );
  const [targetVolumeId, setTargetVolumeId] = useState(initialVolumeId || volumes[volumes.length - 1]?.id || '');
  const [newVolumeTitle, setNewVolumeTitle] = useState('');
  const [startChapter, setStartChapter] = useState(Math.max(1, suggestedStartChapter));
  const [chapterCount, setChapterCount] = useState(8);
  const [direction, setDirection] = useState('');
  const [skipExisting, setSkipExisting] = useState(true);
  const [scaffolding, setScaffolding] = useState(false);
  const [scaffoldResult, setScaffoldResult] = useState<ScaffoldStructureResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoadingScenes(true);
    studio
      .getMustHaveScenes(book)
      .then((res) => {
        if (cancelled) return;
        setScenes(
          res.items && res.items.length > 0
            ? res.items
            : [{ placement: '自由安排', detail: '', targetVolume: '', targetChapter: '', setup: '', done: false }]
        );
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoadingScenes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [book]);

  const handleSaveScenes = async () => {
    setSavingScenes(true);
    setError('');
    try {
      const res = await studio.saveMustHaveScenes(book, scenes);
      setScenes(res.items.length ? res.items : [{ placement: '自由安排', detail: '', done: false }]);
      await onBibleUpdated();
      onToast(`已保存 ${res.items.length} 条「饺子醋」到 story_bible.md`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingScenes(false);
    }
  };

  const handleAutoSchedule = async () => {
    const valid = scenes.filter((s) => s.detail.trim());
    if (valid.length === 0) {
      setError('请先填写至少一条「饺子醋」必写名场面');
      return;
    }
    setScheduling(true);
    setError('');
    try {
      const res = await studio.scheduleMustHaveScenes({
        book,
        items: valid,
        instruction: schedNote,
      });
      setScenes(res.items);
      await onBibleUpdated();
      onToast(`已为 ${res.scheduledCount} 条「饺子醋」自动排期并写入大纲`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setScheduling(false);
    }
  };

  const handleScaffold = async () => {
    setScaffolding(true);
    setError('');
    setScaffoldResult(null);
    try {
      const res = await studio.scaffoldBookStructure({
        book,
        mode,
        targetVolumeId: mode === 'existing_volume' ? targetVolumeId : undefined,
        newVolumeTitle: mode === 'new_volume' ? newVolumeTitle.trim() : undefined,
        startChapter: Math.max(1, Number(startChapter) || 1),
        chapterCount: Math.max(1, Math.min(30, Number(chapterCount) || 8)),
        direction: direction.trim(),
        overwriteExistingOutlines: !skipExisting,
      });
      setScaffoldResult(res);
      onStructureUpdated(res);
      onToast(res.summary);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setScaffolding(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(780px, 95vw)', maxHeight: '90vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={15} color="var(--accent)" />
            大纲规划与「饺子醋」· 《{bookTitle}》
          </span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="effort-pills" style={{ width: '100%' }}>
            <button
              className={`effort-pill ${tab === 'vinegar' ? 'active' : ''}`}
              style={{ flex: 1 }}
              onClick={() => { setTab('vinegar'); setError(''); }}
            >
              核心「饺子醋」排期
            </button>
            <button
              className={`effort-pill ${tab === 'scaffold' ? 'active' : ''}`}
              style={{ flex: 1 }}
              onClick={() => { setTab('scaffold'); setError(''); }}
            >
              补建后续分卷与章节框架
            </button>
          </div>

          {error && <div className="alert-banner danger">{error}</div>}

          {tab === 'vinegar' && (
            <>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                随时增删你最想写的必写名场面 / 反转 / 名台词，直接保存到 <code>story_bible.md</code>，或让反重力结合当前进度自动排期落点与前置铺垫。
              </div>

              {loadingScenes ? (
                <div className="selection-empty"><Loader2 size={14} className="spin" /> 正在读取已有「饺子醋」…</div>
              ) : (
                <div className="vinegar-list" style={{ gap: 8 }}>
                  {scenes.map((row, idx) => (
                    <div key={row.id || idx} className="history-card">
                      <div className="vinegar-row">
                        <label className="apple-switch-label" title="标记是否已写完" style={{ flexShrink: 0 }}>
                          <input
                            type="checkbox"
                            className="apple-switch"
                            checked={Boolean(row.done)}
                            onChange={(e) =>
                              setScenes((prev) => prev.map((it, i) => (i === idx ? { ...it, done: e.target.checked } : it)))
                            }
                          />
                        </label>
                        <select
                          className="selection-mini-select"
                          value={row.placement || '自由安排'}
                          onChange={(e) =>
                            setScenes((prev) => prev.map((it, i) => (i === idx ? { ...it, placement: e.target.value } : it)))
                          }
                        >
                          {SCENE_PLACEMENTS.map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                        <input
                          className="input"
                          style={{ flex: 1, fontSize: 12, padding: '5px 8px' }}
                          placeholder="写具体名场面、反转或名台词…"
                          value={row.detail}
                          onChange={(e) =>
                            setScenes((prev) => prev.map((it, i) => (i === idx ? { ...it, detail: e.target.value } : it)))
                          }
                        />
                        <button
                          className="btn btn-ghost btn-sm"
                          title="删除"
                          onClick={() => setScenes((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div className="vinegar-row" style={{ fontSize: 11.5 }}>
                        <input
                          className="input"
                          style={{ width: 96, fontSize: 11.5, padding: '3px 7px' }}
                          placeholder="目标卷"
                          value={row.targetVolume || ''}
                          onChange={(e) =>
                            setScenes((prev) => prev.map((it, i) => (i === idx ? { ...it, targetVolume: e.target.value } : it)))
                          }
                        />
                        <input
                          className="input"
                          style={{ width: 82, fontSize: 11.5, padding: '3px 7px' }}
                          placeholder="如 ch08"
                          value={row.targetChapter || ''}
                          onChange={(e) =>
                            setScenes((prev) => prev.map((it, i) => (i === idx ? { ...it, targetChapter: e.target.value } : it)))
                          }
                        />
                        <input
                          className="input"
                          style={{ flex: 1, fontSize: 11.5, padding: '3px 7px' }}
                          placeholder="前置铺垫（可选，AI 排期时会自动填写）"
                          value={row.setup || ''}
                          onChange={(e) =>
                            setScenes((prev) => prev.map((it, i) => (i === idx ? { ...it, setup: e.target.value } : it)))
                          }
                        />
                      </div>
                    </div>
                  ))}
                  <div>
                    <button
                      className="btn btn-sm"
                      onClick={() =>
                        setScenes((prev) => [
                          ...prev,
                          { placement: '自由安排', detail: '', targetVolume: '', targetChapter: '', setup: '', done: false },
                        ])
                      }
                    >
                      <Plus size={12} /> 新增一条饺子醋
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="field-label">AI 自动排期补充要求（可选）</label>
                <input
                  className="input"
                  style={{ fontSize: 12 }}
                  placeholder="如：希望情感拉扯的桥段尽量放在第 10 章前，反转留到第一卷结尾"
                  value={schedNote}
                  onChange={(e) => setSchedNote(e.target.value)}
                />
              </div>
            </>
          )}

          {tab === 'scaffold' && (
            <>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                无损补建后续分卷与整批「待写」章节细纲（仅写入 <code>outlines/chXX.md</code> 与 <code>volumes.json</code>，绝不覆盖已有草稿或定稿）。
              </div>

              <div className="effort-pills">
                <button
                  className={`effort-pill ${mode === 'new_volume' ? 'active' : ''}`}
                  onClick={() => setMode('new_volume')}
                >
                  新开后续分卷并建章
                </button>
                <button
                  className={`effort-pill ${mode === 'existing_volume' ? 'active' : ''}`}
                  disabled={volumes.length === 0}
                  onClick={() => setMode('existing_volume')}
                >
                  在已有分卷内续建
                </button>
              </div>

              <div className="form-grid">
                {mode === 'new_volume' ? (
                  <div>
                    <label className="field-label">新分卷标题（留空由 AI 命名）</label>
                    <input
                      className="input"
                      placeholder={`如：第 ${volumes.length + 1} 卷 · 暗潮浮现`}
                      value={newVolumeTitle}
                      onChange={(e) => setNewVolumeTitle(e.target.value)}
                    />
                  </div>
                ) : (
                  <div>
                    <label className="field-label">目标分卷</label>
                    <select
                      className="selection-mini-select"
                      style={{ width: '100%', padding: '7px 9px', fontSize: 12.5 }}
                      value={targetVolumeId}
                      onChange={(e) => setTargetVolumeId(e.target.value)}
                    >
                      {volumes.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.title}（{v.rangeStart ?? '?'}~{v.rangeEnd ?? '?'}）
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <label className="field-label">起始章号</label>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      value={startChapter}
                      onChange={(e) => setStartChapter(Number(e.target.value) || 1)}
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label className="field-label">补建章数</label>
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={30}
                      value={chapterCount}
                      onChange={(e) => setChapterCount(Math.max(1, Math.min(30, Number(e.target.value) || 8)))}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="field-label">本批剧情走向 / 想串联的伏笔或饺子醋（可选）</label>
                <textarea
                  className="textarea"
                  rows={3}
                  placeholder="例如：这一卷开始查清旧案幕后黑手，同时回收第 3 章的旧钥匙伏笔，节奏偏紧凑……"
                  value={direction}
                  onChange={(e) => setDirection(e.target.value)}
                />
              </div>

              <label className="apple-switch-label" style={{ fontSize: 12 }}>
                <input
                  type="checkbox"
                  className="apple-switch"
                  checked={skipExisting}
                  onChange={(e) => setSkipExisting(e.target.checked)}
                />
                <span>跳过已有细纲（保护手写细纲不覆盖）</span>
              </label>

              {scaffoldResult && (
                <div className="alert-banner ok">
                  {scaffoldResult.summary}
                  {scaffoldResult.createdOutlines.length > 0 && (
                    <div style={{ marginTop: 4, fontSize: 11.5 }}>
                      已生成：{scaffoldResult.createdOutlines.join('、')}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <span style={{ fontSize: 11, color: 'var(--text-muted)', marginRight: 'auto' }}>
            已配 DeepSeek Key 时，排期与批量建章会自动交由 DeepSeek 处理（省反重力额度）
          </span>
          <button className="btn" onClick={onClose}>关闭</button>
          {tab === 'vinegar' ? (
            <>
              <button className="btn" disabled={savingScenes || scheduling} onClick={handleSaveScenes}>
                {savingScenes ? '保存中…' : '直接保存到大纲'}
              </button>
              <button className="btn btn-primary" disabled={scheduling || savingScenes} onClick={handleAutoSchedule}>
                {scheduling ? <><Loader2 size={12} className="spin" /> 排期中…</> : <><Sparkles size={12} /> 让反重力自动排期落点</>}
              </button>
            </>
          ) : (
            <button className="btn btn-primary" disabled={scaffolding} onClick={handleScaffold}>
              {scaffolding
                ? <><Loader2 size={12} className="spin" /> 正在生成…</>
                : <><Layers size={12} /> 一键生成分卷与待写章节细纲</>}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
