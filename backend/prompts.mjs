import fs from 'node:fs';
import path from 'node:path';
import { extractTailSentences } from './format.mjs';
import { resolveBookPackBundle } from './packs.mjs';

function readTextSafe(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '');
  } catch {
    return '';
  }
}

function extractFirstCodeBlock(sectionText) {
  const m = sectionText.match(/```(?:markdown|md|text)?\r?\n([\s\S]*?)```/);
  return m ? m[1].trim() : sectionText.trim();
}

/**
 * Parse templates/author_system_prompts.md into:
 * - corePrompt
 * - genreBlocks: { [packId]: string }
 * - selfCheckCard
 */
export function loadAuthorSystemPrompts(repoPath) {
  const filePath = path.join(repoPath, 'templates', 'author_system_prompts.md');
  const raw = readTextSafe(filePath);
  if (!raw) {
    return { corePrompt: '', genreBlocks: {}, selfCheckCard: '' };
  }

  const sec1Match = raw.match(/## 一、[^\n]+\r?\n([\s\S]*?)(?=\r?\n---|\r?\n## 二、|$)/);
  const corePrompt = sec1Match ? extractFirstCodeBlock(sec1Match[1]) : '';

  const sec2Match = raw.match(/## 二、[^\n]+\r?\n([\s\S]*?)(?=\r?\n---|\r?\n## 三、|$)/);
  const genreBlocks = {};
  if (sec2Match) {
    const blockRegex = /###\s*\d+\.\s*[^`]*`([a-z0-9_]+)`[^\n]*\r?\n([\s\S]*?)(?=\r?\n###\s*\d+\.|$)/gi;
    let m;
    while ((m = blockRegex.exec(sec2Match[1])) !== null) {
      genreBlocks[m[1]] = extractFirstCodeBlock(m[2]);
    }
  }

  const sec3Match = raw.match(/## 三、[^\n]+\r?\n([\s\S]*)$/);
  const selfCheckCard = sec3Match ? extractFirstCodeBlock(sec3Match[1]) : '';

  return { corePrompt, genreBlocks, selfCheckCard };
}

/**
 * Extract positive anchors, dynamic learning insights, and benchmark sample excerpts
 * from a book's style_anchors.md (compatible with both v1.2 and v2.0 layouts).
 */
export function parseStyleAnchors(repoPath, slug) {
  const filePath = path.join(repoPath, 'books', slug, 'style_anchors.md');
  const raw = readTextSafe(filePath);
  if (!raw) {
    return { anchorsText: '', permanentAnchors: '', dynamicInsights: '', samples: [], negativeTemplates: [], negativeBlock: '' };
  }

  // Strictly isolate Negative Templates section so they never leak into positive samples
  const negSecIdx = raw.search(/\n##\s*[^\n]*(?:反面避雷样句|Negative Templates)/i);
  const positiveRegion = negSecIdx !== -1 ? raw.slice(0, negSecIdx) : raw;
  const negativeRegion = negSecIdx !== -1 ? raw.slice(negSecIdx) : '';

  const samples = [];
  const sampleRegex = /###\s*([^\n]+)\r?\n+```(?:text|txt)?\r?\n([\s\S]*?)```/g;
  let m;
  while ((m = sampleRegex.exec(positiveRegion)) !== null) {
    const title = m[1].trim();
    const text = m[2].trim();
    const cjkLen = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    if (!text || text.includes('在此粘贴') || cjkLen < 6) continue;
    samples.push({ title, text });
  }

  const negativeTemplates = [];
  if (negativeRegion) {
    const negLines = negativeRegion.split(/\r?\n/);
    let inNeg = false;
    for (const line of negLines) {
      const t = line.trim();
      if (/^##\s*.*(?:反面避雷样句|Negative Templates)/i.test(t)) {
        inNeg = true;
        continue;
      }
      if (inNeg && /^##\s+/.test(t)) break;
      if (inNeg && /^[-*]\s+/.test(t)) {
        negativeTemplates.push(t);
      }
    }
  }
  const negativeBlock = negativeTemplates.slice(-8).join('\n').trim();

  const permMatch = positiveRegion.match(
    /##\s*[^\n]*(?:正向常驻|Positive Anchors|常驻正向文风锚点)[^\n]*\r?\n([\s\S]*?)(?=\r?\n##\s|$)/i
  );
  const permanentAnchors = permMatch ? permMatch[1].trim() : '';

  const dynMatch = positiveRegion.match(
    /##\s*[^\n]*(?:动态微调槽|Dynamic Learning)[^\n]*\r?\n([\s\S]*?)(?=\r?\n##\s|$)/i
  );
  const rawDyn = dynMatch ? dynMatch[1].trim() : '';
  const cleanedDynLines = rawDyn
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (!t || t.startsWith('>') || t.includes('待首章审校后滚动填写')) return false;
      return true;
    });
  const dynamicInsights = cleanedDynLines.join('\n').trim();

  // Put newly learned dynamic insights FIRST so clipText never trims them!
  const anchorsText = [
    dynamicInsights ? `### 本书动态微调（最新沉淀）\n${dynamicInsights}` : '',
    permanentAnchors,
  ]
    .filter(Boolean)
    .join('\n\n')
    .trim();

  return { anchorsText, permanentAnchors, dynamicInsights, samples, negativeTemplates, negativeBlock };
}

/**
 * Parse character entries from character_voices.md so users can checkbox-pick
 * ONLY characters appearing in the current scene (Capsule 2).
 */
export function parseCharacters(repoPath, slug) {
  const filePath = path.join(repoPath, 'books', slug, 'character_voices.md');
  const raw = readTextSafe(filePath);
  if (!raw) return [];

  const chars = [];
  const headingRegex = /^###\s+(.+)$/gm;
  const matches = [];
  let m;
  while ((m = headingRegex.exec(raw)) !== null) {
    matches.push({ title: m[1].trim(), index: m.index, end: m.index + m[0].length });
  }

  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].end;
    const end = i + 1 < matches.length ? matches[i + 1].index : raw.length;
    let body = raw.slice(start, end);
    const nextH2 = body.search(/\r?\n##\s+/);
    if (nextH2 !== -1) body = body.slice(0, nextH2);
    body = body.trim();
    const cleanName = matches[i].title
      .replace(/^\d+[\.、]\s*/, '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/`[^`]*`/g, '')
      .replace(/[【】\[\]]/g, '')
      .trim();
    if (!cleanName || cleanName.includes('模板') || cleanName.includes('说明')) continue;
    chars.push({
      id: `char_${i}_${cleanName}`,
      name: cleanName,
      title: matches[i].title,
      body,
    });
  }

  return chars;
}

/**
 * Return structured prompt context data for the Prompt Workbench UI.
 */
export function getPromptContext(repoPath, slug, bookConfig) {
  const { corePrompt, genreBlocks, selfCheckCard } = loadAuthorSystemPrompts(repoPath);
  const { anchorsText, permanentAnchors, dynamicInsights, samples, negativeTemplates, negativeBlock } = parseStyleAnchors(repoPath, slug);
  const characters = parseCharacters(repoPath, slug);
  const activePacks = bookConfig?.packs || [];
  const bundle = resolveBookPackBundle(repoPath, bookConfig);

  const matchedGenreBlocks = bundle.writerGuidanceBlock
    ? [{ pack: 'v2_bundle', text: bundle.writerGuidanceBlock }]
    : activePacks
        .filter((p) => Boolean(genreBlocks[p]))
        .map((p) => ({ pack: p, text: genreBlocks[p] }));

  return {
    corePrompt,
    genreBlocks: matchedGenreBlocks,
    allGenreBlocks: genreBlocks,
    selfCheckCard,
    anchorsText,
    permanentAnchors,
    dynamicInsights,
    samples,
    negativeTemplates,
    negativeBlock,
    coldStartSample: bundle.coldStartSample,
    a2GuidanceBlock: bundle.a2GuidanceBlock,
    auditChecklistBlock: bundle.auditChecklistBlock,
    stylePack: bundle.stylePack?.name || '',
    characters,
  };
}

/**
 * Build ready-to-send prompts matching novel-editorial-base Templates A–F.
 */
export function buildPrompt({
  repoPath,
  slug,
  bookConfig,
  template,
  chapterLabel = '第 X 章',
  targetWords = '4,000–5,000',
  pov = '',
  tailText = '',
  hardState = '',
  infoBoundary = '',
  selectedCharacterIds = [],
  customCharacters = '',
  beatSheet = '',
  microTune = '',
  sampleIndex = 0,
  // Template B fields
  anchorBefore = '',
  anchorAfter = '',
  sceneFacts = '',
  sceneCost = '',
  immutableTerms = '',
  // Template E fields
  halfSplitBoundary = '',
  // Template F fields
  guardrailFixes = '',
  styleFixes = '',
  keepHighlights = '',
  // Template D fields
  prescanSummary = '',
  draftContent = '',
}) {
  const ctx = getPromptContext(repoPath, slug, bookConfig);
  const genreLabel = (bookConfig?.packs || []).join(' / ') || '通用中文长篇';
  const genreBlockText = ctx.genreBlocks.map((g) => g.text).join('\n\n');
  const chosenSample = ctx.samples[sampleIndex] || ctx.samples[0] || null;
  const chosenChars = ctx.characters
    .filter((c) => selectedCharacterIds.includes(c.id))
    .map((c) => `- **${c.title}**\n${c.body}`)
    .join('\n\n');
  const characterSection = [chosenChars, customCharacters.trim()].filter(Boolean).join('\n\n') || '- （在此补充本场出场角色声纹、欲望与人设红线）';
  const safeTail = tailText.trim() ? extractTailSentences(tailText, 3) : '（粘贴上一章最后 2–3 句，仅作接气勿重复）';

  if (template === 'SELF_CHECK') {
    return {
      template: 'SELF_CHECK',
      title: '《执笔 AI 长期自检卡》',
      requiresCleanChat: false,
      description: '一次性发给执笔 AI，搭配「模式二：修改单外包」或新窗口长期写作。',
      prompt: ctx.selfCheckCard,
    };
  }

  if (template === 'A') {
    const prompt = [
      ctx.corePrompt ? `${ctx.corePrompt}\n` : `你是一位擅长【${genreLabel}】的中文长篇作者。直接输出本章正文，不要输出大纲、解释或客套话。\n`,
      `【胶囊 1｜视角、衔接与硬护栏】`,
      `- 书目：《${bookConfig?.title || slug}》｜章节：${chapterLabel}｜目标字数：约 ${targetWords} 字（随戏份自然波动）`,
      `- 视角：第三人称限知，全程紧贴「${pov || '视角角色名'}」，只写他/她看得到、闻得到、听得见、摸得着的事。`,
      `- 上章结尾衔接原文（仅作接气，勿在正文重复）：\n  「${safeTail}」`,
      `- 当前硬状态：${hardState.trim() || '时间 / 地点 / 随身道具与伤势 / 银钱资源'}`,
      `- 信息边界（不可提前写穿）：${infoBoundary.trim() || '（写明角色此刻还不知道什么、哪些伏笔只带过不解释）'}`,
      '',
      `【胶囊 2｜本场出场角色声纹（只放出场者）】`,
      characterSection,
      '',
      `【胶囊 3｜本章场景节拍与真实代价（Beat Sheet）】`,
      beatSheet.trim() || '1. 前 300 字落点：具体的人、正在做的事、眼前的麻烦。\n2. 场景一（铺垫→摩擦）：\n3. 场景二（过程→选择与真实代价）：\n4. 余波与章尾钩子：停在一个具体感官 / 未完动作 / 新麻烦。',
      '',
      `【胶囊 4｜文风与世界观正向规范】`,
      genreBlockText || '（无特定题材扩展块）',
      ctx.anchorsText ? `\n${ctx.anchorsText}` : '',
      chosenSample ? `\n本章参考微样段（只学镜头感、物象密度与节奏，不抄情节与词）：\n「${chosenSample.text}」` : '',
      ctx.negativeBlock ? `\n【监制标定的反面避雷样句（严禁写出类似腔调）】\n${ctx.negativeBlock}` : '',
      microTune.trim() ? `\n【胶囊 5｜本轮隐式正向微调】\n- ${microTune.trim()}` : '',
    ]
      .filter((line) => line !== undefined)
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return {
      template: 'A',
      title: '模板 A｜五胶囊自包含新章 Prompt',
      requiresCleanChat: true,
      description: '适用于新开 Gemini App 干净对话窗口或口气开始漂移时；自包含全部必需上下文。',
      prompt,
    };
  }

  if (template === 'A2') {
    const prompt = [
      `继续写 ${chapterLabel} 正文，直接输出正文，不要附带大纲、说明、标题或客套话。目标约 ${targetWords} 字（随戏份自然波动）。`,
      '',
      `【无缝衔接（勿重复）】`,
      `「${safeTail}」`,
      '',
      `【本章口径同步（仅列新增或易漂移项）】`,
      `- 视角：紧贴「${pov || '视角角色名'}」`,
      `- 时间 / 地点 / 道具 / 伤势变动：${hardState.trim() || '（仅填本轮新增或易错项）'}`,
      `- 信息边界：${infoBoundary.trim() || '（角色此刻各自知道什么、还不知道什么）'}`,
      '',
      `【本章场景节拍与代价】`,
      beatSheet.trim() || '1. 切入与眼前压力：\n2. 冲突推进与阻力：\n3. 关键选择与真实代价：\n4. 章尾落点（具体动作 / 新麻烦 / 未完画面）：',
      '',
      `【正向文风提醒】`,
      '- 动作和口语保持平实顺口，前文交代过的旧伤/设定简写推进，不复读长定语。',
      '- 动作发力靠动词本身和阻力结果立住，少用“猛地/死死/狠狠/立刻/彻底”等用力副词。',
      '- 场景演完直接收笔，省去总结句和心理旁白；高潮聚焦最尖锐的 2–3 个具象反应。',
      ctx.negativeBlock ? `\n【反面避雷样句（严禁模仿）】\n${ctx.negativeBlock}` : '',
      microTune.trim() ? `- ${microTune.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n')
      .trim();

    return {
      template: 'A2',
      title: '模板 A2｜同窗口精简续写 Prompt',
      requiresCleanChat: false,
      description: '适用于日常顺畅连推、沿用同一 Gemini 对话窗口且近期口气稳定时（省上下文、省额度）。',
      prompt,
    };
  }

  if (template === 'B') {
    const prompt = [
      `请只重写下面两个锚点之间的那一场戏，直接输出重写后的该场正文。`,
      '',
      `【前后衔接锚点（原样保留，勿重复输出）】`,
      `- 场前最后一句：「${anchorBefore.trim() || '……'}」`,
      `- 场后第一句：「${anchorAfter.trim() || '……'}」`,
      '',
      `【本场人物声纹与目的】`,
      characterSection,
      '',
      `【本场必须落地的事实与代价】`,
      `1. 必须发生的事件/信息传递：${sceneFacts.trim() || '（1–3 条硬事实，保持不变）'}`,
      `2. 必须留下的余波/代价：${sceneCost.trim() || '（具体可感后果）'}`,
      `3. 不可变专有名词与伏笔句：${immutableTerms.trim() || '……'}`,
      '',
      `【写法要求（正向）】`,
      '- 每句对白都带点试探、回避、抢话或拿手头活计顶回去的意味，人物一边做事或对峙一边把话说出来。',
      '- 用贴合世界观的器物触感、气味和站位变化承载气氛。',
      '- 优先干脆日常动词，重要动作说完整，保留“一个/一下/一阵/一点”等口语缓冲；度量衡与称谓严格统一。',
      chosenSample ? `- 参考节奏样段：\n「${chosenSample.text}」` : '',
      ctx.negativeBlock ? `\n【监制标定的反面避雷样句（严禁写出类似腔调）】\n${ctx.negativeBlock}` : '',
    ]
      .filter(Boolean)
      .join('\n')
      .trim();

    return {
      template: 'B',
      title: '模板 B｜L2 局部场景重构 Prompt',
      requiresCleanChat: false,
      description: '其余段落已达标，仅对汇报对白、动作冻结独白或情绪八股的那一场定向重铸。若已有 P6 苗头建议新开对话。',
      prompt,
    };
  }

  if (template === 'C') {
    // Strictly Clean-Slate Rewrite: zero mention of previous draft errors!
    const prompt = [
      `你是一位擅长【${genreLabel}】的中文长篇作者。请根据下面的完整设定与节拍，从零撰写 ${chapterLabel} 正文，直接输出正文，不要附带说明。`,
      '',
      `【硬性事实与护栏】`,
      `- 书目：《${bookConfig?.title || slug}》｜目标字数：约 ${targetWords} 字`,
      `- 视角：第三人称限知，紧贴「${pov || '视角角色名'}」。`,
      `- 上一段接气尾句（勿重复）：「${safeTail}」`,
      `- 当前时间 / 地点 / 道具 / 伤势 / 银钱：${hardState.trim() || '（完整写明当前硬状态）'}`,
      `- 本章结束时必须达成的结果：${sceneFacts.trim() || '（1–3 条硬结果，供无缝接下章）'}`,
      `- 伏笔与保密边界：${infoBoundary.trim() || '（不提前剧透的伏笔与角色信息盲区）'}`,
      '',
      `【本场角色卡】`,
      characterSection,
      '',
      `【重写后的场景节拍表（铺垫→过程→余波）】`,
      beatSheet.trim() || '1. 开场动作与压力（前 300 字抓人）：\n2. 冲突推进与真实阻碍：\n3. 关键选择与不可逆代价：\n4. 余波与具体章末钩子：',
      '',
      `【文风与语感基准】`,
      genreBlockText,
      ctx.anchorsText,
      chosenSample ? `\n参考样段（仅学节奏与镜头感，用自然地道中文）：\n「${chosenSample.text}」` : '',
      ctx.negativeBlock ? `\n【监制标定的反面避雷样句（严禁写出类似腔调）】\n${ctx.negativeBlock}` : '',
    ]
      .filter((s) => s !== undefined && s !== null)
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return {
      template: 'C',
      title: '模板 C｜L3/L4 干净新对话无污染重写（Clean-Slate）',
      requiresCleanChat: true,
      description: '铁律：必须新开干净对话窗口！严禁粘贴旧草稿、只字不提旧错，彻底根治 P6 反向自证清白。',
      prompt,
    };
  }

  if (template === 'E1') {
    const prompt = [
      ctx.corePrompt ? `${ctx.corePrompt}\n` : `你是一位擅长【${genreLabel}】的中文长篇作者。直接输出正文，不要附带说明。\n`,
      `【胶囊 1｜视角、衔接与硬护栏】`,
      `- 书目：《${bookConfig?.title || slug}》｜章节：${chapterLabel}（上半场）｜目标字数：约 2,000–2,500 字`,
      `- 视角：第三人称限知，全程紧贴「${pov || '视角角色名'}」。`,
      `- 上章结尾衔接原文（勿重复）：「${safeTail}」`,
      `- 当前硬状态：${hardState.trim() || '时间 / 地点 / 随身道具与伤势'}`,
      `- 信息边界：${infoBoundary.trim() || '（伏笔与角色盲区）'}`,
      '',
      `【胶囊 2｜出场角色声纹】`,
      characterSection,
      '',
      `【胶囊 3｜上半场场景节拍（只写前两个节拍）】`,
      beatSheet.trim() || '1. 开场动作与眼前麻烦：\n2. 冲突推进与摩擦升温：',
      '',
      `【本轮输出边界】只写到「${halfSplitBoundary.trim() || '具体的中场停顿动作或刚冒出来的冲突'}」为止，停在紧绷处即可，留足悬念供下半场接续。目标约 2,200 字。`,
      '',
      genreBlockText,
      ctx.anchorsText,
    ]
      .filter(Boolean)
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return {
      template: 'E1',
      title: '模板 E 第 1 轮｜上半场（约 2,200 字）',
      requiresCleanChat: true,
      description: '防止弱记忆端一次性输出 4,000+ 字尾段垮成说教或鸡汤。',
      prompt,
    };
  }

  if (template === 'E2') {
    const prompt = [
      `请紧接下面原文继续写出 ${chapterLabel} 下半场，直接输出后续正文，不要重复接气句，不要附带说明。`,
      '',
      `【上半场末尾（勿重复）】「${safeTail}」`,
      '',
      `【下半场节拍与代价】`,
      beatSheet.trim() || '3. 冲突升级、关键选择与真实不可逆代价：\n4. 余波与具体章末钩子：（停在具体感官、未完动作或眼前麻烦上，不做总结升华）',
      '',
      `【文风提醒】保持前半场的平实动作动词与口语缓冲词；把重语气留给摊牌或受创那一下；演完就收笔，不做总结升华。目标约 2,200 字。`,
      microTune.trim() ? `- ${microTune.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n')
      .trim();

    return {
      template: 'E2',
      title: '模板 E 第 2 轮｜下半场（约 2,200 字）',
      requiresCleanChat: false,
      description: '紧接上半场最后 2–3 句完成冲突代价与冷峻钩子。',
      prompt,
    };
  }

  if (template === 'F') {
    const prompt = [
      `请根据下面修改单对本章初稿做定点修订，并直接输出修订后的完整正文。段间空一行，不要解释改了什么，也不要附带说明。`,
      '',
      `【1. 硬护栏必改点（逐条列位置与正确事实，平实陈述不训斥）】`,
      guardrailFixes.trim() || '- （填写时间线、道具、伤势、封缄或视角边界修正点）',
      '',
      `【2. 文风与密度定向收口（仅列 3–6 处最影响观感的段落，正向指明改法）】`,
      styleFixes.trim() || '- （根据 prescan.py 预检结果填写要收口的副词、气味、书面动词或尾句）',
      '',
      `【3. 原稿高光保留清单（这些句子/桥段改稿时原样保留）】`,
      keepHighlights.trim() || '- （粘贴写得自然、有灵气的原句）',
      '',
      `【4. 交付要求】`,
      `- 保持原有字数体量与全部剧情节拍，直接输出完整改后正文（段间严格空一行）。`,
    ]
      .join('\n')
      .trim();

    return {
      template: 'F',
      title: '模板 F｜省额度《精简修改单》（模式二）',
      requiresCleanChat: false,
      description: '编辑仅输出 300–500 字正向修改单，交给高额度执笔 AI 自出二稿，省 70%–80% 编辑额度。',
      prompt,
    };
  }

  // Template D: editorial review request for Antigravity
  const prompt = [
    `请按照 novel-editorial-base 的 AGENTS.md 和 docs/SOP.md (v1.2)，对《${bookConfig?.title || slug}》${chapterLabel} 执行「模板 D」审稿诊断与精修。`,
    '',
    prescanSummary ? `【prescan.py 预检摘要】\n${prescanSummary.trim()}\n` : '',
    `【审查要求】`,
    `1. 先完成 6 项硬护栏核对（跨夜时间线、道具武器银钱守恒、载具生理自洽、文书封缄损耗、视角边界禁读心、跨章成语脱困黏连）。`,
    `2. 按 L0–L4 分级输出「模板 D 诊断单」，列出病灶定位表与原稿高光保护清单。`,
    `3. 若判定为 L1，直接给出最小改动精修稿（包裹在 \`\`\`text 代码块中，段间严格空一行）；若判定为 L2/L3/L4，给出对应模板 B/C（干净新对话）重写 Prompt。`,
    `4. 如有值得记录的改法，调用 log_fix / studio_log_fix 写入 books/${slug}/expression_log.md。`,
    draftContent ? `\n【待审稿件正文】\n\`\`\`text\n${draftContent.trim()}\n\`\`\`` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .trim();

  return {
    template: 'D',
    title: '模板 D｜发给 Antigravity 精读诊断',
    requiresCleanChat: false,
    description: '将预检快照与当前稿件一键发给 Antigravity（复用订阅额度做编辑精读与 L1 精修）。',
    prompt,
  };
}
