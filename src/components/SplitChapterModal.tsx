import { useMemo, useState } from 'react';
import { ClipboardCopy, Scissors, X } from 'lucide-react';
import type { BookFiles, ChapterBanner, VolumeConfig } from '../types/studio';
import { studio } from '../lib/transport';

interface SplitChapterModalProps {
  book: string;
  sourceRelPath: string;
  content: string;
  cursorOffset?: number;
  onSplitDone: (res: {
    created: { relPath: string; filename: string; chapterKey: string; cjkChars: number }[];
    chapters: ChapterBanner[];
    files: BookFiles;
    volumeConfig: VolumeConfig;
    deletedSource: boolean;
  }) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const CJK_RE = /[\u4e00-\u9fff]/g;
function countCjk(s: string) {
  return (s.match(CJK_RE) || []).length;
}

function splitParagraphs(text: string): string[] {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function splitByCount(text: string, n: number): string[] {
  const paras = splitParagraphs(text);
  if (paras.length < 2) return [text.trim()];
  const count = Math.min(Math.max(2, n), paras.length);
  const total = paras.reduce((s, p) => s + countCjk(p), 0);
  const target = total / count;
  const parts: string[] = [];
  let acc: string[] = [];
  let accChars = 0;

  for (let i = 0; i < paras.length; i++) {
    acc.push(paras[i]);
    accChars += countCjk(paras[i]);
    const remainingParas = paras.length - (i + 1);
    const remainingParts = count - (parts.length + 1);
    if (remainingParts > 0 && (accChars >= target || remainingParas === remainingParts)) {
      parts.push(acc.join('\n\n'));
      acc = [];
      accChars = 0;
    }
  }
  if (acc.length > 0) parts.push(acc.join('\n\n'));
  return parts;
}

function splitByTargetChars(text: string, target: number): string[] {
  const paras = splitParagraphs(text);
  if (paras.length < 2) return [text.trim()];
  const parts: string[] = [];
  let acc: string[] = [];
  let accChars = 0;
  for (const p of paras) {
    const pc = countCjk(p);
    if (acc.length > 0 && accChars + pc > target) {
      parts.push(acc.join('\n\n'));
      acc = [p];
      accChars = pc;
    } else {
      acc.push(p);
      accChars += pc;
    }
  }
  if (acc.length > 0) parts.push(acc.join('\n\n'));
  return parts;
}

function splitAtCursor(text: string, cursorOffset: number): string[] {
  const normalized = String(text || '').replace(/\r\n/g, '\n');
  const pos = Math.min(Math.max(0, cursorOffset), normalized.length);
  if (pos <= 0 || pos >= normalized.length) {
    return splitByCount(normalized, 2);
  }
  // Snap to nearest blank-line boundary
  const before = normalized.slice(0, pos);
  const after = normalized.slice(pos);
  const prevBreak = before.lastIndexOf('\n\n');
  const nextBreak = after.indexOf('\n\n');
  let splitPos = pos;
  if (prevBreak !== -1 && (nextBreak === -1 || pos - prevBreak <= nextBreak)) {
    splitPos = prevBreak;
  } else if (nextBreak !== -1) {
    splitPos = pos + nextBreak;
  }
  const p1 = normalized.slice(0, splitPos).trim();
  const p2 = normalized.slice(splitPos).trim();
  if (!p1 || !p2) return splitByCount(normalized, 2);
  return [p1, p2];
}

function defaultPartNames(sourceRelPath: string, count: number): string[] {
  const base = (sourceRelPath.split('/').pop() || 'chapter.md').replace(/\.(md|txt)$/i, '');
  if (count === 2) {
    return [`${base}_part1.md`, `${base}_part2.md`];
  }
  return Array.from({ length: count }, (_, i) => `${base}_part${i + 1}.md`);
}

export function SplitChapterModal({
  book,
  sourceRelPath,
  content,
  cursorOffset = 0,
  onSplitDone,
  onClose,
  onToast,
}: SplitChapterModalProps) {
  const [strategy, setStrategy] = useState<'count2' | 'count3' | 'chars4500' | 'cursor'>('count2');
  const [deleteSource, setDeleteSource] = useState(false);
  const [customNames, setCustomNames] = useState<string[]>(() => defaultPartNames(sourceRelPath, 2));
  const [saving, setSaving] = useState(false);

  const parts = useMemo(() => {
    if (strategy === 'count2') return splitByCount(content, 2);
    if (strategy === 'count3') return splitByCount(content, 3);
    if (strategy === 'chars4500') return splitByTargetChars(content, 4500);
    return splitAtCursor(content, cursorOffset);
  }, [content, strategy, cursorOffset]);

  const partFilenames = useMemo(() => {
    const defaults = defaultPartNames(sourceRelPath, parts.length);
    return parts.map((_, idx) => customNames[idx] || defaults[idx]);
  }, [parts, customNames, sourceRelPath]);

  const switchStrategy = (next: 'count2' | 'count3' | 'chars4500' | 'cursor') => {
    setStrategy(next);
    const nextParts =
      next === 'count2'
        ? splitByCount(content, 2)
        : next === 'count3'
        ? splitByCount(content, 3)
        : next === 'chars4500'
        ? splitByTargetChars(content, 4500)
        : splitAtCursor(content, cursorOffset);
    setCustomNames(defaultPartNames(sourceRelPath, nextParts.length));
  };

  const handleSaveSplit = async () => {
    if (parts.length < 2) {
      onToast('当前内容段落过少，无法拆分为 2 块以上');
      return;
    }
    setSaving(true);
    try {
      const res = await studio.splitSaveFile({
        book,
        sourceRelPath,
        parts: parts.map((text, idx) => ({ filename: partFilenames[idx], content: text })),
        deleteSource,
      });
      onSplitDone(res);
      onClose();
    } catch (err) {
      onToast(`拆分失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const canSplit = parts.length >= 2;
  const isFinalSource = sourceRelPath.startsWith('finals/');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(680px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Scissors size={15} color="var(--accent)" />
            <span>一键分块 · 拆分为独立文件</span>
          </div>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className={`filter-pill ${strategy === 'count2' ? 'active' : ''}`} style={{ flex: 'none', padding: '4px 12px' }} onClick={() => switchStrategy('count2')}>
              均分 2 块
            </button>
            <button className={`filter-pill ${strategy === 'count3' ? 'active' : ''}`} style={{ flex: 'none', padding: '4px 12px' }} onClick={() => switchStrategy('count3')}>
              均分 3 块
            </button>
            <button className={`filter-pill ${strategy === 'chars4500' ? 'active' : ''}`} style={{ flex: 'none', padding: '4px 12px' }} onClick={() => switchStrategy('chars4500')}>
              按 4,500 字切分
            </button>
            <button
              className={`filter-pill ${strategy === 'cursor' ? 'active' : ''}`}
              style={{ flex: 'none', padding: '4px 12px' }}
              onClick={() => switchStrategy('cursor')}
              title="按编辑区当前光标所在段落边界一分为二"
            >
              按光标位置一分为二
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {parts.map((text, idx) => {
              const chars = countCjk(text);
              const firstLine = text.split('\n').find((l) => l.trim())?.slice(0, 48) || '';
              return (
                <div key={idx} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '8px 10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="badge badge-info">第 {idx + 1} 块</span>
                    <input
                      className="input"
                      style={{ flex: 1, padding: '3px 7px', fontSize: 12 }}
                      value={partFilenames[idx]}
                      onChange={(e) =>
                        setCustomNames((prev) => {
                          const next = partFilenames.slice();
                          next[idx] = e.target.value;
                          return next;
                        })
                      }
                    />
                    <span className="badge badge-muted">{chars.toLocaleString()} 字</span>
                    <button
                      className="btn btn-ghost btn-sm"
                      title="仅复制此块到剪贴板"
                      onClick={async () => {
                        await studio.copyText(`\`\`\`text\n${text}\n\`\`\``);
                        onToast(`已复制第 ${idx + 1} 块`);
                      }}
                    >
                      <ClipboardCopy size={12} />
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    开头：{firstLine}…
                  </div>
                </div>
              );
            })}
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={deleteSource} onChange={(e) => setDeleteSource(e.target.checked)} />
            <span>
              拆分成功后删除原文件（<code>{sourceRelPath}</code>）
              {isFinalSource ? '（删除前自动备份到本地快照）' : ''}
            </span>
          </label>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={saving || !canSplit} onClick={handleSaveSplit}>
            {saving ? '拆分中…' : `一键拆分为 ${parts.length} 个独立文件`}
          </button>
        </div>
      </div>
    </div>
  );
}
