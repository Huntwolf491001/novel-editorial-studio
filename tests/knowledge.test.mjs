import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { initBook, runPrescan } from '../backend/core.mjs';
import {
  createKnowledgeBase,
  deleteKbDoc,
  deleteKnowledgeBase,
  exportBookKnowledgeBundle,
  getBookKnowledgeOverview,
  getBookMountedKbs,
  listKbDocs,
  listKnowledgeBases,
  NOTEBOOK_PACK_FILENAME,
  readKbDoc,
  retrieveKnowledgeContext,
  saveKbDoc,
  setBookMountedKbs,
} from '../backend/knowledge.mjs';
import { DEFAULT_REPO_PATH } from '../backend/paths.mjs';

test('knowledge base CRUD, mounting, prescan compatibility, retrieval, and notebook export in isolated temp repo', async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-kb-test-'));
  try {
    for (const sub of ['config', 'scripts', 'templates']) {
      fs.cpSync(path.join(DEFAULT_REPO_PATH, sub), path.join(tmpRepo, sub), { recursive: true });
    }
    fs.mkdirSync(path.join(tmpRepo, 'books'), { recursive: true });

    // Reading non-existent knowledge/ must NOT create it
    assert.deepEqual(listKnowledgeBases(tmpRepo), []);
    assert.equal(fs.existsSync(path.join(tmpRepo, 'knowledge')), false);

    // Init book
    await initBook({
      repoPath: tmpRepo,
      slug: 'kb_book',
      title: '知识库测试书',
      packs: ['mystery_thriller'],
      writerModel: 'Gemini',
      platform: '番茄小说',
    });

    // Create two global KBs
    const kb1 = createKnowledgeBase(tmpRepo, {
      slug: 'forensic_basics',
      name: '刑侦法医常识',
      description: '尸检与现场勘查流程',
      tags: '刑侦,法医',
    });
    assert.equal(kb1.slug, 'forensic_basics');
    saveKbDoc(
      tmpRepo,
      'global',
      'forensic_basics',
      '现场勘查规范.md',
      '## 痕检流程\n\n进入案发现场必须先穿戴鞋套与双层手套，拍照固定门锁与血迹位置。\n\n## 尸斑与死亡时间\n\n尸斑在死后二至四小时开始显现，按压褪色提示尚未完全固定。'
    );

    createKnowledgeBase(tmpRepo, {
      slug: 'unrelated_kb',
      name: '修仙境界',
      description: '不应被未挂载的书检索到',
    });
    saveKbDoc(tmpRepo, 'global', 'unrelated_kb', '境界.md', '筑基、金丹、元婴。');

    // Path traversal & reserved filename must be rejected
    assert.throws(() => saveKbDoc(tmpRepo, 'global', 'forensic_basics', '../evil.md', 'x'));
    assert.throws(() => saveKbDoc(tmpRepo, 'global', 'forensic_basics', 'kb.json', 'x'));
    assert.throws(() => saveKbDoc(tmpRepo, 'book', 'kb_book', NOTEBOOK_PACK_FILENAME, 'x'));

    // Mount only forensic_basics
    const mounted = setBookMountedKbs(tmpRepo, 'kb_book', ['forensic_basics', 'nonexistent_kb']);
    assert.deepEqual(mounted, ['forensic_basics']);
    assert.deepEqual(getBookMountedKbs(tmpRepo, 'kb_book'), ['forensic_basics']);

    // Verify prescan.py still succeeds cleanly with knowledge_bases in book_config.json
    const sampleChapter = path.join(tmpRepo, 'books', 'kb_book', 'drafts', 'ch01_raw.md');
    fs.writeFileSync(sampleChapter, '他推开房门，戴上手套查看门锁上的划痕。\n\n屋里只有一股潮湿的木头味。', 'utf-8');
    const scan = await runPrescan({ repoPath: tmpRepo, slug: 'kb_book', relPath: 'drafts/ch01_raw.md', historyRelPaths: [] });
    assert.ok(scan.report.metrics.cjk_chars > 10);

    // Book private KB doc
    saveKbDoc(
      tmpRepo,
      'book',
      'kb_book',
      '青石巷地图.md',
      '## 巷口结构\n\n青石巷北口连着老邮局，南口是废铁回收站，巷尾第三户门口挂着铜铃。'
    );

    const overview = getBookKnowledgeOverview(tmpRepo, 'kb_book');
    assert.equal(overview.activeSummary.mountedGlobalCount, 1);
    assert.equal(overview.activeSummary.privateDocCount, 1);
    assert.equal(overview.activeSummary.totalDocs, 2);

    // Smart retrieval must prioritize matching mounted KB & private docs, ignore unmounted KB
    const ret = retrieveKnowledgeContext({
      repoPath: tmpRepo,
      bookSlug: 'kb_book',
      queryText: '青石巷尸斑死亡时间和血迹拍照流程',
      maxChars: 1500,
      maxChunks: 5,
    });
    assert.ok(ret.promptBlock.includes('尸斑'));
    assert.ok(ret.promptBlock.includes('青石巷'));
    assert.ok(!ret.promptBlock.includes('元婴'), 'unmounted KB must never leak into retrieval');

    // Export Gemini Notebook source pack
    const exp = exportBookKnowledgeBundle({ repoPath: tmpRepo, bookSlug: 'kb_book', includeLivingDocs: true });
    assert.equal(exp.ok, true);
    assert.equal(exp.filename, NOTEBOOK_PACK_FILENAME);
    assert.ok(fs.existsSync(exp.filePath));
    const packText = fs.readFileSync(exp.filePath, 'utf-8');
    assert.ok(packText.includes('刑侦法医常识'));
    assert.ok(packText.includes('青石巷地图.md'));
    assert.ok(packText.includes('story_bible.md'));
    assert.ok(!packText.includes('元婴'));

    // Generated _gemini_notebook_pack.md MUST be excluded from listing & retrieval
    const privList = listKbDocs(tmpRepo, 'book', 'kb_book');
    assert.equal(privList.length, 1);
    assert.equal(privList[0].name, '青石巷地图.md');

    // Read & delete doc
    const docRead = readKbDoc(tmpRepo, 'global', 'forensic_basics', '现场勘查规范.md');
    assert.ok(docRead.content.includes('痕检流程'));
    deleteKbDoc(tmpRepo, 'global', 'forensic_basics', '现场勘查规范.md');
    assert.equal(listKbDocs(tmpRepo, 'global', 'forensic_basics').length, 0);

    // Deleting global KB must clean up book_config.json reference
    deleteKnowledgeBase(tmpRepo, 'forensic_basics');
    assert.deepEqual(getBookMountedKbs(tmpRepo, 'kb_book'), []);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
