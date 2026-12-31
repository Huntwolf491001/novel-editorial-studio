import { useMemo, useRef, useState } from 'react';
import { AppleSelect } from './AppleSelect';
import {
  FileText,
  FolderOpen,
  FolderUp,
  Scissors,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { ImportExecuteResult, ImportPreviewItem, VolumeDef } from '../types/studio';
import { studio } from '../lib/transport';

interface ImportManuscriptModalProps {
  book: string;
  bookTitle: string;
  volumes: VolumeDef[];
  onImported: (res: ImportExecuteResult) => void;
  onAnalyzeImported: (imported: ImportExecuteResult['imported']) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function ImportManuscriptModal({
  book,
  bookTitle,
  volumes,
  onImported,
  onAnalyzeImported,
  onClose,
  onToast,
}: ImportManuscriptModalProps) {
  const [mode, setMode] = useState<'files' | 'split'>('files');
  const [items, setItems] = useState<(ImportPreviewItem & { selected: boolean })[]>([]);
  const [pasteText, setPasteText] = useState('');
  const [targetGroup, setTargetGroup] = useState<'finals' | 'drafts'>('finals');
  const [volumeChoice, setVolumeChoice] = useState<string>('__none__');
  const [newVolumeTitle, setNewVolumeTitle] = useState('');
  const [normalize, setNormalize] = useState(true);
  const [stripLeadingTitle, setStripLeadingTitle] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportExecuteResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isElectron = Boolean(window.electronAPI?.isElectron);

  const selectedItems = useMemo(() => items.filter((it) => it.selected), [items]);
  const selectedChars = useMemo(
    () => selectedItems.reduce((sum, it) => sum + (it.cjkChars || 0), 0),
    [selectedItems]
  );

  const appendPreviewItems = (incoming: ImportPreviewItem[]) => {
    setItems(incoming.map((it) => ({ ...it, selected: true })));
    setResult(null);
  };

  const handlePickFiles = async (splitMerged = false) => {
    if (isElectron && window.electronAPI?.pickTextFiles) {
      const paths = await studio.pickTextFiles();
      if (!paths.length) return;
      setBusy(true);
      try {
        const res = await studio.scanImportPaths(paths, splitMerged);
        appendPreviewItems(res.items);
        onToast(
          res.splitApplied
            ? `已自动识别并拆分为 ${res.items.length} 章`
            : `已读取 ${res.items.length} 个文件，请确认后导入`
        );
      } catch (err) {
        onToast(`读取失败：${(err as Error).message}`);
      } finally {
        setBusy(false);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handlePickFolder = async () => {
    const dir = await studio.pickDirectory();
    if (!dir) return;
    setBusy(true);
    try {
      const res = await studio.scanImportPaths([dir], false);
      appendPreviewItems(res.items);
      onToast(`已从文件夹扫描到 ${res.items.length} 个文稿文件`);
    } catch (err) {
      onToast(`扫描文件夹失败：${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleBrowserFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    setBusy(true);
    try {
      if (mode === 'split' && files.length === 1) {
        const text = await files[0].text();
        const res = await studio.splitImportText(text, files[0].name.replace(/\.(md|txt)$/i, ''));
        appendPreviewItems(res.items);
        onToast(`已自动拆分为 ${res.items.length} 章`);
        return;
      }
      const next: ImportPreviewItem[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const text = await f.text();
        const stem = f.name.replace(/\.(md|txt)$/i, '');
        next.push({
          index: i + 1,
          title: stem,
          filename: `${stem}.md`,
          chapterKey: stem.toLowerCase(),
          cjkChars: (text.match(/[\u4e00-\u9fff]/g) || []).length,
          preview: text.replace(/\s+/g, ' ').trim().slice(0, 90),
          content: text,
        });
      }
      appendPreviewItems(next);
      onToast(`已载入 ${next.length} 个文件`);
    } catch (err) {
      onToast(`读取失败：${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSplitPaste = async () => {
    if (!pasteText.trim()) return;
    setBusy(true);
    try {
      const res = await studio.splitImportText(pasteText, '导入章节');
      appendPreviewItems(res.items);
      onToast(`已识别并拆分为 ${res.items.length} 章`);
    } catch (err) {
      onToast(`拆章失败：${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (selectedItems.length === 0) return;
    setBusy(true);
    try {
      const res = await studio.executeManuscriptImport({
        book,
        items: selectedItems.map((it) => ({ filename: it.filename, content: it.content })),
        targetGroup,
        normalize,
        stripLeadingTitle,
        overwrite,
        volumeId: volumeChoice !== '__none__' && volumeChoice !== '__new__' ? volumeChoice : null,
        newVolumeTitle: volumeChoice === '__new__' ? newVolumeTitle.trim() : '',
      });
      setResult(res);
      onImported(res);
    } catch (err) {
      onToast(`导入失败：${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const toggleAll = (checked: boolean) => {
    setItems((prev) => prev.map((it) => ({ ...it, selected: checked })));
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        style={{ width: 'min(760px, 100%)', maxHeight: '88vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FolderUp size={16} color="var(--accent)" />
            <span>导入已有文稿 · 《{bookTitle}》</span>
          </div>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          {/* Mode Switcher */}
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className={`filter-pill ${mode === 'files' ? 'active' : ''}`}
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={() => setMode('files')}
            >
              <Upload size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
              批量导入章节文件（.md / .txt）
            </button>
            <button
              className={`filter-pill ${mode === 'split' ? 'active' : ''}`}
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={() => setMode('split')}
            >
              <Scissors size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
              整本 / 合并稿自动拆章
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple={mode === 'files'}
            accept=".md,.txt"
            style={{ display: 'none' }}
            onChange={handleBrowserFiles}
          />

          {mode === 'files' ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => handlePickFiles(false)}>
                <FileText size={13} /> 选择多个 .md / .txt 文件
              </button>
              {isElectron && (
                <button className="btn btn-sm" disabled={busy} onClick={handlePickFolder}>
                  <FolderOpen size={13} /> 导入整个文件夹
                </button>
              )}
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                自动识别 UTF-8 / GBK 中文编码，不乱码
              </span>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => handlePickFiles(true)}>
                  <Upload size={13} /> 选择整本 .txt / .md 自动拆章
                </button>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  或直接粘贴合并正文到下方：
                </span>
              </div>
              <textarea
                className="textarea"
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="粘贴含「第一章 ... / 第二章 ... / 番外 ...」的多章合并正文…"
              />
              <div>
                <button className="btn btn-sm" disabled={busy || !pasteText.trim()} onClick={handleSplitPaste}>
                  <Scissors size={12} /> 识别章节并预览
                </button>
              </div>
            </div>
          )}

          {/* Import Target & Options */}
          <div className="card" style={{ padding: '10px 12px' }}>
            <div className="form-grid" style={{ gap: 10 }}>
              <div>
                <label className="field-label">导入目标位置</label>
                <AppleSelect
                  style={{ width: '100%' }}
                  value={targetGroup}
                  options={[
                    { value: 'finals', label: '已定稿（finals/ · 推荐，作为续写前文）' },
                    { value: 'drafts', label: '草稿（drafts/ · 留待继续审校）' },
                  ]}
                  onChange={(v) => setTargetGroup(v as 'finals' | 'drafts')}
                />
              </div>
              <div>
                <label className="field-label">归入分卷（可选）</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <AppleSelect
                    style={{ flex: 1, minWidth: 0 }}
                    value={volumeChoice}
                    options={[
                      { value: '__none__', label: '暂不指定分卷' },
                      ...volumes.map((v) => ({ value: v.id, label: v.title })),
                      { value: '__new__', label: '+ 新建分卷…' },
                    ]}
                    onChange={(v) => setVolumeChoice(v)}
                  />
                  {volumeChoice === '__new__' && (
                    <input
                      className="input"
                      style={{ width: 150 }}
                      placeholder="新分卷名称"
                      value={newVolumeTitle}
                      onChange={(e) => setNewVolumeTitle(e.target.value)}
                    />
                  )}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 10, fontSize: 12 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} />
                自动规范段间空行
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input type="checkbox" checked={stripLeadingTitle} onChange={(e) => setStripLeadingTitle(e.target.checked)} />
                移除首行重复标题
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
                覆盖同名文件
              </label>
            </div>
          </div>

          {/* Preview List */}
          {items.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, fontSize: 12 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <strong>待导入预览（已选 {selectedItems.length} / {items.length} 章）</strong>
                  <span style={{ color: 'var(--text-muted)' }}>
                    约 {(selectedChars / 10000).toFixed(2)} 万字
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-ghost btn-sm" onClick={() => toggleAll(true)}>全选</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => toggleAll(false)}>全不选</button>
                </div>
              </div>

              <div className="preview-box" style={{ maxHeight: 240, marginTop: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
                {items.map((it, idx) => (
                  <div
                    key={`${it.index}_${idx}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '5px 7px',
                      borderRadius: 5,
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={it.selected}
                      onChange={(e) =>
                        setItems((prev) => prev.map((x, i) => (i === idx ? { ...x, selected: e.target.checked } : x)))
                      }
                    />
                    <input
                      className="input"
                      style={{ width: 220, padding: '2px 6px', fontSize: 11.5 }}
                      value={it.filename}
                      onChange={(e) =>
                        setItems((prev) => prev.map((x, i) => (i === idx ? { ...x, filename: e.target.value } : x)))
                      }
                    />
                    <span className="badge badge-muted" style={{ flexShrink: 0 }}>
                      {it.cjkChars.toLocaleString()} 字
                    </span>
                    <span style={{ flex: 1, fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {it.preview}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Post-Import Action Banner */}
          {result && (
            <div className="alert-banner ok" style={{ flexWrap: 'wrap', gap: 8 }}>
              <span>
                成功导入 <strong>{result.imported.length}</strong> 章（共 {(result.totalChars / 10000).toFixed(2)} 万字）
                {result.skipped.length > 0 ? `，跳过 ${result.skipped.length} 个同名/空文件` : ''}。
              </span>
              {result.imported.length > 0 && (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    onAnalyzeImported(result.imported);
                    onClose();
                  }}
                >
                  <Sparkles size={12} /> 让反重力通读最新章节并提取初始大纲
                </button>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>{result ? '关闭' : '取消'}</button>
          {!result && (
            <button
              className="btn btn-primary"
              disabled={busy || selectedItems.length === 0}
              onClick={handleImport}
            >
              {busy ? '导入中…' : `确认导入 (${selectedItems.length} 章)`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
