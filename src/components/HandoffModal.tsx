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
  const isGoingToWeb =
    defaultTarget === 'gemini_web' ||
    (defaultTarget !== 'antigravity' && currentEngine !== 'gemini_web');
  const targetEngine: EditorEngine = isGoingToWeb ? 'gemini_web' : 'antigravity';

  const [brief, setBrief] = useState('');
  const [usedDeepseek, setUsedDeepseek] = useState<boolean | null>(null);
  const [fallbackReason, setFallbackReason] = useState('');
  const [openFreshWebChat, setOpenFreshWebChat] = useState(true);
  const [resumeInterrupted, setResumeInterrupted] = useState(Boolean(interruptedTask));
  const [generating, setGenerating] = useState(false);
  const [executing, setExecuting] = useState(false);

  const generatePreview = async () => {
    setGenerating(true);
    try {
      const res = await studio.previewHandoff({
        book,
        chapterKey,
        fromEngine: currentEngine,
        targetEngine,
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
    generatePreview();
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
        style={{ width: 'min(620px, 100%)', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={15} color="var(--accent)" />
            <span>{isGoingToWeb ? '一键切换双 Web 模式 · 交接总结' : '切回反重力 · 交接总结'}</span>
          </div>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div style={{ padding: 16, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
              <span className="badge badge-muted">{isGoingToWeb ? '反重力 CLI' : '双 Web 模式'}</span>
              <ArrowRight size={13} color="var(--text-muted)" />
              <span className="badge badge-accent">{isGoingToWeb ? '双 Web 模式（编审网页 + 执笔网页）' : '反重力 CLI'}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className={`badge ${hasDeepseekApiKey ? 'badge-ok' : 'badge-warn'}`}>
                {hasDeepseekApiKey ? 'DeepSeek 仅用于总结交接' : '未配 DeepSeek Key（本地摘要兜底）'}
              </span>
              {!hasDeepseekApiKey && (
                <button className="btn btn-sm" onClick={onOpenSettings}>去配置</button>
              )}
            </div>
          </div>

          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
            DeepSeek <strong>仅负责提炼当前工作状态并交接</strong>，不参与审稿或写大纲。切换后编审与执笔均由 Gemini 网页版承担（0 反重力额度）。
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

          {isGoingToWeb && (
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
                onClick={generatePreview}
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
            disabled={executing || generating}
            onClick={handleConfirm}
          >
            {executing
              ? '交接中…'
              : isGoingToWeb
              ? '确认切换双 Web 并自动发送交接总结'
              : '确认切回反重力并注入交接总结'}
          </button>
        </div>
      </div>
    </div>
  );
}
