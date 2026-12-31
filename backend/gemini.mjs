/**
 * Unified 3-mode Gemini Writer driver:
 * 1) agy_clean: isolated clean Antigravity CLI session (no editorial rules, zero extra API cost)
 * 2) api: official Gemini REST API with SSE streaming
 * 3) web: pauses relay for embedded Gemini Web App / Tampermonkey bridge
 */

import fs from 'node:fs';
import path from 'node:path';
import { runAgyPrompt } from './agy.mjs';
import { extractTailSentences, normalizeNovelText } from './format.mjs';
import { DATA_DIR } from './paths.mjs';

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export async function callGeminiApi({
  apiKey,
  model = 'gemini-2.5-pro',
  prompt,
  history = [],
  systemInstruction = '',
  temperature = 0.85,
  timeoutMs = 180000,
  onChunk = null,
  signal = null,
}) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('未配置 Gemini API Key。请先在「设置」中填入 API Key，或切换到「独立干净 agy」或「网页版 Gemini」。');
  }

  const contents = [
    ...history.map((msg) => ({
      role: msg.role === 'model' ? 'model' : 'user',
      parts: [{ text: String(msg.text || '') }],
    })),
    {
      role: 'user',
      parts: [{ text: String(prompt || '') }],
    },
  ];

  const payload = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: 8192,
    },
  };
  if (systemInstruction && systemInstruction.trim()) {
    payload.systemInstruction = { parts: [{ text: systemInstruction.trim() }] };
  }

  const useStream = typeof onChunk === 'function';
  const endpoint = useStream ? 'streamGenerateContent?alt=sse&key=' : 'generateContent?key=';
  const url = `${API_BASE}/${encodeURIComponent(model)}:${endpoint}${encodeURIComponent(apiKey.trim())}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const forwardAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', forwardAbort, { once: true });
  }

  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      const apiMsg = errData?.error?.message || `HTTP ${resp.status}`;
      throw new Error(`Gemini API 错误（${resp.status}）：${apiMsg}`);
    }

    if (useStream && resp.body) {
      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';
      let fullText = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;
          try {
            const parsed = JSON.parse(raw);
            const parts = parsed?.candidates?.[0]?.content?.parts || [];
            const chunk = parts.map((p) => p?.text || '').join('');
            if (chunk) {
              fullText += chunk;
              onChunk(fullText, false);
            }
          } catch {
            // ignore partial SSE JSON
          }
        }
      }
      if (!fullText.trim()) throw new Error('Gemini API 流式返回内容为空');
      return {
        text: normalizeNovelText(fullText, { trailingNewline: false }),
        rawText: fullText,
        model,
        finishReason: 'STOP',
      };
    }

    const data = await resp.json().catch(() => ({}));
    const candidate = data?.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const text = parts.map((p) => p?.text || '').join('');
    if (!text.trim()) {
      const reason = candidate?.finishReason || 'EMPTY_RESPONSE';
      throw new Error(`Gemini API 未返回正文内容（finishReason: ${reason}）`);
    }
    return {
      text: normalizeNovelText(text, { trailingNewline: false }),
      rawText: text,
      model,
      usage: data?.usageMetadata || null,
      finishReason: candidate?.finishReason || 'STOP',
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(signal?.aborted ? '已手动停止' : `Gemini API 请求超时（>${Math.round(timeoutMs / 1000)}s）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

export async function runGeminiWriter({
  mode = 'agy_clean',
  prompt,
  apiKey = '',
  geminiModel = 'gemini-2.5-pro',
  agyPath = '',
  agyModel = 'gemini-4-neon-high',
  resumeSessionId = '',
  history = [],
  onChunk = null,
  signal = null,
}) {
  if (mode === 'api') {
    const res = await callGeminiApi({
      apiKey,
      model: geminiModel,
      prompt,
      history,
      onChunk,
      signal,
    });
    return { ...res, sessionId: resumeSessionId || '' };
  }

  // Isolated clean agy CLI session (no editorial repo instructions)
  const cleanDir = path.join(DATA_DIR, 'clean_writer_sandbox');
  fs.mkdirSync(cleanDir, { recursive: true });
  const res = await runAgyPrompt({
    prompt,
    cwd: cleanDir,
    model: agyModel || '',
    customPath: agyPath,
    resumeSessionId,
    allowTools: false,
    onChunk,
    signal,
  });
  return {
    text: normalizeNovelText(res.text, { trailingNewline: false }),
    rawText: res.text,
    model: agyModel || 'agy-clean',
    sessionId: res.sessionId,
  };
}

export async function generateSplitHalf({
  apiKey,
  model = 'gemini-2.5-pro',
  promptPart1,
  promptPart2Template,
  systemInstruction = '',
  temperature = 0.85,
}) {
  const part1 = await callGeminiApi({
    apiKey,
    model,
    prompt: promptPart1,
    history: [],
    systemInstruction,
    temperature,
  });
  const tail = extractTailSentences(part1.text, 3);
  const part2Prompt = promptPart2Template.replace(/「（[^」]*）」|「……?」/, `「${tail}」`);
  const part2 = await callGeminiApi({
    apiKey,
    model,
    prompt: part2Prompt,
    history: [
      { role: 'user', text: promptPart1 },
      { role: 'model', text: part1.text },
    ],
    systemInstruction,
    temperature,
  });
  const combined = normalizeNovelText(`${part1.text}\n\n${part2.text}`, { trailingNewline: false });
  return { combined, part1: part1.text, part2: part2.text, model };
}
