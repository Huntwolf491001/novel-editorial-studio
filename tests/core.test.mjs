import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildPrompt,
  computeNextFinalSeq,
  deleteBookAssetFile,
  diffParagraphs,
  finalizeChapter,
  initBook,
  listBooks,
  listPacks,
  logFix,
  normalizeNovelText,
  parseExpressionLog,
  readBookConfig,
  renameBookAssetFile,
  runPrescan,
  saveBookFile,
  splitAndSaveBookFile,
  splitIntoChunks,
  wrapAsTextCodeblock,
} from '../backend/core.mjs';
import { DEFAULT_REPO_PATH } from '../backend/paths.mjs';

function makeTempRepo() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-studio-test-'));
  for (const sub of ['config', 'scripts', 'templates']) {
    fs.cpSync(path.join(DEFAULT_REPO_PATH, sub), path.join(tmp, sub), { recursive: true });
  }
  fs.mkdirSync(path.join(tmp, 'books'), { recursive: true });
  return tmp;
}

test('lists all 12 Tier-2 rule packs from bundled base without mutating it', () => {
  const books = listBooks(DEFAULT_REPO_PATH);
  const packs = listPacks(DEFAULT_REPO_PATH);
  assert.ok(Array.isArray(books));
  assert.equal(packs.length, 12, 'should load all 12 Tier-2 rule packs');
});

test('normalizeNovelText, wrapAsTextCodeblock, and splitIntoChunks work cleanly', () => {
  const raw = '\uFEFF```text\r\n# 第一章 标题\r\n\r\n\r\n第一段。   \r\n\r\n\r\n第二段。\r\n```';
  const normalized = normalizeNovelText(raw, { stripLeadingTitle: true, trailingNewline: false });
  assert.equal(normalized, '第一段。\n\n第二段。');
  assert.equal(wrapAsTextCodeblock(normalized), '```text\n第一段。\n\n第二段。\n```');

  const bigPara = '雨落下来的时候他站在巷口听见屋檐滴水声不断响起。'.repeat(18);
  const longText = Array.from({ length: 24 }, () => bigPara).join('\n\n');
  const chunks = splitIntoChunks(longText, 4500);
  assert.ok(chunks.length >= 2, 'should split >6000 CJK chars into multiple chunks');
  assert.equal(chunks.map((c) => c.text).join('\n\n'), longText);
});

test('diffParagraphs aligns equal and modified paragraphs with inline tokens', () => {
  const before = '他擦拭了一下碗沿。\n\n屋里很静。';
  const after = '他抹了一把碗沿。\n\n屋里很静。\n\n远处传来钟声。';
  const res = diffParagraphs(before, after);
  assert.equal(res.summary.modified, 1);
  assert.equal(res.summary.equal, 1);
  assert.equal(res.summary.added, 1);
  const mod = res.hunks.find((h) => h.type === 'modified');
  assert.ok(mod && mod.inline.some((s) => s.type === 'removed') && mod.inline.some((s) => s.type === 'added'));
});

test('end-to-end temp repo: initBook, prescan (--before/--history), logFix, buildPrompt, finalize overwrite guard', async () => {
  const tmpRepo = makeTempRepo();
  const tmpDesktop = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-studio-desk-'));
  try {
    await initBook({
      repoPath: tmpRepo,
      slug: 'demo_book',
      title: '测试书目',
      packs: ['urban_realistic', 'mystery_thriller'],
      writerModel: 'Gemini Neon high (Gemini App)',
      platform: '番茄小说',
    });

    const ch1Final = '他把杯子放到桌沿，转身去关门。街上风很大，卷起几张旧报纸。\n\n门栓卡了一声，屋里重新安静下来。';
    const ch2Raw =
      '他没有刻意压低声音，也没有像刚才那样紧张，更没有乱发脾气。他擦拭了一下桌沿。\n\n这不是怯懦，而是克制。猛地一拳砸下去。';
    const ch2V1 =
      '他拎着空杯子走过去，往桌沿敲了两下，顺手抹了一把桌面。\n\n门外传来一阵急促的脚步声，他停住手，盯着门缝。';

    saveBookFile(tmpRepo, 'demo_book', 'finals/ch01.md', ch1Final, { normalize: true });
    saveBookFile(tmpRepo, 'demo_book', 'drafts/ch02_raw.md', ch2Raw, { normalize: true });
    saveBookFile(tmpRepo, 'demo_book', 'drafts/ch02_v1.md', ch2V1, { normalize: true });

    const scan = await runPrescan({
      repoPath: tmpRepo,
      slug: 'demo_book',
      relPath: 'drafts/ch02_v1.md',
      beforeRelPath: 'drafts/ch02_raw.md',
      historyRelPaths: 'auto',
    });
    assert.ok(scan.report.metrics.cjk_chars > 20);
    assert.ok(scan.report.comparison, 'comparison should exist with --before');
    assert.ok(scan.markdown.includes('改前改后对照'), 'markdown should include before/after section');
    assert.deepEqual(scan.historyUsed, ['ch01.md']);

    const fixRes = await logFix({
      repoPath: tmpRepo,
      slug: 'demo_book',
      chapter: 'Ch02',
      category: 'P2',
      orig: '他擦拭了一下桌沿',
      revised: '他抹了一把桌沿',
      why: '去除书面双字动词膜',
    });
    assert.equal(fixRes.total, 1);
    const parsedLog = parseExpressionLog(tmpRepo, 'demo_book');
    assert.equal(parsedLog.total, 1);
    assert.equal(parsedLog.rows[0].revised, '他抹了一把桌沿');

    const cfg = readBookConfig(tmpRepo, 'demo_book');
    for (const tpl of ['A', 'A2', 'B', 'C', 'D', 'E1', 'E2', 'F', 'SELF_CHECK']) {
      const built = buildPrompt({
        repoPath: tmpRepo,
        slug: 'demo_book',
        bookConfig: cfg,
        template: tpl,
        chapterLabel: '第 2 章',
        tailText: ch1Final,
      });
      assert.ok(built.prompt.length > 30, `template ${tpl} should produce non-empty prompt`);
    }

    // Overwrite protection check
    const existingDesktopFile = path.join(tmpDesktop, 'ch02.md');
    fs.writeFileSync(existingDesktopFile, '桌面旧版本内容。\n\n保持原样。', 'utf-8');
    const guardRes = finalizeChapter({
      repoPath: tmpRepo,
      desktopExportDir: tmpDesktop,
      slug: 'demo_book',
      sourceRelPath: 'drafts/ch02_v1.md',
      targetFilename: 'ch02.md',
      alsoExportDesktop: true,
      overwriteDesktop: false,
    });
    assert.equal(guardRes.needsOverwriteConfirm, true, 'must require explicit confirm before overwriting desktop file');
    assert.equal(fs.readFileSync(existingDesktopFile, 'utf-8'), '桌面旧版本内容。\n\n保持原样。');

    const doneRes = finalizeChapter({
      repoPath: tmpRepo,
      desktopExportDir: tmpDesktop,
      slug: 'demo_book',
      sourceRelPath: 'drafts/ch02_v1.md',
      targetFilename: 'ch02.md',
      alsoExportDesktop: true,
      overwriteDesktop: true,
    });
    assert.equal(doneRes.needsOverwriteConfirm, false);
    assert.equal(fs.readFileSync(existingDesktopFile, 'utf-8'), ch2V1);

    // computeNextFinalSeq, renameBookAssetFile, splitAndSaveBookFile, deleteBookAssetFile
    saveBookFile(tmpRepo, 'demo_book', 'finals/009 - 旧名.md', '第一段正文。\n\n第二段正文。');
    assert.equal(computeNextFinalSeq(tmpRepo, 'demo_book').padded, '010');

    const ren = renameBookAssetFile(tmpRepo, 'demo_book', 'finals/009 - 旧名.md', '009 - 新章名');
    assert.equal(ren.newName, '009 - 新章名.md');
    assert.ok(fs.existsSync(path.join(tmpRepo, 'books', 'demo_book', 'finals', '009 - 新章名.md')));
    assert.throws(() => deleteBookAssetFile(tmpRepo, 'demo_book', 'story_bible.md'));

    const sp = splitAndSaveBookFile({
      repoPath: tmpRepo,
      slug: 'demo_book',
      sourceRelPath: 'finals/009 - 新章名.md',
      parts: [
        { filename: '009a - 上半.md', content: '第一段正文。' },
        { filename: '009b - 下半.md', content: '第二段正文。' },
      ],
      deleteSource: true,
    });
    assert.equal(sp.created.length, 2);
    assert.equal(sp.deletedSource, true);
    assert.ok(sp.sourceBackupContent.includes('第一段正文'));
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
    fs.rmSync(tmpDesktop, { recursive: true, force: true });
  }
});
