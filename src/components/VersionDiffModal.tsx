import { useEffect, useState } from 'react';
import { BookPlus, FileInput, X } from 'lucide-react';
import type { BookFileEntry, ReviewSession } from '../types/studio';
import { studio } from '../lib/transport';

interface VersionDiffModalProps {
  book: string;
  chapterKey: string;
  currentLabel: string;
  currentContent: string;
  versions: BookFileEntry[];
  initialCompareContent?: string;
  initialCompareLabel?: string;
  onApplyRight?: (content: string) => void;
  onLogFix: (payload: { chapter: string; orig: string; revised: string }) => void;
  onClose: () => void;
}

export function VersionDiffModal({
  book,
  chapterKey,
  currentLabel,
  currentContent,
  versions,
  initialCompareContent,
  initialCompareLabel,
  onApplyRight,
  onLogFix,
  onClose,
}: VersionDiffModalProps) {
  const [selectedRel, setSelectedRel] = useState(versions[0]?.relPath || '');
  const [rightLabel, setRightLabel] = useState(initialCompareLabel || versions[0]?.name || '');
  const [rightContent, setRightContent] = useState(initialCompareContent ?? '');
  const [diff, setDiff] = useState<{
    summary: ReviewSession['summary'];
    hunks: Omit<ReviewSession['hunks'][number], 'id' | 'decision' | 'customText'>[];
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(true);

  const runDiff = async (targetContent: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await studio.diffContent({
        book,
        leftContent: currentContent,
        rightContent: targetContent,
      });
      setDiff(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (typeof initialCompareContent === 'string') {
      setRightContent(initialCompareContent);
      setRightLabel(initialCompareLabel || 'AI 回复版本');
      runDiff(initialCompareContent);
      return;
    }
    if (!selectedRel) return;
    const found = versions.find((v) => v.relPath === selectedRel);
    setRightLabel(found?.name || selectedRel);
    studio
      .readFile(book, selectedRel)
      .then((f) => {
        setRightContent(f.content);
        runDiff(f.content);
      })
      .catch((err) => setError((err as Error).message));
  }, [selectedRel, initialCompareContent]);

  const hunks = (diff?.hunks || []).filter((h) => !onlyChanged || h.type !== 'equal');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(920px, 100%)', maxHeight: '90vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>双版本逐段对比 · {currentLabel} vs {rightLabel}</span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {typeof initialCompareContent !== 'string' && versions.length > 0 && (
              <>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>对比目标：</span>
                <select
                  className="select select-inline"
                  style={{ maxWidth: 320 }}
                  value={selectedRel}
                  onChange={(e) => setSelectedRel(e.target.value)}
                >
                  {versions.map((v) => (
                    <option key={v.relPath} value={v.relPath}>
                      {v.group === 'final' ? `FINAL · ${v.name}` : v.name}
                    </option>
                  ))}
                </select>
              </>
            )}
            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
              <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} />
              仅看差异段落
            </label>
            <div style={{ flex: 1 }} />
            {onApplyRight && rightContent && (
              <button className="btn btn-sm btn-primary" onClick={() => { onApplyRight(rightContent); onClose(); }}>
                <FileInput size={12} /> 应用右侧版本到编辑区
              </button>
            )}
          </div>

          {diff && (
            <div className="alert-banner info">
              <span>
                字数：{diff.summary.beforeChars} → {diff.summary.afterChars}（{diff.summary.charDelta >= 0 ? `+${diff.summary.charDelta}` : diff.summary.charDelta}） · 修改 {diff.summary.modified} 段 · 新增 {diff.summary.added} · 删除 {diff.summary.removed}
              </span>
            </div>
          )}

          {error && <div className="alert-banner danger">{error}</div>}
          {loading && <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>计算差异中…</div>}

          {!loading && diff && hunks.length === 0 && (
            <div className="alert-banner ok">两版内容完全一致，没有差异。</div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {hunks.map((h, idx) => (
              <div key={idx} className={`review-card ${h.type === 'equal' ? 'keep' : ''}`}>
                <div className="review-card-head">
                  <span className={`badge ${h.type === 'equal' ? 'badge-muted' : h.type === 'added' ? 'badge-ok' : h.type === 'removed' ? 'badge-danger' : 'badge-warn'}`}>
                    {h.type === 'equal' ? '相同' : h.type === 'added' ? '新增' : h.type === 'removed' ? '删除' : '修改'}
                  </span>
                  {h.type !== 'equal' && (
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => onLogFix({ chapter: chapterKey, orig: h.oldText, revised: h.newText })}
                    >
                      <BookPlus size={12} /> 记入错题库
                    </button>
                  )}
                </div>
                <div className="review-diff-body">
                  {h.inline.map((seg, i) => (
                    <span
                      key={i}
                      className={seg.type === 'removed' ? 'diff-del' : seg.type === 'added' ? 'diff-add' : undefined}
                    >
                      {seg.text}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
