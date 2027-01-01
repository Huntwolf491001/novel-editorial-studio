import { useMemo, type ReactNode } from 'react';

interface MarkdownViewerProps {
  content: string;
  className?: string;
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const re = /(\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*\n]+\*)/g;
  const parts = text.split(re);
  return parts.map((part, i) => {
    const key = `${keyPrefix}_${i}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      return <del key={key}>{part.slice(2, -2)}</del>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={key} className="md-doc-inline-code">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    return <span key={key}>{part}</span>;
  });
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const t = line.trim();
  if (!t.includes('|') || !t.includes('-')) return false;
  return /^\|?[\s:|\-]+\|?$/.test(t);
}

type Block =
  | { kind: 'h'; level: number; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'hr' }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'code'; lang: string; body: string }
  | { kind: 'table'; headers: string[]; rows: string[][] };

function parseMarkdownBlocks(raw: string): Block[] {
  const lines = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_-]*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const bodyLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        bodyLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: 'code', lang, body: bodyLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: 'hr' });
      i++;
      continue;
    }

    // Heading
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      blocks.push({ kind: 'h', level: hMatch[1].length, text: hMatch[2].trim() });
      i++;
      continue;
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ kind: 'quote', lines: qLines });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i++;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const pLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const nextTrim = lines[i].trim();
      if (
        !nextTrim ||
        nextTrim.startsWith('```') ||
        nextTrim.startsWith('#') ||
        nextTrim.startsWith('>') ||
        /^[-*+]\s+/.test(nextTrim) ||
        /^\d+\.\s+/.test(nextTrim) ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(nextTrim) ||
        (nextTrim.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      pLines.push(nextTrim);
      i++;
    }
    blocks.push({ kind: 'p', text: pLines.join('\n') });
  }

  return blocks;
}

export function MarkdownViewer({ content, className = '' }: MarkdownViewerProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);

  if (!content.trim()) {
    return (
      <div className={`md-doc-viewer ${className}`.trim()}>
        <p className="md-doc-empty">（文档内容为空，点击右上角「编辑」开始编写）</p>
      </div>
    );
  }

  return (
    <div className={`md-doc-viewer ${className}`.trim()}>
      {blocks.map((blk, idx) => {
        if (blk.kind === 'hr') return <hr key={idx} className="md-doc-hr" />;
        if (blk.kind === 'h') {
          if (blk.level === 1) return <h1 key={idx}>{renderInline(blk.text, `h_${idx}`)}</h1>;
          if (blk.level === 2) return <h2 key={idx}>{renderInline(blk.text, `h_${idx}`)}</h2>;
          if (blk.level === 3) return <h3 key={idx}>{renderInline(blk.text, `h_${idx}`)}</h3>;
          return <h4 key={idx}>{renderInline(blk.text, `h_${idx}`)}</h4>;
        }
        if (blk.kind === 'code') {
          return (
            <pre key={idx} className="md-doc-pre">
              {blk.lang && <div className="md-doc-code-lang">{blk.lang}</div>}
              <code>{blk.body}</code>
            </pre>
          );
        }
        if (blk.kind === 'quote') {
          return (
            <blockquote key={idx} className="md-doc-quote">
              {blk.lines.map((l, li) => (
                <div key={li}>{renderInline(l, `q_${idx}_${li}`)}</div>
              ))}
            </blockquote>
          );
        }
        if (blk.kind === 'ul') {
          return (
            <ul key={idx} className="md-doc-list">
              {blk.items.map((item, li) => (
                <li key={li}>{renderInline(item, `ul_${idx}_${li}`)}</li>
              ))}
            </ul>
          );
        }
        if (blk.kind === 'ol') {
          return (
            <ol key={idx} className="md-doc-list">
              {blk.items.map((item, li) => (
                <li key={li}>{renderInline(item, `ol_${idx}_${li}`)}</li>
              ))}
            </ol>
          );
        }
        if (blk.kind === 'table') {
          return (
            <div key={idx} className="md-doc-table-wrap">
              <table className="md-doc-table">
                <thead>
                  <tr>
                    {blk.headers.map((h, hi) => (
                      <th key={hi}>{renderInline(h, `th_${idx}_${hi}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {blk.rows.map((row, ri) => (
                    <tr key={ri}>
                      {blk.headers.map((_, ci) => (
                        <td key={ci}>{renderInline(row[ci] || '', `td_${idx}_${ri}_${ci}`)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return (
          <p key={idx} className="md-doc-p">
            {renderInline(blk.text, `p_${idx}`)}
          </p>
        );
      })}
    </div>
  );
}
