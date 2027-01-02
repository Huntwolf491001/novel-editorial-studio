import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runChoreLlm, shouldUseDeepseekForChore } from '../backend/chore-router.mjs';
import { buildDeepseekRequestPayload } from '../backend/deepseek.mjs';
import { createRelayOrchestrator } from '../backend/relay.mjs';
import { saveState } from '../backend/state.mjs';

test('shouldUseDeepseekForChore respects deepseekForChores toggle, API key, and forceEngine', () => {
  assert.equal(shouldUseDeepseekForChore({ deepseekForChores: true, deepseekApiKey: 'sk-test' }), true);
  assert.equal(shouldUseDeepseekForChore({ deepseekForChores: false, deepseekApiKey: 'sk-test' }), false);
  assert.equal(shouldUseDeepseekForChore({ deepseekForChores: true, deepseekApiKey: '' }), false);
  assert.equal(shouldUseDeepseekForChore({ deepseekForChores: false, deepseekApiKey: 'sk-test' }, 'deepseek'), true);
  assert.equal(shouldUseDeepseekForChore({ deepseekForChores: true, deepseekApiKey: 'sk-test' }, 'antigravity'), false);
});

test('runChoreLlm routes to DeepSeek and transparently falls back to Antigravity on error', async () => {
  let called = '';
  const dsRes = await runChoreLlm({
    prompt: '总结一下',
    state: { repoPath: '.', deepseekForChores: true, deepseekApiKey: 'sk-mock', deepseekModel: 'deepseek-chat', agyModel: 'ag-mock' },
    deepseekRunner: async () => {
      called = 'deepseek';
      return { text: 'ds ok', model: 'deepseek-chat' };
    },
    agyRunner: async () => {
      called = 'antigravity';
      return { text: 'ag ok', sessionId: '' };
    },
  });
  assert.equal(called, 'deepseek');
  assert.equal(dsRes.engine, 'deepseek');
  assert.equal(dsRes.text, 'ds ok');

  const fbRes = await runChoreLlm({
    prompt: '总结一下',
    state: { repoPath: '.', deepseekForChores: true, deepseekApiKey: 'sk-mock', deepseekModel: 'deepseek-chat', agyModel: 'ag-mock' },
    deepseekRunner: async () => {
      throw new Error('rate limit');
    },
    agyRunner: async () => ({ text: 'ag fallback ok', sessionId: '' }),
  });
  assert.equal(fbRes.engine, 'antigravity');
  assert.equal(fbRes.fallbackFrom, 'deepseek');
  assert.equal(fbRes.text, 'ag fallback ok');
});

test('relay routes critique/biblePatch/distill to DeepSeek while keeping prose rewrite on Antigravity', async () => {
  const repoPath = fs.mkdtempSync(path.join(os.tmpdir(), 'moshu-chore-'));
  const slug = 'chore_book';
  const bookDir = path.join(repoPath, 'books', slug);
  fs.mkdirSync(bookDir, { recursive: true });
  fs.writeFileSync(path.join(bookDir, 'story_bible.md'), '# 故事圣经\n', 'utf-8');
  fs.writeFileSync(path.join(bookDir, 'expression_log.md'), '# 错题库\n', 'utf-8');
  fs.writeFileSync(path.join(bookDir, 'style_anchors.md'), '# 文风锚点\n', 'utf-8');
  fs.writeFileSync(path.join(bookDir, 'book_config.json'), JSON.stringify({ slug, title: '分流测试书' }), 'utf-8');

  saveState({
    repoPath,
    activeBook: slug,
    editorEngine: 'antigravity',
    deepseekForChores: true,
    deepseekApiKey: 'sk-mock-key',
    deepseekModel: 'deepseek-chat',
    agyModel: 'ag-mock',
  });

  const relay = createRelayOrchestrator({
    broadcast: () => {},
    deepseekRunner: async ({ prompt }) => {
      if (prompt.includes('BIBLE_PATCH')) {
        return { text: '<SUMMARY>推进时间线</SUMMARY><BIBLE_PATCH>### ch01\n- 更新</BIBLE_PATCH>', model: 'deepseek-chat' };
      }
      if (prompt.includes('DISTILLED_RULES')) {
        return { text: '<DISTILLED_RULES>- 规则一：干脆直接。</DISTILLED_RULES>', model: 'deepseek-chat' };
      }
      return { text: 'ds 点评：节奏略慢。', model: 'deepseek-chat' };
    },
    agyRunner: async () => ({
      text: '<SELECTION_REPLACE>他没多说，直接推门出去。</SELECTION_REPLACE><REASON>去套话</REASON>',
      sessionId: '',
    }),
  });

  const patch = await relay.generateStoryBiblePatch({ book: slug, chapterKey: 'ch01', content: '正文内容。' });
  assert.equal(patch.engine, 'deepseek');

  const distill = await relay.distillExpressionLog({ book: slug });
  assert.equal(distill.engine, 'deepseek');

  const critique = await relay.runSelectionAction({
    book: slug,
    mode: 'critique',
    selectedText: '他脚步一滞。',
    engine: 'auto',
  });
  assert.equal(critique.engine, 'deepseek');

  const rewrite = await relay.runSelectionAction({
    book: slug,
    mode: 'rewrite',
    selectedText: '他脚步一滞。',
    engine: 'auto',
  });
  assert.equal(rewrite.engine, 'antigravity');
  assert.equal(rewrite.revisedText, '他没多说，直接推门出去。');
});

test('buildDeepseekRequestPayload handles thinking mode, reasoning_effort, temperature, and max_tokens floor', () => {
  const off = buildDeepseekRequestPayload({ model: 'deepseek-flash', messages: [], temperature: 0.4, maxTokens: 1200, reasoningEffort: 'none' });
  assert.equal(off.reasoning_effort, 'none');
  assert.deepEqual(off.thinking, { type: 'disabled' });
  assert.equal(off.temperature, 0.4);
  assert.equal(off.max_tokens, 1200);

  const low = buildDeepseekRequestPayload({ model: 'deepseek-flash', messages: [], temperature: 0.4, maxTokens: 1200, reasoningEffort: 'low' });
  assert.equal(low.reasoning_effort, 'low');
  assert.deepEqual(low.thinking, { type: 'enabled' });
  assert.equal(low.temperature, undefined);
  assert.equal(low.max_tokens, 4096);

  const high = buildDeepseekRequestPayload({ model: 'deepseek-v4-pro', messages: [], temperature: 0.4, maxTokens: 1200, reasoningEffort: 'high' });
  assert.equal(high.reasoning_effort, 'high');
  assert.deepEqual(high.thinking, { type: 'enabled' });
  assert.equal(high.max_tokens, 8192);

  const max = buildDeepseekRequestPayload({ model: 'deepseek-v4-pro', messages: [], temperature: 0.4, maxTokens: 1200, reasoningEffort: 'max' });
  assert.equal(max.reasoning_effort, 'max');
  assert.equal(max.max_tokens, 16384);

  const def = buildDeepseekRequestPayload({ model: 'deepseek-chat', messages: [], temperature: 0.3, maxTokens: 1000, reasoningEffort: '' });
  assert.equal(def.reasoning_effort, undefined);
  assert.equal(def.thinking, undefined);
  assert.equal(def.temperature, 0.3);
});

test('runChoreLlm forwards deepseekReasoningEffort to deepseekRunner', async () => {
  let seenEffort = '';
  await runChoreLlm({
    prompt: '排期',
    state: { repoPath: '.', deepseekForChores: true, deepseekApiKey: 'sk-mock', deepseekModel: 'deepseek-flash', deepseekReasoningEffort: 'high' },
    deepseekRunner: async ({ reasoningEffort }) => {
      seenEffort = reasoningEffort;
      return { text: 'ok', model: 'deepseek-flash' };
    },
  });
  assert.equal(seenEffort, 'high');
});
