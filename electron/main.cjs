const { app, BrowserWindow, clipboard, dialog, ipcMain, session, shell, webContents } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Use writable portable user-data dir so packaged exe never hits AppData permission errors
const portableDataRoot = app.isPackaged
  ? path.join(path.dirname(process.execPath), 'user-data')
  : path.join(__dirname, '..', 'data', 'electron-user-data');
try {
  fs.mkdirSync(portableDataRoot, { recursive: true });
  app.setPath('userData', portableDataRoot);
  process.env.NOVEL_STUDIO_DATA_DIR = path.join(portableDataRoot, 'studio-state');
} catch {
  // fallback gracefully
}

// Optional GPU hardware acceleration with crash-boot guard:
// Default stays safe CPU mode for Windows 11 Build 26300 hybrid GPU compatibility.
// If the user enables GPU acceleration and the previous GPU launch crashed before
// did-finish-load, automatically revert to safe CPU mode.
const gpuGuardFile = path.join(portableDataRoot, '.gpu_boot_guard');
let gpuEnabledForLaunch = false;
try {
  const stateFile = path.join(portableDataRoot, 'studio-state', 'studio-state.json');
  const rawState = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf-8')) : null;
  if (rawState && rawState.enableGpuAcceleration === true) {
    if (fs.existsSync(gpuGuardFile)) {
      fs.unlinkSync(gpuGuardFile);
      rawState.enableGpuAcceleration = false;
      fs.writeFileSync(stateFile, JSON.stringify(rawState, null, 2) + '\n', 'utf-8');
    } else {
      fs.writeFileSync(gpuGuardFile, new Date().toISOString(), 'utf-8');
      gpuEnabledForLaunch = true;
    }
  } else if (fs.existsSync(gpuGuardFile)) {
    fs.unlinkSync(gpuGuardFile);
  }
} catch {
  gpuEnabledForLaunch = false;
}

if (!gpuEnabledForLaunch) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
}
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-quic');
app.commandLine.appendSwitch('disable-features', 'AsyncDns,ThirdPartyStoragePartitioning,TrackingProtection3pcd');
app.commandLine.appendSwitch('lang', 'zh-CN');

// Clean standard Chrome UA (removes Chinese app name and "Electron/xx" token that Google RPCs reject)
const CHROME_VER = process.versions.chrome || '146.0.0.0';
const CHROME_MAJOR = CHROME_VER.split('.')[0];
const CLEAN_CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VER} Safari/537.36`;
app.userAgentFallback = CLEAN_CHROME_UA;

function logStartup(msg) {
  try {
    fs.appendFileSync(
      path.join(portableDataRoot, 'startup.log'),
      `[${new Date().toISOString()}] ${msg}\n`,
      'utf-8'
    );
  } catch {
    // ignore
  }
}

process.on('uncaughtException', (err) => logStartup(`UNCAUGHT: ${err?.stack || err}`));
process.on('unhandledRejection', (err) => logStartup(`UNHANDLED: ${err?.stack || err}`));

let mainWindow = null;
let geminiWindow = null;
let activeBookForGemini = '';
let serverHandle = null;
let serverMeta = { port: 17890, pairingToken: '', url: 'http://127.0.0.1:17890' };

let currentProxyMode = 'system';
let currentProxyUrl = 'http://127.0.0.1:7890';
const geminiNetLogs = [];

function pushNetLog(method, status, url) {
  geminiNetLogs.push({
    at: new Date().toISOString().slice(11, 19),
    method: method || 'GET',
    status,
    url: String(url || ''),
  });
  if (geminiNetLogs.length > 50) geminiNetLogs.shift();
}

function isAllowedGoogleWebOrigin(url) {
  const s = String(url || '');
  return (
    /^https:\/\/(gemini|accounts|notebook|notebooklm|docs|drive|myaccount|ogs|consent|workspace)\.google\.com(\/|$)/i.test(s) ||
    /^https:\/\/[a-z0-9-]+\.googleusercontent\.com(\/|$)/i.test(s)
  );
}

function isAllowedGooglePermissionOrigin(url) {
  const s = String(url || '');
  return /^https:\/\/([a-z0-9-]+\.)?(google\.com|googleusercontent\.com|gstatic\.com)(\/|$)/i.test(s);
}

async function applyGeminiProxy(ses, mode, proxyUrl) {
  const nextMode = mode === 'custom' ? 'custom' : 'system';
  const nextUrl = String(proxyUrl || '').trim() || 'http://127.0.0.1:7890';
  if (nextMode === 'custom') {
    await ses.setProxy({
      proxyRules: nextUrl,
      proxyBypassRules: '<local>;127.0.0.1;localhost',
    });
  } else {
    await ses.setProxy({ mode: 'system' });
  }
  currentProxyMode = nextMode;
  currentProxyUrl = nextUrl;
  return { ok: true, proxyMode: currentProxyMode, proxyUrl: currentProxyUrl };
}

function readSavedProxyPrefs() {
  try {
    const stateFile = path.join(portableDataRoot, 'studio-state', 'studio-state.json');
    if (fs.existsSync(stateFile)) {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
      return {
        mode: parsed.webProxyMode === 'custom' ? 'custom' : 'system',
        proxyUrl: parsed.webProxyUrl || 'http://127.0.0.1:7890',
      };
    }
  } catch {
    // ignore
  }
  return { mode: 'system', proxyUrl: 'http://127.0.0.1:7890' };
}

async function configureGeminiSession() {
  const ses = session.fromPartition('persist:gemini-web');
  ses.setUserAgent(CLEAN_CHROME_UA, 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7');

  const prefs = readSavedProxyPrefs();
  await applyGeminiProxy(ses, prefs.mode, prefs.proxyUrl).catch((err) => {
    logStartup(`PROXY_INIT_ERR: ${err?.message || err}`);
  });

  // Rewrite UA & Client Hints to match standard desktop Chrome so Google Notebook RPCs accept requests
  ses.webRequest.onBeforeSendHeaders({ urls: ['https://*/*'] }, (details, callback) => {
    const headers = { ...details.requestHeaders };
    const setHeaderCaseInsensitive = (key, value) => {
      for (const existing of Object.keys(headers)) {
        if (existing.toLowerCase() === key.toLowerCase() && existing !== key) {
          delete headers[existing];
        }
      }
      headers[key] = value;
    };
    const hasHeader = (key) => Object.keys(headers).some((k) => k.toLowerCase() === key.toLowerCase());

    setHeaderCaseInsensitive('User-Agent', CLEAN_CHROME_UA);
    setHeaderCaseInsensitive('Sec-CH-UA', `"Chromium";v="${CHROME_MAJOR}", "Google Chrome";v="${CHROME_MAJOR}", "Not-A.Brand";v="99"`);
    if (hasHeader('Sec-CH-UA-Full-Version-List')) {
      setHeaderCaseInsensitive('Sec-CH-UA-Full-Version-List', `"Chromium";v="${CHROME_VER}", "Google Chrome";v="${CHROME_VER}", "Not-A.Brand";v="99.0.0.0"`);
    }
    setHeaderCaseInsensitive('Sec-CH-UA-Platform', '"Windows"');
    setHeaderCaseInsensitive('Sec-CH-UA-Mobile', '?0');
    callback({ requestHeaders: headers });
  });

  // Allow cross-site storage-access & standard web permissions for Google origins
  const ALLOWED_PERMS = new Set([
    'storage-access',
    'top-level-storage-access',
    'clipboard-read',
    'clipboard-sanitized-write',
    'media',
    'notifications',
    'fullscreen',
    'openExternal',
  ]);

  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const origin = details?.requestingUrl || wc?.getURL?.() || '';
    if (ALLOWED_PERMS.has(permission) && isAllowedGooglePermissionOrigin(origin)) {
      callback(true);
      return;
    }
    callback(false);
  });

  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    if (ALLOWED_PERMS.has(permission) && isAllowedGooglePermissionOrigin(requestingOrigin || '')) {
      return true;
    }
    return false;
  });

  // Capture failed Google requests for built-in network diagnostics
  ses.webRequest.onErrorOccurred({ urls: ['https://*/*'] }, (details) => {
    if (details.error === 'net::ERR_ABORTED') return;
    if (/google\.com|googleusercontent\.com|gstatic\.com/i.test(details.url || '')) {
      pushNetLog(details.method, details.error, details.url);
    }
  });

  ses.webRequest.onCompleted({ urls: ['https://*/*'] }, (details) => {
    if (details.statusCode >= 400 && /google\.com|googleusercontent\.com/i.test(details.url || '')) {
      pushNetLog(details.method, `HTTP ${details.statusCode}`, details.url);
    }
  });
}

// Enforce clean Chrome UA & allow Google Notebook / Auth popups inside any <webview>
app.on('web-contents-created', (_evt, contents) => {
  if (contents.getType() !== 'webview') return;
  contents.setUserAgent(CLEAN_CHROME_UA);
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedGoogleWebOrigin(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1024,
          height: 740,
          autoHideMenuBar: true,
          webPreferences: {
            partition: 'persist:gemini-web',
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
});

function openGeminiHistoryWindow({ url = '', book = '' } = {}) {
  if (book) activeBookForGemini = book;
  const targetUrl = url && isAllowedGoogleWebOrigin(url) ? url : 'https://gemini.google.com/app';
  if (geminiWindow && !geminiWindow.isDestroyed()) {
    geminiWindow.show();
    geminiWindow.focus();
    if (url) geminiWindow.webContents.send('studio:gemini-picker-navigate', targetUrl);
    return { ok: true, reused: true };
  }
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.ico');
  geminiWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 620,
    title: 'Gemini 网页历史连接窗口 · 墨枢小说编审',
    autoHideMenuBar: true,
    backgroundColor: '#171614',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'gemini-window-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });
  geminiWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    const src = String(params.src || '');
    if (!isAllowedGoogleWebOrigin(src)) {
      event.preventDefault();
      return;
    }
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    delete webPreferences.preload;
  });
  geminiWindow.on('closed', () => {
    geminiWindow = null;
  });
  geminiWindow.loadFile(path.join(__dirname, 'gemini-window.html')).then(() => {
    if (url) geminiWindow.webContents.send('studio:gemini-picker-navigate', targetUrl);
  }).catch(() => {});
  return { ok: true, reused: false };
}

function findAgyExe() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe'),
    path.join(os.homedir(), '.antigravity', 'bin', 'agy.exe'),
    'agy',
  ];
  for (const c of candidates) {
    if (c === 'agy' || fs.existsSync(c)) return c;
  }
  return 'agy';
}

async function startBackend() {
  const httpModPath = path.join(__dirname, '..', 'backend', 'http.mjs');
  const mod = await import(pathToFileURL(httpModPath).href);
  serverHandle = mod.createStudioHttpServer({
    staticDir: path.join(__dirname, '..', 'dist', 'desktop'),
    preferredPort: Number(process.env.NOVEL_STUDIO_PORT || 17890),
  });
  serverMeta = await serverHandle.start();
  return serverMeta;
}

function registerIpc() {
  ipcMain.handle('studio:pick-directory', async (_evt, defaultPath) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : undefined,
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('studio:pick-text-files', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '选择要导入知识库的 Markdown / 文本文件',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '知识库文本', extensions: ['md', 'txt'] }],
    });
    if (res.canceled || !res.filePaths.length) return [];
    return res.filePaths;
  });

  ipcMain.handle('studio:read-clipboard', () => clipboard.readText() || '');
  ipcMain.handle('studio:write-clipboard', (_evt, text) => {
    clipboard.writeText(String(text || ''));
    return true;
  });

  ipcMain.handle('studio:open-external', async (_evt, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('studio:reveal-in-folder', (_evt, filePath) => {
    if (typeof filePath === 'string' && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return true;
    }
    return false;
  });

  ipcMain.handle('studio:save-export-file', async (_evt, opts) => {
    try {
      const format = String(opts?.format || 'txt').toLowerCase();
      const defaultFilename = String(opts?.defaultFilename || `export.${format}`);
      const filters =
        format === 'docx'
          ? [{ name: 'Word 文档', extensions: ['docx'] }]
          : format === 'md'
          ? [{ name: 'Markdown 文档', extensions: ['md'] }]
          : [{ name: '纯文本文件', extensions: ['txt'] }];
      const res = await dialog.showSaveDialog(mainWindow, {
        title: '导出编辑区文本',
        defaultPath: path.join(app.getPath('desktop'), defaultFilename),
        filters,
      });
      if (res.canceled || !res.filePath) {
        return { ok: true, canceled: true };
      }
      const buf = Buffer.from(String(opts?.base64 || ''), 'base64');
      fs.writeFileSync(res.filePath, buf);
      return { ok: true, canceled: false, filePath: res.filePath };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('studio:open-agy-login', () => {
    const exe = findAgyExe();
    try {
      const child = spawn(
        'powershell.exe',
        ['-NoExit', '-Command', `& '${exe.replace(/'/g, "''")}' login`],
        { detached: true, stdio: 'ignore' }
      );
      child.unref();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('studio:get-app-info', () => ({
    port: serverMeta.port,
    pairingToken: serverMeta.pairingToken,
    platform: process.platform,
  }));

  ipcMain.handle('studio:open-gemini-window', (_evt, opts) => openGeminiHistoryWindow(opts || {}));

  ipcMain.handle('studio:gemini-apply-proxy', async (_evt, opts) => {
    try {
      const ses = session.fromPartition('persist:gemini-web');
      return await applyGeminiProxy(ses, opts?.mode, opts?.proxyUrl);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('studio:gemini-net-diag', () => ({
    chromeUA: CLEAN_CHROME_UA,
    proxyMode: currentProxyMode,
    proxyUrl: currentProxyUrl,
    recentErrors: geminiNetLogs.slice(-30).reverse(),
  }));

  ipcMain.handle('studio:gemini-open-devtools', () => {
    const target = webContents.getAllWebContents().find((wc) => wc.getType() === 'webview' && !wc.isDestroyed());
    if (target) {
      target.openDevTools({ mode: 'detach' });
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('studio:gemini-picker-bind', async (_evt, payload) => {
    try {
      const resp = await fetch(`${serverMeta.url}/api/dialogs/bind-web-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          book: activeBookForGemini || undefined,
          title: payload?.title || '',
          webUrl: payload?.webUrl || '',
        }),
      });
      return await resp.json();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('studio:gemini-picker-sync', async (_evt, payload) => {
    try {
      const resp = await fetch(`${serverMeta.url}/api/dialogs/sync-web-history`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          book: activeBookForGemini || undefined,
          title: payload?.title || '',
          webUrl: payload?.webUrl || '',
          messages: Array.isArray(payload?.messages) ? payload.messages : [],
        }),
      });
      return await resp.json();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('studio:gemini-picker-push-reply', async (_evt, payload) => {
    try {
      const resp = await fetch(`${serverMeta.url}/api/bridge/push-response`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Token': serverMeta.pairingToken,
        },
        body: JSON.stringify({ text: payload?.text || '' }),
      });
      return await resp.json();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('studio:gemini-picker-get-prompt', async () => {
    try {
      const resp = await fetch(`${serverMeta.url}/api/bridge/pending-prompt`, {
        headers: { 'X-Bridge-Token': serverMeta.pairingToken },
      });
      return await resp.json();
    } catch (err) {
      return { prompt: null, error: err.message };
    }
  });
}

async function createWindow() {
  const isSmoke = process.env.NOVEL_STUDIO_SMOKE === '1';
  const iconPath = path.join(__dirname, '..', 'assets', 'icon.ico');

  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 980,
    minHeight: 640,
    title: '墨枢小说编审',
    show: !isSmoke,
    autoHideMenuBar: true,
    backgroundColor: '#faf8f4',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });

  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    const src = String(params.src || '');
    if (!isAllowedGoogleWebOrigin(src)) {
      event.preventDefault();
      return;
    }
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    delete webPreferences.preload;
  });

  if (!isSmoke) {
    mainWindow.webContents.on('will-prevent-unload', (event) => {
      const choice = dialog.showMessageBoxSync(mainWindow, {
        type: 'question',
        buttons: ['仍要关闭', '取消'],
        defaultId: 1,
        cancelId: 1,
        title: '有未保存的修改',
        message: '编辑区还有未保存的内容，确定关闭窗口吗？',
      });
      if (choice === 0) event.preventDefault();
    });
  }

  mainWindow.on('closed', () => {
    if (geminiWindow && !geminiWindow.isDestroyed()) {
      geminiWindow.close();
      geminiWindow = null;
    }
    mainWindow = null;
  });

  const consoleErrors = [];
  mainWindow.webContents.on('console-message', (ev) => {
    if (ev && (ev.level === 'error' || ev.level === 3)) consoleErrors.push(ev.message);
  });

  await mainWindow.loadURL(serverMeta.url);
  if (gpuEnabledForLaunch && fs.existsSync(gpuGuardFile)) {
    try {
      fs.unlinkSync(gpuGuardFile);
    } catch {
      // ignore
    }
  }

  if (isSmoke) {
    try {
      const resp = await fetch(`${serverMeta.url}/api/bootstrap`);
      const data = await resp.json();
      const ok = Boolean(
        resp.ok &&
          data.repoExists &&
          data.books.length > 0 &&
          Array.isArray(data.chapters) &&
          data.chapters.length > 0 &&
          consoleErrors.length === 0
      );
      process.stdout.write(
        JSON.stringify({
          smokeOk: ok,
          port: serverMeta.port,
          books: data.books.map((b) => b.slug),
          chaptersCount: data.chapters?.length || 0,
          agyInstalled: data.agyStatus?.installed || false,
          consoleErrors,
        }) + '\n'
      );
      if (serverHandle) await serverHandle.close();
      app.exit(ok ? 0 : 1);
    } catch (err) {
      process.stderr.write(`SMOKE_ERROR: ${err.message}\n`);
      if (serverHandle) await serverHandle.close();
      app.exit(1);
    }
  }
}

app.whenReady().then(async () => {
  await configureGeminiSession();
  await startBackend();
  registerIpc();
  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', async () => {
  if (serverHandle) {
    await serverHandle.close().catch(() => {});
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
