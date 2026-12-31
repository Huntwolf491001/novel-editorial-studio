import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-vol-state-'));
process.env.NOVEL_STUDIO_DATA_DIR = tmpStateDir;

const { initBook, listBookFiles, saveBookFile } = await import('../backend/core.mjs');
const { DEFAULT_REPO_PATH } = await import('../backend/paths.mjs');
const { createRelayOrchestrator } = await import('../backend/relay.mjs');
const { saveState } = await import('../backend/state.mjs');
const { readVolumeConfig, saveVolumeConfig } = await import('../backend/volumes.mjs');

test('volumes config, outline injection, and prompt auto-archiving work cleanly in isolated temp repo', async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-vol-test-'));
  try {
    for (const sub of ['config', 'scripts', 'templates']) {
      fs.cpSync(path.join(DEFAULT_REPO_PATH, sub), path.join(tmpRepo, sub), { recursive: true });
    }
    fs.mkdirSync(path.join(tmpRepo, 'books'), { recursive: true });

    await initBook({
      repoPath: tmpRepo,
      slug: 'vol_book',
      title: '分卷测试书',
      packs: ['urban_realistic'],
      writerModel: 'Gemini',
      platform: '番茄小说',
    });

    // Reading missing volumes.json returns empty without creating file
    assert.deepEqual(readVolumeConfig(tmpRepo, 'vol_book'), { volumes: [] });
    assert.equal(fs.existsSync(path.join(tmpRepo, 'books', 'vol_book', 'volumes.json')), false);

    // Save sanitizes inverted ranges & deduplicates explicit chapter keys
    const saved = saveVolumeConfig(tmpRepo, 'vol_book', {
      volumes: [
        { id: 'v1', title: '第一卷 · 起风', rangeStart: 20, rangeEnd: 1, chapterKeys: ['ch01', 'ch02'] },
        { id: 'v2', title: '第二卷 · 落雨', rangeStart: 21, rangeEnd: 40, chapterKeys: ['ch02', 'ch03'] },
      ],
    });
    assert.equal(saved.volumes[0].rangeStart, 1);
    assert.equal(saved.volumes[0].rangeEnd, 20);
    assert.deepEqual(saved.volumes[0].chapterKeys, ['ch01', 'ch02']);
    assert.deepEqual(saved.volumes[1].chapterKeys, ['ch03'], 'duplicate ch02 should stay only in first volume');

    // Outline saved under outlines/ch01.md is listed cleanly
    saveBookFile(tmpRepo, 'vol_book', 'outlines/ch01.md', '# 第一章细纲\n\n- 核心冲突：雨夜在车站交接加密硬盘，发现接头人被调包。');
    const files = listBookFiles(tmpRepo, 'vol_book');
    assert.equal(files.outlines.length, 1);
    assert.equal(files.outlines[0].name, 'ch01.md');

    saveState({
      version: 2,
      repoPath: tmpRepo,
      desktopExportDir: tmpRepo,
      activeBook: 'vol_book',
      geminiMode: 'agy_clean',
      autoRelay: true,
      autoExportDesktop: false,
      agyPath: '',
      agyModel: 'gemini-4-neon-high',
      geminiAgyModel: 'gemini-4-neon-high',
      geminiModel: 'gemini-2.5-pro',
      geminiApiKey: '',
      chapterLinks: {},
      chapterMeta: {},
      geminiSessions: {},
      chatHistory: {},
      sidebarPrefs: {
        showReferences: true,
        refs: { story_bible: true, character_voices: true, style_anchors: true, expression_log: true, book_config: true },
      },
      quotaMode: 'mode1',
      theme: 'light',
      editorFont: 'serif',
    });

    // Relay should inject outlines/ch01.md into BOTH prompt engineering & audit, AND auto-save prompts/ch01.md
    let capturedPromptEng = '';
    let capturedAudit = '';
    const relay = createRelayOrchestrator({
      agyRunner: async ({ prompt }) => {
        if (prompt.includes('prescan.py')) {
          capturedAudit = prompt;
          return { text: '<REVISED_TEXT>雨夜车站人很少，他攥紧了口袋里的加密硬盘。</REVISED_TEXT>', sessionId: 'ag_v' };
        }
        capturedPromptEng = prompt;
        return { text: '<WRITER_PROMPT>写雨夜车站交接加密硬盘，重点写出接头人眼神与动作不对劲。</WRITER_PROMPT>', sessionId: 'ag_v' };
      },
      geminiRunner: async () => ({
        text: '雨夜车站人很少，他攥紧了口袋里的加密硬盘。',
        model: 'mock',
        sessionId: 'gm_v',
      }),
    });

    await relay.startDraftRelay({
      book: 'vol_book',
      chapterKey: 'ch01',
      userRequest: '开始写第一章',
    });

    assert.ok(capturedPromptEng.includes('加密硬盘') && capturedPromptEng.includes('接头人被调包'), 'prompt stage must inject chapter outline');
    assert.ok(capturedAudit.includes('接头人被调包'), 'audit stage must inject chapter outline');

    const filesAfter = listBookFiles(tmpRepo, 'vol_book');
    assert.equal(filesAfter.prompts.length, 1);
    assert.equal(filesAfter.prompts[0].name, 'ch01.md');
    const savedPromptText = fs.readFileSync(path.join(tmpRepo, 'books', 'vol_book', 'prompts', 'ch01.md'), 'utf-8');
    assert.ok(savedPromptText.includes('接头人眼神与动作不对劲'));
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
