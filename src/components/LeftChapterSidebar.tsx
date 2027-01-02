import { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  BarChart3,
  BookText,
  ChevronDown,
  ChevronRight,
  FileCheck2,
  FileEdit,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderUp,
  GitCompare,
  Layers,
  Link2,
  ListTree,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  BookFileEntry,
  BookFiles,
  ChapterBanner,
  SidebarPrefs,
  VolumeConfig,
  VolumeDef,
} from '../types/studio';
import {
  buildVolumeTree,
  formatWan,
  moveChapterToVolume,
  UNASSIGNED_VOLUME_ID,
  type ChapterNode,
  type VolumeNode,
} from '../lib/volumes';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';

interface LeftChapterSidebarProps {
  visible: boolean;
  width: number;
  chapters: ChapterBanner[];
  files: BookFiles;
  docs: BookFileEntry[];
  volumeConfig?: VolumeConfig;
  sidebarPrefs: SidebarPrefs;
  activeRelPath: string;
  pendingReviewRelPaths?: Set<string>;
  onSelectFile: (entry: BookFileEntry, chapterKey?: string) => void;
  onOpenOrCreateAsset: (chapter: ChapterNode, kind: 'outline' | 'prompt') => void;
  onOpenRefSplit: (relPath: string) => void;
  onDiffFile: (entry: BookFileEntry) => void;
  onLinkChapter: (chapterKey: string) => void;
  onDeleteDraft: (entry: BookFileEntry) => void;
  onDeleteFile?: (entry: BookFileEntry) => void;
  onRenameFile?: (entry: BookFileEntry) => void;
  onOpenAudit: () => void;
  onOpenImport: () => void;
  onOpenVolumeManager: () => void;
  onSaveVolumes: (volumes: VolumeDef[]) => Promise<void>;
  onNewChapter: (volumeId?: string | null) => void;
  onStartDraftChapter?: (chapterKey: string, volumeId?: string | null) => void;
  onOpenVolumeScaffold?: (volumeId: string) => void;
  onOpenSettings: () => void;
}

const REF_META: { key: keyof SidebarPrefs['refs']; file: string; label: string }[] = [
  { key: 'story_bible', file: 'story_bible.md', label: '故事大纲 / 圣经' },
  { key: 'character_voices', file: 'character_voices.md', label: '角色声纹' },
  { key: 'style_anchors', file: 'style_anchors.md', label: '文风锚点' },
  { key: 'expression_log', file: 'expression_log.md', label: '错题表达库' },
  { key: 'book_config', file: 'book_config.json', label: '单书规则配置' },
];

type CtxState = { x: number; y: number; items: ContextMenuItem[] } | null;

export function LeftChapterSidebar({
  visible,
  width,
  chapters,
  files,
  docs,
  volumeConfig,
  sidebarPrefs,
  activeRelPath,
  pendingReviewRelPaths,
  onSelectFile,
  onOpenOrCreateAsset,
  onOpenRefSplit,
  onDiffFile,
  onLinkChapter,
  onDeleteDraft,
  onDeleteFile,
  onRenameFile,
  onOpenAudit,
  onOpenImport,
  onOpenVolumeManager,
  onSaveVolumes,
  onNewChapter,
  onStartDraftChapter,
  onOpenVolumeScaffold,
  onOpenSettings,
}: LeftChapterSidebarProps) {
  const [filter, setFilter] = useState<'all' | 'final' | 'draft'>('all');
  const [query, setQuery] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [collapsedVols, setCollapsedVols] = useState<Record<string, boolean>>({});
  const [expandedChs, setExpandedChs] = useState<Record<string, boolean>>({});
  const [refsExpanded, setRefsExpanded] = useState(true);
  const [ctx, setCtx] = useState<CtxState>(null);

  const filteredChapters = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chapters.filter((c) => {
      if (filter !== 'all' && c.status !== filter) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.chapterKey.toLowerCase().includes(q) ||
        c.versions.some((v) => v.name.toLowerCase().includes(q))
      );
    });
  }, [chapters, filter, query]);

  const volumes = useMemo(
    () => buildVolumeTree(filteredChapters, files, volumeConfig, sortDir),
    [filteredChapters, files, volumeConfig, sortDir]
  );

  const totalChars = useMemo(
    () => volumes.reduce((sum, v) => sum + v.cjkChars, 0),
    [volumes]
  );

  const visibleRefs = useMemo(() => {
    if (!sidebarPrefs.showReferences) return [];
    return REF_META.filter((r) => sidebarPrefs.refs[r.key] && docs.some((d) => d.name === r.file)).map((r) => ({
      ...r,
      entry: docs.find((d) => d.name === r.file)!,
    }));
  }, [sidebarPrefs, docs]);

  if (!visible) return null;

  const toggleVol = (volId: string) => {
    setCollapsedVols((prev) => ({ ...prev, [volId]: !prev[volId] }));
  };

  const toggleCh = (chId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedChs((prev) => ({ ...prev, [chId]: !prev[chId] }));
  };

  const openVolumeCtx = (vol: VolumeNode, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const isRealVol = vol.id !== UNASSIGNED_VOLUME_ID;
    const items: ContextMenuItem[] = [
      {
        key: 'new-ch',
        label: isRealVol ? `在「${vol.title}」新建章节` : '新建章节',
        icon: <FilePlus2 size={12} />,
        onClick: () => onNewChapter(isRealVol ? vol.id : null),
      },
      {
        key: 'manage-vols',
        label: '管理分卷设置…',
        icon: <Layers size={12} />,
        onClick: onOpenVolumeManager,
      },
      ...(isRealVol && onOpenVolumeScaffold
        ? [
            {
              key: 'scaffold-vol',
              label: '补建本卷后续章节细纲…',
              icon: <Sparkles size={12} color="var(--accent)" />,
              onClick: () => onOpenVolumeScaffold(vol.id),
            },
          ]
        : []),
      { key: 'sep1', label: '', separator: true },
      {
        key: 'expand-all',
        label: '展开本卷所有章节资产',
        onClick: () =>
          setExpandedChs((prev) => {
            const next = { ...prev };
            for (const ch of vol.chapters) next[ch.id] = true;
            return next;
          }),
      },
      {
        key: 'collapse-all',
        label: '收起本卷所有章节资产',
        onClick: () =>
          setExpandedChs((prev) => {
            const next = { ...prev };
            for (const ch of vol.chapters) next[ch.id] = false;
            return next;
          }),
      },
    ];
    setCtx({ x: e.clientX, y: e.clientY, items });
  };

  const openChapterCtx = (ch: ChapterNode, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const items: ContextMenuItem[] = [];

    if (ch.final) {
      items.push({
        key: 'open-final',
        label: '打开定稿（FINAL）',
        icon: <FileCheck2 size={12} color="var(--ok)" />,
        hint: ch.final.cjkChars ? `${(ch.final.cjkChars / 1000).toFixed(1)}k` : '',
        onClick: () => onSelectFile(ch.final!, ch.chapterKey),
      });
      if (onRenameFile) {
        items.push({
          key: 'rename-top',
          label: '重命名定稿（F2）',
          icon: <Pencil size={12} />,
          onClick: () => onRenameFile(ch.final!),
        });
      }
    } else if (ch.drafts[0]) {
      items.push({
        key: 'open-latest',
        label: '打开最新草稿',
        icon: <FileEdit size={12} color="var(--warn)" />,
        onClick: () => onSelectFile(ch.drafts[0], ch.chapterKey),
      });
    }

    if (ch.status === 'planned' && onStartDraftChapter) {
      items.push({
        key: 'start-draft',
        label: '开始起草本章（建草稿）',
        icon: <FilePlus2 size={12} color="var(--accent)" />,
        onClick: () =>
          onStartDraftChapter(
            ch.chapterKey,
            ch.volumeId !== UNASSIGNED_VOLUME_ID ? ch.volumeId : null
          ),
      });
    }
    items.push({
      key: 'outline',
      label: ch.outline ? '打开本章细纲' : '创建本章细纲',
      icon: <ListTree size={12} color="var(--info)" />,
      onClick: () => onOpenOrCreateAsset(ch, 'outline'),
    });
    items.push({
      key: 'prompt',
      label: ch.prompt ? '查看执笔 Prompt' : '创建执笔 Prompt',
      icon: <Sparkles size={12} color="var(--accent)" />,
      onClick: () => onOpenOrCreateAsset(ch, 'prompt'),
    });

    if (ch.drafts.length > 0) {
      items.push({ key: 'sep-drafts', label: '', separator: true });
      items.push({ key: 'hdr-drafts', label: `历史草稿（${ch.drafts.length}）`, header: true });
      for (const d of ch.drafts.slice(0, 5)) {
        items.push({
          key: `draft-${d.relPath}`,
          label: d.name,
          indent: true,
          hint: d.cjkChars ? `${(d.cjkChars / 1000).toFixed(1)}k` : '',
          onClick: () => onSelectFile(d, ch.chapterKey),
        });
      }
    }

    items.push({ key: 'sep-vol', label: '', separator: true });
    const defs = volumeConfig?.volumes || [];
    if (defs.length > 0) {
      items.push({ key: 'hdr-vol', label: '移动到分卷', header: true });
      for (const v of defs) {
        items.push({
          key: `mv-${v.id}`,
          label: v.title,
          indent: true,
          checked: ch.volumeId === v.id,
          onClick: () => {
            const next = moveChapterToVolume(volumeConfig, ch, v.id);
            onSaveVolumes(next.volumes);
          },
        });
      }
      if (ch.volumeId !== UNASSIGNED_VOLUME_ID) {
        items.push({
          key: 'mv-none',
          label: '移出分卷（未分卷）',
          indent: true,
          onClick: () => {
            const next = moveChapterToVolume(volumeConfig, ch, null);
            onSaveVolumes(next.volumes);
          },
        });
      }
    } else {
      items.push({
        key: 'manage-vols',
        label: '新建 / 管理分卷…',
        icon: <Layers size={12} />,
        onClick: onOpenVolumeManager,
      });
    }

    items.push({ key: 'sep-act', label: '', separator: true });
    if (onRenameFile) {
      items.push({
        key: 'rename',
        label: '重命名（F2）',
        icon: <Pencil size={12} />,
        onClick: () => onRenameFile(ch.defaultFile),
      });
    }
    if (ch.defaultFile.relPath !== activeRelPath) {
      items.push({
        key: 'diff',
        label: '与当前编辑稿对比',
        icon: <GitCompare size={12} />,
        onClick: () => onDiffFile(ch.defaultFile),
      });
    }
    if (!ch.final && ch.drafts[0]) {
      items.push({
        key: 'link',
        label: '绑定到某个 FINAL 定稿',
        icon: <Link2 size={12} />,
        onClick: () => onLinkChapter(ch.chapterKey),
      });
      items.push({
        key: 'del-draft',
        label: '删除最新草稿',
        icon: <Trash2 size={12} />,
        danger: true,
        onClick: () => (onDeleteFile ? onDeleteFile(ch.drafts[0]) : onDeleteDraft(ch.drafts[0])),
      });
    } else if (ch.final) {
      items.push({
        key: 'del-final',
        label: '删除此定稿（FINAL）',
        icon: <Trash2 size={12} />,
        danger: true,
        onClick: () => (onDeleteFile ? onDeleteFile(ch.final!) : onDeleteDraft(ch.final!)),
      });
    }

    setCtx({ x: e.clientX, y: e.clientY, items });
  };

  const hasVolumes = (volumeConfig?.volumes || []).length > 0;

  return (
    <aside className="left-sidebar" style={{ width }}>
      <div className="sidebar-top">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, minWidth: 0 }}>
            <span style={{ fontWeight: 700, fontSize: 12.5, whiteSpace: 'nowrap', flexShrink: 0 }}>目录</span>
            <span style={{ fontSize: 10.5, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
              {filteredChapters.length}章 · {formatWan(totalChars)}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
            <button className="btn btn-ghost btn-sm" onClick={onOpenImport} title="导入已有文稿（多文件 / 文件夹 / 整本自动拆章）">
              <FolderUp size={13} />
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onOpenVolumeManager} title="划分 / 管理分卷">
              <Layers size={13} />
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onOpenAudit} title="全书质量体检">
              <BarChart3 size={13} />
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => onNewChapter(null)}>
              <FilePlus2 size={12} /> 新章
            </button>
          </div>
        </div>

        <div className="search-box">
          <Search size={12} color="var(--text-muted)" />
          <input
            placeholder="搜索章号/标题/文件名…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <div className="filter-pills" style={{ flex: 1 }}>
            <button className={`filter-pill ${filter === 'all' ? 'active' : ''}`} onClick={() => setFilter('all')}>
              全部
            </button>
            <button className={`filter-pill ${filter === 'final' ? 'active' : ''}`} onClick={() => setFilter('final')}>
              定稿
            </button>
            <button className={`filter-pill ${filter === 'draft' ? 'active' : ''}`} onClick={() => setFilter('draft')}>
              草稿
            </button>
          </div>
          <button
            className="btn btn-ghost btn-sm"
            style={{ padding: '2px 5px', fontSize: 10.5, gap: 2 }}
            onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            title={sortDir === 'asc' ? '当前正序（1→N），点击切为倒序' : '当前倒序（N→1），点击切为正序'}
          >
            <ArrowDownUp size={11} />
            <span>{sortDir === 'asc' ? '正' : '倒'}</span>
          </button>
        </div>
      </div>

      <div className="chapter-scroll">
        {filteredChapters.length === 0 ? (
          <div style={{ padding: '24px 10px', fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <span>暂无符合条件的章节</span>
            <button className="btn btn-sm" onClick={onOpenImport}>
              <FolderUp size={13} /> 导入已有文稿
            </button>
          </div>
        ) : (
          volumes.map((vol) => {
            const isVolOpen = !collapsedVols[vol.id];
            return (
              <div key={vol.id} className="vol-group">
                <div
                  className="vol-header"
                  onClick={() => toggleVol(vol.id)}
                  onContextMenu={(e) => openVolumeCtx(vol, e)}
                  title="点击折叠/展开；右键可新建章节或管理分卷"
                >
                  {isVolOpen ? <ChevronDown size={12} color="var(--text-muted)" /> : <ChevronRight size={12} color="var(--text-muted)" />}
                  {isVolOpen ? <FolderOpen size={13} color="var(--accent)" /> : <Folder size={13} color="var(--text-muted)" />}
                  <span className="vol-title">{vol.title}</span>
                  {!hasVolumes ? (
                    <button
                      className="vol-inline-link"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenVolumeManager();
                      }}
                      title="为本书创建分卷"
                    >
                      <Plus size={10} /> 分卷
                    </button>
                  ) : (
                    <span className="vol-meta">
                      {vol.finalCount}/{vol.chapters.length}
                    </span>
                  )}
                </div>

                {isVolOpen && (
                  <div className="vol-body">
                    {vol.chapters.length === 0 ? (
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '5px 10px' }}>
                        空分卷，右键章节可移入
                      </div>
                    ) : (
                      vol.chapters.map((ch) => {
                        const isOpen = Boolean(expandedChs[ch.id]);
                        const pendingReviewFile = pendingReviewRelPaths
                          ? ch.versions.find((v) => pendingReviewRelPaths.has(v.relPath)) || null
                          : null;
                        const hasPendingReview = Boolean(pendingReviewFile);
                        const isRowActive =
                          ch.versions.some((v) => v.relPath === activeRelPath) ||
                          ch.outline?.relPath === activeRelPath ||
                          ch.prompt?.relPath === activeRelPath;

                        return (
                          <div key={ch.id} className={`chapter-tree-item ${isRowActive ? 'active' : ''}`}>
                            <div
                              className="chapter-row"
                              onClick={() => onSelectFile(pendingReviewFile || ch.defaultFile, ch.chapterKey)}
                              onContextMenu={(e) => openChapterCtx(ch, e)}
                              title={
                                pendingReviewFile
                                  ? `点击直接查看待确认修改：${pendingReviewFile.name}（展开可看定稿/草稿/细纲/Prompt；右键更多操作）`
                                  : `点击打开：${ch.defaultFile.name}（展开可看定稿/草稿/细纲/Prompt；右键更多操作）`
                              }
                            >
                              <button
                                className="chapter-chevron"
                                onClick={(e) => toggleCh(ch.id, e)}
                                title={isOpen ? '收起章节资产' : '展开 4 类资产（定稿 / 草稿 / 细纲 / Prompt）'}
                              >
                                {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                              </button>
                              <span className="chapter-title">{ch.title}</span>
                              <div className="chapter-indicators">
                                {hasPendingReview && (
                                  <span
                                    className="asset-pill pending-review"
                                    style={{ cursor: 'pointer' }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (pendingReviewFile) onSelectFile(pendingReviewFile, ch.chapterKey);
                                    }}
                                    title={`点击直接打开「${pendingReviewFile!.name}」逐条确认 AI 修改`}
                                  >
                                    待确认
                                  </span>
                                )}
                                {ch.outline && (
                                  <span className="asset-pill outline" title="已有本章细纲（点左侧箭头展开查看）">纲</span>
                                )}
                                {ch.prompt && (
                                  <span className="asset-pill prompt" title="已有执笔 Prompt（点左侧箭头展开查看）">P</span>
                                )}
                                <span
                                  className={`badge ${ch.status === 'final' ? 'badge-ok' : ch.status === 'planned' ? 'badge-info' : 'badge-warn'}`}
                                  style={{ padding: '0 5px', fontSize: 9.5 }}
                                >
                                  {ch.status === 'final' ? '定稿' : ch.status === 'planned' ? '待写' : '草稿'}
                                </span>
                              </div>
                            </div>

                            {isOpen && (
                              <div className="chapter-assets">
                                {/* 1. FINAL */}
                                {ch.final && (
                                  <div className={`asset-row-wrap ${activeRelPath === ch.final.relPath ? 'active' : ''}`}>
                                    <button
                                      className="asset-row"
                                      onClick={() => onSelectFile(ch.final!, ch.chapterKey)}
                                      title={ch.final.name}
                                    >
                                      <FileCheck2 size={11.5} color="var(--ok)" style={{ flexShrink: 0 }} />
                                      <span className="asset-label">定稿 · {ch.final.name}</span>
                                      {pendingReviewRelPaths?.has(ch.final.relPath) && (
                                        <span className="asset-pill pending-review" style={{ marginLeft: 4 }}>待确认</span>
                                      )}
                                      <span className="asset-meta">
                                        {ch.final.cjkChars ? `${(ch.final.cjkChars / 1000).toFixed(1)}k` : ''}
                                      </span>
                                    </button>
                                    <div className="version-mini-actions">
                                      {onRenameFile && (
                                        <button className="mini-icon-btn" onClick={() => onRenameFile(ch.final!)} title="重命名 (F2)">
                                          <Pencil size={11} />
                                        </button>
                                      )}
                                      {ch.final.relPath !== activeRelPath && (
                                        <button className="mini-icon-btn" onClick={() => onDiffFile(ch.final!)} title="与当前编辑稿对比">
                                          <GitCompare size={11} />
                                        </button>
                                      )}
                                      {onDeleteFile && (
                                        <button className="mini-icon-btn danger" onClick={() => onDeleteFile(ch.final!)} title="删除此定稿（自动留存快照备份）">
                                          <Trash2 size={11} />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {/* 2. Drafts */}
                                {ch.drafts.map((v) => (
                                  <div key={v.relPath} className={`asset-row-wrap ${activeRelPath === v.relPath ? 'active' : ''}`}>
                                    <button
                                      className="asset-row"
                                      onClick={() => onSelectFile(v, ch.chapterKey)}
                                      title={v.name}
                                    >
                                      <FileEdit size={11.5} color="var(--warn)" style={{ flexShrink: 0 }} />
                                      <span className="asset-label">{v.name}</span>
                                      {pendingReviewRelPaths?.has(v.relPath) && (
                                        <span className="asset-pill pending-review" style={{ marginLeft: 4 }}>待确认</span>
                                      )}
                                      <span className="asset-meta">
                                        {v.cjkChars ? `${(v.cjkChars / 1000).toFixed(1)}k` : ''}
                                      </span>
                                    </button>
                                    <div className="version-mini-actions">
                                      {onRenameFile && (
                                        <button className="mini-icon-btn" onClick={() => onRenameFile(v)} title="重命名 (F2)">
                                          <Pencil size={11} />
                                        </button>
                                      )}
                                      {v.relPath !== activeRelPath && (
                                        <button className="mini-icon-btn" onClick={() => onDiffFile(v)} title="与当前编辑稿对比">
                                          <GitCompare size={11} />
                                        </button>
                                      )}
                                      <button className="mini-icon-btn" onClick={() => onLinkChapter(v.chapterKey)} title="绑定到某个 FINAL 定稿">
                                        <Link2 size={11} />
                                      </button>
                                      <button className="mini-icon-btn danger" onClick={() => (onDeleteFile ? onDeleteFile(v) : onDeleteDraft(v))} title="删除此草稿">
                                        <Trash2 size={11} />
                                      </button>
                                    </div>
                                  </div>
                                ))}

                                {/* 3. Chapter Outline */}
                                <div className={`asset-row-wrap ${ch.outline && activeRelPath === ch.outline.relPath ? 'active' : ''}`}>
                                  <button
                                    className={`asset-row ${ch.outline ? '' : 'muted'}`}
                                    onClick={() => onOpenOrCreateAsset(ch, 'outline')}
                                    title={ch.outline ? `打开 ${ch.outline.relPath}（反重力组装 Prompt 时自动读取）` : '创建本章细纲（创建后自动注入 Prompt 与审查）'}
                                  >
                                    <ListTree size={11.5} color={ch.outline ? 'var(--info)' : 'var(--text-muted)'} style={{ flexShrink: 0 }} />
                                    <span className="asset-label">{ch.outline ? '本章细纲' : '+ 创建本章细纲'}</span>
                                    {ch.outline && (
                                      <span className="asset-meta">{ch.outline.cjkChars || 0}字</span>
                                    )}
                                  </button>
                                  {ch.outline && onDeleteFile && (
                                    <div className="version-mini-actions">
                                      <button className="mini-icon-btn danger" onClick={() => onDeleteFile(ch.outline!)} title="删除本章细纲">
                                        <Trash2 size={11} />
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {/* 4. Chapter Prompt */}
                                <div className={`asset-row-wrap ${ch.prompt && activeRelPath === ch.prompt.relPath ? 'active' : ''}`}>
                                  <button
                                    className={`asset-row ${ch.prompt ? '' : 'muted'}`}
                                    onClick={() => onOpenOrCreateAsset(ch, 'prompt')}
                                    title={ch.prompt ? `查看 ${ch.prompt.relPath}` : '新建本章 Prompt（自动接力起草时会自动归档至此）'}
                                  >
                                    <Sparkles size={11.5} color={ch.prompt ? 'var(--accent)' : 'var(--text-muted)'} style={{ flexShrink: 0 }} />
                                    <span className="asset-label">{ch.prompt ? '执笔 Prompt' : '+ 新建 Prompt'}</span>
                                    {ch.prompt && (
                                      <span className="asset-meta">{ch.prompt.cjkChars || 0}字</span>
                                    )}
                                  </button>
                                  {ch.prompt && onDeleteFile && (
                                    <div className="version-mini-actions">
                                      <button className="mini-icon-btn danger" onClick={() => onDeleteFile(ch.prompt!)} title="删除执笔 Prompt">
                                        <Trash2 size={11} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {sidebarPrefs.showReferences && visibleRefs.length > 0 && (
        <div className="ref-section">
          <div className="ref-title" style={{ cursor: 'pointer' }} onClick={() => setRefsExpanded((v) => !v)}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {refsExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <BookText size={12} /> 全书大纲与参考
            </span>
            <button
              className="btn btn-ghost"
              style={{ padding: 2 }}
              title="设置显示哪些参考文档"
              onClick={(e) => {
                e.stopPropagation();
                onOpenSettings();
              }}
            >
              <SlidersHorizontal size={11} />
            </button>
          </div>
          {refsExpanded &&
            visibleRefs.map((ref) => (
              <button
                key={ref.key}
                className={`ref-item ${activeRelPath === ref.entry.relPath ? 'active' : ''}`}
                onClick={() => onOpenRefSplit(ref.entry.relPath)}
                title="在编辑区旁分屏打开（不顶掉当前章节）"
              >
                <FileText size={12} color="var(--info)" />
                <span>{ref.label}</span>
              </button>
            ))}
        </div>
      )}

      {ctx && <ContextMenu x={ctx.x} y={ctx.y} items={ctx.items} onClose={() => setCtx(null)} />}
    </aside>
  );
}
