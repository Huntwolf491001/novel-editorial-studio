import { useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  Copy,
  FilePlus2,
  FolderOpen,
  Library,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { BookKnowledgeOverview, KbDocEntry, NotebookExportResult } from '../types/studio';
import { studio } from '../lib/transport';

interface KnowledgeBaseModalProps {
  book: string;
  bookTitle: string;
  overview: BookKnowledgeOverview;
  onOverviewChange: (next: BookKnowledgeOverview) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function KnowledgeBaseModal({
  book,
  bookTitle,
  overview,
  onOverviewChange,
  onClose,
  onToast,
}: KnowledgeBaseModalProps) {
  const [selectedScope, setSelectedScope] = useState<'book' | 'global'>('book');
  const [selectedSlug, setSelectedSlug] = useState<string>(book);
  const [docs, setDocs] = useState<KbDocEntry[]>(overview.bookPrivateDocs || []);
  const [activeDocName, setActiveDocName] = useState('');
  const [docContent, setDocContent] = useState('');
  const [savedDocContent, setSavedDocContent] = useState('');
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [savingDoc, setSavingDoc] = useState(false);

  // Create global KB form
  const [showNewKb, setShowNewKb] = useState(false);
  const [newKbSlug, setNewKbSlug] = useState('');
  const [newKbName, setNewKbName] = useState('');
  const [newKbDesc, setNewKbDesc] = useState('');
  const [newKbTags, setNewKbTags] = useState('');
  const [newKbMount, setNewKbMount] = useState(true);

  // Create doc inline form
  const [showNewDoc, setShowNewDoc] = useState(false);
  const [newDocName, setNewDocName] = useState('');

  // Confirm delete KB
  const [confirmDeleteKb, setConfirmDeleteKb] = useState<string | null>(null);

  // Export Gemini Notebook pack
  const [includeLiving, setIncludeLiving] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<NotebookExportResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeDocDirty = docContent !== savedDocContent;

  const refreshOverview = async () => {
    const next = await studio.getKnowledge(book);
    onOverviewChange(next);
    return next;
  };

  // Sync doc list when switching selected KB or overview changes
  useEffect(() => {
    let cancelled = false;
    if (selectedScope === 'book') {
      setDocs(overview.bookPrivateDocs || []);
      return;
    }
    const kb = overview.globalKbs.find((k) => k.slug === selectedSlug);
    if (!kb) {
      setSelectedScope('book');
      setSelectedSlug(book);
      setDocs(overview.bookPrivateDocs || []);
      return;
    }
    studio
      .listKbDocs('global', selectedSlug)
      .then((res) => {
        if (!cancelled) setDocs(res.docs || []);
      })
      .catch(() => {
        if (!cancelled) setDocs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedScope, selectedSlug, book, overview.bookPrivateDocs, overview.globalKbs]);

  const selectKb = (scope: 'book' | 'global', slug: string) => {
    if (scope === selectedScope && slug === selectedSlug) return;
    setSelectedScope(scope);
    setSelectedSlug(slug);
    setActiveDocName('');
    setDocContent('');
    setSavedDocContent('');
    setShowNewDoc(false);
  };

  const openDoc = async (name: string) => {
    setLoadingDoc(true);
    try {
      const res = await studio.readKbDoc(selectedScope, selectedSlug, name);
      setActiveDocName(res.name);
      setDocContent(res.content);
      setSavedDocContent(res.content);
    } catch (err) {
      onToast(`读取词条失败：${(err as Error).message}`);
    } finally {
      setLoadingDoc(false);
    }
  };

  const handleSaveDoc = async () => {
    if (!activeDocName) return;
    setSavingDoc(true);
    try {
      const res = await studio.saveKbDoc({
        scope: selectedScope,
        slug: selectedSlug,
        name: activeDocName,
        content: docContent,
        book,
      });
      setSavedDocContent(res.doc.content);
      onOverviewChange(res.overview);
      setDocs((prev) => {
        const exists = prev.some((d) => d.name === res.doc.name);
        if (exists) return prev.map((d) => (d.name === res.doc.name ? { ...d, ...res.doc, preview: res.doc.content.slice(0, 100) } : d));
        return [...prev, { ...res.doc, preview: res.doc.content.slice(0, 100) }];
      });
      onToast(`已保存词条「${res.doc.name}」`);
    } catch (err) {
      onToast(`保存失败：${(err as Error).message}`);
    } finally {
      setSavingDoc(false);
    }
  };

  const handleCreateDoc = async () => {
    const raw = newDocName.trim();
    if (!raw) return;
    const finalName = /\.(md|txt)$/i.test(raw) ? raw : `${raw}.md`;
    try {
      const res = await studio.saveKbDoc({
        scope: selectedScope,
        slug: selectedSlug,
        name: finalName,
        content: `# ${finalName.replace(/\.(md|txt)$/i, '')}\n\n`,
        book,
      });
      onOverviewChange(res.overview);
      setDocs((prev) => [...prev.filter((d) => d.name !== res.doc.name), { ...res.doc, preview: '' }]);
      setActiveDocName(res.doc.name);
      setDocContent(res.doc.content);
      setSavedDocContent(res.doc.content);
      setNewDocName('');
      setShowNewDoc(false);
      onToast(`已新建词条「${res.doc.name}」`);
    } catch (err) {
      onToast(`新建词条失败：${(err as Error).message}`);
    }
  };

  const handleDeleteDoc = async () => {
    if (!activeDocName) return;
    try {
      const res = await studio.deleteKbDoc(selectedScope, selectedSlug, activeDocName, book);
      onOverviewChange(res.overview);
      setDocs((prev) => prev.filter((d) => d.name !== activeDocName));
      setActiveDocName('');
      setDocContent('');
      setSavedDocContent('');
      onToast(`已删除词条「${res.deleted}」`);
    } catch (err) {
      onToast(`删除失败：${(err as Error).message}`);
    }
  };

  const handleToggleMount = async (kbSlug: string) => {
    const mounted = overview.mountedSlugs || [];
    const next = mounted.includes(kbSlug)
      ? mounted.filter((s) => s !== kbSlug)
      : [...mounted, kbSlug];
    try {
      const res = await studio.mountKbs(book, next);
      onOverviewChange(res.overview);
      onToast(next.includes(kbSlug) ? `已挂载知识库「${kbSlug}」` : `已卸载知识库「${kbSlug}」`);
    } catch (err) {
      onToast(`挂载失败：${(err as Error).message}`);
    }
  };

  const handleCreateKb = async () => {
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(newKbSlug.trim())) {
      onToast('知识库 slug 只能包含字母、数字、下划线或连字符');
      return;
    }
    if (!newKbName.trim()) {
      onToast('请填写知识库名称');
      return;
    }
    try {
      const res = await studio.createKb({
        slug: newKbSlug.trim(),
        name: newKbName.trim(),
        description: newKbDesc.trim(),
        tags: newKbTags,
        mountToBook: newKbMount ? book : undefined,
        book,
      });
      onOverviewChange(res.overview);
      setSelectedScope('global');
      setSelectedSlug(res.kb.slug);
      setDocs([]);
      setActiveDocName('');
      setDocContent('');
      setSavedDocContent('');
      setNewKbSlug('');
      setNewKbName('');
      setNewKbDesc('');
      setNewKbTags('');
      setShowNewKb(false);
      onToast(`已创建全局知识库「${res.kb.name}」`);
    } catch (err) {
      onToast(`创建知识库失败：${(err as Error).message}`);
    }
  };

  const handleDeleteKb = async (kbSlug: string) => {
    try {
      const res = await studio.deleteKb(kbSlug, book);
      onOverviewChange(res.overview);
      setConfirmDeleteKb(null);
      if (selectedScope === 'global' && selectedSlug === kbSlug) {
        setSelectedScope('book');
        setSelectedSlug(book);
      }
      onToast(`已删除全局知识库「${kbSlug}」`);
    } catch (err) {
      onToast(`删除知识库失败：${(err as Error).message}`);
    }
  };

  const handleImportFiles = async () => {
    if (window.electronAPI?.pickTextFiles) {
      const paths = await studio.pickTextFiles();
      if (!paths.length) return;
      try {
        const res = await studio.importKbPaths({
          scope: selectedScope,
          slug: selectedSlug,
          filePaths: paths,
          book,
        });
        onOverviewChange(res.overview);
        if (selectedScope === 'book') {
          setDocs(res.overview.bookPrivateDocs);
        } else if (res.imported.length > 0) {
          // Read back imported entries
          const added: KbDocEntry[] = [];
          for (const nm of res.imported) {
            const d = await studio.readKbDoc('global', selectedSlug, nm).catch(() => null);
            if (d) added.push({ name: d.name, scope: 'global', slug: selectedSlug, cjkChars: d.cjkChars, bytes: d.content.length, mtimeMs: d.mtimeMs, preview: d.content.slice(0, 100) });
          }
          setDocs((prev) => [...prev.filter((x) => !res.imported.includes(x.name)), ...added]);
        }
        onToast(`已导入 ${res.imported.length} 个词条${res.skipped.length ? `（跳过 ${res.skipped.length} 个）` : ''}`);
      } catch (err) {
        onToast(`导入失败：${(err as Error).message}`);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleBrowserFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    let count = 0;
    for (const file of files) {
      const text = await file.text();
      const res = await studio.saveKbDoc({
        scope: selectedScope,
        slug: selectedSlug,
        name: file.name,
        content: text,
        book,
      });
      onOverviewChange(res.overview);
      setDocs((prev) => [...prev.filter((d) => d.name !== res.doc.name), { ...res.doc, preview: text.slice(0, 100) }]);
      count++;
    }
    onToast(`已导入 ${count} 个词条`);
  };

  const handleExportNotebook = async () => {
    setExporting(true);
    try {
      const res = await studio.exportKbNotebook(book, includeLiving);
      setExportResult(res);
      onToast(`已导出 Gemini 笔记本来源包（${res.docCount} 份文档，${res.cjkChars.toLocaleString()} 字）`);
    } catch (err) {
      onToast(`导出失败：${(err as Error).message}`);
    } finally {
      setExporting(false);
    }
  };

  const currentKbMeta =
    selectedScope === 'book'
      ? { name: `本书私有资料库（books/${book}/kb）`, desc: '仅对当前书生效，默认始终挂载给反重力检索' }
      : {
          name: overview.globalKbs.find((k) => k.slug === selectedSlug)?.name || selectedSlug,
          desc: overview.globalKbs.find((k) => k.slug === selectedSlug)?.description || '可跨书复用的全局知识库',
        };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        style={{ width: 'min(940px, 100%)', height: 'min(690px, 88vh)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <Library size={16} color="var(--accent)" />
            <span>知识库管理 · 《{bookTitle}》</span>
            <span className="badge badge-info">
              已挂载 {overview.activeSummary.mountedGlobalCount} 库 · {overview.activeSummary.totalDocs} 词条
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, fontWeight: 400, color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input type="checkbox" checked={includeLiving} onChange={(e) => setIncludeLiving(e.target.checked)} />
              含圣经/声纹/锚点
            </label>
            <button
              className="btn btn-primary btn-sm"
              disabled={exporting}
              onClick={handleExportNotebook}
              title="将已挂载知识库 + 本书私有资料打包为单个 .md，可直接上传到 Gemini 网页版笔记本「添加来源」"
            >
              <BookMarked size={13} /> {exporting ? '导出中…' : '导出 Gemini 笔记本来源包'}
            </button>
            <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
          </div>
        </div>

        {exportResult && (
          <div className="alert-banner ok" style={{ borderRadius: 0, padding: '7px 14px' }}>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              已生成来源包：<code>{exportResult.filename}</code>（{exportResult.docCount} 份文档 / {exportResult.cjkChars.toLocaleString()} 汉字）— 可直接上传至 Gemini 网页笔记本「添加来源」
            </span>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              {window.electronAPI?.revealInFolder && (
                <button className="btn btn-sm" onClick={() => studio.revealInFolder(exportResult.filePath)}>
                  <FolderOpen size={12} /> 打开文件夹定位
                </button>
              )}
              <button
                className="btn btn-sm"
                onClick={async () => {
                  await studio.copyText(exportResult.filePath);
                  onToast('已复制文件路径');
                }}
              >
                <Copy size={12} /> 复制路径
              </button>
            </div>
          </div>
        )}

        <div className="kb-body">
          {/* Left Pane: Book Private + Global Reusable KBs */}
          <div className="kb-sidebar">
            <div className="kb-section-label">本书专属</div>
            <button
              className={`kb-item ${selectedScope === 'book' ? 'active' : ''}`}
              onClick={() => selectKb('book', book)}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                <span style={{ fontWeight: 600, fontSize: 12.5 }}>本书私有资料库</span>
                <span className="badge badge-ok" style={{ fontSize: 10 }}>常驻</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {overview.bookPrivateDocs.length} 词条 · {overview.bookPrivateDocs.reduce((s, d) => s + d.cjkChars, 0).toLocaleString()} 字
              </div>
            </button>

            <div className="kb-section-label" style={{ marginTop: 10 }}>
              <span>全局可复用知识库</span>
              <button className="btn btn-ghost btn-sm" style={{ padding: '1px 5px' }} onClick={() => setShowNewKb((v) => !v)}>
                <Plus size={12} /> 新建
              </button>
            </div>

            {showNewKb && (
              <div className="card" style={{ padding: 8, marginBottom: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <input className="input" style={{ fontSize: 11.5 }} placeholder="slug（如 rules_detective）" value={newKbSlug} onChange={(e) => setNewKbSlug(e.target.value)} />
                <input className="input" style={{ fontSize: 11.5 }} placeholder="名称（如 刑侦程序常识）" value={newKbName} onChange={(e) => setNewKbName(e.target.value)} />
                <input className="input" style={{ fontSize: 11.5 }} placeholder="简介（可选）" value={newKbDesc} onChange={(e) => setNewKbDesc(e.target.value)} />
                <input className="input" style={{ fontSize: 11.5 }} placeholder="标签，逗号分隔（可选）" value={newKbTags} onChange={(e) => setNewKbTags(e.target.value)} />
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, cursor: 'pointer' }}>
                  <input type="checkbox" checked={newKbMount} onChange={(e) => setNewKbMount(e.target.checked)} />
                  创建后自动挂载到本书
                </label>
                <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                  <button className="btn btn-sm" onClick={() => setShowNewKb(false)}>取消</button>
                  <button className="btn btn-primary btn-sm" onClick={handleCreateKb}>创建</button>
                </div>
              </div>
            )}

            {overview.globalKbs.length === 0 ? (
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: '8px 6px', lineHeight: 1.5 }}>
                还没有全局知识库。点上方「+ 新建」创建跨书复用的世界观、行业常识或文风素材包。
              </div>
            ) : (
              overview.globalKbs.map((kb) => {
                const mounted = overview.mountedSlugs.includes(kb.slug);
                const active = selectedScope === 'global' && selectedSlug === kb.slug;
                return (
                  <div key={kb.slug} className={`kb-item ${active ? 'active' : ''}`} onClick={() => selectKb('global', kb.slug)}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
                      <input
                        type="checkbox"
                        checked={mounted}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => handleToggleMount(kb.slug)}
                        title={mounted ? '取消挂载到当前书' : '挂载到当前书'}
                      />
                      <span style={{ fontWeight: 600, fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {kb.name}
                      </span>
                      {confirmDeleteKb === kb.slug ? (
                        <button
                          className="btn btn-sm"
                          style={{ padding: '0 5px', fontSize: 10, color: 'var(--danger)', borderColor: 'var(--danger)' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteKb(kb.slug);
                          }}
                        >
                          确认删
                        </button>
                      ) : (
                        <button
                          className="mini-icon-btn danger"
                          title="删除此全局知识库"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteKb(kb.slug);
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                    {kb.description && (
                      <div style={{ fontSize: 10.5, color: 'var(--text-muted)', paddingLeft: 19, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {kb.description}
                      </div>
                    )}
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', paddingLeft: 19 }}>
                      {kb.docCount} 词条 · {kb.totalCjkChars.toLocaleString()} 字
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Right Pane: Doc List + Inline Editor */}
          <div className="kb-main">
            <div className="kb-toolbar">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{currentKbMeta.name}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{currentKbMeta.desc}</div>
              </div>
              <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                <button className="btn btn-sm" onClick={() => setShowNewDoc((v) => !v)}>
                  <FilePlus2 size={12} /> 新建词条
                </button>
                <button className="btn btn-sm" onClick={handleImportFiles}>
                  <Upload size={12} /> 导入 .md/.txt
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".md,.txt"
                  style={{ display: 'none' }}
                  onChange={handleBrowserFileInput}
                />
                {activeDocName && (
                  <>
                    <button className="btn btn-primary btn-sm" disabled={savingDoc || !activeDocDirty} onClick={handleSaveDoc}>
                      <Save size={12} /> {savingDoc ? '保存中' : '保存'}
                    </button>
                    <button className="btn btn-sm" style={{ color: 'var(--danger)' }} onClick={handleDeleteDoc} title="删除当前词条">
                      <Trash2 size={12} />
                    </button>
                  </>
                )}
              </div>
            </div>

            {showNewDoc && (
              <div style={{ display: 'flex', gap: 6, padding: '6px 12px', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)' }}>
                <input
                  className="input"
                  style={{ flex: 1, fontSize: 12 }}
                  placeholder="输入词条文件名（如：法医解剖流程.md）"
                  value={newDocName}
                  onChange={(e) => setNewDocName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleCreateDoc()}
                />
                <button className="btn btn-primary btn-sm" onClick={handleCreateDoc}>创建</button>
                <button className="btn btn-sm" onClick={() => setShowNewDoc(false)}>取消</button>
              </div>
            )}

            <div className="kb-doc-chips">
              {docs.length === 0 ? (
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  暂无词条。点击「+ 新建词条」或「导入 .md/.txt」添加资料；添加后反重力会自动按相关性检索注入。
                </span>
              ) : (
                docs.map((d) => (
                  <button
                    key={d.name}
                    className={`filter-pill ${activeDocName === d.name ? 'active' : ''}`}
                    style={{ flex: 'none', padding: '2px 9px', fontSize: 11.5 }}
                    onClick={() => openDoc(d.name)}
                  >
                    {d.name} ({d.cjkChars}字)
                  </button>
                ))
              )}
            </div>

            {loadingDoc ? (
              <div style={{ padding: 24, color: 'var(--text-muted)', fontSize: 12 }}>正在读取词条…</div>
            ) : activeDocName ? (
              <textarea
                className="kb-editor"
                value={docContent}
                onChange={(e) => setDocContent(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    handleSaveDoc();
                  }
                }}
                placeholder="支持 Markdown 标题（# / ##）分段，反重力会按章节标题与段落自动切块检索…"
              />
            ) : (
              <div style={{ padding: 28, color: 'var(--text-muted)', fontSize: 12.5, lineHeight: 1.8 }}>
                <strong>使用提示：</strong><br />
                1. 左侧勾选全局知识库即可挂载到《{bookTitle}》；「本书私有资料库」默认常驻生效。<br />
                2. 反重力在<strong>写 Prompt、初稿审查、直接对话、跨章影响排查</strong>时，会自动按关键词召回最相关的知识库片段。<br />
                3. 点击右上角<strong>「导出 Gemini 笔记本来源包」</strong>会合并为单个 <code>_gemini_notebook_pack.md</code>，直接上传到 Gemini 网页版笔记本的「添加来源」即可实现长期设定记忆。
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={() => refreshOverview().then(() => onToast('已刷新知识库状态'))}>
            刷新状态
          </button>
          <button className="btn btn-primary" onClick={onClose}>完成</button>
        </div>
      </div>
    </div>
  );
}
