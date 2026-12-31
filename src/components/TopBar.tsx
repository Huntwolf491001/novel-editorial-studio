import {
  BookOpen,
  BookPlus,
  Library,
  Moon,
  PanelLeft,
  PanelRight,
  Settings,
  Sun,
} from 'lucide-react';
import type { BookSummary } from '../types/studio';

interface TopBarProps {
  books: BookSummary[];
  activeBook: string;
  onSelectBook: (slug: string) => void;
  onNewBook: () => void;
  kbMountedCount?: number;
  kbDocCount?: number;
  onOpenKnowledge: () => void;
  activeChapterLabel: string;
  isFinal: boolean;
  cjkChars: number;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  showLeft: boolean;
  onToggleLeft: () => void;
  showRight: boolean;
  onToggleRight: () => void;
  onOpenSettings: () => void;
}

export function TopBar({
  books,
  activeBook,
  onSelectBook,
  onNewBook,
  kbMountedCount = 0,
  kbDocCount = 0,
  onOpenKnowledge,
  activeChapterLabel,
  isFinal,
  cjkChars,
  theme,
  onToggleTheme,
  showLeft,
  onToggleLeft,
  showRight,
  onToggleRight,
  onOpenSettings,
}: TopBarProps) {
  const isGolden = cjkChars >= 4000 && cjkChars <= 5000;
  const isOver = cjkChars > 6000;

  return (
    <header className="topbar">
      <button className="btn btn-ghost" title="显示/隐藏左侧章节栏" onClick={onToggleLeft}>
        <PanelLeft size={16} color={showLeft ? 'var(--accent)' : 'var(--text-muted)'} />
      </button>

      <div className="brand">
        <span className="brand-mark">墨</span>
        <span>墨枢小说编审</span>
      </div>

      <div className="vsep" />

      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        <BookOpen size={14} color="var(--text-muted)" />
        <select
          className="select select-inline"
          value={activeBook}
          onChange={(e) => onSelectBook(e.target.value)}
        >
          {books.map((b) => (
            <option key={b.slug} value={b.slug}>
              《{b.title}》
            </option>
          ))}
        </select>
        <button className="btn btn-ghost btn-sm" title="新建独立书目" onClick={onNewBook}>
          <BookPlus size={14} />
        </button>
        <button
          className="btn btn-ghost btn-sm"
          title="管理本书知识库与挂载全局知识库（支持一键导出 Gemini 笔记本来源包）"
          onClick={onOpenKnowledge}
          style={{ gap: 4 }}
        >
          <Library size={14} />
          <span>知识库</span>
          {kbDocCount > 0 && (
            <span className="badge badge-info" style={{ padding: '0 5px', fontSize: 10 }}>
              {kbMountedCount > 0 ? `${kbMountedCount}库·${kbDocCount}` : kbDocCount}
            </span>
          )}
        </button>
      </div>

      <div style={{ flex: 1 }} />

      {activeChapterLabel && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className={`badge ${isFinal ? 'badge-ok' : 'badge-warn'}`}>
            {activeChapterLabel}
          </span>
          <span
            className={`badge ${isGolden ? 'badge-ok' : isOver ? 'badge-warn' : 'badge-muted'}`}
            title="4,000–5,000 字为黄金单块审稿体量"
          >
            {cjkChars.toLocaleString()} 字{isGolden ? ' · 黄金区' : isOver ? ' · 偏长' : ''}
          </span>
        </div>
      )}

      <div style={{ flex: 1 }} />

      <button className="btn btn-ghost" title="切换深浅色主题" onClick={onToggleTheme}>
        {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
      </button>
      <button className="btn btn-ghost" title="设置（左侧参考显示 / 反重力 / Gemini 通道）" onClick={onOpenSettings}>
        <Settings size={15} />
      </button>
      <button className="btn btn-ghost" title="显示/隐藏右侧 AI 对话栏" onClick={onToggleRight}>
        <PanelRight size={16} color={showRight ? 'var(--accent)' : 'var(--text-muted)'} />
      </button>
    </header>
  );
}
