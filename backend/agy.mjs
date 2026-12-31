/**
 * Official Antigravity CLI (`agy` 1.6.6+) driver with verified NDJSON stream-json I/O.
 * Passes prompts via `--input-format stream-json` over stdin so long Chinese chapters
 * never hit Windows command-line length limits.
 */

import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { DATA_DIR } from './paths.mjs';

export function isQuotaExhaustedError(errOrMsg) {
  const s = typeof errOrMsg === 'string' ? errOrMsg : `${errOrMsg?.code || ''} ${errOrMsg?.message || ''}`;
  return /quota|rate.?limit|429|resource.?exhausted|limit.?reached|exceeded|insufficient|out of credits|no.?remaining|exhausted|capacity|usage limit/i.test(s);
}

const execFileAsync = promisify(execFile);

export function formatAgyModelLabel(id, rawLabel) {
  const cleanId = String(id || '').trim().toLowerCase();
  const label = String(rawLabel || id || '').trim();
  if (cleanId === 'gemini-pro-orchestrator-neon') return 'Orchestrator (Neon) · 交响乐团';
  if (cleanId === 'gemini-pro-orchestrator') return 'Orchestrator (Carbon) · 交响乐团';
  if (/orchestrator/i.test(cleanId) || /orchestrator/i.test(label)) {
    return label.includes('交响乐团') ? label : `${label} · 交响乐团`;
  }
  return label;
}

function getAgyModelRank(id) {
  const cleanId = String(id || '').trim().toLowerCase();
  const fixed = {
    'gemini-pro-orchestrator-neon': 0,
    'gemini-pro-orchestrator': 1,
    'gemini-4-neon-xhigh': 10,
    'gemini-4-neon-high': 11,
    'gemini-4-neon-medium': 12,
    'gemini-4-neon-low': 13,
    'gemini-4-carbon-high': 20,
    'gemini-4-carbon-medium': 21,
    'gemini-4-carbon-low': 22,
    'gemini-helium-xhigh': 30,
    'gemini-helium-high': 31,
    'gemini-helium-medium': 32,
    'gemini-helium-low': 33,
    'gemini-4-hydrogen-xhigh': 40,
    'gemini-4-hydrogen-high': 41,
    'gemini-4-hydrogen-medium': 42,
    'gemini-4-hydrogen-low': 43,
    'claude-opus-5-5-high': 50,
    'claude-opus-5-5-medium': 51,
    'claude-opus-5-5-low': 52,
    'claude-sonnet-5-5-high': 60,
    'claude-sonnet-5-5-medium': 61,
    'claude-sonnet-5-5-low': 62,
  };
  if (Object.prototype.hasOwnProperty.call(fixed, cleanId)) return fixed[cleanId];
  if (cleanId.includes('orchestrator')) return 2;
  if (cleanId.startsWith('gemini-helium-')) return 34;
  if (cleanId.startsWith('claude-opus-')) return 53;
  if (cleanId.startsWith('claude-sonnet-')) return 63;
  return 100;
}

export function sortAgyModels(models) {
  const seen = new Set();
  const deduped = [];
  for (let i = 0; i < (models || []).length; i++) {
    const item = models[i];
    if (!item?.id) continue;
    const id = String(item.id).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    deduped.push({
      id,
      label: formatAgyModelLabel(id, item.label || id),
      _order: i,
    });
  }
  deduped.sort((a, b) => {
    const ra = getAgyModelRank(a.id);
    const rb = getAgyModelRank(b.id);
    if (ra !== rb) return ra - rb;
    return a._order - b._order;
  });
  return deduped.map(({ id, label }) => ({ id, label }));
}

export const FALLBACK_AGY_MODELS = sortAgyModels([
  { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
  { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
  { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)' },
  { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
  { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
  { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
  { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
  { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
  { id: 'gemini-4-carbon-low', label: 'Gemini Carbon (Low)' },
  { id: 'gemini-helium-xhigh', label: 'Gemini Helium (XHigh)' },
  { id: 'gemini-helium-high', label: 'Gemini Helium (High)' },
  { id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)' },
  { id: 'gemini-helium-low', label: 'Gemini Helium (Low)' },
  { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini Hydrogen (XHigh)' },
  { id: 'gemini-4-hydrogen-high', label: 'Gemini Hydrogen (High)' },
  { id: 'gemini-4-hydrogen-medium', label: 'Gemini Hydrogen (Medium)' },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)' },
  { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
  { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
  { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
  { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
  { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
  { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
]);

const ANSI_RE = /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g;

export function parseAgyModelsOutput(stdout) {
  const models = [];
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.replace(ANSI_RE, '').trim();
    if (!line || /^fetching\b/i.test(line)) continue;
    const m = line.match(/^([a-z0-9._-]+)(?:\t+|\s{2,})(.+)$/i);
    if (m) {
      const id = m[1].trim();
      const label = formatAgyModelLabel(id, m[2].trim());
      models.push({ id, label });
    }
  }
  return sortAgyModels(models);
}

export function resolveAgyExecutable(customPath = '') {
  const candidates = [
    customPath && customPath.trim(),
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe'),
    path.join(os.homedir(), '.antigravity', 'bin', 'agy.exe'),
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'antigravity-cli', 'agy.exe'),
    path.join(os.homedir(), '.local', 'bin', 'agy.exe'),
  ].filter(Boolean);

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return 'agy';
}

export async function listAgyModels(customPath = '') {
  const exe = resolveAgyExecutable(customPath);
  try {
    const { stdout } = await execFileAsync(exe, ['models'], {
      windowsHide: true,
      timeout: 15000,
    });
    const models = parseAgyModelsOutput(stdout);
    return models.length > 0 ? models : FALLBACK_AGY_MODELS;
  } catch {
    return FALLBACK_AGY_MODELS;
  }
}

export function parseAgyUsageOutput(stdout) {
  const fetchedAt = new Date().toISOString();
  const groupMap = new Map();

  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.replace(ANSI_RE, '');
    const trimmed = line.trim();
    if (!trimmed || /^fetching\b/i.test(trimmed)) continue;

    const cols = line.includes('\t')
      ? line.split('\t').map((c) => c.trim())
      : trimmed.split(/\s{2,}/).map((c) => c.trim());

    if (cols.length < 3) continue;
    const groupName = cols[0];
    const windowLabel = cols[1];
    const pctMatch = String(cols[2] || '').match(/(\d{1,3})\s*%/);
    if (!groupName || !windowLabel || !pctMatch) continue;

    const percent = Math.min(100, Math.max(0, Number(pctMatch[1])));
    const resetAt = cols[3] ? String(cols[3]).trim() : '';

    let group = groupMap.get(groupName);
    if (!group) {
      const family = /claude|gpt/i.test(groupName)
        ? 'claude_gpt'
        : /gemini/i.test(groupName)
        ? 'gemini'
        : 'other';
      group = {
        name: groupName,
        family,
        fiveHour: null,
        weekly: null,
      };
      groupMap.set(groupName, group);
    }

    if (/five\s*hour|5\s*h/i.test(windowLabel)) {
      group.fiveHour = { percent, resetAt };
    } else if (/week/i.test(windowLabel)) {
      group.weekly = { percent, resetAt };
    }
  }

  const groups = Array.from(groupMap.values());
  return {
    ok: groups.length > 0,
    fetchedAt,
    groups,
    error: groups.length > 0 ? '' : '未解析到有效的额度数据',
  };
}

export async function getAgyUsage(customPath = '') {
  const exe = resolveAgyExecutable(customPath);
  try {
    const { stdout } = await execFileAsync(exe, ['usage'], {
      windowsHide: true,
      timeout: 15000,
    });
    return parseAgyUsageOutput(stdout);
  } catch (err) {
    return {
      ok: false,
      fetchedAt: new Date().toISOString(),
      groups: [],
      error: err?.message || String(err),
    };
  }
}

export async function checkAgyStatus(customPath = '') {
  const exe = resolveAgyExecutable(customPath);
  const existsOnDisk = path.isAbsolute(exe) ? fs.existsSync(exe) : false;

  try {
    const { stdout, stderr } = await execFileAsync(exe, ['--version'], {
      windowsHide: true,
      timeout: 8000,
    });
    const version = (stdout || stderr || '').trim().split(/\r?\n/)[0] || 'installed';
    return {
      installed: true,
      exePath: exe,
      version,
      error: '',
    };
  } catch (err) {
    return {
      installed: existsOnDisk,
      exePath: exe,
      version: '',
      error: existsOnDisk ? err.message : '未检测到 agy CLI，请在设置中指定路径或安装官方 CLI。',
    };
  }
}

/**
 * Pure CLI arg builder for `agy` (tested independently).
 * Per official docs:
 * - For Orchestrator models, `--effort` does NOT apply; pass planner/executor overrides
 *   via `--settings '{"orchestrator":{"planner":"...","executor":"..."}}'`.
 * - For standalone models without an effort suffix, pass `--effort <level>`.
 */
export function buildAgyRunArgs({
  model = '',
  effort = '',
  orchestrator = null,
  resumeSessionId = '',
  allowTools = false,
} = {}) {
  const args = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--disable-slash-commands',
  ];
  const cleanModel = String(model || '').trim();
  if (cleanModel) {
    args.push('--model', cleanModel);
  }

  const isOrchestrator = /orchestrator/i.test(cleanModel);
  if (isOrchestrator) {
    const planner = String(orchestrator?.planner || '').trim();
    const executor = String(orchestrator?.executor || '').trim();
    if (planner || executor) {
      args.push(
        '--settings',
        JSON.stringify({
          orchestrator: {
            planner,
            executor,
          },
        })
      );
    }
  } else {
    const cleanEffort = String(effort || '').trim().toLowerCase();
    const hasEffortSuffix = /-(?:none|low|medium|high|xhigh|max)$/i.test(cleanModel);
    if (cleanEffort && !hasEffortSuffix && /^(?:none|low|medium|high|xhigh|max)$/.test(cleanEffort)) {
      args.push('--effort', cleanEffort);
    }
  }

  if (resumeSessionId && String(resumeSessionId).trim()) {
    args.push('--conversation', String(resumeSessionId).trim());
  }
  if (allowTools) {
    args.push('--dangerously-skip-permissions');
  } else {
    args.push('--sandbox');
  }
  return args;
}

/**
 * Run a single prompt via `agy --input-format stream-json --output-format stream-json`.
 */
export async function runAgyPrompt({
  prompt,
  cwd,
  model = '',
  effort = '',
  orchestrator = null,
  customPath = '',
  resumeSessionId = '',
  allowTools = false,
  onChunk = null,
  onToolStep = null,
  signal = null,
  timeoutMs = 360000,
}) {
  const exe = resolveAgyExecutable(customPath);
  const workDir = cwd && fs.existsSync(cwd) ? cwd : path.join(DATA_DIR, 'agy_sandbox');
  fs.mkdirSync(workDir, { recursive: true });

  const args = buildAgyRunArgs({
    model,
    effort,
    orchestrator,
    resumeSessionId,
    allowTools,
  });

  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd: workDir,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let accumulated = '';
    let finalFull = '';
    let sessionId = resumeSessionId || '';
    let lastAgentStepIndex = null;
    let resultError = '';
    const rawEvents = [];
    let finished = false;

    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        try {
          child.kill();
        } catch {
          // ignore
        }
        reject(new Error(`Antigravity CLI 执行超时（>${Math.round(timeoutMs / 1000)}s）`));
      }
    }, timeoutMs);

    const onAbort = () => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        try {
          child.kill();
        } catch {
          // ignore
        }
        reject(new Error('已手动停止'));
      }
    };

    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (trimmed.startsWith('{')) {
        try {
          const evt = JSON.parse(trimmed);
          rawEvents.push(evt);
          if (evt.event === 'init') {
            if (evt.conversation_id) sessionId = evt.conversation_id;
          } else if (evt.event === 'step_update') {
            const su = evt.step_update || {};
            if (su.conversation_id) sessionId = su.conversation_id;
            if (su.step_type === 'tool' && su.state === 'ACTIVE') {
              onToolStep?.(su.tool_name || 'tool', su.tool_info || {});
            } else if (su.step_type === 'agent_response' && typeof su.text_delta === 'string') {
              if (typeof su.step_index === 'number' && lastAgentStepIndex !== null && su.step_index !== lastAgentStepIndex) {
                accumulated = '';
              }
              if (typeof su.step_index === 'number') lastAgentStepIndex = su.step_index;
              accumulated += su.text_delta;
              onChunk?.(accumulated, false, su);
            }
          } else if (evt.event === 'result') {
            const r = evt.result || {};
            if (r.conversation_id) sessionId = r.conversation_id;
            if (r.status === 'ERROR' || r.error) {
              resultError = r.error || 'UNKNOWN_ERROR';
            }
            if (typeof r.response === 'string' && r.response) {
              finalFull = r.response;
              onChunk?.(finalFull, true, r);
            }
          }
          return;
        } catch {
          // fall through
        }
      }
      accumulated += (accumulated ? '\n' : '') + trimmed;
      onChunk?.(accumulated, false, null);
    };

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf-8');
      const parts = stdoutBuf.split(/\r?\n/);
      stdoutBuf = parts.pop() || '';
      for (const line of parts) handleLine(line);
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf-8');
    });

    child.on('error', (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`无法启动 agy CLI（${exe}）：${err.message}`));
    });

    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (stdoutBuf.trim()) handleLine(stdoutBuf);

      const finalText = (finalFull || accumulated).trim();
      if (resultError && !finalText) {
        if (/auth|login|sign in|unauthenticated|credential/i.test(resultError)) {
          const e = new Error('Antigravity CLI 尚未登录，请点击「终端登录」完成一次 Google 授权。');
          e.code = 'AUTH_REQUIRED';
          reject(e);
          return;
        }
        const e = new Error(`agy CLI 错误：${resultError}`);
        if (isQuotaExhaustedError(resultError)) e.code = 'QUOTA_EXHAUSTED';
        reject(e);
        return;
      }

      if (code !== 0 && !finalText) {
        const combinedErr = `${stderrBuf}\n${stdoutBuf}`.trim();
        if (/auth|login|sign in|unauthenticated|credential/i.test(combinedErr)) {
          const e = new Error('Antigravity CLI 尚未登录，请点击「终端登录」完成一次 Google 授权。');
          e.code = 'AUTH_REQUIRED';
          reject(e);
          return;
        }
        const e = new Error(`agy CLI 退出码 ${code}：${combinedErr.slice(0, 500) || '无错误详情'}`);
        if (isQuotaExhaustedError(combinedErr)) e.code = 'QUOTA_EXHAUSTED';
        reject(e);
        return;
      }

      resolve({
        text: finalText,
        sessionId,
        rawEvents,
        stderr: stderrBuf.trim(),
      });
    });

    const inputFrame = JSON.stringify({
      event: 'user',
      message: {
        role: 'user',
        content: String(prompt),
      },
    });
    child.stdin.write(inputFrame + '\n', 'utf-8');
    child.stdin.end();
  });
}
