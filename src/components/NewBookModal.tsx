import { useState } from 'react';
import { X } from 'lucide-react';
import type { KnowledgeBaseMeta, PackInfo } from '../types/studio';

interface NewBookModalProps {
  packs: PackInfo[];
  globalKbs?: KnowledgeBaseMeta[];
  onClose: () => void;
  onCreate: (payload: {
    slug: string;
    title: string;
    packs: string[];
    knowledgeBases?: string[];
    writerModel: string;
    platform: string;
  }) => Promise<void>;
}

export function NewBookModal({ packs, globalKbs = [], onClose, onCreate }: NewBookModalProps) {
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [selectedPacks, setSelectedPacks] = useState<string[]>(['urban_realistic']);
  const [selectedKbs, setSelectedKbs] = useState<string[]>([]);
  const [writerModel, setWriterModel] = useState('Gemini Neon high (Gemini App)');
  const [platform, setPlatform] = useState('番茄小说');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const togglePack = (name: string) => {
    setSelectedPacks((prev) => (prev.includes(name) ? prev.filter((p) => p !== name) : [...prev, name]));
  };

  const toggleKb = (kbSlug: string) => {
    setSelectedKbs((prev) => (prev.includes(kbSlug) ? prev.filter((s) => s !== kbSlug) : [...prev, kbSlug]));
  };

  const handleSubmit = async () => {
    if (!/^[a-zA-Z0-9_-]+$/.test(slug.trim())) {
      setError('书目英文标识 slug 只能包含字母、数字、下划线或连字符');
      return;
    }
    if (!title.trim()) {
      setError('请填写书名');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onCreate({
        slug: slug.trim(),
        title: title.trim(),
        packs: selectedPacks,
        knowledgeBases: selectedKbs,
        writerModel,
        platform,
      });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>新建独立书目工作区（init_book.py）</span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="modal-body">
          {error && <div className="alert-banner danger" style={{ borderRadius: 6 }}>{error}</div>}
          <div className="form-grid">
            <div>
              <label className="field-label">目录标识 slug *</label>
              <input className="input" placeholder="如：city_case" value={slug} onChange={(e) => setSlug(e.target.value)} />
            </div>
            <div>
              <label className="field-label">书名 *</label>
              <input className="input" placeholder="如：示例悬疑书名" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div>
              <label className="field-label">执笔 AI 模型</label>
              <input className="input" value={writerModel} onChange={(e) => setWriterModel(e.target.value)} />
            </div>
            <div>
              <label className="field-label">目标平台</label>
              <input className="input" value={platform} onChange={(e) => setPlatform(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="field-label">选择叠加的题材 / 平台规则包</label>
            <div className="pack-grid">
              {packs.map((p) => {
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
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={handleSubmit} disabled={submitting}>
            {submitting ? '创建中...' : '创建独立书目'}
          </button>
        </div>
      </div>
    </div>
  );
}
