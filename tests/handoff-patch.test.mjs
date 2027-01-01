import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-handoff-data-'));
process.env.NOVEL_STUDIO_DATA_DIR = tmpDataDir;

const { loadState, sanitizeStateForPublic, updateState } = await import('../backend/state.mjs');
const { isQuotaExhaustedError } = await import('../backend/agy.mjs');
const { normalizeDeepseekBaseUrl } = await import('../backend/deepseek.mjs');
const { buildLocalWriterPrompt, numberParagraphs, parsePatchResponse } = await import('../backend/patch.mjs');
const { buildEditorWebOnboardingPrompt, generateHandoffBrief } = await import('../backend/handoff.mjs');
const { createRelayOrchestrator } = await import('../backend/relay.mjs');

test('normalizeDeepseekBaseUrl handles root, trailing slash, and /v1', () => {
  assert.equal(normalizeDeepseekBaseUrl(''), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(normalizeDeepseekBaseUrl('https://api.deepseek.com/'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(normalizeDeepseekBaseUrl('https://example.com/v1'), 'https://example.com/v1/chat/completions');
  assert.equal(normalizeDeepseekBaseUrl('https://example.com/v1/chat/completions'), 'https://example.com/v1/chat/completions');
});

test('isQuotaExhaustedError detects quota / rate limit / exhaustion errors', () => {
  assert.equal(isQuotaExhaustedError('429 Too Many Requests'), true);
  assert.equal(isQuotaExhaustedError('RESOURCE_EXHAUSTED: quota exceeded'), true);
  assert.equal(isQuotaExhaustedError('usage limit reached'), true);
  assert.equal(isQuotaExhaustedError('network connection reset'), false);
});

test('sanitizeStateForPublic never leaks raw deepseekApiKey', () => {
  const pub = sanitizeStateForPublic({
    repoPath: 'x',
    deepseekApiKey: 'sk-super-secret-123456',
    editorEngine: 'deepseek',
  });
  assert.equal(pub.hasDeepseekApiKey, true);
  assert.equal(pub.editorEngine, 'deepseek');
  assert.equal('deepseekApiKey' in pub, false);
});

test('numberParagraphs and parsePatchResponse apply XML replace/delete/insert_after patches', () => {
  const orig = '第一段原文。\n\n他脚步一滞，冷冷看着门外。\n\n第三段删掉它。\n\n第四段结尾。';
  const { paragraphs, numberedText } = numberParagraphs(orig);
  assert.equal(paragraphs.length, 4);
  assert.ok(numberedText.includes('[P02] 他脚步一滞'));

  const reply = [
    '<GRADE>L1</GRADE>',
    '<PATCH p="2" cat="P2" reason="去掉塑料书面动词">他停在门坎边，抬头看了一眼外面。</PATCH>',
    '<PATCH p="3" op="delete" cat="冗余" reason="删掉过渡废话"></PATCH>',
    '<PATCH p="4" op="insert_after" cat="细节" reason="补感官收尾">门缝里漏进一阵冷风。</PATCH>',
  ].join('\n');

  const res = parsePatchResponse(reply, orig);
  assert.equal(res.mode, 'patch');
  assert.equal(res.appliedCount, 3);
  assert.equal(res.grade, 'L1');
  assert.ok(res.patchedText.includes('他停在门坎边，抬头看了一眼外面。'));
  assert.ok(!res.patchedText.includes('第三段删掉它。'));
  assert.ok(res.patchedText.endsWith('门缝里漏进一阵冷风。'));
  assert.equal(res.editNotes.length, 3);
});

test('parsePatchResponse falls back to JSON patches and REVISED_TEXT', () => {
  const orig = '甲段。\n\n乙段。';
  const jsonReply = '<PATCHES>[{"p":2,"cat":"P1","reason":"改写","text":"乙段新写。"}]</PATCHES>';
  const r1 = parsePatchResponse(jsonReply, orig);
  assert.equal(r1.mode, 'patch');
  assert.equal(r1.patchedText, '甲段。\n\n乙段新写。');

  const fullReply = '<REVISED_TEXT>全新的整章。\n\n第二段。</REVISED_TEXT>';
  const r2 = parsePatchResponse(fullReply, orig);
  assert.equal(r2.mode, 'fulltext');
  assert.equal(r2.patchedText, '全新的整章。\n\n第二段。');
});

test('buildLocalWriterPrompt stays strictly positive and excludes audit checklists', () => {
  const prompt = buildLocalWriterPrompt({
    bookConfig: { title: '测试长篇' },
    chapterKey: 'ch01',
    userRequest: '主角雨夜查案发现旧徽章。',
    templateMode: 'A',
    tailText: '雨声砸在铁皮檐上。',
    promptCtx: {
      genreBlocks: [{ pack: 'mystery', text: '保持线索可验证。' }],
      auditChecklistBlock: '禁止泄露此审稿反穿帮红线_SECRET',
    },
  });
  assert.ok(prompt.includes('测试长篇'));
  assert.ok(prompt.includes('主角雨夜查案发现旧徽章。'));
  assert.ok(!prompt.includes('SECRET'));
});

test('generateHandoffBrief uses DeepSeek when configured and falls back cleanly without key', async () => {
  const noKey = await generateHandoffBrief({
    repoPath: path.join(os.tmpdir(), 'nonexistent-repo'),
    book: 'demo',
    chapterKey: 'ch02',
    fromEngine: 'antigravity',
    toEngine: 'gemini_web',
    recentMessages: [{ role: 'user', text: '记住主角左臂受伤' }],
    deepseekConfig: { apiKey: '' },
  });
  assert.equal(noKey.usedDeepseek, false);
  assert.ok(noKey.brief.includes('编审无缝交接工作总结'));
  assert.ok(noKey.brief.includes('主角左臂受伤'));

  const withKey = await generateHandoffBrief({
    repoPath: path.join(os.tmpdir(), 'nonexistent-repo'),
    book: 'demo',
    chapterKey: 'ch02',
    fromEngine: 'antigravity',
    toEngine: 'gemini_web',
    recentMessages: [{ role: 'user', text: '记住主角左臂受伤' }],
    deepseekConfig: { apiKey: 'sk-mock-key' },
    callDeepseek: async () => ({ text: '1. 当前进度：ch02 初稿\n2. 监制偏好：克制白描', model: 'deepseek-chat' }),
  });
  assert.equal(withKey.usedDeepseek, true);
  assert.ok(withKey.brief.includes('克制白描'));

  const onboarding = buildEditorWebOnboardingPrompt({ brief: withKey.brief, bookTitle: '测试书' });
  assert.ok(onboarding.includes('<PATCH'));
  assert.ok(onboarding.includes('克制白描'));
});

test('relay emits agy-quota-exhausted and executeHandoff switches to gemini_web cleanly', async () => {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-relay-repo-'));
  const bookDir = path.join(repoDir, 'books', 'demo_book');
  fs.mkdirSync(path.join(bookDir, 'drafts'), { recursive: true });
  fs.mkdirSync(path.join(bookDir, 'finals'), { recursive: true });
  fs.mkdirSync(path.join(repoDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(bookDir, 'book_config.json'), JSON.stringify({ slug: 'demo_book', title: '交接测试书', packs: [] }), 'utf-8');

  updateState((s) => ({
    ...s,
    repoPath: repoDir,
    activeBook: 'demo_book',
    editorEngine: 'antigravity',
    geminiMode: 'web',
    deepseekApiKey: 'sk-mock-key',
    autoRelay: false,
  }));

  const events = [];
  const relay = createRelayOrchestrator({
    broadcast: (name, payload) => events.push({ name, payload }),
    agyRunner: async () => {
      const e = new Error('RESOURCE_EXHAUSTED: quota exceeded');
      e.code = 'QUOTA_EXHAUSTED';
      throw e;
    },
    deepseekRunner: async () => ({
      text: '【交接总结】第1章中断于Prompt组装，请接管继续。',
      model: 'deepseek-chat',
    }),
  });

  await assert.rejects(
    () => relay.startDraftRelay({ book: 'demo_book', chapterKey: 'ch01', userRequest: '写开篇' }),
    /quota/i
  );
  assert.ok(events.some((e) => e.name === 'agy-quota-exhausted'));
  assert.equal(relay.getInterruptedTask()?.kind, 'start_relay');

  const ho = await relay.executeHandoff({
    book: 'demo_book',
    chapterKey: 'ch01',
    targetEngine: 'gemini_web',
    openFreshWebChat: true,
    resumeInterrupted: false,
  });
  assert.equal(ho.ok, true);
  assert.equal(ho.usedDeepseek, true);
  assert.ok(events.some((e) => e.name === 'editor-web-fill' && e.payload.openFreshChat === true));

  // Dual-Web handoff also switches writer geminiMode away from agy_clean
  updateState((s) => ({ ...s, editorEngine: 'antigravity', geminiMode: 'agy_clean' }));
  await relay.executeHandoff({
    book: 'demo_book',
    chapterKey: 'ch01',
    targetEngine: 'gemini_web',
    resumeInterrupted: false,
  });
  assert.equal(loadState().editorEngine, 'gemini_web');
  assert.equal(loadState().geminiMode, 'web');

  // analyzeEditImpact in gemini_web mode routes to editor-web-fill & resumes BIBLE_PATCH
  const impactRes = await relay.analyzeEditImpact({
    book: 'demo_book',
    editorContext: {
      relPath: 'drafts/ch01.md',
      chapterKey: 'ch01',
      baselineContent: '旧句子。',
      content: '新句子，主角左臂受伤。',
    },
  });
  assert.equal(impactRes.paused, true);
  assert.equal(impactRes.stage, 'waiting_editor_web');
  const resumedImpact = await relay.resumeFromEditorWeb({
    book: 'demo_book',
    chapterKey: 'ch01',
    text: '分析完成。\n<BIBLE_PATCH>### ch01 更新\n- 主角左臂受伤</BIBLE_PATCH>',
  });
  assert.equal(resumedImpact.kind, 'impact');
  assert.ok(resumedImpact.biblePatch?.patch.includes('主角左臂受伤'));
});

test('parsePatchResponse ignores short bare fenced excerpts relative to long chapters', () => {
  const longOrig = Array.from({ length: 30 }, (_, i) => `第${i + 1}段正文内容，保持情节连续和环境描写完整。`).join('\n\n');
  const shortQuoteReply = '这一段可以这样参考：\n```text\n他推开木门，雨水顺着檐角砸在台阶上，屋里只剩一盏快要烧干的油灯。\n```';
  const res = parsePatchResponse(shortQuoteReply, longOrig, { minFullTextRatio: 0.6 });
  assert.equal(res.mode, 'none');
  assert.equal(res.appliedCount, 0);
});

test('sendDirectChat with <PATCH> emits review-revisions for user approval', async () => {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-direct-patch-'));
  const bookDir = path.join(repoDir, 'books', 'demo_book');
  fs.mkdirSync(path.join(bookDir, 'drafts'), { recursive: true });
  fs.mkdirSync(path.join(bookDir, 'finals'), { recursive: true });
  fs.mkdirSync(path.join(repoDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(bookDir, 'book_config.json'), JSON.stringify({ slug: 'demo_book', title: '测试书', packs: [] }), 'utf-8');

  updateState((s) => ({
    ...s,
    repoPath: repoDir,
    activeBook: 'demo_book',
    editorEngine: 'antigravity',
  }));

  const events = [];
  const relay = createRelayOrchestrator({
    broadcast: (name, payload) => events.push({ name, payload }),
    agyRunner: async () => ({
      text: '已按要求修改第 2 段：\n<PATCH p="2" cat="去AI味" reason="改为具体动作">他站在门口，手按在湿冷的门框上。</PATCH>',
      sessionId: 'sess_patch_1',
    }),
  });

  const msg = await relay.sendDirectChat({
    book: 'demo_book',
    target: 'antigravity',
    message: '把第二段改得更自然一点',
    editorContext: {
      enabled: true,
      relPath: 'drafts/ch01.md',
      chapterKey: 'ch01',
      content: '第一段原文。\n\n他脚步一滞，眼中闪过一丝冷意。\n\n第三段结尾。',
      baselineContent: '第一段原文。\n\n他脚步一滞，眼中闪过一丝冷意。\n\n第三段结尾。',
    },
  });

  const rev = events.find((e) => e.name === 'review-revisions');
  assert.ok(rev, 'should emit review-revisions when AI outputs <PATCH>');
  assert.equal(rev.payload.sourceLabel, '反重力建议修改');
  assert.equal(msg.meta?.proposedEditCount, 1);
  assert.ok(rev.payload.revisedText.includes('手按在湿冷的门框上'));
});
