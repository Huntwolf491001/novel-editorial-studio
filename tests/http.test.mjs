import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-http-state-'));
const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-http-repo-'));
const baseSrc = path.resolve('base');
for (const sub of ['config', 'scripts', 'templates']) {
  fs.cpSync(path.join(baseSrc, sub), path.join(tmpRepo, sub), { recursive: true });
}
fs.mkdirSync(path.join(tmpRepo, 'books'), { recursive: true });

process.env.NOVEL_STUDIO_DATA_DIR = tmpStateDir;
process.env.NOVEL_EDITORIAL_BASE_DIR = tmpRepo;

const { initBook, saveBookFile } = await import('../backend/core.mjs');
const { createStudioHttpServer } = await import('../backend/http.mjs');

const SAMPLE_PROSE = '雨夜的老街安静得出奇，青石板路上积着浅浅的水洼。他撑着伞走过邮局门口，看了一眼停在十一点一刻的挂钟，随后推开巷尾那扇木门。\n\n'.repeat(28);

test('HTTP server serves desktop UI, REST APIs, and authenticated Gemini Web Bridge', async () => {
  await initBook({
    repoPath: tmpRepo,
    slug: 'demo_book',
    title: 'HTTP测试书',
    packs: ['urban_realistic'],
    writerModel: 'Gemini',
    platform: '番茄小说',
  });
  saveBookFile(tmpRepo, 'demo_book', 'finals/001 - 雨夜旧钟.md', SAMPLE_PROSE);

  const srv = createStudioHttpServer({ preferredPort: 17901 });
  const meta = await srv.start();
  try {
    // Bootstrap
    const bootRes = await fetch(`${meta.url}/api/bootstrap`);
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.equal(boot.repoExists, true);
    assert.ok(boot.books.some((b) => b.slug === 'demo_book'));
    assert.equal(boot.packs.length, 12);
    assert.ok(
      boot.agyStatus.models.some((m) => m.id === 'gemini-pro-orchestrator-neon'),
      'bootstrap agyStatus.models should include Orchestrator (Neon)'
    );
    assert.ok(
      boot.agyStatus.models.some((m) => m.id === 'gemini-pro-orchestrator'),
      'bootstrap agyStatus.models should include Orchestrator (Carbon)'
    );

    // Settings update must preserve agyStatus.models and persist v3 fields
    const setRes = await fetch(`${meta.url}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agyModel: 'gemini-pro-orchestrator-neon',
        theme: 'dark',
        editorFontSize: 18,
        layoutPrefs: { leftWidth: 280, rightWidth: 520 },
      }),
    });
    assert.equal(setRes.status, 200);
    const setData = await setRes.json();
    assert.equal(setData.bootstrap.state.agyModel, 'gemini-pro-orchestrator-neon');
    assert.equal(setData.bootstrap.state.editorFontSize, 18);
    assert.equal(setData.bootstrap.state.layoutPrefs.rightWidth, 520);
    assert.ok(
      setData.bootstrap.agyStatus?.models?.some((m) => m.id === 'gemini-pro-orchestrator-neon'),
      'POST /api/settings must preserve agyStatus.models'
    );

    // Gemini Web History bind & sync routes
    const bindRes = await fetch(`${meta.url}/api/dialogs/bind-web-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: 'demo_book',
        title: '第二章设定线',
        webUrl: 'https://gemini.google.com/app/abc123def456?hl=zh',
      }),
    });
    assert.equal(bindRes.status, 200);
    const bindData = await bindRes.json();
    assert.equal(bindData.dialog.webUrl, 'https://gemini.google.com/app/abc123def456');

    const syncRes = await fetch(`${meta.url}/api/dialogs/sync-web-history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: 'demo_book',
        webUrl: 'https://gemini.google.com/app/abc123def456',
        title: '第二章设定线',
        messages: [
          { role: 'user', text: '帮我梳理旧钟线索' },
          { role: 'assistant', text: '好的，核心线索有三条。' },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);
    const syncData = await syncRes.json();
    assert.equal(syncData.syncedCount, 2);

    // Chapter manual link & snapshot routes
    const linkRes = await fetch(`${meta.url}/api/chapters/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: 'demo_book',
        chapterKey: 'ch01',
        finalFilename: '001 - 雨夜旧钟.md',
      }),
    });
    assert.equal(linkRes.status, 200);
    assert.ok((await linkRes.json()).ok);

    const snapCreate = await fetch(`${meta.url}/api/snapshots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book: 'demo_book', relPath: 'drafts/ch01_v1.md', content: '测试快照正文。', note: 'HTTP快照' }),
    });
    assert.equal(snapCreate.status, 200);
    const snapList = await (await fetch(`${meta.url}/api/snapshots?book=demo_book`)).json();
    assert.ok(snapList.snapshots.some((s) => s.note === 'HTTP快照'));

    // Batch book audit across finals
    const auditRes = await fetch(`${meta.url}/api/book/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book: 'demo_book', group: 'finals' }),
    });
    assert.equal(auditRes.status, 200);
    const auditData = await auditRes.json();
    assert.ok(auditData.rows.length > 0 && auditData.rows[0].cjkChars > 500);

    // Prescan on synthetic final
    const scanRes = await fetch(`${meta.url}/api/prescan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: 'demo_book',
        relPath: 'finals/001 - 雨夜旧钟.md',
        historyRelPaths: [],
      }),
    });
    assert.equal(scanRes.status, 200);
    const scan = await scanRes.json();
    assert.ok(scan.report.metrics.cjk_chars > 1000);

    // Prompt build Template B & D fields
    const bRes = await fetch(`${meta.url}/api/prompt/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: 'demo_book',
        template: 'B',
        anchorBefore: '门锁落了一声。',
        anchorAfter: '走廊灯灭了。',
        sceneFacts: '交接密钥卡',
        sceneCost: '暴露行迹',
      }),
    });
    assert.equal(bRes.status, 200);
    const bData = await bRes.json();
    assert.ok(bData.prompt.includes('门锁落了一声。') && bData.prompt.includes('走廊灯灭了。'));

    const dRes = await fetch(`${meta.url}/api/prompt/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: 'demo_book',
        template: 'D',
        chapterLabel: 'Ch001',
        prescanSummary: '汉字 1500，P1 0 处',
      }),
    });
    assert.equal(dRes.status, 200);
    const dData = await dRes.json();
    assert.ok(dData.prompt.includes('汉字 1500，P1 0 处'));

    // Format & chunks
    const fmtRes = await fetch(`${meta.url}/api/format`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '第一段。\n\n\n\n第二段。' }),
    });
    assert.equal(fmtRes.status, 200);
    assert.equal((await fmtRes.json()).content, '第一段。\n\n第二段。');

    const chunkRes = await fetch(`${meta.url}/api/chunks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '测试段落。\n\n第二段。' }),
    });
    assert.equal(chunkRes.status, 200);
    assert.equal((await chunkRes.json()).chunks.length, 1);

    // Bridge auth rejection without token
    const unauth = await fetch(`${meta.url}/api/bridge/pending-prompt`);
    assert.equal(unauth.status, 401);

    // Bridge queue -> pull -> push with token
    const qRes = await fetch(`${meta.url}/api/bridge/queue-prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '桥接测试 Prompt', meta: { template: 'A2' } }),
    });
    assert.equal(qRes.status, 200);

    const pRes = await fetch(`${meta.url}/api/bridge/pending-prompt`, {
      headers: { 'X-Bridge-Token': meta.pairingToken },
    });
    assert.equal(pRes.status, 200);
    assert.equal((await pRes.json()).prompt, '桥接测试 Prompt');

    // Live quota route returns structured JSON (graceful ok:true/false)
    const usageRes = await fetch(`${meta.url}/api/agy/usage`);
    assert.equal(usageRes.status, 200);
    const usageData = await usageRes.json();
    assert.equal(typeof usageData.ok, 'boolean');
    assert.ok(Array.isArray(usageData.groups));

    // Knowledge overview read-only (must NOT create knowledge/ dir)
    const kbReadRes = await fetch(`${meta.url}/api/kb?book=demo_book`);
    assert.equal(kbReadRes.status, 200);
    const kbReadData = await kbReadRes.json();
    assert.ok(Array.isArray(kbReadData.globalKbs));
    assert.equal(fs.existsSync(path.join(tmpRepo, 'knowledge')), false);

    // Next-seq endpoint
    const seqRes = await fetch(`${meta.url}/api/chapters/next-seq?book=demo_book`);
    assert.equal(seqRes.status, 200);
    assert.equal((await seqRes.json()).padded, '002');

    // Push bridge response
    const pushRes = await fetch(`${meta.url}/api/bridge/push-response`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': meta.pairingToken },
      body: JSON.stringify({ text: '第一段回复。\n\n\n第二段回复。' }),
    });
    assert.equal(pushRes.status, 200);
    assert.equal((await pushRes.json()).ok, true);
  } finally {
    await srv.close();
    fs.rmSync(tmpRepo, { recursive: true, force: true });
    fs.rmSync(tmpStateDir, { recursive: true, force: true });
  }
});
