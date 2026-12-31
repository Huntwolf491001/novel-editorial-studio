/**
 * OpenAI-compatible DeepSeek API driver with SSE streaming support.
 * Used for:
 * 1) Seamless takeover of the Editor lane when Antigravity quota runs out.
 * 2) Distilling concise《编审无缝交接工作总结》when handing off between engines.
 */

export function normalizeDeepseekBaseUrl(baseUrl) {
  let clean = String(baseUrl || '').trim() || 'https://api.deepseek.com';
  clean = clean.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v1$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export async function callDeepseekApi({
  apiKey,
  baseUrl = 'https://api.deepseek.com',
  model = 'deepseek-chat',
  prompt,
  systemPrompt = '',
  history = [],
  temperature = 0.4,
  maxTokens = 4096,
  timeoutMs = 180000,
  onChunk = null,
  signal = null,
}) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('未配置 DeepSeek API Key。请先在「设置 → 模型与交响乐团」中填入 API Key。');
  }

  const endpoint = normalizeDeepseekBaseUrl(baseUrl);
  const messages = [];
  if (systemPrompt && systemPrompt.trim()) {
    messages.push({ role: 'system', content: systemPrompt.trim() });
  }
  for (const h of history || []) {
    if (!h || typeof h.text !== 'string' || !h.text.trim()) continue;
    messages.push({
      role: h.role === 'assistant' || h.role === 'model' ? 'assistant' : 'user',
      content: h.text,
    });
  }
  messages.push({ role: 'user', content: String(prompt || '') });

  const useStream = typeof onChunk === 'function';
  const payload = {
    model: String(model || 'deepseek-chat').trim() || 'deepseek-chat',
    messages,
    stream: useStream,
    max_tokens: maxTokens,
  };
  if (!/reasoner/i.test(payload.model)) {
    payload.temperature = temperature;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const forwardAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', forwardAbort, { once: true });
  }

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      const rawMsg = errData?.error?.message || `HTTP ${resp.status}`;
      if (resp.status === 401) throw new Error(`DeepSeek API Key 无效（401）：${rawMsg}`);
      if (resp.status === 402) throw new Error(`DeepSeek 账户余额不足（402）：${rawMsg}`);
      if (resp.status === 429) throw new Error(`DeepSeek 请求过于频繁或限流（429）：${rawMsg}`);
      throw new Error(`DeepSeek API 错误（${resp.status}）：${rawMsg}`);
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
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const raw = trimmed.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;
          try {
            const parsed = JSON.parse(raw);
            // Only accumulate visible content; keep reasoning_content out so XML tags stay clean
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              fullText += delta;
              onChunk(fullText, false);
            }
          } catch {
            // ignore partial SSE JSON
          }
        }
      }
      if (!fullText.trim()) {
        throw new Error('DeepSeek API 流式返回内容为空');
      }
      onChunk(fullText, true);
      return {
        text: fullText.trim(),
        model: payload.model,
        sessionId: '',
      };
    }

    const data = await resp.json().catch(() => ({}));
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!text) {
      throw new Error('DeepSeek API 返回内容为空');
    }
    return {
      text,
      model: data?.model || payload.model,
      usage: data?.usage || null,
      sessionId: '',
    };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(signal?.aborted ? '已手动停止' : `DeepSeek API 请求超时（>${Math.round(timeoutMs / 1000)}s）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

export async function testDeepseekConnection({ apiKey, baseUrl, model = 'deepseek-chat' }) {
  const started = Date.now();
  try {
    const res = await callDeepseekApi({
      apiKey,
      baseUrl,
      model,
      prompt: '请只回复“连接成功”四个字。',
      temperature: 0,
      maxTokens: 32,
      timeoutMs: 25000,
    });
    return {
      ok: true,
      model: res.model,
      latencyMs: Date.now() - started,
      reply: res.text.slice(0, 60),
    };
  } catch (err) {
    return {
      ok: false,
      model,
      latencyMs: Date.now() - started,
      error: err?.message || String(err),
    };
  }
}
