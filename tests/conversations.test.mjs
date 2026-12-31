import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-dialogs-test-'));
process.env.NOVEL_STUDIO_DATA_DIR = tmpStateDir;

const {
  buildCarryoverContext,
  parseTranscriptFile,
} = await import('../backend/conversations.mjs');
const { createStudioHttpServer } = await import('../backend/http.mjs');

test('parseTranscriptFile parses synthetic transcript cleanly and strips empty tool-call rows', () => {
  const fixturePath = path.join(tmpStateDir, 'transcript.jsonl');
  const lines = [
    JSON.stringify({
      step_index: 1,
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      created_at: '2026-12-31T00:00:00Z',
      content: '<USER_REQUEST>帮我梳理第一章雨夜车站的伏笔。</USER_REQUEST><ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>',
    }),
    JSON.stringify({
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      content: '好的，这里可以围绕未拆封的旧信与停摆的站钟埋下三条线索。',
    }),
    JSON.stringify({
      step_index: 3,
      type: 'PLANNER_RESPONSE',
      content: '   ',
    }),
  ];
  fs.writeFileSync(fixturePath, lines.join('\n') + '\n', 'utf-8');

  const parsed = parseTranscriptFile(fixturePath, { maxMessages: 40 });
  assert.ok(parsed.title.includes('雨夜车站'));
  assert.equal(parsed.userTurns, 1);
  assert.equal(parsed.messages.length, 2);
  assert.ok(!parsed.messages[0].text.includes('<USER_REQUEST>'));

  const carryover = buildCarryoverContext(parsed.messages, { title: parsed.title, maxChars: 2000 });
  assert.ok(carryover.includes('历史对话接续记忆'));
  assert.ok(carryover.length <= 2400);
});

test('HTTP dialog CRUD routes work cleanly on isolated state dir', async () => {
  const srv = createStudioHttpServer({ preferredPort: 17905 });
  const meta = await srv.start();
  try {
    const getRes = await fetch(`${meta.url}/api/dialogs?book=demo_book`);
    assert.equal(getRes.status, 200);
    const getData = await getRes.json();
    assert.ok(getData.dialogs.antigravity.length >= 1);

    // Create a Gemini Web bookmark dialog
    const crRes = await fetch(`${meta.url}/api/dialogs/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: 'demo_book',
        lane: 'gemini',
        title: '[网页] 第 7 章讨论',
        webUrl: 'https://gemini.google.com/app/test123',
      }),
    });
    assert.equal(crRes.status, 200);
    const crData = await crRes.json();
    assert.equal(crData.dialog.source, 'web_bookmark');
    assert.equal(crData.dialogs.activeGeminiId, crData.dialog.id);

    // Rename
    const rnRes = await fetch(`${meta.url}/api/dialogs/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: 'demo_book',
        lane: 'gemini',
        dialogId: crData.dialog.id,
        title: '重命名测试对话',
      }),
    });
    assert.equal(rnRes.status, 200);
    const rnData = await rnRes.json();
    assert.ok(rnData.dialogs.gemini.some((d) => d.title === '重命名测试对话'));

    // Import text
    const itRes = await fetch(`${meta.url}/api/dialogs/import-text`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        book: 'demo_book',
        lane: 'gemini',
        title: '导入设定摘要',
        rawText: '上回写到两人刚走出老诊所。',
      }),
    });
    assert.equal(itRes.status, 200);
    const itData = await itRes.json();
    assert.equal(itData.dialog.carryoverInjected, false);
    assert.ok(itData.dialog.carryoverContext.includes('老诊所'));
  } finally {
    await srv.close();
    fs.rmSync(tmpStateDir, { recursive: true, force: true });
  }
});
