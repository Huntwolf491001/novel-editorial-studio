import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { test } from 'node:test';
import { initBook, saveBookFile } from '../backend/core.mjs';

const SAMPLE_PROSE = '雨夜的老街安静得出奇，青石板路上积着浅浅的水洼。他撑着伞走过邮局门口，看了一眼停在十一点一刻的挂钟，随后推开巷尾那扇木门。\n\n'.repeat(28);

function createMcpClient(repoDir, stateDir) {
  const serverEntry = path.resolve('mcp', 'server.mjs');
  const child = spawn('node', [serverEntry], {
    env: {
      ...process.env,
      NOVEL_STUDIO_PROJECT_DIR: path.resolve('.'),
      NOVEL_EDITORIAL_BASE_DIR: repoDir,
      NOVEL_STUDIO_DATA_DIR: stateDir,
      NOVEL_DESKTOP_EXPORT_DIR: '',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const pending = new Map();
  let nextId = 1;
  let stderr = '';

  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf-8');
  });

  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });

  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  const notify = (method, params = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  };

  const close = () => {
    rl.close();
    child.kill();
  };

  return { call, notify, close, getStderr: () => stderr };
}

test('MCP server passes initialize, tools/list, resources/read, and tool calls on isolated temp repo', async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-mcp-repo-'));
  const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-mcp-state-'));
  const baseSrc = path.resolve('base');
  for (const sub of ['config', 'scripts', 'templates']) {
    fs.cpSync(path.join(baseSrc, sub), path.join(tmpRepo, sub), { recursive: true });
  }
  fs.mkdirSync(path.join(tmpRepo, 'books'), { recursive: true });

  await initBook({
    repoPath: tmpRepo,
    slug: 'demo_book',
    title: 'MCP测试书',
    packs: ['urban_realistic'],
    writerModel: 'Gemini',
    platform: '番茄小说',
  });
  saveBookFile(tmpRepo, 'demo_book', 'finals/001 - 雨夜旧钟.md', SAMPLE_PROSE);

  const client = createMcpClient(tmpRepo, tmpStateDir);
  try {
    const init = await client.call('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'studio-test', version: '1.0.0' },
    });
    assert.equal(init.serverInfo.name, 'novel-editorial-studio');
    client.notify('notifications/initialized', {});

    const toolsRes = await client.call('tools/list', {});
    const openTool = toolsRes.tools.find((t) => t.name === 'open_novel_editor');
    assert.ok(openTool, 'open_novel_editor tool must exist');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://novel-editorial-studio/app.html');
    assert.ok(
      openTool._meta?.['com.google.antigravity/ui']?.entrypoints?.some((e) => e.type === 'aux_pane'),
      'should expose aux_pane entrypoint'
    );
    assert.ok(
      openTool._meta?.['com.google.antigravity/ui']?.entrypoints?.some((e) => e.type === 'global'),
      'should expose global entrypoint'
    );

    const appOnly = toolsRes.tools.find((t) => t.name === 'studio_app_bootstrap');
    assert.deepEqual(appOnly?._meta?.ui?.visibility, ['app'], 'app-only tools must restrict visibility');

    const resRead = await client.call('resources/read', { uri: 'ui://novel-editorial-studio/app.html' });
    const item = resRead.contents?.[0];
    assert.equal(item?.mimeType, 'text/html;profile=mcp-app');
    assert.ok(item?.text && item.text.length > 1000 && item.text.length < 10 * 1024 * 1024);

    const openCall = await client.call('tools/call', { name: 'open_novel_editor', arguments: {} });
    assert.equal(openCall.isError, undefined);
    assert.ok(openCall.structuredContent?.books?.some((b) => b.slug === 'demo_book'));
    assert.ok(Array.isArray(openCall.structuredContent?.chapters) && openCall.structuredContent.chapters.length > 0);

    const appBoot = await client.call('tools/call', { name: 'studio_app_bootstrap', arguments: {} });
    assert.equal(appBoot.isError, undefined);
    assert.ok(Array.isArray(appBoot.structuredContent?.chapters) && appBoot.structuredContent.chapters.length > 0);

    const listCall = await client.call('tools/call', { name: 'studio_list_books', arguments: {} });
    assert.equal(listCall.isError, undefined);
    assert.equal(listCall.structuredContent?.packs?.length, 12);

    const scanCall = await client.call('tools/call', {
      name: 'studio_run_prescan',
      arguments: {
        book: 'demo_book',
        relPath: 'finals/001 - 雨夜旧钟.md',
      },
    });
    assert.equal(scanCall.isError, undefined);
    assert.ok(scanCall.structuredContent?.report?.metrics?.cjk_chars > 1000);

    const bCall = await client.call('tools/call', {
      name: 'studio_build_prompt',
      arguments: {
        book: 'demo_book',
        template: 'B',
        anchorBefore: '门锁咔哒响了一声。',
        anchorAfter: '走廊的灯突然灭了。',
        sceneFacts: '交接钥匙',
        sceneCost: '留下痕迹',
      },
    });
    assert.equal(bCall.isError, undefined);
    assert.ok(
      bCall.structuredContent?.prompt?.includes('门锁咔哒响了一声。') &&
        bCall.structuredContent?.prompt?.includes('走廊的灯突然灭了。')
    );

    const dCall = await client.call('tools/call', {
      name: 'studio_build_prompt',
      arguments: {
        book: 'demo_book',
        template: 'D',
        chapterLabel: 'Ch001',
        prescanSummary: 'PRE_SCAN_SUMMARY_MARKER_123',
      },
    });
    assert.equal(dCall.isError, undefined);
    assert.ok(dCall.structuredContent?.prompt?.includes('PRE_SCAN_SUMMARY_MARKER_123'));
  } finally {
    client.close();
    fs.rmSync(tmpRepo, { recursive: true, force: true });
    fs.rmSync(tmpStateDir, { recursive: true, force: true });
  }
});
