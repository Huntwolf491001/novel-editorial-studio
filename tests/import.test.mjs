import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { initBook, listBookFiles } from '../backend/core.mjs';
import {
  decodeTextBuffer,
  executeManuscriptImport,
  splitMergedManuscript,
} from '../backend/import.mjs';
import { DEFAULT_REPO_PATH } from '../backend/paths.mjs';

test('decodeTextBuffer decodes UTF-8 and BOM cleanly', () => {
  const utf8 = Buffer.from('雨夜旧街。\n灯亮了。', 'utf-8');
  assert.equal(decodeTextBuffer(utf8), '雨夜旧街。\n灯亮了。');

  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8]);
  assert.equal(decodeTextBuffer(bom), '雨夜旧街。\n灯亮了。');
});

test('splitMergedManuscript splits Chinese chapter headings cleanly and skips tiny TOC lines', () => {
  const text = [
    '第一章 雨夜来客',
    '第二章 车站暗号',
    '',
    '第一章 雨夜来客',
    '天刚黑透，巷口的路灯闪了两下。他把湿透的外套搭在椅背上，翻出压在箱底的那本旧账册。雨水沿着窗框往下滴，敲得铁皮棚砰砰作响。',
    '',
    '第二章 车站暗号',
    '次日清晨，老车站的铁门还没完全拉开。卖早点的推车停在风口里，白雾裹着油条香味往北边飘。他站在公告栏前扫了一眼时间表。',
    '',
    '番外：旧信封',
    '三年后整理书柜的时候，那封边缘泛黄的信又从夹层里滑了出来。火漆早就裂成两半，里头只剩一张折得很整齐的旧车票。',
  ].join('\n');

  const items = splitMergedManuscript(text);
  assert.equal(items.length, 3);
  assert.equal(items[0].title, '第一章 雨夜来客');
  assert.ok(items[0].content.includes('旧账册'));
  assert.equal(items[1].title, '第二章 车站暗号');
  assert.ok(items[1].content.includes('公告栏'));
  assert.equal(items[2].title, '番外：旧信封');
  assert.ok(items[2].content.includes('旧车票'));
});

test('executeManuscriptImport imports chapters, respects overwrite guard, assigns new volume, and blocks traversal', async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-import-test-'));
  try {
    for (const sub of ['config', 'scripts', 'templates']) {
      fs.cpSync(path.join(DEFAULT_REPO_PATH, sub), path.join(tmpRepo, sub), { recursive: true });
    }
    fs.mkdirSync(path.join(tmpRepo, 'books'), { recursive: true });

    await initBook({
      repoPath: tmpRepo,
      slug: 'imp_book',
      title: '导入测试书',
      packs: ['urban_realistic'],
      writerModel: 'Gemini',
      platform: '番茄小说',
    });

    const res1 = executeManuscriptImport({
      repoPath: tmpRepo,
      bookSlug: 'imp_book',
      targetGroup: 'finals',
      normalize: true,
      overwrite: false,
      newVolumeTitle: '第一卷 · 已写前文',
      items: [
        { filename: '001 - 开篇.md', content: '第一段。\r\n\r\n\r\n第二段。' },
        { filename: '../evil.md', content: 'hack' },
      ],
    });
    assert.equal(res1.imported.length, 1);
    assert.equal(res1.skipped.length, 1);
    assert.equal(res1.volumeConfig.volumes.length, 1);
    assert.equal(res1.volumeConfig.volumes[0].title, '第一卷 · 已写前文');

    const savedText = fs.readFileSync(
      path.join(tmpRepo, 'books', 'imp_book', 'finals', '001 - 开篇.md'),
      'utf-8'
    );
    assert.equal(savedText, '第一段。\n\n第二段。');

    // Duplicate without overwrite is skipped
    const res2 = executeManuscriptImport({
      repoPath: tmpRepo,
      bookSlug: 'imp_book',
      targetGroup: 'finals',
      overwrite: false,
      items: [{ filename: '001 - 开篇.md', content: '新内容' }],
    });
    assert.equal(res2.imported.length, 0);
    assert.equal(res2.skipped.length, 1);

    // Duplicate WITH overwrite replaces file
    const res3 = executeManuscriptImport({
      repoPath: tmpRepo,
      bookSlug: 'imp_book',
      targetGroup: 'finals',
      overwrite: true,
      items: [{ filename: '001 - 开篇.md', content: '覆盖后的内容。' }],
    });
    assert.equal(res3.imported.length, 1);
    const files = listBookFiles(tmpRepo, 'imp_book');
    assert.equal(files.finals.length, 1);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
