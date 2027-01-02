import { useEffect, useRef, useState } from 'react';
import {
  AlignLeft,
  BarChart3,
  BookOpen,
  BookPlus,
  Camera,
  ClipboardCopy,
  Download,
  FilePlus2,
  FolderOpen,
  FolderUp,
  GitCompare,
  Layers,
  Library,
  Maximize2,
  Moon,
  Package,
  PanelLeft,
  PanelRight,
  Pencil,
  Scissors,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  Type,
} from 'lucide-react';
import { ACCENT_PRESETS, SURFACE_OPTIONS, type SurfaceStyleId } from '../lib/theme';
import { AppleSelect } from './AppleSelect';
import type { BookSummary, StylePackInfo } from '../types/studio';

interface TopBarProps {
  books: BookSummary[];
  activeBook: string;
  activePacksCount: number;
  activeStylePack?: StylePackInfo | null;
  onSelectBook: (slug: string) => void;
  onNewBook: () => void;
  onOpenBookPacks: () => void;
  kbMountedCount?: number;
  kbDocCount?: number;
  onOpenKnowledge: () => void;
  onOpenImport: () => void;
  onOpenVolumes: () => void;
  onOpenBookPlanner?: () => void;
  onOpenAudit: () => void;
  onRenameBook?: () => void;
  onDeleteBook?: () => void;
  onExportFullBook?: () => void;
  onRevealBookFolder?: () => void;
  onAnalyzeEditImpact?: () => void;
  liveChangedCount?: number;
  onNewChapter: () => void;
  onRenameChapter?: () => void;
  onOpenFind: () => void;
  onSplitChapter: () => void;
  onNormalize: () => void;
  onOpenDiff: () => void;
  onOpenSnapshots: () => void;
  onCopyCodeblock: () => void;
  onToggleFont: () => void;
  onFontSizeDelta: (delta: number) => void;
  activeChapterLabel: string;
  isFinal: boolean;
  cjkChars: number;
  theme: 'light' | 'dark';
  accentPreset: string;
  surfaceStyle: SurfaceStyleId;
  onToggleTheme: () => void;
  onQuickAccent: (presetId: string) => void;
  onQuickSurface: (surface: SurfaceStyleId) => void;
  showLeft: boolean;
  onToggleLeft: () => void;
  showRight: boolean;
  onToggleRight: () => void;
  onOpenSettings: () => void;
}

type MenuId = 'app' | 'book' | 'chapter' | 'view' | null;

export function TopBar({
  books,
  activeBook,
  activePacksCount,
  activeStylePack,
  onSelectBook,
  onNewBook,
  onOpenBookPacks,
  kbMountedCount = 0,
  kbDocCount = 0,
  onOpenKnowledge,
  onOpenImport,
  onOpenVolumes,
  onOpenBookPlanner,
  onOpenAudit,
  onRenameBook,
  onDeleteBook,
  onExportFullBook,
  onRevealBookFolder,
  onAnalyzeEditImpact,
  liveChangedCount = 0,
  onNewChapter,
  onRenameChapter,
  onOpenFind,
  onSplitChapter,
  onNormalize,
  onOpenDiff,
  onOpenSnapshots,
  onCopyCodeblock,
  onToggleFont,
  onFontSizeDelta,
  activeChapterLabel,
  isFinal,
  cjkChars,
  theme,
  accentPreset,
  surfaceStyle,
  onToggleTheme,
  onQuickAccent,
  onQuickSurface,
  showLeft,
  onToggleLeft,
  showRight,
  onToggleRight,
  onOpenSettings,
}: TopBarProps) {
  const [openMenu, setOpenMenu] = useState<MenuId>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  const run = (fn?: () => void) => {
    setOpenMenu(null);
    fn?.();
  };

  const isGolden = cjkChars >= 4000 && cjkChars <= 5000;
  const isOver = cjkChars > 6000;

  return (
    <header className="topbar">
      {/* Classic Left Expandable Menubar */}
      <div className="menubar" ref={barRef}>
        <div className="menubar-group">
          <button
            className={`menubar-trigger brand-trigger ${openMenu === 'app' ? 'open' : ''}`}
            onClick={() => setOpenMenu((m) => (m === 'app' ? null : 'app'))}
            onMouseEnter={() => openMenu && setOpenMenu('app')}
          >
            <span className="brand-mark">墨</span>
            <span>墨枢</span>
          </button>
          {openMenu === 'app' && (
            <div className="menubar-dropdown">
              <button className="menubar-item" onClick={() => run(onOpenSettings)}>
                <span className="menubar-icon"><Settings size={13} /></span>
                <span className="menubar-label">设置…</span>
                <span className="menubar-kbd">Ctrl+,</span>
              </button>
              <button className="menubar-item" onClick={() => run(onToggleTheme)}>
                <span className="menubar-icon">{theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}</span>
                <span className="menubar-label">切换为{theme === 'light' ? '深色模式' : '浅色模式'}</span>
              </button>
              <div className="menubar-sep" />
              <div className="menubar-section-label">快捷强调色</div>
              <div className="swatch-row">
                {ACCENT_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    className={`swatch-btn ${accentPreset === p.id ? 'active' : ''}`}
                    style={{ background: theme === 'dark' ? p.dark : p.light }}
                    title={p.label}
                    onClick={() => {
                      onQuickAccent(p.id);
                    }}
                  />
                ))}
              </div>
              <div className="menubar-sep" />
              <div className="menubar-section-label">画布底色</div>
              {SURFACE_OPTIONS.map((sf) => (
                <button key={sf.id} className="menubar-item" onClick={() => run(() => onQuickSurface(sf.id))}>
                  <span className="menubar-icon">{surfaceStyle === sf.id ? '✓' : ''}</span>
                  <span className="menubar-label">{sf.label}</span>
                  <span className="menubar-kbd">{sf.desc.slice(0, 4)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="menubar-group">
          <button
            className={`menubar-trigger ${openMenu === 'book' ? 'open' : ''}`}
            onClick={() => setOpenMenu((m) => (m === 'book' ? null : 'book'))}
            onMouseEnter={() => openMenu && setOpenMenu('book')}
          >
            书目
          </button>
          {openMenu === 'book' && (
            <div className="menubar-dropdown">
              <button className="menubar-item" onClick={() => run(onNewBook)}>
                <span className="menubar-icon"><BookPlus size={13} /></span>
                <span className="menubar-label">新建 / 共创书目…</span>
              </button>
              <button className="menubar-item" onClick={() => run(onOpenBookPacks)}>
                <span className="menubar-icon"><Package size={13} /></span>
                <span className="menubar-label">修改本书外挂与文风…</span>
              </button>
              <button className="menubar-item" onClick={() => run(onOpenKnowledge)}>
                <span className="menubar-icon"><Library size={13} /></span>
                <span className="menubar-label">知识库与笔记本源包…</span>
                {kbDocCount > 0 && <span className="menubar-kbd">{kbDocCount}条</span>}
              </button>
              <div className="menubar-sep" />
              <button className="menubar-item" onClick={() => run(onOpenImport)}>
                <span className="menubar-icon"><FolderUp size={13} /></span>
                <span className="menubar-label">导入已有文稿…</span>
              </button>
              <button className="menubar-item" onClick={() => run(onOpenVolumes)}>
                <span className="menubar-icon"><Layers size={13} /></span>
                <span className="menubar-label">管理分卷…</span>
              </button>
              {onOpenBookPlanner && (
                <button className="menubar-item" disabled={!activeBook} onClick={() => run(onOpenBookPlanner)}>
                  <span className="menubar-icon"><Sparkles size={13} /></span>
                  <span className="menubar-label">大纲规划与饺子醋…</span>
                </button>
              )}
              <button className="menubar-item" onClick={() => run(onOpenAudit)}>
                <span className="menubar-icon"><BarChart3 size={13} /></span>
                <span className="menubar-label">全书质量体检…</span>
              </button>
              <div className="menubar-sep" />
              <button className="menubar-item" disabled={!activeBook || !onRenameBook} onClick={() => run(onRenameBook)}>
                <span className="menubar-icon"><Pencil size={13} /></span>
                <span className="menubar-label">重命名当前书名…</span>
              </button>
              <button className="menubar-item" disabled={!activeBook || !onExportFullBook} onClick={() => run(onExportFullBook)}>
                <span className="menubar-icon"><Download size={13} /></span>
                <span className="menubar-label">导出全书定稿合集 (.txt)</span>
              </button>
              <button className="menubar-item" disabled={!activeBook || !onRevealBookFolder} onClick={() => run(onRevealBookFolder)}>
                <span className="menubar-icon"><FolderOpen size={13} /></span>
                <span className="menubar-label">打开本书所在文件夹</span>
              </button>
              <div className="menubar-sep" />
              <button className="menubar-item danger" disabled={!activeBook || !onDeleteBook} onClick={() => run(onDeleteBook)}>
                <span className="menubar-icon"><Trash2 size={13} /></span>
                <span className="menubar-label">删除当前书目…</span>
              </button>
            </div>
          )}
        </div>

        <div className="menubar-group">
          <button
            className={`menubar-trigger ${openMenu === 'chapter' ? 'open' : ''}`}
            onClick={() => setOpenMenu((m) => (m === 'chapter' ? null : 'chapter'))}
            onMouseEnter={() => openMenu && setOpenMenu('chapter')}
          >
            章节
          </button>
          {openMenu === 'chapter' && (
            <div className="menubar-dropdown">
              <button className="menubar-item" onClick={() => run(onNewChapter)}>
                <span className="menubar-icon"><FilePlus2 size={13} /></span>
                <span className="menubar-label">新建章节</span>
              </button>
              <button className="menubar-item" disabled={!onRenameChapter} onClick={() => run(onRenameChapter)}>
                <span className="menubar-icon"><Pencil size={13} /></span>
                <span className="menubar-label">重命名当前文件</span>
                <span className="menubar-kbd">F2</span>
              </button>
              <div className="menubar-sep" />
              <button className="menubar-item" onClick={() => run(onOpenFind)}>
                <span className="menubar-icon"><Search size={13} /></span>
                <span className="menubar-label">查找与替换</span>
                <span className="menubar-kbd">Ctrl+F</span>
              </button>
              <button className="menubar-item" onClick={() => run(onSplitChapter)}>
                <span className="menubar-icon"><Scissors size={13} /></span>
                <span className="menubar-label">拆分章节分块…</span>
              </button>
              <button className="menubar-item" onClick={() => run(onNormalize)}>
                <span className="menubar-icon"><AlignLeft size={13} /></span>
                <span className="menubar-label">规范排版（段间空行）</span>
              </button>
              <div className="menubar-sep" />
              <button className="menubar-item" onClick={() => run(onOpenDiff)}>
                <span className="menubar-icon"><GitCompare size={13} /></span>
                <span className="menubar-label">版本对比…</span>
              </button>
              <button className="menubar-item" disabled={!onAnalyzeEditImpact || !activeChapterLabel} onClick={() => run(onAnalyzeEditImpact)}>
                <span className="menubar-icon"><Sparkles size={13} /></span>
                <span className="menubar-label">联动排查本次改动影响</span>
                {liveChangedCount > 0 && <span className="menubar-kbd">已改{liveChangedCount}处</span>}
              </button>
              <button className="menubar-item" onClick={() => run(onOpenSnapshots)}>
                <span className="menubar-icon"><Camera size={13} /></span>
                <span className="menubar-label">本地快照备份…</span>
              </button>
              <button className="menubar-item" onClick={() => run(onCopyCodeblock)}>
                <span className="menubar-icon"><ClipboardCopy size={13} /></span>
                <span className="menubar-label">复制为 text 代码块</span>
              </button>
            </div>
          )}
        </div>

        <div className="menubar-group">
          <button
            className={`menubar-trigger ${openMenu === 'view' ? 'open' : ''}`}
            onClick={() => setOpenMenu((m) => (m === 'view' ? null : 'view'))}
            onMouseEnter={() => openMenu && setOpenMenu('view')}
          >
            视图
          </button>
          {openMenu === 'view' && (
            <div className="menubar-dropdown">
              <button className="menubar-item" onClick={() => run(onToggleLeft)}>
                <span className="menubar-icon"><PanelLeft size={13} /></span>
                <span className="menubar-label">{showLeft ? '隐藏' : '显示'}左侧目录栏</span>
              </button>
              <button className="menubar-item" onClick={() => run(onToggleRight)}>
                <span className="menubar-icon"><PanelRight size={13} /></span>
                <span className="menubar-label">{showRight ? '隐藏' : '显示'}右侧 AI 栏</span>
              </button>
              <div className="menubar-sep" />
              <button className="menubar-item" onClick={() => run(onToggleFont)}>
                <span className="menubar-icon"><Type size={13} /></span>
                <span className="menubar-label">切换正文字体（衬线/黑体）</span>
              </button>
              <button className="menubar-item" onClick={() => run(() => onFontSizeDelta(1))}>
                <span className="menubar-icon"><Maximize2 size={13} /></span>
                <span className="menubar-label">增大字号</span>
              </button>
              <button className="menubar-item" onClick={() => run(() => onFontSizeDelta(-1))}>
                <span className="menubar-icon"><Type size={12} /></span>
                <span className="menubar-label">减小字号</span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="vsep" />

      {/* Book Switcher + Active Pack Pill */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
        <BookOpen size={13} color="var(--text-muted)" />
        <AppleSelect
          size="sm"
          style={{ fontWeight: 600, maxWidth: 175 }}
          menuMinWidth={200}
          value={activeBook}
          options={books.map((b) => ({ value: b.slug, label: `《${b.title}》` }))}
          onChange={(v) => onSelectBook(v)}
        />
        <button
          className="pack-pill-btn"
          onClick={onOpenBookPacks}
          title="点击修改当前书籍的外挂包、文风语感包、知识库与护栏词"
        >
          <Package size={11} />
          <span>
            {activePacksCount}外挂
            {activeStylePack ? ` · ${activeStylePack.label.slice(0, 4)}` : ''}
          </span>
        </button>
        {kbMountedCount > 0 && (
          <button
            className="pack-pill-btn"
            onClick={onOpenKnowledge}
            title="管理已挂载知识库"
          >
            <Library size={11} />
            <span>{kbMountedCount}库</span>
          </button>
        )}
      </div>

      <div style={{ flex: 1 }} />

      {activeChapterLabel && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className={`badge ${isFinal ? 'badge-ok' : 'badge-warn'}`}>{activeChapterLabel}</span>
          <span
            className={`badge ${isGolden ? 'badge-ok' : isOver ? 'badge-warn' : 'badge-muted'}`}
            title="4,000–5,000 字为黄金单块审稿体量"
          >
            {cjkChars.toLocaleString()} 字
          </span>
        </div>
      )}

      <div style={{ flex: 1 }} />

      {/* Minimal Right Window Toggles */}
      <button className="btn btn-ghost" title="显示/隐藏左侧目录栏" onClick={onToggleLeft}>
        <PanelLeft size={15} color={showLeft ? 'var(--accent)' : 'var(--text-muted)'} />
      </button>
      <button className="btn btn-ghost" title="切换深浅色" onClick={onToggleTheme}>
        {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
      </button>
      <button className="btn btn-ghost" title="设置 (Ctrl+,)" onClick={onOpenSettings}>
        <Settings size={14} />
      </button>
      <button className="btn btn-ghost" title="显示/隐藏右侧 AI 栏" onClick={onToggleRight}>
        <PanelRight size={15} color={showRight ? 'var(--accent)' : 'var(--text-muted)'} />
      </button>
    </header>
  );
}
