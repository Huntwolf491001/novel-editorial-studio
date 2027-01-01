/**
 * Safe DOM injection, auto-send, completion-detection & extraction scripts for the embedded Gemini Web <webview>.
 * Strips thinking blocks, toolbars, buttons, and citation chrome, reconstructing
 * clean double-newline (\n\n) Chinese novel paragraphs.
 */

const CLEAN_HELPER = `
  function extractCleanText(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    clone.querySelectorAll('model-thoughts, .thoughts-container, .thinking-container, button, mat-icon, .response-footer, .actions-container, .toolbar, .citation-footnote, source-footnote, message-actions').forEach(n => n.remove());
    const blocks = clone.querySelectorAll('p, li, h1, h2, h3, h4, pre, blockquote');
    if (blocks.length > 0) {
      const out = [];
      blocks.forEach(b => {
        if (b.closest('pre') && b.tagName !== 'PRE') return;
        const txt = (b.innerText || b.textContent || '').trim();
        if (txt) out.push(txt);
      });
      if (out.length > 0) return out.join('\\n\\n');
    }
    return (clone.innerText || clone.textContent || '').trim();
  }
`;

export function buildFillPromptScript(prompt: string, autoSend = false): string {
  const escaped = JSON.stringify(prompt);
  return `(async () => {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const findInput = () =>
      document.querySelector('rich-textarea div[contenteditable="true"]')
      || document.querySelector('.ql-editor[contenteditable="true"]')
      || document.querySelector('div[contenteditable="true"][role="textbox"]')
      || document.querySelector('textarea');

    let el = findInput();
    for (let i = 0; i < 20 && !el; i++) {
      await sleep(150);
      el = findInput();
    }
    if (!el) return { ok: false, sent: false, reason: 'no_input' };

    const text = ${escaped};
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      const proto = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
      if (proto && proto.set) proto.set.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll', false, null);
      const inserted = document.execCommand('insertText', false, text);
      if (!inserted || !(el.innerText || '').trim()) {
        el.textContent = text;
      }
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }

    if (!${autoSend ? 'true' : 'false'}) {
      return { ok: true, sent: false };
    }

    const findEnabledSend = () => {
      const candidates = Array.from(document.querySelectorAll(
        'button.send-button, button[data-test-id="send-button"], button[aria-label*="Send"], button[aria-label*="发送"]'
      ));
      return candidates.find(btn => {
        if (!btn || btn.disabled) return false;
        if (btn.getAttribute('aria-disabled') === 'true') return false;
        const rect = btn.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }) || null;
    };

    for (let i = 0; i < 22; i++) {
      const sendBtn = findEnabledSend();
      if (sendBtn) {
        sendBtn.click();
        return { ok: true, sent: true };
      }
      if (i === 12) {
        // Fallback: Enter key submission if button selector differs
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      }
      await sleep(120);
    }

    return { ok: true, sent: false, reason: 'send_btn_not_ready' };
  })();`;
}

export function buildInspectWebGenerationScript(): string {
  return `(() => {
    ${CLEAN_HELPER}
    const nodes = Array.from(document.querySelectorAll('model-response'));
    const last = nodes[nodes.length - 1] || null;
    const latestText = last
      ? extractCleanText(last.querySelector('.model-response-text, .markdown, message-content') || last)
      : '';

    const stopBtn = Array.from(document.querySelectorAll(
      'button[aria-label*="Stop"], button[aria-label*="停止"], button.stop, mat-icon[data-mat-icon-name="stop"], mat-icon[fonticon="stop"], .stop-icon, bard-avatar[aria-busy="true"]'
    )).find(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });

    const hasSpinner = last
      ? Boolean(last.querySelector('mat-progress-spinner, .loading-indicator, .avatar_spinner_animation, .pending, model-thoughts .loading, model-thoughts mat-progress-spinner'))
      : false;

    const hasDoneActions = last
      ? Boolean(last.querySelector('message-actions, .response-footer, button[aria-label*="Copy"], button[aria-label*="复制"]'))
      : false;

    return {
      responseCount: nodes.length,
      latestText,
      isGenerating: Boolean(stopBtn) || hasSpinner,
      hasDoneActions,
    };
  })();`;
}

export function buildExtractLatestReplyScript(): string {
  return `(() => {
    ${CLEAN_HELPER}
    const nodes = Array.from(document.querySelectorAll('model-response'));
    const last = nodes[nodes.length - 1];
    if (!last) return '';
    const body = last.querySelector('.model-response-text, .markdown, message-content') || last;
    return extractCleanText(body);
  })();`;
}

export function buildScanHistoryLinksScript(): string {
  return `(() => {
    const links = Array.from(document.querySelectorAll('a[href*="/app/"]'));
    const seen = new Set();
    const out = [];
    for (const a of links) {
      const href = a.href || a.getAttribute('href') || '';
      const m = href.match(/\\/app\\/([a-zA-Z0-9_-]+)/);
      if (!m) continue;
      const chatId = m[1];
      if (seen.has(chatId)) continue;
      seen.add(chatId);
      const rawTitle = (a.innerText || a.textContent || a.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
      out.push({
        chatId,
        title: rawTitle ? rawTitle.slice(0, 60) : ('对话 ' + chatId.slice(0, 8)),
        url: 'https://gemini.google.com/app/' + chatId,
      });
    }
    return out;
  })();`;
}

export function buildExtractFullTranscriptScript(): string {
  return `(() => {
    ${CLEAN_HELPER}
    const items = Array.from(document.querySelectorAll('user-query, model-response'));
    const out = [];
    for (const node of items) {
      const tag = node.tagName.toLowerCase();
      if (tag === 'user-query') {
        const target = node.querySelector('.query-text, .user-query-bubble-with-background, p') || node;
        const txt = extractCleanText(target);
        if (txt) out.push({ role: 'user', text: txt });
      } else {
        const target = node.querySelector('.model-response-text, .markdown, message-content') || node;
        const txt = extractCleanText(target);
        if (txt) out.push({ role: 'assistant', text: txt });
      }
    }
    return out;
  })();`;
}
