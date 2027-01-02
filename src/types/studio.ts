export interface BookSummary {
  slug: string;
  title: string;
  writer_model: string;
  platform: string;
  packs: string[];
  style_pack?: string;
  knowledge_bases?: string[];
  draftCount: number;
  finalCount: number;
}

export interface PackInfo {
  name: string;
  category?: 'genre' | 'relationship' | 'platform';
  label: string;
  description: string;
  highlights: string;
  cocreateQuestions?: string[];
  auditChecklistCount?: number;
}

export interface StylePackInfo {
  name: string;
  category: 'style';
  label: string;
  description: string;
  highlights: string;
  styleRecipe?: {
    rhythm?: string;
    modifiers?: string;
    emotion?: string;
    dialogue?: string;
    ending?: string;
    a2_reminder?: string;
  } | null;
  microSample?: {
    title: string;
    text: string;
  } | null;
}

export interface MustHaveSceneItem {
  id?: string;
  placement: string;
  detail: string;
  targetVolume?: string;
  targetChapter?: string;
  setup?: string;
  done?: boolean;
}

export interface ScaffoldStructureResult {
  ok: boolean;
  createdOutlines: string[];
  skippedOutlines: string[];
  volumeConfig: VolumeConfig;
  chapters: ChapterBanner[];
  files: BookFiles;
  summary: string;
  engine?: string;
}

export interface CocreateFinalizeResult {
  ok: boolean;
  slug: string;
  title: string;
  createdFiles: string[];
  notebookPackPath: string;
  blueprintSummary: string;
  volumeCount?: number;
  plannedChapterCount?: number;
  engine?: string;
}

export interface BookFileEntry {
  name: string;
  relPath: string;
  group: 'draft' | 'final' | 'doc' | 'outline' | 'prompt';
  chapterKey: string;
  cjkChars?: number;
  bytes: number;
  mtimeMs: number;
}

export interface ChapterBanner {
  id: string;
  chapterKey: string;
  title: string;
  status: 'final' | 'draft' | 'planned';
  sortOrder: number;
  defaultFile: BookFileEntry;
  versions: BookFileEntry[];
  versionCount: number;
}

export interface BookFiles {
  drafts: BookFileEntry[];
  finals: BookFileEntry[];
  docs: BookFileEntry[];
  outlines?: BookFileEntry[];
  prompts?: BookFileEntry[];
}

export interface VolumeDef {
  id: string;
  title: string;
  rangeStart: number | null;
  rangeEnd: number | null;
  chapterKeys: string[];
}

export interface VolumeConfig {
  volumes: VolumeDef[];
}

export interface ImportPreviewItem {
  index: number;
  title: string;
  filename: string;
  chapterKey: string;
  cjkChars: number;
  preview: string;
  content: string;
  selected?: boolean;
}

export interface ImportExecuteResult {
  ok: boolean;
  imported: { relPath: string; filename: string; chapterKey: string; cjkChars: number }[];
  skipped: { filename: string; reason: string }[];
  totalChars: number;
  volumeConfig: VolumeConfig;
  chapters: ChapterBanner[];
  files: BookFiles;
}

export interface BookConfig {
  slug: string;
  title: string;
  writer_model: string;
  platform: string;
  packs: string[];
  style_pack?: string;
  knowledge_bases?: string[];
  thresholds: Record<string, number>;
  precision_allowlist: string[];
  required_names: string[];
  required_terms: string[];
  add_terms: Record<string, string[]>;
  remove_terms: Record<string, string[]>;
}

export interface ExpressionLogRow {
  chapter: string;
  category: string;
  orig: string;
  revised: string;
  why: string;
}

export interface ExpressionLogData {
  rows: ExpressionLogRow[];
  counts: Record<string, number>;
  total: number;
  needsDistill: boolean;
}

export interface GuardrailDef {
  id: string;
  label: string;
}

export interface SidebarPrefs {
  showReferences: boolean;
  refs: {
    story_bible: boolean;
    character_voices: boolean;
    style_anchors: boolean;
    expression_log: boolean;
    book_config: boolean;
  };
}

export interface LayoutPrefs {
  leftWidth: number;
  rightWidth: number;
}

export interface QuickPromptItem {
  id: string;
  label: string;
  prompt: string;
}

export interface PromptCharacter {
  id: string;
  name: string;
  title: string;
  body: string;
}

export interface PromptContextData {
  corePrompt: string;
  genreBlocks: { pack: string; text: string }[];
  selfCheckCard: string;
  anchorsText: string;
  samples: { title: string; text: string }[];
  negativeTemplates?: string[];
  negativeBlock?: string;
  characters: PromptCharacter[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: string;
  meta?: Record<string, unknown>;
}

export interface BookChatHistory {
  agySessionId: string;
  geminiWriterSessionId: string;
  antigravity: ChatMessage[];
  gemini: ChatMessage[];
}

export interface DialogItem {
  id: string;
  title: string;
  source: 'studio' | 'agy_cli' | 'desktop_import' | 'web_bookmark' | 'imported';
  agySessionId?: string;
  sessionId?: string;
  webUrl?: string;
  carryoverContext?: string;
  carryoverInjected?: boolean;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface BookDialogs {
  activeAntigravityId: string;
  activeGeminiId: string;
  antigravity: DialogItem[];
  gemini: DialogItem[];
}

export interface ExternalDialogRef {
  conversationId: string;
  source: 'desktop_import' | 'agy_cli';
  title: string;
  sizeBytes: number;
  updatedAt: string;
  transcriptPath: string;
}

export interface ExternalDialogPreview {
  title: string;
  totalMessages: number;
  userTurns: number;
  preview: { role: 'user' | 'assistant'; at: string; text: string }[];
}

export interface SnapshotSummary {
  id: string;
  relPath: string;
  note: string;
  source?: string;
  cjkChars: number;
  createdAt: string;
}

export interface SelectionInlineSegment {
  type: 'equal' | 'added' | 'removed';
  text: string;
}

export interface SelectionHistoryCandidate {
  id: string;
  label: string;
  source: string;
  createdAt: string;
  text: string;
  score: number;
  inline: SelectionInlineSegment[];
}

export interface SelectionHistoryResult {
  ok: boolean;
  replaceStart: number;
  replaceEnd: number;
  currentText: string;
  candidates: SelectionHistoryCandidate[];
}

export interface SelectionAiResult {
  ok: boolean;
  mode: 'critique' | 'rewrite';
  engine: 'antigravity' | 'deepseek';
  model: string;
  critique?: string;
  originalText?: string;
  revisedText?: string;
  reason?: string;
  inline?: SelectionInlineSegment[];
  estimatedInputChars: number;
  relPath?: string;
  chapterKey?: string;
}

export interface BookAuditRow {
  relPath: string;
  name: string;
  chapterKey: string;
  cjkChars: number;
  sentenceCv: number;
  dialogueRatio: number;
  p1: number;
  p2Forced: number;
  p2Stiff: number;
  p3: number;
  p4: number;
  p5: number;
  p6: number;
  burstPer1k: number;
  redAlerts: number;
  yellowAlerts: number;
}

export interface AgyStatus {
  installed: boolean;
  exePath: string;
  version: string;
  error?: string;
  models: { id: string; label: string }[];
}

export interface AgyQuotaWindow {
  percent: number;
  resetAt: string;
}

export interface AgyUsageGroup {
  name: string;
  family: 'gemini' | 'claude_gpt' | 'other';
  fiveHour: AgyQuotaWindow | null;
  weekly: AgyQuotaWindow | null;
}

export interface AgyUsageData {
  ok: boolean;
  fetchedAt: string;
  groups: AgyUsageGroup[];
  error?: string;
}

export interface KnowledgeBaseMeta {
  slug: string;
  name: string;
  description: string;
  tags: string[];
  createdAt?: string;
  updatedAt?: string;
  docCount: number;
  totalCjkChars: number;
}

export interface KbDocEntry {
  name: string;
  scope: 'global' | 'book';
  slug: string;
  cjkChars: number;
  bytes: number;
  mtimeMs: number;
  preview: string;
}

export interface BookKnowledgeOverview {
  globalKbs: KnowledgeBaseMeta[];
  mountedSlugs: string[];
  bookPrivateDocs: KbDocEntry[];
  activeSummary: {
    mountedGlobalCount: number;
    privateDocCount: number;
    totalDocs: number;
    totalCjkChars: number;
  };
}

export interface NotebookExportResult {
  ok: boolean;
  filePath: string;
  filename: string;
  cjkChars: number;
  docCount: number;
  kbCount: number;
  includedLivingDocs: number;
}

export type EditorEngine = 'antigravity' | 'deepseek' | 'gemini_web';

export type RelayStage =
  | 'idle'
  | 'antigravity_prompting'
  | 'waiting_prompt_confirm'
  | 'gemini_writing'
  | 'waiting_gemini_web'
  | 'waiting_editor_web'
  | 'antigravity_auditing'
  | 'antigravity_verifying'
  | 'error'
  | 'done';

export interface InterruptedTaskInfo {
  kind: string;
  book: string;
  chapterKey: string;
  error: string;
  failedAt: string;
}

export interface QuotaExhaustedEvent {
  book: string;
  chapterKey: string;
  taskKind: string;
  error: string;
  hasDeepseekApiKey: boolean;
  defaultTarget: 'gemini_web' | 'deepseek';
  autoHandoff: boolean;
}

export interface HandoffPreviewResult {
  ok: boolean;
  brief: string;
  usedDeepseek: boolean;
  fallbackReason?: string;
  charCount: number;
  createdAt: string;
}

export interface HandoffExecuteResult {
  ok: boolean;
  brief: string;
  usedDeepseek: boolean;
  fallbackReason?: string;
  targetEngine: EditorEngine;
  resumed?: boolean;
  resumedKind?: string;
  bootstrap?: BootstrapData;
}

export interface RelayStatus {
  running: boolean;
  stage: RelayStage;
  message: string;
  book: string;
  chapterKey: string;
  updatedAt: string | null;
  hasPausedWebRelay?: boolean;
  pendingWriterPrompt?: string;
  hasPausedEditorWebRelay?: boolean;
  editorWebTaskKind?: string;
  pendingEditorPrompt?: string;
  pendingPromptConfirm?: {
    book: string;
    chapterKey: string;
    writerPrompt: string;
    cleanChat: boolean;
    templateMode: string;
  } | null;
  interruptedTask?: InterruptedTaskInfo | null;
}

export interface StudioState {
  repoPath: string;
  desktopExportDir: string;
  activeBook: string;
  quotaMode: 'mode1' | 'mode2';
  theme: 'light' | 'dark';
  accentPreset?: string;
  accentCustomHex?: string;
  surfaceStyle?: 'apple' | 'paper' | 'tinted';
  reducedMotion?: boolean;
  enableGpuAcceleration?: boolean;
  editorFont: 'sans' | 'serif';
  editorFontSize: number;
  editorLineHeight: number;
  layoutPrefs: LayoutPrefs;
  quickPrompts: QuickPromptItem[];
  agyPath: string;
  agyModel: string;
  agyEffort?: string;
  orchestratorPlanner?: string;
  orchestratorExecutor?: string;
  directFileEdit?: boolean;
  editorEngine?: EditorEngine;
  deepseekBaseUrl?: string;
  deepseekModel?: string;
  deepseekReasoningEffort?: '' | 'none' | 'low' | 'high' | 'max';
  hasDeepseekApiKey?: boolean;
  deepseekApiKeyMasked?: string;
  deepseekForChores?: boolean;
  autoHandoffOnQuota?: boolean;
  quotaFallbackTarget?: 'gemini_web' | 'deepseek';
  localPromptAssembly?: boolean;
  geminiMode: 'agy_clean' | 'api' | 'web';
  geminiAgyModel: string;
  geminiModel: string;
  geminiWebPreferredModel?: string;
  webProxyMode?: 'system' | 'custom';
  webProxyUrl?: string;
  hasGeminiApiKey: boolean;
  geminiApiKeyMasked?: string;
  autoRelay: boolean;
  confirmPromptBeforeSend?: boolean;
  syncEditorContext?: boolean;
  defaultCleanChat?: boolean;
  autoExportDesktop: boolean;
  sidebarPrefs: SidebarPrefs;
  chapterLinks: Record<string, Record<string, string>>;
  chapterMeta: Record<string, { stage?: number; grade?: string; guardrails?: Record<string, boolean>; notes?: string }>;
  chatHistory: Record<string, BookChatHistory>;
}

export interface BootstrapData {
  repoExists: boolean;
  state: StudioState;
  guardrailDefs?: GuardrailDef[];
  books: BookSummary[];
  packs: PackInfo[];
  stylePacks?: StylePackInfo[];
  activeBook: string;
  files: BookFiles;
  chapters: ChapterBanner[];
  dialogs?: BookDialogs | null;
  bookConfig: BookConfig | null;
  expressionLog: ExpressionLogData;
  promptContext?: PromptContextData | null;
  knowledge?: BookKnowledgeOverview;
  volumeConfig?: VolumeConfig;
  agyStatus?: AgyStatus;
  agyUsage?: AgyUsageData | null;
  relayStatus?: RelayStatus;
  bridge?: { port: number; token: string; hasPendingPrompt: boolean };
}

export interface PrescanHit {
  line: number;
  match: string;
  snippet: string;
}

export interface PrescanResult {
  targetRelPath: string;
  beforeRelPath: string | null;
  historyUsed: string[];
  markdown: string;
  report: {
    metrics: {
      cjk_chars: number;
      sentences: number;
      sentence_cv: number;
      dialogue_ratio: number;
    };
    comparison?: {
      cjk_delta?: number;
      P6_neg_delta?: number;
      P2_buffer_per_1k_delta?: number;
      before_chars?: number;
      after_chars?: number;
      char_delta?: number;
      negation_delta?: number;
      buffer_delta?: number;
    };
    cross_chapter?: {
      phrase: string;
      current_count: number;
      chapters: number;
      sources: string[];
      slow_burn?: boolean;
    }[];
    pain_points: {
      P1_contrast: { count: number; per_1k: number; alert: boolean; hits: PrescanHit[] };
      P2_compression: {
        alert: boolean;
        forced_total: number;
        forced_hits: Record<string, PrescanHit[]>;
        stiff_verb_total: number;
        stiff_verb_hits: Record<string, PrescanHit[]>;
        pseudo_literary_total?: number;
        pseudo_literary_hits?: Record<string, PrescanHit[]>;
        compression_formula_count?: number;
        compression_formula_hits?: PrescanHit[];
        buffer_per_1k: number;
      };
      P3_precision: { count: number; alert: boolean; hits: PrescanHit[] };
      P4_inflation: {
        total: number;
        per_1k: number;
        alert: boolean;
        rear_inflating: boolean;
        hits?: Record<string, PrescanHit[]>;
        adj_stacks?: { line: number; reason: string; snippet: string }[];
      };
      P5_jargon: { total: number; alert: boolean; modern_hits: Record<string, PrescanHit[]>; era_hits: Record<string, PrescanHit[]> };
      P6_defensive_negation: { alert: boolean; pattern_count: number; pattern_hits: PrescanHit[] };
      M7_cliches: {
        ai_total: number;
        burst_per_1k: number;
        burst_alert: boolean;
        word_families_alert_count?: number;
        word_families?: Record<
          string,
          { label: string; total: number; per_1k: number; max_per_1k: number; alert: boolean; hits: Record<string, PrescanHit[]> }
        >;
      };
      V2_structure?: {
        alert: boolean;
        tail_preach: { count: number; alert: boolean; hits: PrescanHit[] };
        similes: { count: number; per_1k: number; alert: boolean; hits: PrescanHit[] };
        multi_smell: { count: number; alert: boolean; hits: PrescanHit[] };
        short_para_runs: { count: number; alert: boolean; runs: { start_line: number; end_line: number; count: number; sample: string }[] };
        platform?: {
          alert: boolean;
          long_paras: { line: number; cjk: number; snippet: string }[];
          opening_wall: boolean;
          uniform_alert: boolean;
          uniform_detail: string;
        };
      };
    };
  };
}

export interface DiffInlineSeg {
  type: 'equal' | 'added' | 'removed';
  text: string;
}

export interface ReviewHunk {
  id: string;
  type: 'equal' | 'modified' | 'added' | 'removed';
  oldIndex: number | null;
  newIndex: number | null;
  oldText: string;
  newText: string;
  similarity: number;
  inline: DiffInlineSeg[];
  category?: string;
  reason?: string;
  decision: 'equal' | 'pending' | 'accept' | 'keep' | 'custom';
  customText: string;
}

export interface ReviewSession {
  book?: string;
  originalContent?: string;
  chapterKey: string;
  sourceLabel: string;
  savedRelPath: string;
  targetFinalFilename?: string;
  summary: {
    beforeChars: number;
    afterChars: number;
    charDelta: number;
    modified: number;
    added: number;
    removed: number;
  };
  hunks: ReviewHunk[];
}

export interface WebHistoryLinkItem {
  chatId: string;
  title: string;
  url: string;
}

export interface ChunkItem {
  index: number;
  total: number;
  cjkChars: number;
  paragraphCount: number;
  startParagraph: number;
  endParagraph: number;
  text: string;
}

export interface EditorContextPayload {
  enabled: boolean;
  relPath: string;
  chapterKey: string;
  isFinal: boolean;
  isDoc: boolean;
  dirty: boolean;
  content: string;
  baselineContent: string;
}

export interface LearningSummary {
  userEditCount: number;
  fixesLogged: number;
  insightsAdded: string[];
  sampleAdded: string;
  expressionTotal: number;
  needsDistill: boolean;
}

export interface ReviewReadyToFinalize {
  book: string;
  chapterKey: string;
  savedRelPath: string;
  content: string;
  nextSeq: string;
  suggestedTitles: string[];
  defaultFilename: string;
  alsoExportDesktop: boolean;
  manual?: boolean;
  learningSummary?: LearningSummary;
}

export interface GeminiNetDiag {
  chromeUA: string;
  proxyMode: 'system' | 'custom';
  proxyUrl: string;
  recentErrors: { at: string; method: string; status: string; url: string }[];
}

declare global {
  interface Window {
    electronAPI?: {
      isElectron: boolean;
      pickDirectory: (defaultPath?: string) => Promise<string | null>;
      pickTextFiles?: () => Promise<string[]>;
      readClipboard: () => Promise<string>;
      writeClipboard: (text: string) => Promise<boolean>;
      openExternal: (url: string) => Promise<boolean>;
      revealInFolder: (filePath: string) => Promise<boolean>;
      saveExportFile?: (opts: {
        defaultFilename: string;
        base64: string;
        format: 'txt' | 'md' | 'docx';
      }) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string; error?: string }>;
      openAgyLogin: () => Promise<{ ok: boolean; error?: string }>;
      openGeminiWindow?: (opts?: { url?: string; book?: string }) => Promise<{ ok: boolean; reused?: boolean }>;
      applyGeminiProxy?: (opts: { mode: 'system' | 'custom'; proxyUrl: string }) => Promise<{ ok: boolean; error?: string }>;
      getGeminiNetDiag?: () => Promise<GeminiNetDiag>;
      openGeminiDevTools?: () => Promise<{ ok: boolean }>;
      getAppInfo: () => Promise<{ port: number; pairingToken: string; platform: string }>;
    };
  }
}
