/**
 * Chinese novel text normalization & chunking utilities (novel-editorial-base v1.2).
 */

const CJK_RE = /[\u4e00-\u9fff]/g;
const FENCE_OPEN_RE = /^```(?:text|txt|markdown|md)?\s*\n/i;
const FENCE_CLOSE_RE = /\n```\s*$/;
const LEADING_HEADING_RE = /^#{1,4}\s+.+$/;

export function countCjkChars(text) {
  const matches = String(text || '').match(CJK_RE);
  return matches ? matches.length : 0;
}

export function stripChatFence(text) {
  let out = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const trimmed = out.trim();
  if (FENCE_OPEN_RE.test(trimmed) && FENCE_CLOSE_RE.test(trimmed)) {
    out = trimmed.replace(FENCE_OPEN_RE, '').replace(FENCE_CLOSE_RE, '');
  }
  return out;
}

/**
 * Normalize Chinese novel prose:
 * - UTF-8 no BOM
 * - LF line endings
 * - Strip optional pasted markdown code fences
 * - Optionally strip leading markdown heading (# 第X章)
 * - Strictly single blank line (\n\n) between non-empty paragraphs
 * - By default no extra trailing newline (matches Desktop final archive convention)
 */
export function normalizeNovelText(text, options = {}) {
  const { stripLeadingTitle = false, trailingNewline = false } = options;
  let cleaned = stripChatFence(text);

  const rawLines = cleaned.split('\n');
  const paragraphs = [];
  for (const raw of rawLines) {
    const line = raw.replace(/\u3000/g, '').trim();
    if (!line) continue;
    paragraphs.push(line);
  }

  if (stripLeadingTitle && paragraphs.length > 0 && LEADING_HEADING_RE.test(paragraphs[0])) {
    paragraphs.shift();
  }

  const joined = paragraphs.join('\n\n');
  return trailingNewline && joined.length > 0 ? `${joined}\n` : joined;
}

export function wrapAsTextCodeblock(text) {
  const normalized = normalizeNovelText(text, { trailingNewline: false });
  return `\`\`\`text\n${normalized}\n\`\`\``;
}

/**
 * Split long chapters (>6,000 CJK chars) into balanced 4,000-5,000 char chunks
 * strictly on paragraph boundaries (SOP section 五).
 */
export function splitIntoChunks(text, targetChars = 4500) {
  const normalized = normalizeNovelText(text, { trailingNewline: false });
  if (!normalized) return [];

  const paragraphs = normalized.split('\n\n');
  const totalChars = countCjkChars(normalized);
  if (totalChars <= 5800) {
    return [
      {
        index: 1,
        total: 1,
        cjkChars: totalChars,
        paragraphCount: paragraphs.length,
        startParagraph: 1,
        endParagraph: paragraphs.length,
        text: normalized,
      },
    ];
  }

  const chunkCount = Math.max(2, Math.round(totalChars / targetChars));
  const idealSize = totalChars / chunkCount;

  const chunks = [];
  let buf = [];
  let bufChars = 0;
  let startP = 1;

  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    const pChars = countCjkChars(p);
    const remainingChunks = chunkCount - chunks.length;

    if (
      buf.length > 0 &&
      remainingChunks > 1 &&
      bufChars + pChars * 0.5 >= idealSize
    ) {
      chunks.push({
        index: chunks.length + 1,
        total: 0,
        cjkChars: bufChars,
        paragraphCount: buf.length,
        startParagraph: startP,
        endParagraph: i,
        text: buf.join('\n\n'),
      });
      buf = [];
      bufChars = 0;
      startP = i + 1;
    }

    buf.push(p);
    bufChars += pChars;
  }

  if (buf.length > 0) {
    chunks.push({
      index: chunks.length + 1,
      total: 0,
      cjkChars: bufChars,
      paragraphCount: buf.length,
      startParagraph: startP,
      endParagraph: paragraphs.length,
      text: buf.join('\n\n'),
    });
  }

  for (const ch of chunks) {
    ch.total = chunks.length;
  }
  return chunks;
}

/**
 * Extract the last N non-empty sentences for seamless continuation prompts (A / A2 / E2).
 */
export function extractTailSentences(text, count = 2) {
  const normalized = normalizeNovelText(text, { trailingNewline: false });
  if (!normalized) return '';
  const paragraphs = normalized.split('\n\n');
  const tailParas = paragraphs.slice(-3).join('\n');
  const parts = tailParas
    .split(/(?<=[。！？!?…”」』])\s*/)
    .map((s) => s.replace(/\n+/g, '').trim())
    .filter(Boolean);
  if (parts.length <= count) {
    return parts.join('');
  }
  return parts.slice(-count).join('');
}

function parseCnNumLite(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const units = { 十: 10, 百: 100, 千: 1000 };
  let total = 0;
  let cur = 0;
  let ok = false;
  for (const ch of s) {
    if (ch in digits) {
      cur = digits[ch];
      ok = true;
    } else if (ch in units) {
      const u = units[ch];
      if (cur === 0 && u === 10) cur = 1;
      total += cur * u;
      cur = 0;
      ok = true;
    } else {
      return null;
    }
  }
  const res = total + cur;
  return ok && res > 0 ? res : null;
}

/**
 * Derive a chapter group key for grouping drafts like ch01_raw.md / ch01_v1.md / ch01_v2.md.
 */
export function deriveChapterKey(filename) {
  const stem = String(filename || '').replace(/\.(md|txt)$/i, '').trim();
  const mCh = stem.match(/^(ch)(\d{1,4})(?:_([a-z]))?(?:_(?:r\d+_)?(?:raw|v\d+|finale|final))?$/i);
  if (mCh) {
    const num = String(Number(mCh[2])).padStart(2, '0');
    return mCh[3] ? `ch${num}_${mCh[3].toLowerCase()}` : `ch${num}`;
  }
  const mCn = stem.match(/^第\s*([0-9一二三四五六七八九十百千万两零〇]+)\s*章/);
  if (mCn) {
    const num = parseCnNumLite(mCn[1]);
    if (num) return `ch${String(num).padStart(2, '0')}`;
  }
  const mNum = stem.match(/^(\d{1,4})(?:\s*[-–—_\s]|$)/);
  if (mNum) {
    return `ch${String(Number(mNum[1])).padStart(2, '0')}`;
  }
  const mSpecial = stem.match(/^(special_\d+_[a-z0-9]+)(?:_v\d+)?$/i);
  if (mSpecial) return mSpecial[1].toLowerCase();
  return stem.replace(/_(?:raw|v\d+)$/i, '').toLowerCase();
}
