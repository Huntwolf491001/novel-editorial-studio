import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  appendQuickBookNote,
  quickAddBookTerm,
  readBookConfig,
  saveStyleTemplate,
} from '../backend/core.mjs';
import {
  extractContextSentences,
  findParagraphSpan,
  findSelectionHistory,
} from '../backend/diff.mjs';
import { buildPrompt, getPromptContext, parseStyleAnchors } from '../backend/prompts.mjs';
import { createRelayOrchestrator } from '../backend/relay.mjs';
import { createSnapshot, listSnapshots, saveState } from '../backend/state.mjs';

function makeTempBook() {
  const repoPath = fs.mkdtempSync(path.join(os.tmpdir(), 'moshu-sel-'));
  const slug = 'test_sel_book';
  const bookDir = path.join(repoPath, 'books', slug);
  fs.mkdirSync(bookDir, { recursive: true });
  fs.writeFileSync(
    path.join(bookDir, 'book_config.json'),
    JSON.stringify({ slug, title: '测试书', packs: [], precision_allowlist: [], add_terms: {}, remove_terms: {} }, null, 2),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(bookDir, 'style_anchors.md'),
    '# 文风锚点\n\n## 一、标杆样文\n\n---\n\n## 二、正向常驻写作锚点（Positive Anchors）\n- 少写空话。\n',
    'utf-8'
  );
  fs.writeFileSync(
    path.join(bookDir, 'character_voices.md'),
    '# 角色声纹\n\n### 林川\n说话干脆。\n',
    'utf-8'
  );
  fs.writeFileSync(
    path.join(bookDir, 'story_bible.md'),
    '# 故事圣经\n\n## 伏笔与悬念\n- 旧钥匙还没找到。\n',
    'utf-8'
  );
  return { repoPath, slug, bookDir };
}

test('auto snapshots deduplicate identical content while preserving manual snapshots', () => {
  const slug = `sel_snap_${Date.now()}`;
  const rel = 'drafts/ch01.md';
  const s1 = createSnapshot(slug, rel, '第一段测试内容。', '保存前自动留痕', { source: 'user_save' });
  const s2 = createSnapshot(slug, rel, '第一段测试内容。', '重复保存', { source: 'user_save' });
  assert.equal(s2.deduped, true);
  assert.equal(s2.id, s1.id);

  createSnapshot(slug, rel, '手动备份内容。', '手动备份', { source: 'manual' });
  const list = listSnapshots(slug, rel);
  assert.ok(list.some((x) => x.source === 'manual'));
  assert.ok(list.some((x) => x.source === 'user_save'));
});

test('findParagraphSpan, extractContextSentences, and findSelectionHistory align by neighbor anchors', () => {
  const current = '开场先走过一条湿冷的小巷。\n\n他停在门前，把那把生锈的钥匙塞回口袋。\n\n门缝里漏出一点昏黄的灯光。';
  const targetStart = current.indexOf('把那把生锈的钥匙');
  const targetEnd = targetStart + '把那把生锈的钥匙'.length;

  const span = findParagraphSpan(current, targetStart, targetEnd);
  assert.equal(span.text, '他停在门前，把那把生锈的钥匙塞回口袋。');
  assert.equal(span.prevPara, '开场先走过一条湿冷的小巷。');
  assert.equal(span.nextPara, '门缝里漏出一点昏黄的灯光。');

  const ctx = extractContextSentences(current, targetStart, targetEnd, 80);
  assert.ok(ctx.beforeContext.includes('他停在门前'));
  assert.ok(ctx.afterContext.includes('塞回口袋'));

  const hist = findSelectionHistory({
    currentContent: current,
    selectionStart: targetStart,
    selectionEnd: targetEnd,
    sources: [
      {
        id: 'ai_before_1',
        label: '反重力初稿审校前',
        source: 'ai_before',
        createdAt: '2027-01-02T00:00:00.000Z',
        content: '开场先走过一条湿冷的小巷。\n\n他脚步一滞，瞳孔一缩，默默把铁钥匙收了起来。\n\n门缝里漏出一点昏黄的灯光。',
      },
      {
        id: 'dup_1',
        label: '重复版本',
        source: 'user_save',
        createdAt: '2027-01-02T00:01:00.000Z',
        content: '开场先走过一条湿冷的小巷。\n\n他脚步一滞，瞳孔一缩，默默把铁钥匙收了起来。\n\n门缝里漏出一点昏黄的灯光。',
      },
    ],
  });

  assert.equal(hist.candidates.length, 1);
  assert.ok(hist.candidates[0].text.includes('脚步一滞'));
  assert.ok(hist.candidates[0].inline.some((seg) => seg.type === 'added' || seg.type === 'removed'));
});

test('saveStyleTemplate isolates negative templates from positive samples and injects them into buildPrompt', () => {
  const { repoPath, slug } = makeTempBook();
  saveStyleTemplate({
    repoPath,
    slug,
    polarity: 'positive',
    text: '风从门缝钻进来，他没抬头，只把杯沿转了半圈。',
    tag: '动作细节',
    note: '克制收尾',
    chapterKey: 'ch01',
  });
  saveStyleTemplate({
    repoPath,
    slug,
    polarity: 'negative',
    text: '他的眼神一凛，心中涌起一股难以言喻的复杂情绪。',
    tag: '塑料书面腔',
    note: '别这么写心理',
    chapterKey: 'ch01',
  });

  const parsed = parseStyleAnchors(repoPath, slug);
  assert.equal(parsed.samples.length, 1);
  assert.ok(parsed.samples[0].text.includes('杯沿转了半圈'));
  assert.equal(parsed.negativeTemplates.length, 1);
  assert.ok(parsed.negativeBlock.includes('难以言喻'));

  const cfg = readBookConfig(repoPath, slug);
  const ctx = getPromptContext(repoPath, slug, cfg);
  const built = buildPrompt({
    repoPath,
    template: 'A',
    bookConfig: cfg,
    slug,
    chapterLabel: '第2章',
    promptContext: ctx,
  });
  assert.ok(built.prompt.includes('反面避雷样句'));
  assert.ok(built.prompt.includes('难以言喻'));
});

test('quickAddBookTerm and appendQuickBookNote update book_config, character_voices, and story_bible', () => {
  const { repoPath, slug, bookDir } = makeTempBook();
  quickAddBookTerm({ repoPath, slug, term: '老旧铜表', mode: 'allowlist' });
  let cfg = readBookConfig(repoPath, slug);
  assert.ok(cfg.precision_allowlist.includes('老旧铜表'));

  quickAddBookTerm({ repoPath, slug, term: '瞳孔一缩', mode: 'ban', category: 'forced_imagery_terms' });
  cfg = readBookConfig(repoPath, slug);
  assert.ok(cfg.add_terms.forced_imagery_terms.includes('瞳孔一缩'));

  appendQuickBookNote({
    repoPath,
    slug,
    target: 'character_voices',
    characterName: '林川',
    quote: '少废话，把单子递过来。',
    note: '急躁时用短句',
    chapterKey: 'ch01',
  });
  const voices = fs.readFileSync(path.join(bookDir, 'character_voices.md'), 'utf-8');
  assert.ok(voices.includes('少废话，把单子递过来。'));

  appendQuickBookNote({
    repoPath,
    slug,
    target: 'story_bible',
    sectionTitle: '伏笔与悬念',
    quote: '抽屉夹层里多了一张旧船票。',
    note: '第3章回收',
    chapterKey: 'ch01',
  });
  const bible = fs.readFileSync(path.join(bookDir, 'story_bible.md'), 'utf-8');
  assert.ok(bible.includes('旧船票'));
});

test('runSelectionAction sends compact prompt without full chapter and parses SELECTION_REPLACE', async () => {
  const { repoPath, slug } = makeTempBook();
  const capturedPrompts = [];
  saveState({
    repoPath,
    activeBook: slug,
    editorEngine: 'antigravity',
    agyModel: 'test-model',
  });

  const relay = createRelayOrchestrator({
    broadcast: () => {},
    agyRunner: async ({ prompt }) => {
      capturedPrompts.push(prompt);
      if (prompt.includes('局部改写微任务')) {
        return { text: '<SELECTION_REPLACE>他低头扣紧衣领，没说话。</SELECTION_REPLACE><REASON>去掉套话动词</REASON>', sessionId: '' };
      }
      return { text: '问题：节奏偏拖。建议：改用具体动作。', sessionId: '' };
    },
  });

  const critique = await relay.runSelectionAction({
    book: slug,
    mode: 'critique',
    selectedText: '他脚步一滞，脸色微沉。',
    beforeContext: '无关前句内容。',
    afterContext: '无关后句内容。',
    includeContext: false,
    engine: 'antigravity',
  });
  assert.equal(critique.ok, true);
  assert.ok(!capturedPrompts[0].includes('无关前句内容'));
  assert.ok(critique.critique.includes('节奏偏拖'));

  const rewrite = await relay.runSelectionAction({
    book: slug,
    mode: 'rewrite',
    selectedText: '他脚步一滞，脸色微沉。',
    instruction: '去AI味',
    includeContext: false,
    engine: 'antigravity',
  });
  assert.equal(rewrite.ok, true);
  assert.equal(rewrite.revisedText, '他低头扣紧衣领，没说话。');
  assert.equal(rewrite.reason, '去掉套话动词');
  assert.ok(rewrite.inline.length > 0);
});
