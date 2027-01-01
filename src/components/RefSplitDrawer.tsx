import { useEffect, useState } from 'react';
import { Save, Sparkles, X } from 'lucide-react';
import type { BookFileEntry, ExpressionLogData } from '../types/studio';
import { studio } from '../lib/transport';
import { MarkdownViewer } from './MarkdownViewer';

interface RefSplitDrawerProps {
  book: string;
  docs: BookFileEntry[];
  activeDocRelPath: string;
  expressionLog?: ExpressionLogData;
  onSelectDoc: (relPath: string) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const DOC_LABELS: Record<string, string> = {
  'story_bible.md': '大纲/圣经',
  'character_voices.md': '角色声纹',
  'style_anchors.md': '文风锚点',
  'expression_log.md': '错题库',
  'book_config.json': '规则配置',
};

export function RefSplitDrawer({
  book,
  docs,
  activeDocRelPath,
  expressionLog,
  onSelectDoc,
  onClose,
  onToast,
}: RefSplitDrawerProps) {
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [distilling, setDistilling] = useState(false);
  const [distilledRules, setDistilledRules] = useState('');
  const isMarkdownDoc = /\.md$/i.test(activeDocRelPath);
  const [viewMode, setViewMode] = useState<'preview' | 'edit'>(isMarkdownDoc ? 'preview' : 'edit');

  useEffect(() => {
    setViewMode(/\.md$/i.test(activeDocRelPath) ? 'preview' : 'edit');
  }, [activeDocRelPath]);

  useEffect(() => {
    if (!book || !activeDocRelPath) return;
    setLoading(true);
    setDistilledRules('');
    studio
      .readFile(book, activeDocRelPath)
      .then((res) => {
        setContent(res.content);
        setSavedContent(res.content);
      })
      .catch((err) => onToast(`读取参考文档失败：${(err as Error).message}`))
      .finally(() => setLoading(false));
  }, [book, activeDocRelPath, onToast]);

  const dirty = content !== savedContent;

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await studio.saveFile(book, activeDocRelPath, content, { normalize: false });
      setSavedContent(saved.content);
      onToast(`已保存 ${activeDocRelPath}`);
    } catch (err) {
      onToast(`保存失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDistill = async () => {
    setDistilling(true);
    try {
      const res = await studio.distillExpressionLog(book);
      setDistilledRules(res.rules);
    } catch (err) {
      onToast(`蒸馏规则失败：${(err as Error).message}`);
    } finally {
      setDistilling(false);
    }
  };

  const handleAppendRules = async () => {
    if (!distilledRules.trim()) return;
    try {
      const anchors = await studio.readFile(book, 'style_anchors.md');
      const next = `${anchors.content.trimEnd()}\n\n### 蒸馏正向规则（${new Date().toISOString().slice(0, 10)}）\n\n${distilledRules.trim()}\n`;
      await studio.saveFile(book, 'style_anchors.md', next, { normalize: false });
      setDistilledRules('');
      onToast('已将蒸馏正向规则追加到 style_anchors.md');
      onSelectDoc('style_anchors.md');
    } catch (err) {
      onToast(`写入 style_anchors.md 失败：${(err as Error).message}`);
    }
  };

  return (
    <div className="ref-split-drawer">
      <div className="ref-split-head">
        <div className="ref-split-tabs">
          {docs.map((d) => (
            <button
              key={d.relPath}
              className={`filter-pill ${activeDocRelPath === d.relPath ? 'active' : ''}`}
              style={{ flex: 'none', padding: '2px 8px' }}
              onClick={() => onSelectDoc(d.relPath)}
            >
              {DOC_LABELS[d.name] || d.name}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 4, flexShrink: 0, alignItems: 'center' }}>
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
          <button className="btn btn-sm btn-primary" disabled={!dirty || saving} onClick={handleSave}>
            <Save size={12} /> {dirty ? '保存*' : '已存'}
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onClose} title="关闭分屏参考">
            <X size={14} />
          </button>
        </div>
      </div>

      {activeDocRelPath === 'expression_log.md' && (
        <div className={`alert-banner ${expressionLog?.needsDistill ? 'warn' : 'info'}`} style={{ borderRadius: 0, padding: '6px 10px', fontSize: 11.5 }}>
          <span>
            错题库累计 {expressionLog?.total || 0} 条
            {expressionLog?.needsDistill ? '（已达 15 条节点，建议蒸馏！）' : ''}
          </span>
          <button className="btn btn-sm" disabled={distilling} onClick={handleDistill}>
            <Sparkles size={11} /> {distilling ? '蒸馏中…' : '蒸馏正向规则'}
          </button>
        </div>
      )}

      {distilledRules && (
        <div className="card" style={{ margin: 8, borderColor: 'var(--accent)' }}>
          <div className="card-title">
            <span>蒸馏结果（可编辑后追加至 style_anchors.md）</span>
            <button className="btn btn-ghost btn-sm" onClick={() => setDistilledRules('')}><X size={12} /></button>
          </div>
          <textarea
            className="textarea"
            rows={5}
            value={distilledRules}
            onChange={(e) => setDistilledRules(e.target.value)}
            style={{ fontSize: 12, marginBottom: 6 }}
          />
          <button className="btn btn-primary btn-sm" onClick={handleAppendRules}>
            追加写入 style_anchors.md
          </button>
        </div>
      )}

      {loading ? (
        <div style={{ padding: 18, color: 'var(--text-muted)' }}>读取中…</div>
      ) : isMarkdownDoc && viewMode === 'preview' ? (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', background: 'var(--bg-elevated)' }}>
          <MarkdownViewer content={content} />
        </div>
      ) : (
        <textarea
          className="ref-split-textarea"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
              e.preventDefault();
              handleSave();
            }
          }}
          spellCheck={false}
        />
      )}
    </div>
  );
}
