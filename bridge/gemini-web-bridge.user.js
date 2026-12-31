// ==UserScript==
// @name         墨枢 · 小说编审工作台 Gemini 网页桥接
// @namespace    https://github.com/Huntwolf491001/novel-editorial-base
// @version      1.0.0
// @description  在 gemini.google.com 右下角提供轻量悬浮按钮：一键填入墨枢编辑器的 Prompt、一键回传最新回复到草稿箱、一键新开干净对话（防 P6）。仅连接本地 127.0.0.1 + 配对 Token。
// @match        https://gemini.google.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// ==/UserScript==

(function () {
  'use strict';

  const DEFAULT_PORT = 17890;

  function getPort() {
    return GM_getValue('moshu_port', DEFAULT_PORT);
  }

  function getToken() {
    return GM_getValue('moshu_token', '');
  }

  function ensureConfig() {
    let port = getPort();
    let token = getToken();
    if (!token) {
      const p = window.prompt('请输入墨枢桌面端「设置 → Gemini 网页桥接」中的端口（默认 17890）：', String(port));
      if (p && !Number.isNaN(Number(p))) {
        port = Number(p);
        GM_setValue('moshu_port', port);
      }
      const t = window.prompt('请输入配对 Token：', '');
      if (t && t.trim()) {
        token = t.trim();
        GM_setValue('moshu_token', token);
      }
    }
    return { port, token };
  }

  function requestLocal(method, path, body) {
    const { port, token } = ensureConfig();
    return new Promise((resolve, reject) => {
      if (!token) {
        reject(new Error('未设置配对 Token'));
        return;
      }
      GM_xmlhttpRequest({
        method,
        url: `http://127.0.0.1:${port}${path}`,
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Token': token,
        },
        data: body ? JSON.stringify(body) : undefined,
        onload: (res) => {
          try {
            const data = JSON.parse(res.responseText || '{}');
            if (res.status >= 200 && res.status < 300) resolve(data);
            else reject(new Error(data.error || `HTTP ${res.status}`));
          } catch (e) {
            reject(e);
          }
        },
        onerror: () => reject(new Error('无法连接本地墨枢编辑器，请确认桌面端已启动')),
      });
    });
  }

  function insertIntoComposer(text) {
    const candidates = [
      document.querySelector('rich-textarea div[contenteditable="true"]'),
      document.querySelector('.ql-editor[contenteditable="true"]'),
      document.querySelector('div[contenteditable="true"][role="textbox"]'),
      document.querySelector('textarea'),
    ].filter(Boolean);
    const el = candidates[0];
    if (!el) throw new Error('未找到 Gemini 输入框');
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, text);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  }

  function extractLatestResponse() {
    const nodes = Array.from(
      document.querySelectorAll('model-response .model-response-text, model-response .markdown, .response-content .markdown')
    );
    const target = nodes[nodes.length - 1];
    if (!target) throw new Error('未检测到 Gemini 回复正文');
    return (target.innerText || target.textContent || '').trim();
  }

  function showMiniToast(msg, isError) {
    const el = document.createElement('div');
    el.textContent = msg;
    el.style.cssText = `
      position:fixed;right:20px;bottom:84px;z-index:99999;padding:7px 12px;border-radius:8px;
      background:${isError ? '#b52b27' : '#1f1d1a'};color:#faf8f4;font-size:12px;
      box-shadow:0 6px 20px rgba(0,0,0,.25);font-family:sans-serif;
    `;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  function mountUi() {
    if (document.getElementById('moshu-bridge-pill')) return;
    const box = document.createElement('div');
    box.id = 'moshu-bridge-pill';
    box.style.cssText = `
      position:fixed;right:18px;bottom:22px;z-index:99998;display:flex;gap:6px;align-items:center;
      background:#1f1d1a;color:#faf8f4;padding:6px 10px;border-radius:999px;
      border:1px solid rgba(255,255,255,.16);box-shadow:0 8px 24px rgba(0,0,0,.28);
      font-family:sans-serif;font-size:12px;
    `;

    const mkBtn = (label, bg, onClick) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = `border:none;border-radius:999px;padding:4px 9px;cursor:pointer;background:${bg};color:#fff;font-size:11.5px;`;
      b.onclick = onClick;
      return b;
    };

    box.appendChild(
      mkBtn('填入 Prompt', '#b84a32', async () => {
        try {
          const data = await requestLocal('GET', '/api/bridge/pending-prompt');
          if (!data.prompt) {
            showMiniToast('编辑器桥接队列为空，请先点「推送到浏览器桥接」', true);
            return;
          }
          insertIntoComposer(data.prompt);
          showMiniToast('已填入 Prompt，检查后即可发送');
        } catch (err) {
          showMiniToast(err.message, true);
        }
      })
    );

    box.appendChild(
      mkBtn('回传最新回复', '#2f7d57', async () => {
        try {
          const text = extractLatestResponse();
          await requestLocal('POST', '/api/bridge/push-response', { text });
          showMiniToast(`已回传 ${text.length} 字符到墨枢草稿箱`);
        } catch (err) {
          showMiniToast(err.message, true);
        }
      })
    );

    box.appendChild(
      mkBtn('新干净对话', '#4a5568', () => {
        window.location.href = 'https://gemini.google.com/app';
      })
    );

    box.appendChild(
      mkBtn('配对', '#33302b', () => {
        GM_setValue('moshu_token', '');
        ensureConfig();
      })
    );

    document.body.appendChild(box);
  }

  mountUi();
  setInterval(mountUi, 2000);
})();
