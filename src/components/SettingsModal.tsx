import { useEffect, useMemo, useState } from 'react';
import {
  ClipboardCopy,
  Cpu,
  FolderOpen,
  Globe,
  Palette,
  RefreshCw,
  Terminal,
  X,
} from 'lucide-react';
import type { AgyStatus, GeminiNetDiag, SidebarPrefs, StudioState } from '../types/studio';
import { toGroupedModelSelectOptions } from '../lib/models';
import { AppleSelect } from './AppleSelect';
import { ACCENT_PRESETS, applyStudioTheme, SURFACE_OPTIONS, type SurfaceStyleId } from '../lib/theme';
import { IS_MCP, studio } from '../lib/transport';

interface SettingsModalProps {
  state: StudioState;
  agyStatus?: AgyStatus;
  bridge?: { port: number; token: string };
  onClose: () => void;
  onSaved: () => void;
  onToast: (msg: string) => void;
}

type SettingsTab = 'models' | 'appearance' | 'network' | 'dirs';

const REF_ITEMS: { key: keyof SidebarPrefs['refs']; label: string }[] = [
  { key: 'story_bible', label: '故事大纲 / 圣经 (story_bible.md)' },
  { key: 'character_voices', label: '角色声纹 (character_voices.md)' },
  { key: 'style_anchors', label: '文风锚点 (style_anchors.md)' },
  { key: 'expression_log', label: '错题表达库 (expression_log.md)' },
  { key: 'book_config', label: '单书规则配置 (book_config.json)' },
];

interface FamilyDef {
  prefix: string;
  label: string;
  efforts: { id: string; label: string; modelId: string }[];
}

const PLANNER_FAMILIES: FamilyDef[] = [
  {
    prefix: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    efforts: [
      { id: 'low', label: 'Low', modelId: 'gemini-4-neon-low' },
      { id: 'medium', label: 'Medium', modelId: 'gemini-4-neon-medium' },
      { id: 'high', label: 'High', modelId: 'gemini-4-neon-high' },
      { id: 'xhigh', label: 'Extra', modelId: 'gemini-4-neon-xhigh' },
    ],
  },
  {
    prefix: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    efforts: [
      { id: 'low', label: 'Low', modelId: 'gemini-4-carbon-low' },
      { id: 'medium', label: 'Medium', modelId: 'gemini-4-carbon-medium' },
      { id: 'high', label: 'High', modelId: 'gemini-4-carbon-high' },
    ],
  },
  {
    prefix: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    efforts: [
      { id: 'low', label: 'Low', modelId: 'claude-opus-5-5-low' },
      { id: 'medium', label: 'Medium', modelId: 'claude-opus-5-5-medium' },
      { id: 'high', label: 'High', modelId: 'claude-opus-5-5-high' },
    ],
  },
];

const EXECUTOR_FAMILIES: FamilyDef[] = [
  {
    prefix: 'gemini-helium',
    label: 'Gemini Helium',
    efforts: [
      { id: 'low', label: 'Low', modelId: 'gemini-helium-low' },
      { id: 'medium', label: 'Medium', modelId: 'gemini-helium-medium' },
      { id: 'high', label: 'High', modelId: 'gemini-helium-high' },
      { id: 'xhigh', label: 'Extra', modelId: 'gemini-helium-xhigh' },
    ],
  },
  {
    prefix: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    efforts: [
      { id: 'low', label: 'Low', modelId: 'gemini-4-hydrogen-low' },
      { id: 'medium', label: 'Medium', modelId: 'gemini-4-hydrogen-medium' },
      { id: 'high', label: 'High', modelId: 'gemini-4-hydrogen-high' },
      { id: 'xhigh', label: 'Extra', modelId: 'gemini-4-hydrogen-xhigh' },
    ],
  },
  {
    prefix: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    efforts: [
      { id: 'low', label: 'Low', modelId: 'gemini-4-neon-low' },
      { id: 'medium', label: 'Medium', modelId: 'gemini-4-neon-medium' },
      { id: 'high', label: 'High', modelId: 'gemini-4-neon-high' },
      { id: 'xhigh', label: 'Extra', modelId: 'gemini-4-neon-xhigh' },
    ],
  },
  {
    prefix: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    efforts: [
      { id: 'low', label: 'Low', modelId: 'claude-sonnet-5-5-low' },
      { id: 'medium', label: 'Medium', modelId: 'claude-sonnet-5-5-medium' },
      { id: 'high', label: 'High', modelId: 'claude-sonnet-5-5-high' },
    ],
  },
];

const ALL_FAMILIES = [...PLANNER_FAMILIES, ...EXECUTOR_FAMILIES];

function splitModelId(modelId: string, families: FamilyDef[]): { prefix: string; effort: string } {
  const id = String(modelId || '').trim().toLowerCase();
  if (!id) return { prefix: '', effort: 'high' };
  for (const fam of families) {
    const hit = fam.efforts.find((e) => e.modelId === id);
    if (hit) return { prefix: fam.prefix, effort: hit.id };
  }
  return { prefix: '', effort: 'high' };
}

function buildRoleModelId(prefix: string, effort: string, families: FamilyDef[]): string {
  if (!prefix) return '';
  const fam = families.find((f) => f.prefix === prefix);
  if (!fam) return '';
  return fam.efforts.find((e) => e.id === effort)?.modelId || fam.efforts[fam.efforts.length - 1].modelId;
}

function formatRoleSummary(modelId: string, families: FamilyDef[]): string {
  if (!modelId) return '跟随默认';
  for (const fam of families) {
    const hit = fam.efforts.find((e) => e.modelId === modelId);
    if (hit) return `${fam.label} (${hit.label})`;
  }
  return modelId;
}

export function SettingsModal({ state, agyStatus, bridge, onClose, onSaved, onToast }: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('models');

  const [repoPath, setRepoPath] = useState(state.repoPath);
  const [desktopExportDir, setDesktopExportDir] = useState(state.desktopExportDir);
  const [autoExportDesktop, setAutoExportDesktop] = useState(Boolean(state.autoExportDesktop));
  const [autoRelay, setAutoRelay] = useState(state.autoRelay !== false);
  const [directFileEdit, setDirectFileEdit] = useState(state.directFileEdit !== false);
  const [quotaMode, setQuotaMode] = useState<'mode1' | 'mode2'>(state.quotaMode || 'mode1');
  const [editorEngine, setEditorEngine] = useState<'antigravity' | 'deepseek' | 'gemini_web'>(state.editorEngine || 'antigravity');
  const [deepseekApiKey, setDeepseekApiKey] = useState('');
  const [clearDeepseekKey, setClearDeepseekKey] = useState(false);
  const [deepseekBaseUrl, setDeepseekBaseUrl] = useState(state.deepseekBaseUrl || 'https://api.deepseek.com');
  const [deepseekModel, setDeepseekModel] = useState(state.deepseekModel || 'deepseek-chat');
  const [deepseekReasoningEffort, setDeepseekReasoningEffort] = useState<'' | 'none' | 'low' | 'high' | 'max'>(
    state.deepseekReasoningEffort ?? 'low'
  );
  const [deepseekForChores, setDeepseekForChores] = useState(state.deepseekForChores !== false);
  const [autoHandoffOnQuota, setAutoHandoffOnQuota] = useState(state.autoHandoffOnQuota !== false);
  const [quotaFallbackTarget, setQuotaFallbackTarget] = useState<'gemini_web' | 'deepseek'>(state.quotaFallbackTarget === 'deepseek' ? 'deepseek' : 'gemini_web');
  const [localPromptAssembly, setLocalPromptAssembly] = useState(Boolean(state.localPromptAssembly));
  const [confirmPromptBeforeSend, setConfirmPromptBeforeSend] = useState(Boolean(state.confirmPromptBeforeSend));
  const [syncEditorContext, setSyncEditorContext] = useState(state.syncEditorContext !== false);
  const [defaultCleanChat, setDefaultCleanChat] = useState(Boolean(state.defaultCleanChat));
  const [testingDeepseek, setTestingDeepseek] = useState(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(state.theme || 'light');
  const [accentPreset, setAccentPreset] = useState<string>(state.accentPreset || 'apple_blue');
  const [accentCustomHex, setAccentCustomHex] = useState<string>(state.accentCustomHex || '#0071e3');
  const [surfaceStyle, setSurfaceStyle] = useState<SurfaceStyleId>(state.surfaceStyle || 'apple');
  const [reducedMotion, setReducedMotion] = useState<boolean>(Boolean(state.reducedMotion));
  const [enableGpuAcceleration, setEnableGpuAcceleration] = useState<boolean>(Boolean(state.enableGpuAcceleration));
  const [editorFont, setEditorFont] = useState<'sans' | 'serif'>(state.editorFont || 'serif');
  const [editorFontSize, setEditorFontSize] = useState(state.editorFontSize || 16);
  const [editorLineHeight, setEditorLineHeight] = useState(state.editorLineHeight || 1.95);

  // Live-preview appearance changes immediately
  useEffect(() => {
    applyStudioTheme({ theme, accentPreset, accentCustomHex, surfaceStyle, reducedMotion });
  }, [theme, accentPreset, accentCustomHex, surfaceStyle, reducedMotion]);

  const [agyPath, setAgyPath] = useState(state.agyPath || '');
  const [agyModel, setAgyModel] = useState(state.agyModel || 'gemini-pro-orchestrator-neon');
  const [agyEffort, setAgyEffort] = useState(state.agyEffort || '');

  const initPlanner = splitModelId(state.orchestratorPlanner || '', PLANNER_FAMILIES);
  const [plannerPrefix, setPlannerPrefix] = useState(initPlanner.prefix);
  const [plannerEffort, setPlannerEffort] = useState(initPlanner.effort);

  const initExecutor = splitModelId(state.orchestratorExecutor || '', EXECUTOR_FAMILIES);
  const [executorPrefix, setExecutorPrefix] = useState(initExecutor.prefix);
  const [executorEffort, setExecutorEffort] = useState(initExecutor.effort);

  const [geminiMode, setGeminiMode] = useState<'agy_clean' | 'api' | 'web'>(state.geminiMode || 'agy_clean');
  const [geminiAgyModel, setGeminiAgyModel] = useState(state.geminiAgyModel || 'gemini-4-neon-high');
  const [geminiModel, setGeminiModel] = useState(state.geminiModel || 'gemini-2.5-pro');
  const [geminiWebPreferredModel, setGeminiWebPreferredModel] = useState(state.geminiWebPreferredModel || '');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [webProxyMode, setWebProxyMode] = useState<'system' | 'custom'>(state.webProxyMode === 'custom' ? 'custom' : 'system');
  const [webProxyUrl, setWebProxyUrl] = useState(state.webProxyUrl || 'http://127.0.0.1:7890');
  const [netDiag, setNetDiag] = useState<GeminiNetDiag | null>(null);

  const [sidebarPrefs, setSidebarPrefs] = useState<SidebarPrefs>(
    JSON.parse(JSON.stringify(state.sidebarPrefs))
  );
  const [localAgy, setLocalAgy] = useState<AgyStatus | undefined>(agyStatus);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (agyStatus) setLocalAgy(agyStatus);
  }, [agyStatus]);

  const isOrchestrator = /orchestrator/i.test(agyModel);
  const plannerModelId = buildRoleModelId(plannerPrefix, plannerEffort, PLANNER_FAMILIES);
  const executorModelId = buildRoleModelId(executorPrefix, executorEffort, EXECUTOR_FAMILIES);

  const standaloneSplit = useMemo(() => splitModelId(agyModel, ALL_FAMILIES), [agyModel]);
  const standaloneFam = useMemo(
    () => ALL_FAMILIES.find((f) => f.prefix === standaloneSplit.prefix) || null,
    [standaloneSplit.prefix]
  );

  const plannerFam = PLANNER_FAMILIES.find((f) => f.prefix === plannerPrefix) || null;
  const executorFam = EXECUTOR_FAMILIES.find((f) => f.prefix === executorPrefix) || null;

  const agyModelOptions = toGroupedModelSelectOptions(localAgy?.models, agyModel);
  const geminiAgyModelOptions = toGroupedModelSelectOptions(localAgy?.models, geminiAgyModel);

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        repoPath: repoPath.trim(),
        desktopExportDir: desktopExportDir.trim(),
        autoExportDesktop,
        autoRelay,
        directFileEdit,
        quotaMode,
        editorEngine,
        deepseekBaseUrl: deepseekBaseUrl.trim() || 'https://api.deepseek.com',
        deepseekModel: deepseekModel.trim() || 'deepseek-chat',
        deepseekReasoningEffort,
        deepseekForChores,
        autoHandoffOnQuota,
        quotaFallbackTarget: 'gemini_web',
        localPromptAssembly,
        confirmPromptBeforeSend,
        syncEditorContext,
        defaultCleanChat,
        theme,
        accentPreset,
        accentCustomHex,
        surfaceStyle,
        reducedMotion,
        enableGpuAcceleration,
        editorFont,
        editorFontSize,
        editorLineHeight,
        agyPath: agyPath.trim(),
        agyModel,
        agyEffort: isOrchestrator ? '' : agyEffort,
        orchestratorPlanner: plannerModelId,
        orchestratorExecutor: executorModelId,
        geminiMode,
        geminiAgyModel,
        geminiModel: geminiModel.trim(),
        geminiWebPreferredModel: geminiWebPreferredModel.trim(),
        webProxyMode,
        webProxyUrl: webProxyUrl.trim() || 'http://127.0.0.1:7890',
        sidebarPrefs,
      };
      if (clearKey) payload.geminiApiKey = '';
      else if (geminiApiKey.trim()) payload.geminiApiKey = geminiApiKey.trim();
      if (clearDeepseekKey) payload.deepseekApiKey = '';
      else if (deepseekApiKey.trim()) payload.deepseekApiKey = deepseekApiKey.trim();

      await studio.updateSettings(payload);
      await studio.applyGeminiProxy({ mode: webProxyMode, proxyUrl: webProxyUrl.trim() || 'http://127.0.0.1:7890' }).catch(() => {});
      onSaved();
      onToast('设置已保存');
      onClose();
    } catch (err) {
      onToast(`保存失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    applyStudioTheme({
      theme: state.theme || 'light',
      accentPreset: state.accentPreset || 'apple_blue',
      accentCustomHex: state.accentCustomHex || '#0071e3',
      surfaceStyle: state.surfaceStyle || 'apple',
      reducedMotion: Boolean(state.reducedMotion),
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={handleCancel}>
      <div
        className="modal"
        style={{ width: 'min(780px, 100%)', height: 'min(640px, 88vh)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span>设置</span>
          <button className="btn btn-ghost" onClick={handleCancel}><X size={16} /></button>
        </div>

        <div className="settings-shell">
          <nav className="settings-nav">
            <button
              className={`settings-nav-btn ${activeTab === 'models' ? 'active' : ''}`}
              onClick={() => setActiveTab('models')}
            >
              <Cpu size={14} /> <span>模型与交响乐团</span>
            </button>
            <button
              className={`settings-nav-btn ${activeTab === 'appearance' ? 'active' : ''}`}
              onClick={() => setActiveTab('appearance')}
            >
              <Palette size={14} /> <span>外观与排版</span>
            </button>
            {!IS_MCP && (
              <button
                className={`settings-nav-btn ${activeTab === 'network' ? 'active' : ''}`}
                onClick={() => setActiveTab('network')}
              >
                <Globe size={14} /> <span>网络与桥接</span>
              </button>
            )}
            <button
              className={`settings-nav-btn ${activeTab === 'dirs' ? 'active' : ''}`}
              onClick={() => setActiveTab('dirs')}
            >
              <FolderOpen size={14} /> <span>目录与同步</span>
            </button>
          </nav>

          <div className="settings-content">
            {activeTab === 'models' && (
              <>
                <div className="card">
                  <div className="card-title">
                    <span>反重力主模型（编辑 / 审查）</span>
                    <span className={`badge ${localAgy?.installed ? 'badge-ok' : 'badge-warn'}`}>
                      {localAgy?.installed ? `agy ${localAgy.version}` : '未检测到 agy'}
                    </span>
                  </div>

                  <div style={{ marginBottom: 10 }}>
                    <AppleSelect
                      style={{ width: '100%' }}
                      value={agyModel}
                      options={agyModelOptions}
                      onChange={(v) => setAgyModel(v)}
                    />
                  </div>

                  {!isOrchestrator && standaloneFam && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <span className="field-label" style={{ margin: 0 }}>当前模型思考强度</span>
                      <div className="effort-pills">
                        {standaloneFam.efforts.map((eff) => (
                          <button
                            key={eff.id}
                            className={`effort-pill ${standaloneSplit.effort === eff.id ? 'active' : ''}`}
                            onClick={() => {
                              setAgyModel(eff.modelId);
                              setAgyEffort('');
                            }}
                          >
                            {eff.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {!isOrchestrator && !standaloneFam && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <span className="field-label" style={{ margin: 0 }}>思考强度（--effort）</span>
                      <div className="effort-pills">
                        {(['', 'low', 'medium', 'high', 'xhigh'] as const).map((eff) => (
                          <button
                            key={eff || 'default'}
                            className={`effort-pill ${agyEffort === eff ? 'active' : ''}`}
                            onClick={() => setAgyEffort(eff)}
                          >
                            {eff ? eff.toUpperCase() : '默认'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Orchestrator Planner / Executor Card */}
                <div className="card" style={{ borderColor: isOrchestrator ? 'var(--accent)' : 'var(--border)' }}>
                  <div className="card-title">
                    <span>交响乐团编排（Orchestrator）</span>
                    <span className={`badge ${isOrchestrator ? 'badge-accent' : 'badge-muted'}`}>
                      {isOrchestrator ? '当前生效' : '切换交响乐团后生效'}
                    </span>
                  </div>

                  <div className="orch-role-row">
                    <div className="orch-role-head">
                      <span className="field-label" style={{ margin: 0 }}>规划器（Planner · 负责方案与审查）</span>
                      <span className="orch-role-chip">{formatRoleSummary(plannerModelId, PLANNER_FAMILIES)}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <AppleSelect
                        style={{ flex: 1, minWidth: 160 }}
                        value={plannerPrefix}
                        options={[
                          { value: '', label: '跟随默认规划器' },
                          ...PLANNER_FAMILIES.map((f) => ({ value: f.prefix, label: f.label })),
                        ]}
                        onChange={(v) => setPlannerPrefix(v)}
                      />
                      {plannerFam && (
                        <div className="effort-pills">
                          {plannerFam.efforts.map((eff) => (
                            <button
                              key={eff.id}
                              className={`effort-pill ${plannerEffort === eff.id ? 'active' : ''}`}
                              onClick={() => setPlannerEffort(eff.id)}
                            >
                              {eff.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="orch-role-row" style={{ marginTop: 10 }}>
                    <div className="orch-role-head">
                      <span className="field-label" style={{ margin: 0 }}>执行器（Executor · 负责具体改稿与工具调用）</span>
                      <span className="orch-role-chip">{formatRoleSummary(executorModelId, EXECUTOR_FAMILIES)}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <AppleSelect
                        style={{ flex: 1, minWidth: 160 }}
                        value={executorPrefix}
                        options={[
                          { value: '', label: '跟随默认执行器' },
                          ...EXECUTOR_FAMILIES.map((f) => ({ value: f.prefix, label: f.label })),
                        ]}
                        onChange={(v) => setExecutorPrefix(v)}
                      />
                      {executorFam && (
                        <div className="effort-pills">
                          {executorFam.efforts.map((eff) => (
                            <button
                              key={eff.id}
                              className={`effort-pill ${executorEffort === eff.id ? 'active' : ''}`}
                              onClick={() => setExecutorEffort(eff.id)}
                            >
                              {eff.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Editor Engine & DeepSeek Seamless Handoff */}
                <div className="card">
                  <div className="card-title">
                    <span>双 Web 备用模式 &amp; DeepSeek 交接总结 API</span>
                    <span className={`badge ${state.hasDeepseekApiKey ? 'badge-ok' : 'badge-muted'}`}>
                      {state.hasDeepseekApiKey ? 'DeepSeek 已配置' : '未配置 DeepSeek'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 10 }}>
                    DeepSeek 仅用于在反重力没额度时提炼《编审交接工作总结》，不参与审稿或写大纲；编审与执笔全部由 Gemini 网页版承担。
                  </div>
                  <div style={{ marginBottom: 10 }}>
                    <label className="field-label">当前编审引擎</label>
                    <AppleSelect
                      style={{ width: '100%' }}
                      value={editorEngine === 'gemini_web' ? 'gemini_web' : 'antigravity'}
                      options={[
                        { value: 'antigravity', label: '反重力 CLI（主引擎）' },
                        { value: 'gemini_web', label: '双 Web 模式（Gemini 编审网页 · 0 额度备用）' },
                      ]}
                      onChange={(v) => setEditorEngine(v as 'antigravity' | 'deepseek' | 'gemini_web')}
                    />
                  </div>
                  <div className="form-grid" style={{ marginBottom: 8 }}>
                    <div>
                      <label className="field-label">DeepSeek API Key {state.hasDeepseekApiKey ? `（已存 ${state.deepseekApiKeyMasked || ''}）` : ''}</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="input"
                          type="password"
                          placeholder="sk-...（留空保持不变）"
                          value={deepseekApiKey}
                          onChange={(e) => setDeepseekApiKey(e.target.value)}
                        />
                        <button
                          className="btn btn-sm"
                          disabled={testingDeepseek}
                          onClick={async () => {
                            setTestingDeepseek(true);
                            try {
                              const res = await studio.testDeepseek({
                                apiKey: deepseekApiKey.trim() || undefined,
                                baseUrl: deepseekBaseUrl.trim(),
                                model: deepseekModel.trim(),
                                reasoningEffort: deepseekReasoningEffort,
                              });
                              onToast(res.ok ? `DeepSeek 连接成功（${res.latencyMs}ms · ${res.model}）` : `连接失败：${res.error}`);
                            } catch (err) {
                              onToast(`连接失败：${(err as Error).message}`);
                            } finally {
                              setTestingDeepseek(false);
                            }
                          }}
                        >
                          {testingDeepseek ? '测试中…' : '测试'}
                        </button>
                      </div>
                      {state.hasDeepseekApiKey && (
                        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, marginTop: 4 }}>
                          <input type="checkbox" checked={clearDeepseekKey} onChange={(e) => setClearDeepseekKey(e.target.checked)} />
                          清除已保存 Key
                        </label>
                      )}
                    </div>
                    <div>
                      <label className="field-label">DeepSeek 模型</label>
                      <AppleSelect
                        style={{ width: '100%' }}
                        value={deepseekModel}
                        options={[
                          { value: 'deepseek-flash', label: 'deepseek-flash（V4.1 推荐·快且便宜·支持思考调节）' },
                          { value: 'deepseek-v4-pro', label: 'deepseek-v4-pro（V4 Pro·高质深度推理）' },
                          { value: 'deepseek-chat', label: 'deepseek-chat（兼容别名 / 中转常用）' },
                          { value: 'deepseek-reasoner', label: 'deepseek-reasoner（兼容推理别名）' },
                          ...(!['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner'].includes(deepseekModel)
                            ? [{ value: deepseekModel, label: deepseekModel }]
                            : []),
                        ]}
                        onChange={(v) => setDeepseekModel(v)}
                      />
                    </div>
                  </div>
                  <div style={{ marginBottom: 8 }}>
                    <label className="field-label">Base URL（兼容任意 OpenAI 格式接口）</label>
                    <input className="input" value={deepseekBaseUrl} onChange={(e) => setDeepseekBaseUrl(e.target.value)} />
                  </div>
                  <div style={{ marginBottom: 10 }}>
                    <label className="field-label">DeepSeek 思考强度（reasoning_effort）</label>
                    <div className="effort-pills">
                      {([
                        ['', '默认'],
                        ['none', '关闭'],
                        ['low', '低'],
                        ['high', '高'],
                        ['max', '极高'],
                      ] as const).map(([val, label]) => (
                        <button
                          key={label}
                          type="button"
                          className={`effort-pill ${deepseekReasoningEffort === val ? 'active' : ''}`}
                          onClick={() => setDeepseekReasoningEffort(val)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.5 }}>
                      官方 DeepSeek V4（deepseek-flash / deepseek-v4-pro）支持开关思考并按档位调节深度；若中转接口不支持该参数会自动无感回退兼容。
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                    <label className="setting-toggle-row">
                      <span>杂活累活自动分流给 DeepSeek（强力省反重力额度）</span>
                      <input type="checkbox" checked={deepseekForChores} onChange={(e) => setDeepseekForChores(e.target.checked)} />
                    </label>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.55, marginTop: -4 }}>
                      自动交给 DeepSeek：开书落盘 JSON、补建分卷与待写细纲、饺子醋排期、圣经增量补丁、错题蒸馏、改动影响排查、选中段仅点评、交接总结。保留给反重力：创意共创、主执笔 Prompt、初稿精修与终审、局部改写。
                    </div>
                    <label className="setting-toggle-row">
                      <span>反重力额度耗尽时自动调用 DeepSeek 总结并无缝接管</span>
                      <input type="checkbox" checked={autoHandoffOnQuota} onChange={(e) => setAutoHandoffOnQuota(e.target.checked)} />
                    </label>
                    <label className="setting-toggle-row">
                      <span>默认使用本地五胶囊直装 Prompt（0 额度，省反重力配额）</span>
                      <input type="checkbox" checked={localPromptAssembly} onChange={(e) => setLocalPromptAssembly(e.target.checked)} />
                    </label>
                  </div>
                </div>

                {/* Quota & In-place Editing Policy */}
                <div className="card">
                  <div className="card-title">审校协作与省额度策略</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <label className="setting-toggle-row">
                      <span>反重力原地修改文件（推荐 · 省输出额度，编辑区实时显示修改）</span>
                      <input type="checkbox" checked={directFileEdit} onChange={(e) => setDirectFileEdit(e.target.checked)} />
                    </label>
                    <label className="setting-toggle-row">
                      <span>开启自动接力（Prompt → Gemini 执笔 → 反重力审查 → 编辑区）</span>
                      <input type="checkbox" checked={autoRelay} onChange={(e) => setAutoRelay(e.target.checked)} />
                    </label>
                    <label className="setting-toggle-row">
                      <span>发往执笔前先暂停让我确认/微调 Prompt（半自动挡）</span>
                      <input type="checkbox" checked={confirmPromptBeforeSend} onChange={(e) => setConfirmPromptBeforeSend(e.target.checked)} />
                    </label>
                    <label className="setting-toggle-row">
                      <span>实时感知当前编辑区内容与修改 Diff</span>
                      <input type="checkbox" checked={syncEditorContext} onChange={(e) => setSyncEditorContext(e.target.checked)} />
                    </label>
                    <label className="setting-toggle-row">
                      <span>起草时默认新开干净对话（防 P6 粉色大象污染）</span>
                      <input type="checkbox" checked={defaultCleanChat} onChange={(e) => setDefaultCleanChat(e.target.checked)} />
                    </label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className="field-label" style={{ margin: 0, whiteSpace: 'nowrap' }}>默认额度档位</span>
                      <AppleSelect
                        style={{ flex: 1 }}
                        value={quotaMode}
                        options={[
                          { value: 'mode1', label: '模式一：反重力原地精修' },
                          { value: 'mode2', label: '模式二：省额度修改单 F 外包 Gemini' },
                        ]}
                        onChange={(v) => setQuotaMode(v as 'mode1' | 'mode2')}
                      />
                    </div>
                  </div>
                </div>

                {/* Gemini Writer Channel */}
                <div className="card">
                  <div className="card-title">Gemini 执笔通道</div>
                  <div className="form-grid">
                    <div>
                      <label className="field-label">通道模式</label>
                      <AppleSelect
                        style={{ width: '100%' }}
                        value={geminiMode}
                        options={[
                          { value: 'agy_clean', label: '独立干净 agy 会话（全自动·免API）' },
                          { value: 'api', label: 'Gemini API Key（全自动·流式）' },
                          { value: 'web', label: '网页版 Gemini App（内嵌/宽屏连接）' },
                        ]}
                        onChange={(v) => setGeminiMode(v as 'agy_clean' | 'api' | 'web')}
                      />
                    </div>
                    {geminiMode === 'agy_clean' && (
                      <div>
                        <label className="field-label">干净会话模型</label>
                        <AppleSelect
                          style={{ width: '100%' }}
                          value={geminiAgyModel}
                          options={geminiAgyModelOptions}
                          onChange={(v) => setGeminiAgyModel(v)}
                        />
                      </div>
                    )}
                    {geminiMode === 'web' && (
                      <div>
                        <label className="field-label">网页版偏好模型 / 思考档（可选）</label>
                        <input
                          className="input"
                          placeholder="留空不干预，如：Neon 高 / Pro / 思考"
                          value={geminiWebPreferredModel}
                          onChange={(e) => setGeminiWebPreferredModel(e.target.value)}
                        />
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 6 }}>
                          {[
                            { label: '不干预', value: '' },
                            { label: 'Neon 高', value: 'Neon 高' },
                            { label: 'Pro', value: 'Pro' },
                            { label: '思考', value: '思考' },
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              className={`btn btn-sm ${geminiWebPreferredModel === preset.value ? 'btn-primary' : ''}`}
                              style={{ padding: '2px 8px', fontSize: 11 }}
                              onClick={() => setGeminiWebPreferredModel(preset.value)}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                        <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                          自动发送或新开对话时，优先在 Gemini 网页右上角/左上角下拉框保持该模型档位。
                        </div>
                      </div>
                    )}
                    {geminiMode === 'api' && (
                      <>
                        <div>
                          <label className="field-label">API 模型</label>
                          <input className="input" value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)} />
                        </div>
                        <div>
                          <label className="field-label">API Key {state.hasGeminiApiKey ? `（已存 ${state.geminiApiKeyMasked || ''}）` : ''}</label>
                          <input className="input" type="password" placeholder="AIza...（留空保持不变）" value={geminiApiKey} onChange={(e) => setGeminiApiKey(e.target.value)} />
                          {state.hasGeminiApiKey && (
                            <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, marginTop: 4 }}>
                              <input type="checkbox" checked={clearKey} onChange={(e) => setClearKey(e.target.checked)} />
                              清除已保存 Key
                            </label>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* agy CLI Path */}
                <div className="card">
                  <div className="card-title">agy CLI 路径与登录</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input className="input" placeholder="留空自动查找" value={agyPath} onChange={(e) => setAgyPath(e.target.value)} />
                    {!IS_MCP && (
                      <>
                        <button
                          className="btn btn-sm"
                          onClick={async () => {
                            const st = await studio.getAgyStatus();
                            setLocalAgy(st);
                            onToast(st.installed ? `agy ${st.version} 正常（${st.models.length} 个模型）` : st.error || '未找到 agy');
                          }}
                        >
                          <RefreshCw size={12} /> 检测
                        </button>
                        <button className="btn btn-sm" onClick={() => studio.openAgyLogin()}>
                          <Terminal size={12} /> 登录
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </>
            )}

            {activeTab === 'appearance' && (
              <>
                <div className="card">
                  <div className="card-title">主题模式与自定义颜色风格（深浅色自动适配）</div>
                  <div className="form-grid" style={{ marginBottom: 14 }}>
                    <div>
                      <label className="field-label">外观模式</label>
                      <div className="effort-pills">
                        <button className={`effort-pill ${theme === 'light' ? 'active' : ''}`} onClick={() => setTheme('light')}>浅色</button>
                        <button className={`effort-pill ${theme === 'dark' ? 'active' : ''}`} onClick={() => setTheme('dark')}>深色</button>
                      </div>
                    </div>
                    <div>
                      <label className="field-label">画布底色风格</label>
                      <div className="effort-pills">
                        {SURFACE_OPTIONS.map((sf) => (
                          <button
                            key={sf.id}
                            className={`effort-pill ${surfaceStyle === sf.id ? 'active' : ''}`}
                            onClick={() => setSurfaceStyle(sf.id)}
                            title={sf.desc}
                          >
                            {sf.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div style={{ marginBottom: 12 }}>
                    <label className="field-label">主题强调色（切换深浅色自动校准高对比度）</label>
                    <div className="swatch-row" style={{ padding: '4px 0' }}>
                      {ACCENT_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          className={`swatch-btn lg ${accentPreset === p.id ? 'active' : ''}`}
                          style={{ background: theme === 'dark' ? p.dark : p.light }}
                          title={p.label}
                          onClick={() => setAccentPreset(p.id)}
                        />
                      ))}
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 4 }}>
                        <input
                          type="color"
                          value={/^#[0-9a-fA-F]{6}$/.test(accentCustomHex) ? accentCustomHex : '#0071e3'}
                          onChange={(e) => {
                            setAccentCustomHex(e.target.value);
                            setAccentPreset('custom');
                          }}
                          title="自定义任意强调色"
                          style={{ width: 28, height: 28, border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}
                        />
                        <input
                          className="input"
                          style={{ width: 88, fontFamily: 'var(--font-mono)', fontSize: 11.5, padding: '4px 6px' }}
                          value={accentCustomHex}
                          onChange={(e) => {
                            const v = e.target.value;
                            setAccentCustomHex(v);
                            if (/^#[0-9a-fA-F]{6}$/.test(v)) setAccentPreset('custom');
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <label className="setting-toggle-row" style={{ marginTop: 4 }}>
                    <span>减弱动态效果（关闭弹窗与菜单弹性微动效）</span>
                    <input type="checkbox" checked={reducedMotion} onChange={(e) => setReducedMotion(e.target.checked)} />
                  </label>
                  <label className="setting-toggle-row" style={{ marginTop: 8 }}>
                    <span>启用 GPU 硬件加速（实验性 · 重启生效，异常自动回退）</span>
                    <input type="checkbox" checked={enableGpuAcceleration} onChange={(e) => setEnableGpuAcceleration(e.target.checked)} />
                  </label>
                </div>

                <div className="card">
                  <div className="card-title">阅读排版</div>
                  <div className="form-grid">
                    <div>
                      <label className="field-label">正文字体</label>
                      <div className="effort-pills">
                        <button className={`effort-pill ${editorFont === 'serif' ? 'active' : ''}`} onClick={() => setEditorFont('serif')}>衬线宋体</button>
                        <button className={`effort-pill ${editorFont === 'sans' ? 'active' : ''}`} onClick={() => setEditorFont('sans')}>现代黑体</button>
                      </div>
                    </div>
                    <div />
                    <div>
                      <label className="field-label">字号 ({editorFontSize}px)</label>
                      <input type="range" min={12} max={24} value={editorFontSize} onChange={(e) => setEditorFontSize(Number(e.target.value))} style={{ width: '100%' }} />
                    </div>
                    <div>
                      <label className="field-label">行距 ({editorLineHeight.toFixed(2)})</label>
                      <input type="range" min={1.4} max={2.4} step={0.05} value={editorLineHeight} onChange={(e) => setEditorLineHeight(Number(e.target.value))} style={{ width: '100%' }} />
                    </div>
                  </div>
                </div>

                <div className="card">
                  <div className="card-title">左侧「全书大纲与参考」显示项</div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 600, marginBottom: 8 }}>
                    <input
                      type="checkbox"
                      checked={sidebarPrefs.showReferences}
                      onChange={(e) => setSidebarPrefs({ ...sidebarPrefs, showReferences: e.target.checked })}
                    />
                    在左侧底部显示参考文档栏
                  </label>
                  {sidebarPrefs.showReferences && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7, paddingLeft: 18 }}>
                      {REF_ITEMS.map((item) => (
                        <label key={item.key} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={Boolean(sidebarPrefs.refs[item.key])}
                            onChange={(e) =>
                              setSidebarPrefs({
                                ...sidebarPrefs,
                                refs: { ...sidebarPrefs.refs, [item.key]: e.target.checked },
                              })
                            }
                          />
                          {item.label}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {activeTab === 'network' && !IS_MCP && (
              <>
                <div className="card">
                  <div className="card-title">
                    <span>内嵌 Gemini 网页网络与代理</span>
                    <span className="badge badge-ok">标准 Chrome UA · 已禁 QUIC</span>
                  </div>
                  <div className="form-grid" style={{ marginBottom: 10 }}>
                    <div>
                      <label className="field-label">网页代理模式</label>
                      <AppleSelect
                        style={{ width: '100%' }}
                        value={webProxyMode}
                        options={[
                          { value: 'system', label: '系统 / 虚拟网卡 TUN（默认）' },
                          { value: 'custom', label: '手动本地 HTTP 代理（如 127.0.0.1:7890）' },
                        ]}
                        onChange={(v) => setWebProxyMode(v as 'system' | 'custom')}
                      />
                    </div>
                    <div>
                      <label className="field-label">本地代理地址</label>
                      <input
                        className="input"
                        disabled={webProxyMode !== 'custom'}
                        value={webProxyUrl}
                        onChange={(e) => setWebProxyUrl(e.target.value)}
                        placeholder="http://127.0.0.1:7890"
                      />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        const d = await studio.getGeminiNetDiag();
                        setNetDiag(d);
                        if (!d) onToast('请在桌面版中使用网络诊断');
                      }}
                    >
                      查看网页失败请求
                    </button>
                    <button className="btn btn-sm" onClick={() => studio.openGeminiDevTools()}>
                      打开网页调试台 (DevTools)
                    </button>
                  </div>
                  {netDiag && (
                    <div className="preview-box" style={{ fontSize: 11, fontFamily: 'var(--font-mono)' }}>
                      <div style={{ color: 'var(--text-secondary)', marginBottom: 4 }}>
                        代理：{netDiag.proxyMode === 'custom' ? netDiag.proxyUrl : '系统/TUN'}
                      </div>
                      {netDiag.recentErrors.length === 0 ? (
                        <div style={{ color: 'var(--ok)' }}>暂无失败的 Google 请求记录。</div>
                      ) : (
                        netDiag.recentErrors.map((e, i) => (
                          <div key={i} style={{ color: 'var(--danger)', wordBreak: 'break-all' }}>
                            [{e.at}] {e.status} {e.method} {e.url}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>

                {bridge && (
                  <div className="card">
                    <div className="card-title">外置浏览器桥接配对码</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 8 }}>
                      安装 <code>bridge/gemini-web-bridge.user.js</code> 后填入以下端口与 Token：
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className="badge badge-muted">端口：{bridge.port}</span>
                      <code style={{ fontSize: 12, padding: '2px 7px', borderRadius: 4, background: 'var(--bg-canvas)', border: '1px solid var(--border)' }}>
                        {bridge.token}
                      </code>
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          await studio.copyText(bridge.token);
                          onToast('已复制配对 Token');
                        }}
                      >
                        <ClipboardCopy size={11} /> 复制 Token
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {activeTab === 'dirs' && (
              <div className="card">
                <div className="card-title">目录与定稿同步</div>
                <label className="field-label">novel-editorial-base 仓库目录</label>
                <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                  <input className="input" value={repoPath} onChange={(e) => setRepoPath(e.target.value)} />
                  {!IS_MCP && (
                    <button className="btn btn-sm" onClick={async () => { const d = await studio.pickDirectory(repoPath); if (d) setRepoPath(d); }}>
                      <FolderOpen size={13} />
                    </button>
                  )}
                </div>
                <label className="field-label">桌面定稿同步目录</label>
                <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
                  <input className="input" value={desktopExportDir} onChange={(e) => setDesktopExportDir(e.target.value)} />
                  {!IS_MCP && (
                    <button className="btn btn-sm" onClick={async () => { const d = await studio.pickDirectory(desktopExportDir); if (d) setDesktopExportDir(d); }}>
                      <FolderOpen size={13} />
                    </button>
                  )}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                  <input type="checkbox" checked={autoExportDesktop} onChange={(e) => setAutoExportDesktop(e.target.checked)} />
                  落入 Final 时同步导出到桌面目录（同名文件仍会二次确认）
                </label>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={handleCancel}>取消</button>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? '保存中…' : '保存设置'}
          </button>
        </div>
      </div>
    </div>
  );
}
