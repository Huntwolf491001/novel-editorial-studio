import { useState } from 'react';
import { BookPlus, X } from 'lucide-react';
import { studio } from '../lib/transport';
import { AppleSelect } from './AppleSelect';

interface LogFixModalProps {
  book: string;
  initialChapter: string;
  initialOrig?: string;
  initialRevised?: string;
  onLogged: (msg: string, needsDistill: boolean) => void;
  onClose: () => void;
}

const CATEGORIES = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'Genre', 'Worldview', 'Structure', 'Voice'];

export function LogFixModal({
  book,
  initialChapter,
  initialOrig = '',
  initialRevised = '',
  onLogged,
  onClose,
}: LogFixModalProps) {
  const [chapter, setChapter] = useState(initialChapter || 'Ch01');
  const [category, setCategory] = useState('P2');
  const [orig, setOrig] = useState(initialOrig);
  const [revised, setRevised] = useState(initialRevised);
  const [why, setWhy] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    if (!orig.trim() || !revised.trim() || !why.trim()) {
      setError('请填写问题原句、改后句和归因说明');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await studio.logFix({
        book,
        chapter: chapter.trim() || 'Ch01',
        category,
        orig: orig.trim(),
        revised: revised.trim(),
        why: why.trim(),
      });
      onLogged(res.message || '已写入 expression_log.md', Boolean(res.needsDistill));
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(560px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <BookPlus size={15} color="var(--accent)" /> 记入错题表达库（log_fix.py）
          </span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          {error && <div className="alert-banner danger">{error}</div>}
          <div className="form-grid">
            <div>
              <label className="field-label">章节标记</label>
              <input className="input" value={chapter} onChange={(e) => setChapter(e.target.value)} />
            </div>
            <div>
              <label className="field-label">痛点分类</label>
              <AppleSelect
                style={{ width: '100%' }}
                value={category}
                options={CATEGORIES.map((c) => ({ value: c, label: c }))}
                onChange={(v) => setCategory(v)}
              />
            </div>
          </div>
          <div>
            <label className="field-label">问题原句</label>
            <textarea className="textarea" rows={3} value={orig} onChange={(e) => setOrig(e.target.value)} />
          </div>
          <div>
            <label className="field-label">活人感改后句</label>
            <textarea className="textarea" rows={3} value={revised} onChange={(e) => setRevised(e.target.value)} />
          </div>
          <div>
            <label className="field-label">归因说明（为什么这样改更自然）</label>
            <input className="input" placeholder="如：去掉塑料书面动词，改为日常口语动词" value={why} onChange={(e) => setWhy(e.target.value)} />
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={saving} onClick={handleSubmit}>
            {saving ? '写入中…' : '写入 expression_log.md'}
          </button>
        </div>
      </div>
    </div>
  );
}
