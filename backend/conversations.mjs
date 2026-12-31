/**
 * Read-only scanner and parser for existing Antigravity Desktop & CLI transcripts.
 * Never modifies or deletes any files under ~/.gemini/antigravity/.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DESKTOP_ROOT = path.join(os.homedir(), '.gemini', 'antigravity');
const CLI_ROOT = path.join(os.homedir(), '.gemini', 'antigravity-cli');

function cleanUserText(raw) {
  const s = String(raw || '');
  const reqMatches = [...s.matchAll(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/gi)];
  if (reqMatches.length > 0) {
    return reqMatches.map((m) => m[1].trim()).filter(Boolean).join('\n\n');
  }
  return s
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .trim();
}

function makeTitleFromText(text, fallback = '未命名对话') {
  const oneLine = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^["'“”「」]+/, '')
    .trim();
  if (!oneLine) return fallback;
  return oneLine.length > 36 ? oneLine.slice(0, 36) + '…' : oneLine;
}

/**
 * Parse a transcript.jsonl file read-only into normalized user/assistant turns.
 */
export function parseTranscriptFile(filePath, { maxMessages = 80 } = {}) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error(`找不到对话记录文件：${filePath}`);
  }
  const raw = fs.readFileSync(filePath, 'utf-8');
  const lines = raw.split(/\r?\n/);
  const messages = [];
  let title = '';
  let userTurns = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }

    if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT' && typeof obj.content === 'string') {
      const text = cleanUserText(obj.content);
      if (!text) continue;
      if (!title) title = makeTitleFromText(text);
      userTurns++;
      messages.push({
        id: `imp_u_${obj.step_index ?? messages.length}`,
        role: 'user',
        text,
        at: obj.created_at || new Date().toISOString(),
        meta: { imported: true },
      });
    } else if (obj.type === 'PLANNER_RESPONSE' && typeof obj.content === 'string' && obj.content.trim().length > 0) {
      messages.push({
        id: `imp_a_${obj.step_index ?? messages.length}`,
        role: 'assistant',
        text: obj.content.trim(),
        at: obj.created_at || new Date().toISOString(),
        meta: { imported: true },
      });
    }
  }

  const totalMessages = messages.length;
  const trimmed = totalMessages > maxMessages ? messages.slice(-maxMessages) : messages;

  return {
    title: title || '历史对话',
    totalMessages,
    userTurns,
    messages: trimmed,
  };
}

/**
 * Fast first-turn title peek without parsing multi-MB transcripts completely.
 */
function peekFirstUserTitle(filePath, fallback) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16384);
    const read = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const chunk = buf.subarray(0, read).toString('utf-8');
    for (const line of chunk.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (obj.type === 'USER_INPUT' && obj.source === 'USER_EXPLICIT' && typeof obj.content === 'string') {
          const text = cleanUserText(obj.content);
          if (text) return makeTitleFromText(text, fallback);
        }
      } catch {
        // likely truncated last line in peek buffer
      }
    }
  } catch {
    // ignore
  }
  return fallback;
}

function fileStartsWithQuery(filePath, lowerQuery) {
  if (!lowerQuery) return true;
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(32768);
    const read = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    return buf.subarray(0, read).toString('utf-8').toLowerCase().includes(lowerQuery);
  } catch {
    return false;
  }
}

export function scanBrainDir(rootDir, sourceKind, limit = 200, query = '') {
  const brainDir = path.join(rootDir, 'brain');
  if (!fs.existsSync(brainDir)) return [];
  const lowerQ = String(query || '').trim().toLowerCase();
  const items = [];
  for (const ent of fs.readdirSync(brainDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const tp = path.join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(tp)) continue;
    try {
      const stat = fs.statSync(tp);
      const title = peekFirstUserTitle(tp, ent.name.slice(0, 8));
      if (lowerQ) {
        const matched =
          title.toLowerCase().includes(lowerQ) ||
          ent.name.toLowerCase().includes(lowerQ) ||
          fileStartsWithQuery(tp, lowerQ);
        if (!matched) continue;
      }
      items.push({
        conversationId: ent.name,
        source: sourceKind,
        title,
        sizeBytes: stat.size,
        updatedAt: new Date(stat.mtimeMs).toISOString(),
        mtimeMs: stat.mtimeMs,
        transcriptPath: tp,
      });
    } catch {
      // skip unreadable
    }
  }
  items.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return items.slice(0, limit).map(({ mtimeMs: _m, ...rest }) => rest);
}

export function listDesktopAntigravityDialogs(limit = 200, query = '') {
  return scanBrainDir(DESKTOP_ROOT, 'desktop_import', limit, query);
}

export function listCliAntigravityDialogs(limit = 200, query = '') {
  return scanBrainDir(CLI_ROOT, 'agy_cli', limit, query);
}

export function previewExternalDialog(source, conversationId, limit = 6) {
  const tp = findTranscriptPath(source, conversationId);
  const parsed = parseTranscriptFile(tp, { maxMessages: Math.max(20, limit * 2) });
  const tail = parsed.messages.slice(-limit).map((m) => ({
    role: m.role,
    at: m.at,
    text: m.text.length > 320 ? m.text.slice(0, 320) + '…' : m.text,
  }));
  return {
    title: parsed.title,
    totalMessages: parsed.totalMessages,
    userTurns: parsed.userTurns,
    preview: tail,
  };
}

export function findTranscriptPath(source, conversationId) {
  if (!conversationId || !/^[a-zA-Z0-9_-]+$/.test(conversationId)) {
    throw new Error(`非法的对话 ID：${conversationId}`);
  }
  const root = source === 'agy_cli' ? CLI_ROOT : DESKTOP_ROOT;
  const tp = path.join(root, 'brain', conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(tp)) {
    throw new Error(`未找到该对话的记录文件：${conversationId}`);
  }
  return tp;
}

/**
 * Compact tail exchanges into a clean carryover memory header injected once on next turn.
 */
export function buildCarryoverContext(messages, { title = '历史对话', maxChars = 6000 } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  if (list.length === 0) return '';

  const lines = [];
  let used = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    const roleLabel = m.role === 'user' ? '监制' : '助手';
    const rawText = String(m.text || '').trim();
    if (!rawText) continue;
    const clipped = rawText.length > 1000 ? rawText.slice(0, 1000) + '…' : rawText;
    const entry = `[${roleLabel}] ${clipped}`;
    if (used + entry.length > maxChars && lines.length > 0) break;
    lines.unshift(entry);
    used += entry.length + 2;
  }

  return [
    `【历史对话接续记忆｜来源：${title}】`,
    '以下是之前对话的近期关键内容，请在保持既有设定、口径与文风的前提下无缝继续：',
    '',
    lines.join('\n\n'),
    '',
    '【以上为历史接续记忆，以下是本次新消息】',
  ].join('\n');
}
