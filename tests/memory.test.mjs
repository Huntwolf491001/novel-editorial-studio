import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { exportBookKnowledgeBundle } from '../backend/knowledge.mjs';
import {
  buildSmartContextForChapter,
  mergeMemoryUpdate,
  readBookMemory,
} from '../backend/memory.mjs';

test('memory engine: smart recall prevents 2200-char truncation and exports into Gemini notebook pack', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-memory-test-'));
  try {
    const bookDir = path.join(tmpRepo, 'books', 'long_novel');
    fs.mkdirSync(bookDir, { recursive: true });
    fs.writeFileSync(
      path.join(bookDir, 'book_config.json'),
      JSON.stringify({ slug: 'long_novel', title: '长篇测试', packs: ['urban_realistic'], knowledge_bases: [] }, null, 2),
      'utf-8'
    );

    // 15,000+ char story_bible.md whose critical timeline & open foreshadowing sit at the END
    const filler = '这里是早年背景与城市街区介绍，篇幅较长用于测试智能分节召回是否会截断末尾状态。'.repeat(240);
    const bible = [
      '# 故事圣经',
      '',
      '## 1. 作品定位与核心卖点',
      '- 写实悬疑长篇。',
      '',
      '## 2. 长期主线大纲',
      filler,
      '',
      '## 6. 时间线、道具与伤势追踪表',
      '| 章节 | 故事内时间 | 地点 | 关键道具与银钱去向 | 角色伤势 |',
      '| :--- | :--- | :--- | :--- | :--- |',
      '| Ch01 | 第一天 | 城南 | 旧钥匙一把 | 无 |',
      '| Ch42 | 第十五天夜 | 旧车站 | **黑色皮箱仍在阿林手里** | 左肩擦伤 |',
      '',
      '## 7. 伏笔追踪表',
      '| 编号 | 伏笔内容 | 埋设章 | 预定回收 | 禁止提前泄露 | 状态 |',
      '| :--- | :--- | :--- | :--- | :--- | :--- |',
      '| F01 | 旧报纸夹层 | Ch02 | Ch10 | — | 已回收 |',
      '| F19 | **站台钟停在三点一刻** | Ch38 | Ch60 | 幕后另有其人 | 未回收 |',
    ].join('\n');
    fs.writeFileSync(path.join(bookDir, 'story_bible.md'), bible, 'utf-8');

    // 5 characters where the 5th appears in the current scene
    const chars = [1, 2, 3, 4, 5].map((n) => {
      const name = n === 5 ? '周老五' : `角色${n}`;
      return `### 【${name}】\n- 声纹：${name}的说话方式${'测试描述'.repeat(60)}`;
    });
    fs.writeFileSync(path.join(bookDir, 'character_voices.md'), `# 角色声纹\n\n${chars.join('\n\n')}\n`, 'utf-8');

    // Merge structured memory update
    const merged = mergeMemoryUpdate(tmpRepo, 'long_novel', 'ch42', {
      currentTime: '第十五天夜',
      currentLocation: '旧车站候车厅',
      activeCast: ['阿林', '周老五'],
      characterStates: [{ name: '阿林', location: '旧车站', injuries: '左肩擦伤', inventory: '黑色皮箱' }],
      foreshadowing: [{ id: 'F19', summary: '站台钟停在三点一刻', status: 'open', doNotReveal: '幕后另有其人' }],
      chapterSummary: { title: '停摆的钟', summary: '阿林在旧车站拿到黑色皮箱并遇见周老五', cost: '左肩擦伤', hook: '站台钟停在三点一刻' },
    });
    assert.equal(merged.updated, true);

    const readBack = readBookMemory(tmpRepo, 'long_novel');
    assert.equal(readBack.chapterSummaries.length, 1);
    assert.equal(readBack.foreshadowing[0].id, 'F19');

    const smart = buildSmartContextForChapter({
      repoPath: tmpRepo,
      slug: 'long_novel',
      chapterKey: 'ch43',
      queryText: '周老五走过来问黑色皮箱的事',
    });
    assert.ok(smart.bibleBlock.includes('黑色皮箱仍在阿林手里'), 'must keep timeline table tail');
    assert.ok(smart.bibleBlock.includes('站台钟停在三点一刻'), 'must keep open foreshadowing');
    assert.ok(!smart.bibleBlock.includes('旧报纸夹层'), 'should skip paid-off foreshadowing');
    assert.ok(smart.voicesBlock.includes('周老五'), 'must recall scene-present 5th character');
    assert.ok(smart.detectedCharacterNames.includes('周老五'));
    assert.ok(smart.memoryBlock.includes('停摆的钟'));

    const bundle = exportBookKnowledgeBundle({ repoPath: tmpRepo, bookSlug: 'long_novel', includeLivingDocs: true });
    const bundleText = fs.readFileSync(bundle.filePath, 'utf-8');
    assert.ok(bundleText.includes('滚动剧情脉络与硬状态记忆'));
    assert.ok(bundleText.includes('站台钟停在三点一刻'));
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
