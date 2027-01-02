import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-relay-state-'));
process.env.NOVEL_STUDIO_DATA_DIR = tmpStateDir;

const { initBook } = await import('../backend/core.mjs');
const { createKnowledgeBase, saveKbDoc, setBookMountedKbs } = await import('../backend/knowledge.mjs');
const { DEFAULT_REPO_PATH } = await import('../backend/paths.mjs');
const { createRelayOrchestrator } = await import('../backend/relay.mjs');
const { saveState } = await import('../backend/state.mjs');

test('relay Flow A (prompt -> Gemini -> prescan -> audit) and Flow B (NEEDS_FIX -> PASS -> finalize)', async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-relay-test-'));
  const tmpDesktop = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-relay-desk-'));
  try {
    for (const sub of ['config', 'scripts', 'templates']) {
      fs.cpSync(path.join(DEFAULT_REPO_PATH, sub), path.join(tmpRepo, sub), { recursive: true });
    }
    fs.mkdirSync(path.join(tmpRepo, 'books'), { recursive: true });

    await initBook({
      repoPath: tmpRepo,
      slug: 'relay_book',
      title: '接力测试书',
      packs: ['urban_realistic'],
      writerModel: 'Gemini',
      platform: '番茄小说',
    });

    saveState({
      version: 2,
      repoPath: tmpRepo,
      desktopExportDir: tmpDesktop,
      activeBook: 'relay_book',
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

    const events = [];
    let agyCallCount = 0;
    const mockAgy = async ({ prompt }) => {
      agyCallCount++;
      if (agyCallCount === 1) {
        assert.ok(prompt.includes('监制需求'));
        return {
          text: '<WRITER_PROMPT>写一段男主推门进屋发现旧信封的场景，用干脆日常动词。</WRITER_PROMPT><CLEAN_CHAT>true</CLEAN_CHAT>',
          sessionId: 'ag_sess_1',
        };
      }
      if (agyCallCount === 2) {
        assert.ok(prompt.includes('prescan.py'));
        return {
          text: '分级：L1。\n<REVISED_TEXT>他推门进屋，抹了一把桌上的灰。\n\n桌角压着一封旧信。</REVISED_TEXT>\n<EDIT_NOTES>[{"orig":"擦拭了一下桌上的灰","revised":"抹了一把桌上的灰","category":"P2","reason":"去除书面双字动词"}]</EDIT_NOTES>',
          sessionId: 'ag_sess_1',
        };
      }
      if (agyCallCount === 3) {
        return {
          text: '<VERDICT>NEEDS_FIX</VERDICT>\n<REVISED_TEXT>他推门进屋，抹了一把桌上的灰。\n\n桌角压着一封已经拆开的旧信。</REVISED_TEXT>\n<EDIT_NOTES>[{"orig":"一封旧信","revised":"一封已经拆开的旧信","category":"护栏","reason":"上章已拆封，需保持状态延续"}]</EDIT_NOTES>',
          sessionId: 'ag_sess_1',
        };
      }
      return {
        text: '<VERDICT>PASS</VERDICT>\n<LEARNED_FIXES>[{"category":"P2","orig":"擦拭了一下桌上的灰","revised":"抹了一把桌上的灰","why":"去书面膜"}]</LEARNED_FIXES>',
        sessionId: 'ag_sess_1',
      };
    };

    const mockGemini = async ({ prompt }) => {
      assert.ok(prompt.includes('推门进屋'));
      return {
        text: '他推门进屋，擦拭了一下桌上的灰。\n\n桌角压着一封旧信。',
        model: 'mock-gemini',
        sessionId: 'gm_sess_1',
      };
    };

    const relay = createRelayOrchestrator({
      broadcast: (event, payload) => events.push({ event, payload }),
      agyRunner: mockAgy,
      geminiRunner: mockGemini,
    });

    // Flow A
    const flowA = await relay.startDraftRelay({
      book: 'relay_book',
      chapterKey: 'ch01',
      userRequest: '男主回家发现旧信',
    });
    assert.equal(flowA.ok, true);
    assert.equal(flowA.rawRelPath, 'drafts/ch01_raw.md');
    assert.equal(flowA.revisedRelPath, 'drafts/ch01_v1.md');
    assert.ok(events.some((e) => e.event === 'editor-load'));

    // Flow B round 1: NEEDS_FIX (must preserve targetFinalFilename!)
    const rev1 = await relay.submitUserReview({
      book: 'relay_book',
      chapterKey: 'ch01',
      content: flowA.content,
      prevRelPath: flowA.rawRelPath,
      targetFinalFilename: '001 - 旧信.md',
    });
    assert.equal(rev1.verdict, 'NEEDS_FIX');
    assert.equal(rev1.targetFinalFilename, '001 - 旧信.md');
    const revEvt = events.find((e) => e.event === 'review-revisions');
    assert.ok(revEvt && revEvt.payload.targetFinalFilename === '001 - 旧信.md');
    const modHunk = rev1.diff.hunks.find((h) => h.type === 'modified');
    assert.ok(modHunk && modHunk.reason.includes('拆封'));

    // Flow B round 2: PASS -> finalizes into finals/001 - 旧信.md
    const rev2 = await relay.submitUserReview({
      book: 'relay_book',
      chapterKey: 'ch01',
      content: rev1.revisedText,
      prevRelPath: rev1.savedRelPath,
      targetFinalFilename: rev1.targetFinalFilename,
    });
    assert.equal(rev2.verdict, 'PASS');
    assert.ok(fs.existsSync(path.join(tmpRepo, 'books', 'relay_book', 'finals', '001 - 旧信.md')));
    assert.ok(events.some((e) => e.event === 'review-passed'));

    // Story Bible incremental patch helper
    const patchMockRelay = createRelayOrchestrator({
      agyRunner: async () => ({
        text: '<SUMMARY>主角发现旧信已拆</SUMMARY><BIBLE_PATCH>### ch01 更新\n- 旧信已拆封</BIBLE_PATCH>',
        sessionId: 'ag_sb',
      }),
    });
    const patchRes = await patchMockRelay.generateStoryBiblePatch({
      book: 'relay_book',
      chapterKey: 'ch01',
      content: rev1.revisedText,
    });
    assert.equal(patchRes.summary, '主角发现旧信已拆');
    assert.ok(patchRes.patch.includes('旧信已拆封'));

    // Template E 2-stage split-half + Mode 2 revision order
    let gmCalls = 0;
    const eRelay = createRelayOrchestrator({
      agyRunner: async ({ prompt }) => {
        if (prompt.includes('模式二')) {
          return { text: '<REVISION_ORDER>将“擦拭”改为“抹了一把”。</REVISION_ORDER>', sessionId: 'ag_e' };
        }
        return { text: '<WRITER_PROMPT>写上半场推门进屋。</WRITER_PROMPT>', sessionId: 'ag_e' };
      },
      geminiRunner: async () => {
        gmCalls++;
        if (gmCalls === 1) return { text: '上半场他推门进屋。', model: 'mock', sessionId: 'gm_e' };
        if (gmCalls === 2) return { text: '下半场桌角压着一封旧信。', model: 'mock', sessionId: 'gm_e' };
        return { text: '他推门进屋，抹了一把桌灰。\n\n桌角压着一封旧信。', model: 'mock', sessionId: 'gm_e' };
      },
    });
    const eRes = await eRelay.startDraftRelay({
      book: 'relay_book',
      chapterKey: 'ch02',
      userRequest: '拆两轮写',
      templateMode: 'E',
      quotaMode: 'mode2',
    });
    assert.equal(eRes.ok, true);
    assert.equal(eRes.mode, 'mode2');
    assert.equal(gmCalls, 3, 'Template E (2 calls) + Mode 2 v2 (1 call) should run 3 Gemini calls');

    // Live Editor Awareness + Cross-Chapter Impact Analysis + Style Learning Loop
    let capturedDirectPrompt = '';
    let capturedImpactPrompt = '';
    const liveRelay = createRelayOrchestrator({
      agyRunner: async ({ prompt }) => {
        if (prompt.includes('跨章联动影响排查')) {
          capturedImpactPrompt = prompt;
          return {
            text: '1. 你把旧信改成了未拆封。\n<BIBLE_PATCH>### ch01 伏笔变更\n- 旧信改为未拆封</BIBLE_PATCH>',
            sessionId: 'ag_live',
          };
        }
        capturedDirectPrompt = prompt;
        return {
          text: '已看到你改动了信封状态。\n<BIBLE_PATCH>### 记忆同步\n- 信封仍封着</BIBLE_PATCH>',
          sessionId: 'ag_live',
        };
      },
    });

    const editorCtx = {
      enabled: true,
      relPath: 'finals/001 - 旧信.md',
      chapterKey: 'ch01',
      isFinal: true,
      isDoc: false,
      dirty: false,
      baselineContent: '他推门进屋。\n\n桌角压着一封已经拆开的旧信。',
      content: '他推门进屋。\n\n桌角压着一封未拆封的旧信，火漆完好。',
    };

    const directMsg = await liveRelay.sendDirectChat({
      book: 'relay_book',
      target: 'antigravity',
      message: '我刚改了这一章，你看会影响后面吗？',
      editorContext: editorCtx,
    });
    assert.ok(capturedDirectPrompt.includes('已拆开') || capturedDirectPrompt.includes('已经拆开'));
    assert.ok(capturedDirectPrompt.includes('火漆完好'));
    assert.ok(directMsg.meta?.biblePatch?.patch?.includes('信封仍封着'));

    const impactRes = await liveRelay.analyzeEditImpact({ book: 'relay_book', editorContext: editorCtx });
    assert.equal(impactRes.ok, true);
    assert.equal(impactRes.editCount, 1);
    assert.ok(capturedImpactPrompt.includes('001 - 旧信.md'));
    assert.ok(impactRes.biblePatch?.patch?.includes('旧信改为未拆封'));

    // Step 5 Auto-Diff Learning on submitUserReview
    let capturedVerifyPrompt = '';
    const learnRelay = createRelayOrchestrator({
      agyRunner: async ({ prompt }) => {
        capturedVerifyPrompt = prompt;
        return {
          text: [
            '<VERDICT>PASS</VERDICT>',
            '<LEARNED_FIXES>[{"category":"P2","orig":"已经拆开的旧信","revised":"火漆完好的旧信","why":"伏笔收紧"}]</LEARNED_FIXES>',
            '<STYLE_INSIGHTS>["用具体物件封口状态带出悬念，减少直白交代"]</STYLE_INSIGHTS>',
            '<STYLE_SAMPLE>{"title":"火漆旧信","text":"他推门进屋，抹了一把桌上的浮灰。\\n\\n桌角压着一封未拆封的旧信，暗红火漆完好无损，边角在昏黄灯影下泛着一层哑光。屋里静得能听见楼道水表走动的轻响。"}</STYLE_SAMPLE>',
          ].join('\n'),
          sessionId: 'ag_learn',
        };
      },
    });
    const learnRes = await learnRelay.submitUserReview({
      book: 'relay_book',
      chapterKey: 'ch01',
      content: editorCtx.content,
      baselineContent: editorCtx.baselineContent,
      targetFinalFilename: '001 - 旧信.md',
    });
    assert.ok(capturedVerifyPrompt.includes('监制亲手修改逐段对照'));
    assert.ok(capturedVerifyPrompt.includes('故事圣经关键护栏'), 'verify prompt must inject story bible guardrails');
    assert.equal(learnRes.learningSummary.userEditCount, 1);
    assert.equal(learnRes.learningSummary.fixesLogged, 1);
    assert.equal(learnRes.learningSummary.insightsAdded.length, 1);
    assert.equal(learnRes.learningSummary.sampleAdded, '火漆旧信');

    // Verify next-chapter A2 prompt injects learned anchors & benchmark sample
    let capturedNextPrompt = '';
    const nextRelay = createRelayOrchestrator({
      agyRunner: async ({ prompt }) => {
        if (!capturedNextPrompt) capturedNextPrompt = prompt;
        return { text: '<WRITER_PROMPT>下一章正向提示</WRITER_PROMPT>', sessionId: 'ag_next' };
      },
      geminiRunner: async () => ({ text: '下一章正文。', model: 'mock', sessionId: 'gm_next' }),
    });
    await nextRelay.startDraftRelay({
      book: 'relay_book',
      chapterKey: 'ch02',
      userRequest: '继续推进',
      templateMode: 'A2',
      quotaMode: 'mode1',
    });
    assert.ok(capturedNextPrompt.includes('暗红火漆完好无损'), 'A2 prompt must inject newly learned benchmark sample');
    assert.ok(capturedNextPrompt.includes('用具体物件封口状态带出悬念'), 'A2 prompt must inject newly learned style insight');

    // Mount a global KB + book private doc and verify injection into relay prompts
    createKnowledgeBase(tmpRepo, { slug: 'era_rules', name: '年代物价考据', description: '八十年代物价' });
    saveKbDoc(tmpRepo, 'global', 'era_rules', '物价表.md', '## 邮资与信件\n\n平信邮票面值八分钱，挂号信需另加一角二分。');
    setBookMountedKbs(tmpRepo, 'relay_book', ['era_rules']);
    saveKbDoc(tmpRepo, 'book', 'relay_book', '信封暗号.md', '火漆上若压着半枚梅花印，说明线人还在城西旧邮局等消息。');

    let capturedKbDirect = '';
    const kbRelay = createRelayOrchestrator({
      agyRunner: async ({ prompt }) => {
        capturedKbDirect = prompt;
        return { text: '已结合知识库回答。', sessionId: 'ag_kb' };
      },
    });
    await kbRelay.sendDirectChat({
      book: 'relay_book',
      target: 'antigravity',
      message: '这封信的火漆梅花印和邮票面值怎么写？',
    });
    assert.ok(capturedKbDirect.includes('八分钱'), 'direct chat must inject mounted global KB');
    assert.ok(capturedKbDirect.includes('梅花印'), 'direct chat must inject book private KB');

    // In-place direct file editing mode (default) saves output quota & live-updates editor
    saveState({
      ...JSON.parse(fs.readFileSync(path.join(tmpStateDir, 'studio-state.json'), 'utf-8')),
      directFileEdit: true,
      agyModel: 'gemini-pro-orchestrator-neon',
      orchestratorPlanner: 'gemini-4-neon-xhigh',
      orchestratorExecutor: 'gemini-helium-high',
    });
    const liveEvents = [];
    const seenToolFlags = [];
    const seenOrch = [];
    const directRelay = createRelayOrchestrator({
      broadcast: (event, payload) => liveEvents.push({ event, payload }),
      agyRunner: async ({ prompt, allowTools, orchestrator, onToolStep }) => {
        seenToolFlags.push(allowTools);
        seenOrch.push(orchestrator);
        if (prompt.includes('省额度原地精修模式')) {
          const m = prompt.match(/books\/relay_book\/(drafts\/[^\s`]+)/);
          assert.ok(m, 'direct audit prompt must point to target file');
          const targetAbs = path.join(tmpRepo, 'books', 'relay_book', m[1]);
          fs.writeFileSync(targetAbs, '他推门进屋，随手抹掉桌灰。\n\n火漆完好的旧信静静躺在桌上。', 'utf-8');
          onToolStep?.('edit_file', {});
          return { text: '分级：L1。已原地精修两处。', sessionId: 'ag_dir' };
        }
        if (prompt.includes('省额度原地修正')) {
          const stagingAbs = path.join(tmpRepo, 'books', 'relay_book', '.review_staging.md');
          assert.ok(fs.existsSync(stagingAbs), '.review_staging.md must exist during review');
          fs.writeFileSync(stagingAbs, '他推门进屋，随手抹掉桌灰。\n\n火漆完好的旧信躺在桌上（已核对封口）。', 'utf-8');
          onToolStep?.('edit_file', {});
          return { text: '<VERDICT>NEEDS_FIX</VERDICT>', sessionId: 'ag_dir' };
        }
        return { text: '<WRITER_PROMPT>写推门进屋看到旧信。</WRITER_PROMPT>', sessionId: 'ag_dir' };
      },
      geminiRunner: async () => ({
        text: '他推门进屋，擦拭了桌灰。\n\n火漆完好的旧信静静躺在桌上。',
        model: 'mock',
        sessionId: 'gm_dir',
      }),
    });

    const directFlow = await directRelay.startDraftRelay({
      book: 'relay_book',
      chapterKey: 'ch09',
      userRequest: '原地编辑测试',
    });
    assert.ok(directFlow.content.includes('随手抹掉桌灰'), 'must read in-place disk edits without <REVISED_TEXT>');
    assert.ok(liveEvents.some((e) => e.event === 'editor-load' && e.payload.liveEditing === true));
    assert.ok(liveEvents.some((e) => e.event === 'editor-live-patch' && e.payload.stage === 'auditing'));
    assert.equal(seenToolFlags[1], true, 'audit with directFileEdit must enable allowTools');
    assert.equal(seenOrch[0]?.planner, 'gemini-4-neon-xhigh');
    assert.equal(seenOrch[0]?.executor, 'gemini-helium-high');

    const directReview = await directRelay.submitUserReview({
      book: 'relay_book',
      chapterKey: 'ch09',
      content: directFlow.content,
      targetFinalFilename: '009 - 原地测试.md',
    });
    assert.equal(directReview.verdict, 'NEEDS_FIX');
    assert.ok(directReview.revisedText.includes('已核对封口'));
    assert.equal(fs.existsSync(path.join(tmpRepo, 'books', 'relay_book', '.review_staging.md')), false, '.review_staging.md must be cleaned up');

    // Deferred finalize PASS emits review-ready-to-finalize with nextSeq + suggestedTitles without writing finals/
    const deferEvents = [];
    const deferRelay = createRelayOrchestrator({
      broadcast: (event, payload) => deferEvents.push({ event, payload }),
      agyRunner: async () => ({
        text: [
          '<VERDICT>PASS</VERDICT>',
          '<TITLE_SUGGESTIONS>["火漆未拆","旧信微光","夜半敲门声"]</TITLE_SUGGESTIONS>',
          '<MEMORY_UPDATE>{"currentTime":"夜半","currentLocation":"旧屋","chapterSummary":{"title":"火漆未拆","summary":"门外响起两声敲门","hook":"不知来者是谁"}}</MEMORY_UPDATE>',
        ].join('\n'),
        sessionId: 'ag_defer',
      }),
    });
    const deferRes = await deferRelay.submitUserReview({
      book: 'relay_book',
      chapterKey: 'ch10',
      content: '火漆未拆，他听见门外响了两下。',
      deferFinalize: true,
    });
    assert.equal(deferRes.verdict, 'PASS');
    assert.equal(deferRes.deferred, true);
    assert.equal(deferRes.learningSummary.memoryUpdated, true);
    assert.ok(fs.existsSync(path.join(tmpRepo, 'books', 'relay_book', 'memory', 'state.json')), 'MEMORY_UPDATE must persist to memory/state.json');
    assert.equal(deferRes.suggestedTitles.length, 3);
    assert.equal(deferRes.nextSeq, '002');
    assert.ok(deferEvents.some((e) => e.event === 'review-ready-to-finalize' && e.payload.nextSeq === '002'));
    assert.equal(fs.existsSync(path.join(tmpRepo, 'books', 'relay_book', 'finals', '002.md')), false);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
    fs.rmSync(tmpDesktop, { recursive: true, force: true });
  }
});

test('sendDirectChat PATCH edits do not crash and emit review-revisions with auto-snapshots', async () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-relay-direct-'));
  try {
    for (const sub of ['config', 'scripts', 'templates']) {
      fs.cpSync(path.join(DEFAULT_REPO_PATH, sub), path.join(tmpRepo, sub), { recursive: true });
    }
    fs.mkdirSync(path.join(tmpRepo, 'books'), { recursive: true });
    await initBook({
      repoPath: tmpRepo,
      slug: 'direct_book',
      title: '对话改稿测试',
      packs: ['urban_realistic'],
      writerModel: 'Gemini',
      platform: '番茄小说',
    });
    saveState({
      version: 3,
      repoPath: tmpRepo,
      desktopExportDir: os.tmpdir(),
      activeBook: 'direct_book',
      editorEngine: 'antigravity',
      directFileEdit: true,
      geminiMode: 'web',
      autoRelay: true,
      agyPath: '',
      agyModel: 'gemini-4-neon-high',
      chapterLinks: {},
      chapterMeta: {},
      geminiSessions: {},
      sidebarPrefs: { showReferences: true, refs: { story_bible: true, character_voices: true, style_anchors: true, expression_log: true, book_config: true } },
    });

    const events = [];
    const relay = createRelayOrchestrator({
      broadcast: (event, payload) => events.push({ event, payload }),
      agyRunner: async () => ({
        text: '<PATCH p="2" cat="去AI" reason="更贴合口语">旧画框上的霉斑已经清干净了。</PATCH>',
        sessionId: 'ag_direct_1',
      }),
    });

    const msg = await relay.sendDirectChat({
      book: 'direct_book',
      target: 'antigravity',
      message: '帮我改得口语一点',
      editorContext: {
        enabled: true,
        relPath: 'drafts/ch01_raw.md',
        chapterKey: 'ch01',
        isFinal: false,
        isDoc: false,
        dirty: false,
        content: '他放下工具。\n\n旧画框已经擦得干干净净。',
        baselineContent: '他放下工具。\n\n旧画框已经擦得干干净净。',
      },
    });
    assert.equal(msg.meta.proposedEditCount, 1);
    const revEvent = events.find((e) => e.event === 'review-revisions');
    assert.ok(revEvent, 'expected review-revisions event');
    assert.equal(revEvent.payload.diff.summary.modified, 1);

    // Also verify geminiMode: 'web' + cleanChat: false ignores <CLEAN_CHAT>true</CLEAN_CHAT>
    const webEvents = [];
    const webRelay = createRelayOrchestrator({
      broadcast: (event, payload) => webEvents.push({ event, payload }),
      agyRunner: async () => ({
        text: '<WRITER_PROMPT>继续写当前章节下一场。</WRITER_PROMPT><CLEAN_CHAT>true</CLEAN_CHAT>',
        sessionId: 'ag_web_1',
      }),
    });
    await webRelay.startDraftRelay({
      book: 'direct_book',
      chapterKey: 'ch01',
      userRequest: '重写这一段',
      cleanChat: false,
      templateMode: 'C',
    });
    const fillEvt = webEvents.find((e) => e.event === 'gemini-web-fill');
    assert.ok(fillEvt, 'expected gemini-web-fill event');
    assert.equal(fillEvt.payload.cleanChat, false, 'user cleanChat: false must not be overridden');
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
