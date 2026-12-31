import { useState } from 'react';
import { BookOpen, Sparkles, X } from 'lucide-react';
import { studio } from '../lib/transport';

interface StoryBiblePatchModalProps {
  book: string;
  chapterKey: string;
  summary: string;
  initialPatch: string;
  onApplied: () => void;
  onOpenBibleSplit: () => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export function StoryBiblePatchModal({
  book,
  chapterKey,
  summary,
  initialPatch,
  onApplied,
  onOpenBibleSplit,
  onToast,
  onClose,
}: StoryBiblePatchModalProps) {
  const [patch, setPatch] = useState(initialPatch);
  const [saving, setSaving] = useState(false);

  const handleAppend = async () => {
    if (!patch.trim()) return;
    setSaving(true);
    try {
      const existing = await studio.readFile(book, 'story_bible.md');
      const next = `${existing.content.trimEnd()}\n\n${patch.trim()}\n`;
      await studio.saveFile(book, 'story_bible.md', next, { normalize: false });
      onToast(`已将 ${chapterKey} 状态增量追加到 story_bible.md`);
      onApplied();
      onClose();
    } catch (err) {
      onToast(`写入失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(640px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={15} color="var(--accent)" /> story_bible.md 增量更新建议（{chapterKey}）
          </span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          <div className="alert-banner info">{summary}</div>
          <div>
            <label className="field-label">可编辑后再追加（不会覆盖原有大纲内容）</label>
            <textarea
              className="textarea"
              rows={9}
              style={{ fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: 1.6 }}
              value={patch}
              onChange={(e) => setPatch(e.target.value)}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={() => { onOpenBibleSplit(); onClose(); }}>
            <BookOpen size={12} /> 分屏核对大纲
          </button>
          <button className="btn" onClick={onClose}>跳过</button>
          <button className="btn btn-primary" disabled={saving} onClick={handleAppend}>
            {saving ? '写入中…' : '追加写入 story_bible.md'}
          </button>
        </div>
      </div>
    </div>
  );
}
