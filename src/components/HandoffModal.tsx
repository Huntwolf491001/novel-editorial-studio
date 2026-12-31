import { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw, Sparkles, X } from 'lucide-react';
import type {
  EditorContextPayload,
  EditorEngine,
  HandoffExecuteResult,
  InterruptedTaskInfo,
} from '../types/studio';
import { studio } from '../lib/transport';

interface HandoffModalProps {
  book: string;
  chapterKey: string;
  currentEngine: EditorEngine;
  defaultTarget?: EditorEngine;
  hasDeepseekApiKey: boolean;
  interruptedTask?: InterruptedTaskInfo | null;
  webTranscript?: { role: 'user' | 'assistant'; text: string }[] | null;
  editorContext?: EditorContextPayload | null;
  onClose: () => void;
  onOpenSettings: () => void;
  onCompleted: (result: HandoffExecuteResult) => void;
  onToast: (msg: string) => void;
}

const ENGINE_OPTIONS: { id: EditorEngine; label: string; desc: string }[] = [
  { id: 'gemini_web', label: 'Gemini 网页编审窗', desc: '双网页隔离 · 0 反重力额度 · 补丁精修' },
  { id: 'deepseek', label: 'DeepSeek API', desc: '全自动流式接管 · 0 手动切换' },
  { id: 'antigravity', label: '反重力 (AGY)', desc: '额度恢复后切回主引擎' },
];

export function HandoffModal({
  book,
  chapterKey,
  currentEngine,
  defaultTarget,
  hasDeepseekApiKey,
  interruptedTask,
  webTranscript,
  editorContext,
  onClose,
  onOpenSettings,
  onCompleted,
  onToast,
}: HandoffModalProps) {
  const initialTarget: EditorEngine =
    defaultTarget && defaultTarget !== currentEngine
      ? defaultTarget
      : currentEngine === 'antigravity'
      ? 'gemini_web'
      : 'antigravity';

  const [targetEngine, setTargetEngine] = useState<EditorEngine>(initialTarget);
  const [brief, setBrief] = useState('');
  const [usedDeepseek, setUsedDeepseek] = useState<boolean | null>(null);
  const [fallbackReason, setFallbackReason] = useState('');
  const [openFreshWebChat, setOpenFreshWebChat] = useState(true);
  const [resumeInterrupted, setResumeInterrupted] = useState(Boolean(interruptedTask));
  const [generating, setGenerating] = useState(false);
  const [executing, setExecuting] = useState(false);

  const engineLabel = (id: EditorEngine) => ENGINE_OPTIONS.find((x) => x.id === id)?.label || id;

  const generatePreview = async (nextTarget = targetEngine) => {
    setGenerating(true);
    try {
      const res = await studio.previewHandoff({
        book,
        chapterKey,
        fromEngine: currentEngine,
        targetEngine: nextTarget,
        webTranscript: webTranscript || null,
        editorContext: editorContext || null,
      });
      setBrief(res.brief);
      setUsedDeepseek(res.usedDeepseek);
      setFallbackReason(res.fallbackReason || '');
    } catch (err) {
      onToast(`生成交接总结失败：${(err as Error).message}`);
    } finally {
      setGenerating(false);
    }
  };

  useEffect(() => {
    generatePreview(initialTarget);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConfirm = async () => {
    setExecuting(true);
    try {
      const res = await studio.executeHandoff({
        book,
        chapterKey,
        fromEngine: currentEngine,
        targetEngine,
        webTranscript: webTranscript || null,
        editorContext: editorContext || null,
        customBrief: brief.trim(),
        openFreshWebChat,
        resumeInterrupted,
      });
      onCompleted(res);
      onClose();
    } catch (err) {
      onToast(`交接失败：${(err as Error).message}`);
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        style={{ width: 'min(640px, 100%)', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={15} color="var(--accent)" />
            <span>无缝编审交接 · 总结接棒</span>
          </div>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div style={{ padding: 16, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
              <span className="badge badge-muted">当前：{engineLabel(currentEngine)}</span>
              <ArrowRight size={13} color="var(--text-muted)" />
              <span style={{ fontWeight: 600 }}>切换至：</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className={`badge ${hasDeepseekApiKey ? 'badge-ok' : 'badge-warn'}`}>
                {hasDeepseekApiKey ? 'DeepSeek 总结已就绪' : '未配 DeepSeek Key（本地摘要兜底）'}
              </span>
              {!hasDeepseekApiKey && (
                <button className="btn btn-sm" onClick={onOpenSettings}>去配置</button>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            {ENGINE_OPTIONS.map((opt) => {
              const active = targetEngine === opt.id;
              const isSame = opt.id === currentEngine;
              return (
                <button
                  key={opt.id}
                  className={`pack-card ${active ? 'selected' : ''}`}
                  style={{ flexDirection: 'column', gap: 4, textAlign: 'left', opacity: isSame ? 0.5 : 1 }}
                  disabled={isSame}
                  onClick={() => {
                    setTargetEngine(opt.id);
                    generatePreview(opt.id);
                  }}
                >
                  <span style={{ fontWeight: 600, fontSize: 12 }}>{opt.label}</span>
                  <span style={{ fontSize: 10.5, color: 'var(--text-muted)', lineHeight: 1.35 }}>{opt.desc}</span>
                </button>
              );
            })}
          </div>

          {interruptedTask && (
            <div className="alert-banner warn" style={{ padding: '7px 10px', fontSize: 12 }}>
              <div style={{ flex: 1 }}>
                检测到中断任务：<strong>{interruptedTask.kind}</strong>（{interruptedTask.chapterKey || book}）
                <div style={{ fontSize: 11, opacity: 0.85, marginTop: 2 }}>{interruptedTask.error}</div>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap', cursor: 'pointer', fontSize: 11.5 }}>
                <input
                  type="checkbox"
                  checked={resumeInterrupted}
                  onChange={(e) => setResumeInterrupted(e.target.checked)}
                />
                交接后立即续跑
              </label>
            </div>
          )}

          {targetEngine === 'gemini_web' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={openFreshWebChat}
                onChange={(e) => setOpenFreshWebChat(e.target.checked)}
              />
              <span>在 Gemini 编审网页中<strong>新开干净对话</strong>再注入交接总结（避免与旧会话串戏）</span>
            </label>
          )}

          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 }}>
              <span className="field-label" style={{ margin: 0 }}>
                交接工作总结预览（可微调后再发）
                {usedDeepseek === true && <span style={{ color: 'var(--ok)', marginLeft: 6, fontWeight: 400 }}>· DeepSeek 生成</span>}
              </span>
              <button
                className="btn btn-sm"
                disabled={generating}
                onClick={() => generatePreview(targetEngine)}
              >
                <RefreshCw size={11} className={generating ? 'spin' : ''} /> {generating ? '总结中…' : '重新生成'}
              </button>
            </div>
            {fallbackReason && (
              <div style={{ fontSize: 11, color: 'var(--warn)', marginBottom: 4 }}>{fallbackReason}</div>
            )}
            <textarea
              className="textarea"
              style={{ width: '100%', minHeight: 200, fontSize: 12, lineHeight: 1.55, fontFamily: 'var(--font-sans)' }}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder={generating ? '正在调用 DeepSeek 提炼编审交接总结…' : '可在此编辑要交给下一任编审的工作总结'}
            />
          </div>
        </div>

        <div style={{ padding: '10px 16px', borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn" onClick={onClose}>取消</button>
          <button
            className="btn btn-primary"
            disabled={executing || generating || targetEngine === currentEngine}
            onClick={handleConfirm}
          >
            {executing ? '交接中…' : `确认交接至「${engineLabel(targetEngine)}」`}
          </button>
        </div>
      </div>
    </div>
  );
}
