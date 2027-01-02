import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-cocreate-state-'));
process.env.NOVEL_STUDIO_DATA_DIR = tmpStateDir;

const {
  materializeBookBlueprint,
  readBookMustHaveScenes,
  rescheduleMustHaveScenes,
  runCocreateTurn,
  saveBookMustHaveScenes,
  scaffoldBookStructure,
} = await import('../backend/cocreate.mjs');
const { listPacks, listStylePacks, resolveBookPackBundle, updateBookPacksAndConfig } = await import('../backend/packs.mjs');
const { DEFAULT_REPO_PATH } = await import('../backend/paths.mjs');
const { readBookMemory } = await import('../backend/memory.mjs');

test('3-tier packs, style micro-samples, strict audit separation, and 4-step co-creation flow', async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-cocreate-repo-'));
  try {
    for (const sub of ['config', 'scripts', 'templates']) {
      fs.cpSync(path.join(DEFAULT_REPO_PATH, sub), path.join(tmpRepo, sub), { recursive: true });
    }
    fs.mkdirSync(path.join(tmpRepo, 'books'), { recursive: true });

    const packs = listPacks(tmpRepo);
    const styles = listStylePacks(tmpRepo);
    assert.equal(packs.length, 12);
    assert.equal(styles.length, 5);

    const bundle = resolveBookPackBundle(tmpRepo, {
      packs: ['furry_beastfolk', 'bl_dual_lead', 'tomato_webnovel'],
      style_pack: 'delicate_lyrical',
    });
    assert.ok(bundle.writerGuidanceBlock.includes('双主角'));
    assert.ok(bundle.writerGuidanceBlock.includes('细腻阴柔抒情'));
    assert.ok(bundle.auditChecklistBlock.includes('防写歪'));
    assert.ok(!bundle.writerGuidanceBlock.includes('防写歪'), 'anti-drift MUST stay out of writer guidance');
    assert.ok(bundle.coldStartSample && bundle.coldStartSample.text.length > 60);
    assert.ok(bundle.cocreateQuestions.length >= 4);

    // Mock co-creation turn
    let capturedChatPrompt = '';
    const turn = await runCocreateTurn({
      repoPath: tmpRepo,
      agyRunner: async ({ prompt }) => {
        capturedChatPrompt = prompt;
        return { text: '好的，建议从两人被迫同住一间旧屋切入。', sessionId: 'cc1' };
      },
      title: '共创测试书',
      packs: ['bl_dual_lead', 'tomato_webnovel'],
      stylePack: 'delicate_lyrical',
      premise: '双男主悬疑搭档',
      mustHaveScenes: [{ placement: '第一卷高潮', detail: '停电夜两人背靠背修旧台灯时漏出真身份' }],
      userMessage: '先帮我梳理黄金三章',
    });
    assert.equal(turn.ok, true);
    assert.ok(capturedChatPrompt.includes('双男主关系张力'));
    assert.ok(capturedChatPrompt.includes('饺子醋'));
    assert.ok(capturedChatPrompt.includes('旧台灯'));

    // Materialize full book blueprint with multi-volume scaffolding & mustHaveSchedule
    const multiOutlines = Array.from({ length: 8 }, (_, idx) => ({
      chapterKey: `ch${idx + 1}`,
      volumeId: idx < 4 ? 'vol_1' : 'vol_2',
      title: `第 ${idx + 1} 章`,
      content: `# ch${String(idx + 1).padStart(2, '0')} 细纲\n- 本章核心冲突与钩子。`,
    }));
    const mat = await materializeBookBlueprint({
      repoPath: tmpRepo,
      slug: 'cocreate_demo',
      title: '共创测试书',
      packs: ['bl_dual_lead', 'tomato_webnovel'],
      stylePack: 'delicate_lyrical',
      writerModel: 'Gemini',
      platform: '番茄小说',
      premise: '双男主悬疑搭档',
      mustHaveScenes: [{ placement: '第一卷高潮', detail: '停电夜两人背靠背修旧台灯时漏出真身份' }],
      autoScaffoldChapters: true,
      directBlueprint: {
        oneLinePitch: '旧物修复师与基层干警因一桩失窃案被迫搭档',
        tone: '克制拉扯、现实冷峻',
        requiredNames: ['阿林', '陆哥'],
        requiredTerms: ['旧钟楼'],
        mustHaveSchedule: [
          { scene: '停电夜修旧台灯漏真身份', targetVolume: '第一卷', targetChapter: 'ch04', setup: 'ch01先埋台灯暗纹' },
        ],
        volumes: [
          { id: 'vol_1', title: '第一卷 · 旧钟停摆' },
          { id: 'vol_2', title: '第二卷 · 雨夜追踪' },
        ],
        storyBibleExtra: '## 主线\n追查旧钟楼失窃案。',
        characterVoicesExtra: '### 【阿林】（修复师）\n- 声纹：轻声克制，爱抓细节。',
        outlines: multiOutlines,
        initialMemory: {
          currentTime: '雨夜八点',
          currentLocation: '旧物铺',
          activeCast: ['阿林', '陆哥'],
          foreshadowing: [{ id: 'F01', summary: '座钟里的湿车票', status: 'open', doNotReveal: '车票日期是三天后' }],
        },
      },
    });
    assert.equal(mat.ok, true);
    assert.equal(mat.volumeCount, 2);
    assert.equal(mat.plannedChapterCount, 8);
    assert.ok(mat.createdFiles.includes('volumes.json'));
    assert.ok(mat.createdFiles.includes('outlines/ch01.md'));
    assert.ok(mat.createdFiles.includes('outlines/ch08.md'));
    assert.ok(mat.createdFiles.includes('memory/state.json'));
    assert.ok(fs.existsSync(mat.notebookPackPath));

    const bibleText = fs.readFileSync(path.join(tmpRepo, 'books', 'cocreate_demo', 'story_bible.md'), 'utf-8');
    assert.ok(bibleText.includes('饺子醋'));
    assert.ok(bibleText.includes('ch01先埋台灯暗纹'));

    const mem = readBookMemory(tmpRepo, 'cocreate_demo');
    assert.equal(mem.currentLocation, '旧物铺');
    assert.equal(mem.foreshadowing[0].id, 'F01');

    // Update existing book's packs & style pack losslessly (append missing scaffolding only)
    const up1 = updateBookPacksAndConfig(tmpRepo, 'cocreate_demo', {
      packs: ['furry_beastfolk', 'bl_dual_lead', 'tomato_webnovel'],
      stylePack: 'crisp_realist',
      requiredNames: ['阿林', '陆哥'],
      appendMissingScaffolding: true,
    });
    assert.equal(up1.ok, true);
    assert.equal(up1.config.style_pack, 'crisp_realist');
    assert.ok(up1.appendedSections.includes('物种生理与日常器物适配表'));
    const bibleAfter = fs.readFileSync(path.join(tmpRepo, 'books', 'cocreate_demo', 'story_bible.md'), 'utf-8');
    assert.ok(bibleAfter.includes('追查旧钟楼失窃案'), 'must preserve existing story_bible content');
    assert.ok(bibleAfter.includes('物种生理与日常器物适配表'));

    // Repeat call should NOT duplicate appended section
    const up2 = updateBookPacksAndConfig(tmpRepo, 'cocreate_demo', {
      packs: ['furry_beastfolk', 'bl_dual_lead', 'tomato_webnovel'],
      stylePack: 'crisp_realist',
      appendMissingScaffolding: true,
    });
    assert.equal(up2.appendedSections.length, 0);

    // Existing-book Must-Have "饺子醋" CRUD & AI reschedule
    const readScenes = readBookMustHaveScenes(tmpRepo, 'cocreate_demo');
    assert.equal(readScenes.length, 1);
    assert.ok(readScenes[0].detail.includes('台灯'));

    const savedScenes = saveBookMustHaveScenes(tmpRepo, 'cocreate_demo', [
      ...readScenes,
      { placement: '后续卷伏笔', detail: '雨夜归还旧钟钥匙', done: false },
    ]);
    assert.equal(savedScenes.length, 2);

    const resched = await rescheduleMustHaveScenes({
      repoPath: tmpRepo,
      slug: 'cocreate_demo',
      items: savedScenes,
      directSchedule: [
        { index: 1, targetVolume: '第二卷', targetChapter: 'ch09', setup: 'ch05先提到钥匙缺齿' },
      ],
    });
    assert.equal(resched.ok, true);
    assert.equal(resched.scheduledCount, 1);
    const bibleAfterSched = fs.readFileSync(path.join(tmpRepo, 'books', 'cocreate_demo', 'story_bible.md'), 'utf-8');
    assert.ok(bibleAfterSched.includes('追查旧钟楼失窃案'), 'must preserve rest of story_bible');
    assert.ok(bibleAfterSched.includes('ch05先提到钥匙缺齿'));

    // Existing-book non-destructive batch volume & planned outline scaffolding
    const scaf = await scaffoldBookStructure({
      repoPath: tmpRepo,
      slug: 'cocreate_demo',
      mode: 'new_volume',
      newVolumeTitle: '第三卷 · 尘埃落定',
      startChapter: 8,
      chapterCount: 3,
      overwriteExistingOutlines: false,
      directPlan: {
        outlines: [
          { chapterKey: 'ch08', title: '第 8 章', content: '# ch08 覆盖测试' },
          { chapterKey: 'ch09', title: '第 9 章', content: '# ch09 细纲\n- 回收旧钟钥匙' },
          { chapterKey: 'ch10', title: '第 10 章', content: '# ch10 细纲\n- 第三卷收尾' },
        ],
        storyBibleAppend: '第三卷完成所有伏笔回收。',
      },
    });
    assert.equal(scaf.ok, true);
    assert.equal(scaf.skippedOutlines.length, 1);
    assert.ok(scaf.skippedOutlines.includes('outlines/ch08.md'));
    assert.equal(scaf.createdOutlines.length, 2);
    assert.ok(scaf.volumeConfig.volumes.some((v) => v.title.includes('第三卷')));
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
