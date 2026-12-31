import { useMemo, useState } from 'react';
import { Package, Save, X } from 'lucide-react';
import type {
  BookConfig,
  KnowledgeBaseMeta,
  PackInfo,
  StylePackInfo,
} from '../types/studio';
import { studio } from '../lib/transport';

interface BookPacksModalProps {
  book: string;
  bookConfig: BookConfig;
  packs: PackInfo[];
  stylePacks: StylePackInfo[];
  globalKbs: KnowledgeBaseMeta[];
  mountedKbSlugs: string[];
  onSaved: (res: {
    config: BookConfig;
    appendedSections: string[];
    appendedFields: string[];
    promptContext?: any;
    knowledge?: any;
  }) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function BookPacksModal({
  book,
  bookConfig,
  packs,
  stylePacks,
  globalKbs,
  mountedKbSlugs,
  onSaved,
  onClose,
  onToast,
}: BookPacksModalProps) {
  const [selectedPacks, setSelectedPacks] = useState<string[]>(bookConfig.packs || []);
  const [selectedStyle, setSelectedStyle] = useState<string>(bookConfig.style_pack || '');
  const [selectedKbs, setSelectedKbs] = useState<string[]>(mountedKbSlugs || bookConfig.knowledge_bases || []);
  const [platform, setPlatform] = useState(bookConfig.platform || '');
  const [writerModel, setWriterModel] = useState(bookConfig.writer_model || '');
  const [requiredNames, setRequiredNames] = useState((bookConfig.required_names || []).join('、'));
  const [requiredTerms, setRequiredTerms] = useState((bookConfig.required_terms || []).join('、'));
  const [appendMissing, setAppendMissing] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const genrePacks = useMemo(() => packs.filter((p) => (p.category || 'genre') === 'genre'), [packs]);
  const relationPacks = useMemo(() => packs.filter((p) => p.category === 'relationship'), [packs]);
  const platformPacks = useMemo(() => packs.filter((p) => p.category === 'platform'), [packs]);
  const activeStyleObj = useMemo(() => stylePacks.find((s) => s.name === selectedStyle) || null, [stylePacks, selectedStyle]);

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

  const toggleKb = (slug: string) => {
    setSelectedKbs((prev) => (prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]));
  };

  const splitTerms = (raw: string) =>
    raw
      .split(/[,，、;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await studio.updateBookPacks({
        book,
        packs: selectedPacks,
        stylePack: selectedStyle,
        knowledgeBases: selectedKbs,
        platform: platform.trim(),
        writerModel: writerModel.trim(),
        requiredNames: splitTerms(requiredNames),
        requiredTerms: splitTerms(requiredTerms),
        appendMissingScaffolding: appendMissing,
      });
      onSaved(res);
      const extra =
        res.appendedSections.length || res.appendedFields.length
          ? `（已无损补装 ${res.appendedSections.length} 张圣经表、${res.appendedFields.length} 项角色字段）`
          : '';
      onToast(`已更新《${bookConfig.title}》外挂与文风配置${extra}`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(840px, 95vw)', maxHeight: '90vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Package size={16} color="var(--accent)" />
            <span>本书外挂与文风配置 · 《{bookConfig.title}》</span>
          </div>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body" style={{ overflowY: 'auto' }}>
          {error && <div className="alert-banner danger">{error}</div>}

          <div>
            <label className="field-label">第二层｜世界观与题材约束包（多选）</label>
            <div className="pack-grid">
              {genrePacks.map((p) => {
                const sel = selectedPacks.includes(p.name);
                return (
                  <div key={p.name} className={`pack-card ${sel ? 'selected' : ''}`} onClick={() => togglePack(p.name)}>
                    <input type="checkbox" checked={sel} readOnly style={{ marginTop: 2 }} />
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
                  const sel = selectedPacks.includes(p.name);
                  return (
                    <div key={p.name} className={`pack-card ${sel ? 'selected' : ''}`} onClick={() => togglePack(p.name)}>
                      <input type="checkbox" checked={sel} readOnly style={{ marginTop: 2 }} />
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
              <label className="field-label">第二层｜平台节奏包（单选）</label>
              <div className="pack-grid">
                {platformPacks.map((p) => {
                  const sel = selectedPacks.includes(p.name);
                  return (
                    <div key={p.name} className={`pack-card ${sel ? 'selected' : ''}`} onClick={() => selectPlatformPack(p.name)}>
                      <input type="radio" checked={sel} readOnly style={{ marginTop: 2 }} />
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

          <div>
            <label className="field-label">第三层｜文风语感包（单选，个人改稿沉淀始终优先级更高）</label>
            <div className="pack-grid">
              <div className={`pack-card ${selectedStyle === '' ? 'selected' : ''}`} onClick={() => setSelectedStyle('')}>
                <input type="radio" checked={selectedStyle === ''} readOnly style={{ marginTop: 2 }} />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>无 / 纯自定义</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>仅使用通用底座与本书 style_anchors.md</div>
                </div>
              </div>
              {stylePacks.map((s) => {
                const sel = selectedStyle === s.name;
                return (
                  <div key={s.name} className={`pack-card ${sel ? 'selected' : ''}`} onClick={() => setSelectedStyle(s.name)}>
                    <input type="radio" checked={sel} readOnly style={{ marginTop: 2 }} />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 12 }}>{s.label}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.description}</div>
                    </div>
                  </div>
                );
              })}
            </div>
            {activeStyleObj?.microSample && (
              <div className="card" style={{ marginTop: 8, padding: '8px 10px', fontSize: 11.5, background: 'var(--bg-panel)' }}>
                <div style={{ fontWeight: 600, marginBottom: 3, color: 'var(--text-secondary)' }}>
                  冷启动微样本预览（{activeStyleObj.label}）
                </div>
                <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{activeStyleObj.microSample.text}</div>
              </div>
            )}
          </div>

          {globalKbs.length > 0 && (
            <div>
              <label className="field-label">已挂载全局知识库</label>
              <div className="pack-grid">
                {globalKbs.map((kb) => {
                  const sel = selectedKbs.includes(kb.slug);
                  return (
                    <div key={kb.slug} className={`pack-card ${sel ? 'selected' : ''}`} onClick={() => toggleKb(kb.slug)}>
                      <input type="checkbox" checked={sel} readOnly style={{ marginTop: 2 }} />
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 12 }}>{kb.name}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{kb.description || `${kb.docCount} 词条`}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="card" style={{ padding: '10px 12px' }}>
            <div className="form-grid">
              <div>
                <label className="field-label">目标平台</label>
                <input className="input" value={platform} onChange={(e) => setPlatform(e.target.value)} />
              </div>
              <div>
                <label className="field-label">执笔 AI 模型</label>
                <input className="input" value={writerModel} onChange={(e) => setWriterModel(e.target.value)} />
              </div>
              <div>
                <label className="field-label">必查角色名（逗号/顿号分隔）</label>
                <input className="input" value={requiredNames} onChange={(e) => setRequiredNames(e.target.value)} placeholder="如：主角名、搭档名" />
              </div>
              <div>
                <label className="field-label">必查设定词（逗号/顿号分隔）</label>
                <input className="input" value={requiredTerms} onChange={(e) => setRequiredTerms(e.target.value)} placeholder="如：关键地名、道具名" />
              </div>
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={appendMissing} onChange={(e) => setAppendMissing(e.target.checked)} />
            <span>自动将新外挂包的缺失专属表追加到 <code>story_bible.md</code> / <code>character_voices.md</code>（无损只追加，不覆盖已有内容）</span>
          </label>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={saving} onClick={handleSave}>
            <Save size={13} /> {saving ? '保存中…' : '保存并立即生效'}
          </button>
        </div>
      </div>
    </div>
  );
}
