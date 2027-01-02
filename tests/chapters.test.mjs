import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildChapterTree,
  computeNextChapterKey,
  detectNewChapterIntent,
  extractChapterNumberFromText,
  formatDraftVersionLabel,
  parseChineseNumber,
  resolveDraftTargetChapterKey,
} from '../backend/chapters.mjs';
import { deriveChapterKey } from '../backend/format.mjs';

test('buildChapterTree defaults to FINAL when present and nests drafts underneath', () => {
  const files = {
    finals: [
      { name: '194 - 番外：开篇.md', relPath: 'finals/194 - 番外：开篇.md', group: 'final', chapterKey: 'ch194', cjkChars: 5400, bytes: 100, mtimeMs: 1000 },
      { name: '195 - 番外：进阶.md', relPath: 'finals/195 - 番外：进阶.md', group: 'final', chapterKey: 'ch195', cjkChars: 4800, bytes: 100, mtimeMs: 2000 },
    ],
    drafts: [
      { name: 'ch195_raw.md', relPath: 'drafts/ch195_raw.md', group: 'draft', chapterKey: 'ch195', cjkChars: 4700, bytes: 100, mtimeMs: 1500 },
      { name: 'ch195_v1.md', relPath: 'drafts/ch195_v1.md', group: 'draft', chapterKey: 'ch195', cjkChars: 4780, bytes: 100, mtimeMs: 1800 },
      { name: 'ch07_raw.md', relPath: 'drafts/ch07_raw.md', group: 'draft', chapterKey: 'ch07', cjkChars: 2200, bytes: 100, mtimeMs: 3000 },
      { name: 'ch07_v1.md', relPath: 'drafts/ch07_v1.md', group: 'draft', chapterKey: 'ch07', cjkChars: 2300, bytes: 100, mtimeMs: 3100 },
    ],
  };

  const tree = buildChapterTree(files, {});
  assert.equal(tree.length, 3);
  assert.equal(tree[0].status, 'draft');
  assert.equal(tree[0].defaultFile.name, 'ch07_v1.md');
  assert.equal(tree[0].versions.length, 2);

  assert.equal(tree[1].status, 'final');
  assert.equal(tree[1].defaultFile.name, '195 - 番外：进阶.md');
  assert.deepEqual(
    tree[1].versions.map((v) => v.name),
    ['195 - 番外：进阶.md', 'ch195_v1.md', 'ch195_raw.md']
  );

  // Explicit chapterLink attaches draft group to a differently named final
  const linkedTree = buildChapterTree(files, { ch07: '194 - 番外：开篇.md' });
  assert.equal(linkedTree.length, 2);
  const f194 = linkedTree.find((b) => b.defaultFile.name === '194 - 番外：开篇.md');
  assert.equal(f194.versions.length, 3);
});

test('deriveChapterKey normalizes chapter naming variants and computeNextChapterKey advances cleanly', () => {
  assert.equal(deriveChapterKey('001 - 开篇.md'), 'ch01');
  assert.equal(deriveChapterKey('ch01_raw.md'), 'ch01');
  assert.equal(deriveChapterKey('ch001_v2.md'), 'ch01');
  assert.equal(deriveChapterKey('1.md'), 'ch01');
  assert.equal(deriveChapterKey('第1章.md'), 'ch01');
  assert.equal(deriveChapterKey('201 - 终章.md'), 'ch201');
  assert.equal(deriveChapterKey('ch07_a_v1.md'), 'ch07_a');

  const next = computeNextChapterKey({
    finals: [{ name: '201 - 终章.md', chapterKey: 'ch201' }],
    drafts: [{ name: 'ch195_v1.md', chapterKey: 'ch195' }],
  });
  assert.equal(next.num, 202);
  assert.equal(next.chapterKey, 'ch202');
  assert.equal(next.label, '第 202 章');

  assert.equal(formatDraftVersionLabel('ch01_raw.md'), '初稿 (raw)');
  assert.equal(formatDraftVersionLabel('ch01_v3.md'), '第 3 稿 (v3)');
});

test('buildChapterTree includes outline-only planned chapters while computeNextChapterKey ignores them', () => {
  const files = {
    finals: [],
    drafts: [],
    outlines: [
      { name: 'ch01.md', relPath: 'outlines/ch01.md', group: 'outline', chapterKey: 'ch01', cjkChars: 180, bytes: 300, mtimeMs: 1000 },
      { name: 'ch02.md', relPath: 'outlines/ch02.md', group: 'outline', chapterKey: 'ch02', cjkChars: 200, bytes: 320, mtimeMs: 1001 },
    ],
  };
  const tree = buildChapterTree(files, {});
  assert.equal(tree.length, 2);
  assert.equal(tree[0].status, 'planned');
  assert.equal(tree[0].chapterKey, 'ch01');
  assert.equal(tree[1].status, 'planned');
  assert.equal(tree[1].chapterKey, 'ch02');

  const next = computeNextChapterKey(files);
  assert.equal(next.num, 1);
  assert.equal(next.chapterKey, 'ch01');
});

test('parseChineseNumber, extractChapterNumberFromText, detectNewChapterIntent, and resolveDraftTargetChapterKey work cleanly', () => {
  assert.equal(parseChineseNumber('二'), 2);
  assert.equal(parseChineseNumber('十'), 10);
  assert.equal(parseChineseNumber('十二'), 12);
  assert.equal(parseChineseNumber('二十三'), 23);
  assert.equal(parseChineseNumber('一百零二'), 102);
  assert.equal(parseChineseNumber('15'), 15);

  assert.deepEqual(extractChapterNumberFromText('第二章 雨夜敲门\n\n他推开门。'), { num: 2, chapterKey: 'ch02' });
  assert.deepEqual(extractChapterNumberFromText('# 第 12 章：暗潮\n\n正文。'), { num: 12, chapterKey: 'ch12' });
  assert.deepEqual(extractChapterNumberFromText('Chapter 5\n\n正文。'), { num: 5, chapterKey: 'ch05' });
  assert.equal(extractChapterNumberFromText('普通的开头一句话，没有章节标题。'), null);

  assert.deepEqual(detectNewChapterIntent('帮我写下一章'), { isNewChapter: true, explicitNum: null, explicitKey: '' });
  assert.deepEqual(detectNewChapterIntent('开始写第二章吧'), { isNewChapter: true, explicitNum: 2, explicitKey: 'ch02' });
  assert.deepEqual(detectNewChapterIntent('起草第 12 章'), { isNewChapter: true, explicitNum: 12, explicitKey: 'ch12' });
  assert.equal(detectNewChapterIntent('修改一下第二章第三段').isNewChapter, false);
  assert.equal(detectNewChapterIntent('分析第二章伏笔').isNewChapter, false);

  const files = {
    finals: [{ name: '001 - 开篇.md', chapterKey: 'ch01' }],
    drafts: [{ name: 'ch02_raw.md', chapterKey: 'ch02' }],
  };
  assert.deepEqual(
    resolveDraftTargetChapterKey({ files, requestedKey: 'ch01', userRequest: '帮我写下一章', isCurrentFinal: true }),
    { chapterKey: 'ch03', isNewChapter: true, reason: 'auto_advance' }
  );
  assert.deepEqual(
    resolveDraftTargetChapterKey({ files, requestedKey: 'ch02', draftText: '第三章 旧屋灯光\n\n正文内容。' }),
    { chapterKey: 'ch03', isNewChapter: true, reason: 'draft_heading' }
  );
  assert.deepEqual(
    resolveDraftTargetChapterKey({ files, requestedKey: 'ch02', draftText: '对第二章某一段的小幅润色修改。' }),
    { chapterKey: 'ch02', isNewChapter: false, reason: 'same_chapter' }
  );
});

test('buildChapterTree formats final chapter titles consistently and never falls back to ch01', () => {
  assert.equal(deriveChapterKey('第一章 钓鱼翻车.md'), 'ch01');
  const tree = buildChapterTree({
    finals: [
      { name: '001.md', relPath: 'finals/001.md', group: 'final', chapterKey: 'ch01', mtimeMs: 1000 },
      { name: '002 - 钓鱼翻车.md', relPath: 'finals/002 - 钓鱼翻车.md', group: 'final', chapterKey: 'ch02', mtimeMs: 1001 },
      { name: 'ch03.md', relPath: 'finals/ch03.md', group: 'final', chapterKey: 'ch03', mtimeMs: 1002 },
      { name: '第四章 旧钟停摆.md', relPath: 'finals/第四章 旧钟停摆.md', group: 'final', chapterKey: 'ch04', mtimeMs: 1003 },
      { name: '序章.md', relPath: 'finals/序章.md', group: 'final', chapterKey: '序章', mtimeMs: 1004 },
    ],
    drafts: [],
  });
  const byRel = Object.fromEntries(tree.map((b) => [b.defaultFile.name, b]));
  assert.equal(byRel['001.md'].title, '第 1 章');
  assert.equal(byRel['002 - 钓鱼翻车.md'].title, '第 2 章 · 钓鱼翻车');
  assert.equal(byRel['ch03.md'].title, '第 3 章');
  assert.equal(byRel['第四章 旧钟停摆.md'].title, '第四章 旧钟停摆');
  assert.equal(byRel['第四章 旧钟停摆.md'].sortOrder, 4);
  assert.equal(byRel['序章.md'].title, '序章');
});
