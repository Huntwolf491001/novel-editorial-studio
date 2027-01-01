import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ClipboardCopy, FileInput, GitCompare, Sparkles } from 'lucide-react';
import type { LearningSummary } from '../types/studio';

interface MarkdownMessageProps {
  text: string;
  role: 'user' | 'assistant';
  learningSummary?: LearningSummary;
  biblePatch?: { chapterKey: string; patch: string };
  onCopy: (content: string) => void;
  onLoadToEditor?: (content: string) => void;
  onDiffWithEditor?: (content: string) => void;
  onApplyBiblePatch?: (patch: { chapterKey: string; patch: string }) => void;
}

function renderInline(line: string, keyPrefix: string) {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={`${keyPrefix}_${i}`}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={`${keyPrefix}_${i}`} className="md-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${keyPrefix}_${i}`}>{part}</span>;
  });
}

function extractBestProse(raw: string): string {
  const matches = [...raw.matchAll(/```(?:text|txt|markdown|md)?\r?\n([\s\S]*?)```/gi)];
  if (matches.length > 0) {
    matches.sort((a, b) => b[1].length - a[1].length);
    return matches[0][1].trim();
  }
  const tagged = raw.match(/<REVISED_TEXT>([\s\S]*?)<\/REVISED_TEXT>/i);
  if (tagged) return tagged[1].trim();
  return raw.trim();
}

function stripAndExtractProtocol(raw: string): {
  cleanText: string;
  hasProtocol: boolean;
  badges: { label: string; tone: 'ok' | 'warn' | 'info' | 'muted' }[];
} {
  let out = String(raw || '');
  const badges: { label: string; tone: 'ok' | 'warn' | 'info' | 'muted' }[] = [];
  let hasProtocol = false;

  const verdictM = out.match(/<VERDICT>([\s\S]*?)<\/VERDICT>/i);
  if (verdictM) {
    hasProtocol = true;
    const v = verdictM[1].trim().toUpperCase();
    badges.push(v === 'PASS' ? { label: '终审：通过', tone: 'ok' } : { label: '终审：需修正', tone: 'warn' });
    out = out.replace(/<VERDICT>[\s\S]*?<\/VERDICT>/gi, '');
  }

  const gradeM = out.match(/<GRADE>([\s\S]*?)<\/GRADE>/i);
  if (gradeM) {
    hasProtocol = true;
    badges.push({ label: `分级 ${gradeM[1].trim()}`, tone: 'info' });
    out = out.replace(/<GRADE>[\s\S]*?<\/GRADE>/gi, '');
  }

  const patchMatches = [...out.matchAll(/<PATCH\b[^>]*>[\s\S]*?<\/PATCH>/gi)];
  if (patchMatches.length > 0) {
    hasProtocol = true;
    badges.push({ label: `修改补丁 ${patchMatches.length} 处`, tone: 'warn' });
    out = out.replace(/<PATCH\b[^>]*>[\s\S]*?<\/PATCH>/gi, '');
  }

  if (/<PATCHES>[\s\S]*?<\/PATCHES>/i.test(out)) {
    hasProtocol = true;
    badges.push({ label: '已生成修改补丁', tone: 'warn' });
    out = out.replace(/<PATCHES>[\s\S]*?<\/PATCHES>/gi, '');
  }

  if (/<EDIT_NOTES>[\s\S]*?<\/EDIT_NOTES>/i.test(out)) {
    hasProtocol = true;
    out = out.replace(/<EDIT_NOTES>[\s\S]*?<\/EDIT_NOTES>/gi, '');
  }
  if (/<LEARNED_FIXES>[\s\S]*?<\/LEARNED_FIXES>/i.test(out)) {
    hasProtocol = true;
    out = out.replace(/<LEARNED_FIXES>[\s\S]*?<\/LEARNED_FIXES>/gi, '');
  }
  if (/<STYLE_INSIGHTS>[\s\S]*?<\/STYLE_INSIGHTS>/i.test(out)) {
    hasProtocol = true;
    out = out.replace(/<STYLE_INSIGHTS>[\s\S]*?<\/STYLE_INSIGHTS>/gi, '');
  }
  if (/<STYLE_SAMPLE>[\s\S]*?<\/STYLE_SAMPLE>/i.test(out)) {
    hasProtocol = true;
    out = out.replace(/<STYLE_SAMPLE>[\s\S]*?<\/STYLE_SAMPLE>/gi, '');
  }
  if (/<MEMORY_UPDATE>[\s\S]*?<\/MEMORY_UPDATE>/i.test(out)) {
    hasProtocol = true;
    badges.push({ label: '已归档记忆增量', tone: 'info' });
    out = out.replace(/<MEMORY_UPDATE>[\s\S]*?<\/MEMORY_UPDATE>/gi, '');
  }
  if (/<TITLE_SUGGESTIONS>[\s\S]*?<\/TITLE_SUGGESTIONS>/i.test(out)) {
    hasProtocol = true;
    out = out.replace(/<TITLE_SUGGESTIONS>[\s\S]*?<\/TITLE_SUGGESTIONS>/gi, '');
  }
  if (/<CLEAN_CHAT>[\s\S]*?<\/CLEAN_CHAT>/i.test(out)) {
    hasProtocol = true;
    out = out.replace(/<CLEAN_CHAT>[\s\S]*?<\/CLEAN_CHAT>/gi, '');
  }
  if (/<BIBLE_PATCH>[\s\S]*?<\/BIBLE_PATCH>/i.test(out)) {
    hasProtocol = true;
    badges.push({ label: '含大纲更新建议', tone: 'info' });
    out = out.replace(/<BIBLE_PATCH>[\s\S]*?<\/BIBLE_PATCH>/gi, '');
  }
  if (/<WRITER_PROMPT>([\s\S]*?)<\/WRITER_PROMPT>/i.test(out)) {
    hasProtocol = true;
    out = out.replace(/<WRITER_PROMPT>([\s\S]*?)<\/WRITER_PROMPT>/gi, (_m, inner) => `\n${String(inner).trim()}\n`);
  }
  if (/<REVISED_TEXT>([\s\S]*?)<\/REVISED_TEXT>/i.test(out)) {
    hasProtocol = true;
    badges.push({ label: '含修订全文（请在编辑区确认）', tone: 'warn' });
    out = out.replace(/<REVISED_TEXT>[\s\S]*?<\/REVISED_TEXT>/gi, '');
  }

  return {
    cleanText: out.replace(/\n{3,}/g, '\n\n').trim(),
    hasProtocol,
    badges,
  };
}

export function MarkdownMessage({
  text,
  role,
  learningSummary,
  biblePatch,
  onCopy,
  onLoadToEditor,
  onDiffWithEditor,
  onApplyBiblePatch,
}: MarkdownMessageProps) {
  const [showRawProtocol, setShowRawProtocol] = useState(false);
  const parsedProto = useMemo(
    () => (role === 'assistant' ? stripAndExtractProtocol(text) : { cleanText: text, hasProtocol: false, badges: [] }),
    [text, role]
  );
  const displaySource = showRawProtocol ? text : parsedProto.cleanText || (parsedProto.hasProtocol ? '（本次回复为结构化审校协议，改动已同步到编辑区）' : text);
  const isLong = displaySource.length > 1800;
  const [expanded, setExpanded] = useState(!isLong);

  const visibleText = expanded ? displaySource : displaySource.slice(0, 1400) + '\n…';

  const blocks = useMemo(() => {
    const out: ({ kind: 'code'; lang: string; body: string } | { kind: 'text'; lines: string[] })[] = [];
    const fenceRe = /```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let m: RegExpExecArray | null;
    while ((m = fenceRe.exec(visibleText)) !== null) {
      if (m.index > lastIdx) {
        const before = visibleText.slice(lastIdx, m.index).trim();
        if (before) out.push({ kind: 'text', lines: before.split(/\r?\n/) });
      }
      out.push({ kind: 'code', lang: m[1] || 'text', body: m[2].replace(/\n$/, '') });
      lastIdx = m.index + m[0].length;
    }
    if (lastIdx < visibleText.length) {
      const rest = visibleText.slice(lastIdx).trim();
      if (rest) out.push({ kind: 'text', lines: rest.split(/\r?\n/) });
    }
    return out;
  }, [visibleText]);

  const bestProse = useMemo(() => extractBestProse(text), [text]);
  const showProseActions = role === 'assistant' && bestProse.length >= 60;

  return (
    <div className="md-msg">
      {parsedProto.badges.length > 0 && !showRawProtocol && (
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 6 }}>
          {parsedProto.badges.map((b, bi) => (
            <span key={bi} className={`badge badge-${b.tone}`}>
              {b.label}
            </span>
          ))}
        </div>
      )}
      {blocks.map((blk, bi) => {
        if (blk.kind === 'code') {
          return (
            <div key={bi} className="md-code-block">
              <div className="md-code-head">
                <span>{blk.lang}</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button className="md-mini-btn" onClick={() => onCopy(blk.body)} title="复制代码块">
                    <ClipboardCopy size={11} /> 复制
                  </button>
                  {onLoadToEditor && blk.body.length > 40 && (
                    <button className="md-mini-btn" onClick={() => onLoadToEditor(blk.body)} title="载入中间编辑区">
                      <FileInput size={11} /> 载入
                    </button>
                  )}
                  {onDiffWithEditor && blk.body.length > 40 && (
                    <button className="md-mini-btn" onClick={() => onDiffWithEditor(blk.body)} title="与当前稿对比">
                      <GitCompare size={11} /> 对比
                    </button>
                  )}
                </div>
              </div>
              <pre className="md-code-pre">{blk.body}</pre>
            </div>
          );
        }

        return (
          <div key={bi} className="md-text-block">
            {blk.lines.map((line, li) => {
              const trimmed = line.trim();
              if (!trimmed) return <div key={li} style={{ height: 5 }} />;
              const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
              if (hMatch) {
                return (
                  <div key={li} className="md-heading">
                    {renderInline(hMatch[2], `${bi}_${li}`)}
                  </div>
                );
              }
              if (/^[-*]\s+/.test(trimmed)) {
                return (
                  <div key={li} className="md-li">
                    <span className="md-bullet">•</span>
                    <span>{renderInline(trimmed.replace(/^[-*]\s+/, ''), `${bi}_${li}`)}</span>
                  </div>
                );
              }
              return (
                <div key={li} className="md-p">
                  {renderInline(line, `${bi}_${li}`)}
                </div>
              );
            })}
          </div>
        );
      })}

      {learningSummary && (learningSummary.fixesLogged > 0 || learningSummary.insightsAdded?.length > 0 || learningSummary.sampleAdded) && (
        <div
          style={{
            marginTop: 6,
            padding: '5px 8px',
            borderRadius: 6,
            background: 'var(--ok-soft)',
            color: 'var(--ok)',
            fontSize: 11,
            lineHeight: 1.5,
          }}
        >
          <strong>本次已自动学习：</strong>
          {learningSummary.fixesLogged > 0 && `错题 +${learningSummary.fixesLogged} 条 `}
          {learningSummary.insightsAdded?.length > 0 && `· 文风规则 +${learningSummary.insightsAdded.length} 条 `}
          {learningSummary.sampleAdded && `· 新标杆样段「${learningSummary.sampleAdded}」`}
        </div>
      )}

      <div className="md-footer-actions">
        {isLong && (
          <button className="md-mini-btn" onClick={() => setExpanded((v) => !v)}>
            {expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            <span>{expanded ? '收起' : `展开全文（共 ${displaySource.length} 字）`}</span>
          </button>
        )}
        {parsedProto.hasProtocol && (
          <button className="md-mini-btn" onClick={() => setShowRawProtocol((v) => !v)}>
            <span>{showRawProtocol ? '隐藏协议' : '原始协议'}</span>
          </button>
        )}
        <div style={{ flex: 1 }} />
        {biblePatch?.patch && onApplyBiblePatch && (
          <button className="md-mini-btn" style={{ color: 'var(--accent)', fontWeight: 600 }} onClick={() => onApplyBiblePatch(biblePatch)}>
            <Sparkles size={11} /> 应用大纲记忆更新
          </button>
        )}
        <button className="md-mini-btn" onClick={() => onCopy(showProseActions ? bestProse : text)}>
          <ClipboardCopy size={11} /> {showProseActions ? '复制正文' : '复制'}
        </button>
        {showProseActions && onLoadToEditor && (
          <button className="md-mini-btn" onClick={() => onLoadToEditor(bestProse)}>
            <FileInput size={11} /> 载入编辑区
          </button>
        )}
        {showProseActions && onDiffWithEditor && (
          <button className="md-mini-btn" onClick={() => onDiffWithEditor(bestProse)}>
            <GitCompare size={11} /> 对比
          </button>
        )}
      </div>
    </div>
  );
}
