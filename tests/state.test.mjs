import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-state-v3-'));
process.env.NOVEL_STUDIO_DATA_DIR = tmpDir;

const {
  createSnapshot,
  getDialogFilePath,
  listSnapshots,
  loadBookDialogs,
  loadState,
  readSnapshot,
  saveState,
} = await import('../backend/state.mjs');
const { STATE_FILE } = await import('../backend/paths.mjs');

test('migrates legacy inline dialogs losslessly to per-book dialogs/<slug>.json and keeps studio-state slim', () => {
  const legacy = {
    version: 2,
    repoPath: path.join(os.tmpdir(), 'demo-base'),
    desktopExportDir: path.join(os.tmpdir(), 'demo-export'),
    activeBook: 'demo_book',
    dialogs: {
      demo_book: {
        activeAntigravityId: 'legacy_ag_1',
        activeGeminiId: 'default_gm',
        antigravity: [
          {
            id: 'legacy_ag_1',
            title: '[桌面] 测试迁移',
            source: 'desktop_import',
            updatedAt: '2026-12-31T00:00:00Z',
            messages: [{ id: 'm1', role: 'user', text: '旧消息内容保留验证', at: '2026-12-31T00:00:00Z' }],
          },
        ],
        gemini: [],
      },
    },
  };
  saveState(legacy);

  const dialogPath = getDialogFilePath('demo_book');
  assert.ok(fs.existsSync(dialogPath), 'dialogs/demo_book.json should be created');

  const rawState = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
  assert.deepEqual(rawState.dialogs, {}, 'studio-state.json should not keep bulky inline dialogs');

  const loaded = loadBookDialogs('demo_book');
  assert.equal(loaded.activeAntigravityId, 'legacy_ag_1');
  assert.equal(loaded.antigravity[0].messages[0].text, '旧消息内容保留验证');
  assert.equal(loaded.gemini.length, 1, 'should guarantee >= 1 gemini dialog');
  assert.equal(loadState().version, 3);
});

test('snapshots create, list, filter by relPath, and read cleanly', () => {
  const s1 = createSnapshot('demo_book', 'drafts/ch01_v1.md', '第一版正文内容。', '初版备份');
  const s2 = createSnapshot('demo_book', 'drafts/ch02_v1.md', '第二章内容。', '二章备份');
  assert.ok(s1.id && s2.id);

  const all = listSnapshots('demo_book');
  assert.equal(all.length, 2);

  const ch1 = listSnapshots('demo_book', 'drafts/ch01_v1.md');
  assert.equal(ch1.length, 1);
  assert.equal(ch1[0].note, '初版备份');

  const full = readSnapshot('demo_book', s1.id);
  assert.equal(full.content, '第一版正文内容。');
});
