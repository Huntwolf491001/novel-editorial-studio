/**
 * Paragraph-aligned + inline character diff engine for Step 5 editorial learning.
 */

import { countCjkChars } from './format.mjs';

function splitParagraphs(text) {
  return String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Simple bigram Dice similarity to pair modified paragraphs cleanly.
 */
function similarity(a, b) {
  if (a === b) return 1;
  if (!a || !b) return 0;
  if (a.length < 2 || b.length < 2) {
    return a[0] === b[0] ? 0.5 : 0;
  }
  const map = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const c = map.get(bg) || 0;
    if (c > 0) {
      hits++;
      map.set(bg, c - 1);
    }
  }
  return (2 * hits) / (a.length - 1 + (b.length - 1));
}

/**
 * Character-level inline diff (LCS on short/medium paragraphs; prefix/suffix fallback for very long ones).
 */
export function computeInlineDiff(oldText, newText) {
  if (oldText === newText) {
    return [{ type: 'equal', text: oldText }];
  }
  const a = Array.from(oldText);
  const b = Array.from(newText);

  // Trim common prefix & suffix first for speed
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf] === b[b.length - 1 - suf]
  ) {
    suf++;
  }

  const midA = a.slice(pre, a.length - suf);
  const midB = b.slice(pre, b.length - suf);
  const prefixStr = a.slice(0, pre).join('');
  const suffixStr = suf > 0 ? a.slice(a.length - suf).join('') : '';

  const segments = [];
  if (prefixStr) segments.push({ type: 'equal', text: prefixStr });

  if (midA.length * midB.length > 250000) {
    if (midA.length) segments.push({ type: 'removed', text: midA.join('') });
    if (midB.length) segments.push({ type: 'added', text: midB.join('') });
  } else {
    const m = midA.length;
    const n = midB.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }
    let i = 0;
    let j = 0;
    const pushSeg = (type, ch) => {
      const last = segments[segments.length - 1];
      if (last && last.type === type) {
        last.text += ch;
      } else {
        segments.push({ type, text: ch });
      }
    };
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        pushSeg('equal', midA[i]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        pushSeg('removed', midA[i]);
        i++;
      } else {
        pushSeg('added', midB[j]);
        j++;
      }
    }
    while (i < m) pushSeg('removed', midA[i++]);
    while (j < n) pushSeg('added', midB[j++]);
  }

  if (suffixStr) segments.push({ type: 'equal', text: suffixStr });
  return segments;
}

/**
 * Paragraph-level diff aligning identical & similar paragraphs cleanly.
 */
export function diffParagraphs(beforeText, afterText) {
  const before = splitParagraphs(beforeText);
  const after = splitParagraphs(afterText);
  const m = before.length;
  const n = after.length;

  // LCS matrix on exact paragraph match
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (before[i] === after[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const hunks = [];
  let i = 0;
  let j = 0;
  let pendingOld = [];
  let pendingNew = [];

  const flushPending = () => {
    if (pendingOld.length === 0 && pendingNew.length === 0) return;
    let oi = 0;
    let ni = 0;
    while (oi < pendingOld.length && ni < pendingNew.length) {
      const oldItem = pendingOld[oi];
      const newItem = pendingNew[ni];
      const sim = similarity(oldItem.text, newItem.text);
      if (sim >= 0.22 || pendingOld.length === pendingNew.length) {
        hunks.push({
          type: 'modified',
          oldIndex: oldItem.index,
          newIndex: newItem.index,
          oldText: oldItem.text,
          newText: newItem.text,
          similarity: Number(sim.toFixed(2)),
          inline: computeInlineDiff(oldItem.text, newItem.text),
        });
        oi++;
        ni++;
      } else if (pendingOld.length - oi > pendingNew.length - ni) {
        hunks.push({
          type: 'removed',
          oldIndex: oldItem.index,
          newIndex: null,
          oldText: oldItem.text,
          newText: '',
          similarity: 0,
          inline: [{ type: 'removed', text: oldItem.text }],
        });
        oi++;
      } else {
        hunks.push({
          type: 'added',
          oldIndex: null,
          newIndex: newItem.index,
          oldText: '',
          newText: newItem.text,
          similarity: 0,
          inline: [{ type: 'added', text: newItem.text }],
        });
        ni++;
      }
    }
    while (oi < pendingOld.length) {
      const oldItem = pendingOld[oi++];
      hunks.push({
        type: 'removed',
        oldIndex: oldItem.index,
        newIndex: null,
        oldText: oldItem.text,
        newText: '',
        similarity: 0,
        inline: [{ type: 'removed', text: oldItem.text }],
      });
    }
    while (ni < pendingNew.length) {
      const newItem = pendingNew[ni++];
      hunks.push({
        type: 'added',
        oldIndex: null,
        newIndex: newItem.index,
        oldText: '',
        newText: newItem.text,
        similarity: 0,
        inline: [{ type: 'added', text: newItem.text }],
      });
    }
    pendingOld = [];
    pendingNew = [];
  };

  while (i < m && j < n) {
    if (before[i] === after[j]) {
      flushPending();
      hunks.push({
        type: 'equal',
        oldIndex: i + 1,
        newIndex: j + 1,
        oldText: before[i],
        newText: after[j],
        similarity: 1,
        inline: [{ type: 'equal', text: before[i] }],
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pendingOld.push({ index: i + 1, text: before[i] });
      i++;
    } else {
      pendingNew.push({ index: j + 1, text: after[j] });
      j++;
    }
  }
  while (i < m) pendingOld.push({ index: i + 1, text: before[i++] });
  while (j < n) pendingNew.push({ index: j + 1, text: after[j++] });
  flushPending();

  const summary = {
    beforeParagraphs: m,
    afterParagraphs: n,
    beforeChars: countCjkChars(beforeText),
    afterChars: countCjkChars(afterText),
    charDelta: countCjkChars(afterText) - countCjkChars(beforeText),
    equal: hunks.filter((h) => h.type === 'equal').length,
    modified: hunks.filter((h) => h.type === 'modified').length,
    added: hunks.filter((h) => h.type === 'added').length,
    removed: hunks.filter((h) => h.type === 'removed').length,
  };

  return { summary, hunks };
}

/**
 * Expand a selection [selectionStart, selectionEnd] to full paragraph boundaries
 * directly on the raw content string (preserving exact UTF-16 indices and CRLF).
 */
export function findParagraphSpan(content, selectionStart, selectionEnd) {
  const text = String(content ?? '');
  const len = text.length;
  let s = Math.max(0, Math.min(len, Number(selectionStart) || 0));
  let e = Math.max(s, Math.min(len, Number(selectionEnd ?? s) || s));

  const hasBlankSep = /\r?\n\s*\r?\n/.test(text);
  const sepRe = hasBlankSep ? /\r?\n[ \t]*\r?\n+/g : /\r?\n/g;

  const ranges = [];
  let cursor = 0;
  let m;
  while ((m = sepRe.exec(text)) !== null) {
    ranges.push({ start: cursor, end: m.index });
    cursor = m.index + m[0].length;
  }
  ranges.push({ start: cursor, end: len });

  const nonEmpty = ranges.filter((r) => text.slice(r.start, r.end).trim().length > 0);
  if (nonEmpty.length === 0) {
    return { start: s, end: e, text: text.slice(s, e), prevPara: '', nextPara: '', paraCount: 0 };
  }

  let firstIdx = nonEmpty.findIndex((r) => r.end >= s);
  if (firstIdx === -1) firstIdx = nonEmpty.length - 1;
  let lastIdx = firstIdx;
  for (let i = firstIdx; i < nonEmpty.length; i++) {
    if (nonEmpty[i].start <= e) lastIdx = i;
    else break;
  }

  // Trim internal leading/trailing whitespace within the span edges
  let spanStart = nonEmpty[firstIdx].start;
  let spanEnd = nonEmpty[lastIdx].end;
  while (spanStart < spanEnd && /[\r\n \t]/.test(text[spanStart])) spanStart++;
  while (spanEnd > spanStart && /[\r\n \t]/.test(text[spanEnd - 1])) spanEnd--;

  const prevPara = firstIdx > 0 ? text.slice(nonEmpty[firstIdx - 1].start, nonEmpty[firstIdx - 1].end).trim() : '';
  const nextPara = lastIdx + 1 < nonEmpty.length ? text.slice(nonEmpty[lastIdx + 1].start, nonEmpty[lastIdx + 1].end).trim() : '';

  return {
    start: spanStart,
    end: spanEnd,
    text: text.slice(spanStart, spanEnd),
    prevPara,
    nextPara,
    paraCount: lastIdx - firstIdx + 1,
  };
}

/**
 * Extract up to 1 sentence immediately before and after a selection (capped at maxChars).
 */
export function extractContextSentences(content, selectionStart, selectionEnd, maxChars = 150) {
  const text = String(content ?? '');
  const s = Math.max(0, Math.min(text.length, Number(selectionStart) || 0));
  const e = Math.max(s, Math.min(text.length, Number(selectionEnd ?? s) || s));

  const rawBefore = text.slice(Math.max(0, s - maxChars * 2), s).trimEnd();
  const rawAfter = text.slice(e, Math.min(text.length, e + maxChars * 2)).trimStart();

  let beforeContext = rawBefore;
  if (rawBefore) {
    const parts = rawBefore.split(/(?<=[。！？!?；;\n])/);
    beforeContext = (parts[parts.length - 1] || rawBefore).trim();
    if (beforeContext.length < 8 && parts.length > 1) {
      beforeContext = (parts[parts.length - 2] + parts[parts.length - 1]).trim();
    }
    if (beforeContext.length > maxChars) beforeContext = beforeContext.slice(-maxChars).trim();
  }

  let afterContext = rawAfter;
  if (rawAfter) {
    const parts = rawAfter.split(/(?<=[。！？!?；;\n])/);
    afterContext = (parts[0] || rawAfter).trim();
    if (afterContext.length < 8 && parts.length > 1) {
      afterContext = (parts[0] + parts[1]).trim();
    }
    if (afterContext.length > maxChars) afterContext = afterContext.slice(0, maxChars).trim();
  }

  return { beforeContext, afterContext };
}

/**
 * Find historical versions of the paragraph(s) covered by [selectionStart, selectionEnd]
 * across snapshots, baseline, and sibling version files using similarity + neighbor anchors.
 */
export function findSelectionHistory({ currentContent, selectionStart, selectionEnd, sources = [] }) {
  const span = findParagraphSpan(currentContent, selectionStart, selectionEnd);
  const currentBlock = span.text.trim();
  if (!currentBlock) {
    return { replaceStart: span.start, replaceEnd: span.end, currentText: '', candidates: [] };
  }

  const seenTexts = new Set([currentBlock]);
  const candidates = [];

  for (const src of Array.isArray(sources) ? sources : []) {
    const paras = splitParagraphs(src?.content || '');
    if (paras.length === 0) continue;

    const winSizes = span.paraCount <= 1 ? [1, 2] : [span.paraCount];
    let best = null;

    for (const winLen of winSizes) {
      if (winLen > paras.length) continue;
      for (let i = 0; i <= paras.length - winLen; i++) {
        const windowText = paras.slice(i, i + winLen).join('\n\n');
        const simSelf = similarity(currentBlock, windowText);
        const prevBonus = span.prevPara && i > 0 ? similarity(span.prevPara, paras[i - 1]) : 0;
        const nextBonus = span.nextPara && i + winLen < paras.length ? similarity(span.nextPara, paras[i + winLen]) : 0;
        const anchorBonus =
          span.prevPara && span.nextPara ? (prevBonus + nextBonus) / 2 : prevBonus || nextBonus;
        const score = simSelf * 0.72 + anchorBonus * 0.28;
        if (!best || score > best.score) {
          best = { windowText, simSelf, anchorBonus, score };
        }
      }
    }

    if (!best) continue;
    if (best.simSelf < 0.18 && best.anchorBonus < 0.35) continue;
    const trimmed = best.windowText.trim();
    if (!trimmed || seenTexts.has(trimmed)) continue;
    seenTexts.add(trimmed);

    candidates.push({
      id: String(src.id || `${src.source || 'hist'}_${candidates.length}`),
      label: String(src.label || '历史版本'),
      source: String(src.source || 'manual'),
      createdAt: String(src.createdAt || ''),
      text: trimmed,
      score: Number(best.score.toFixed(3)),
      inline: computeInlineDiff(currentBlock, trimmed),
    });
  }

  return {
    replaceStart: span.start,
    replaceEnd: span.end,
    currentText: span.text,
    candidates,
  };
}
