import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { appendStyleLearning } from '../backend/core.mjs';
import { parseStyleAnchors } from '../backend/prompts.mjs';

test('appendStyleLearning inserts sample & insights into style_anchors.md and deduplicates cleanly', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-learning-test-'));
  try {
    const bookDir = path.join(tmpRepo, 'books', 'demo');
    fs.mkdirSync(bookDir, { recursive: true });
    fs.writeFileSync(
      path.join(bookDir, 'style_anchors.md'),
      [
        '# 测试书文风锚点（Style Anchors）',
        '',
        '---',
        '',
        '## 一、监制认可的标杆样文',
        '',
        '### 标杆 A：原有样段',
        '```text',
        '他拉开门，屋里一股潮湿的铁锈味，墙角滴水不停。',
        '```',
        '',
        '---',
        '',
        '## 二、正向常驻写作锚点（Positive Anchors）',
        '',
        '1. **短句收尾**：动作演完立刻收笔，不做旁白总结。',
        '',
      ].join('\n'),
      'utf-8'
    );

    const sampleText =
      '他把茶杯放在桌沿上，指腹擦过杯口那道细小的缺口，没再接话。\n\n窗外雨点砸在铁皮雨棚上，一下一下，屋里的旧挂钟刚好走到十二点十分，秒针跳过去时发出很轻的一声脆响。';

    const first = appendStyleLearning({
      repoPath: tmpRepo,
      slug: 'demo',
      chapterKey: 'Ch03',
      insights: ['多用日常物件承接沉默停顿，少写直接的情绪标签词'],
      sample: { title: '沉默留白', text: sampleText },
    });

    assert.equal(first.insightsAdded.length, 1);
    assert.equal(first.sampleAdded, '沉默留白');

    const parsed = parseStyleAnchors(tmpRepo, 'demo');
    assert.equal(parsed.samples.length, 2);
    assert.ok(parsed.samples[1].title.includes('Ch03'));
    assert.ok(parsed.samples[1].text.includes('旧挂钟刚好走到十二点十分'));
    assert.ok(parsed.anchorsText.includes('多用日常物件承接沉默停顿'));

    // Deduplication on repeat call
    const second = appendStyleLearning({
      repoPath: tmpRepo,
      slug: 'demo',
      chapterKey: 'Ch03',
      insights: ['多用日常物件承接沉默停顿，少写直接的情绪标签词'],
      sample: { title: '沉默留白', text: sampleText },
    });
    assert.equal(second.insightsAdded.length, 0);
    assert.equal(second.sampleAdded, '');
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
