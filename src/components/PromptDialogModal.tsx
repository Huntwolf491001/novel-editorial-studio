import { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import type { GuardrailDef } from '../types/studio';
import { AppleSelect } from './AppleSelect';

export type PromptModalState =
  | {
      kind: 'confirm';
      title: string;
      description: string;
      confirmLabel?: string;
      danger?: boolean;
      onConfirm: () => void;
    }
  | {
      kind: 'input';
      title: string;
      label: string;
      initialValue?: string;
      placeholder?: string;
      hint?: string;
      confirmLabel?: string;
      onConfirm: (value: string) => void;
    }
  | {
      kind: 'review-submit';
      title: string;
      initialFinalName: string;
      defaultExportDesktop: boolean;
      guardrails: GuardrailDef[];
      initialChecked: Record<string, boolean>;
      onConfirm: (payload: {
        targetFinalFilename: string;
        alsoExportDesktop: boolean;
        guardrailsChecked: Record<string, boolean>;
      }) => void;
    }
  | {
      kind: 'paste-gemini';
      title: string;
      hint?: string;
      onConfirm: (text: string) => void;
    }
  | {
      kind: 'link-chapter';
      title: string;
      chapterKey: string;
      finals: string[];
      currentLink: string;
      onConfirm: (finalFilename: string) => void;
    };

interface PromptDialogModalProps {
  modal: PromptModalState;
  onClose: () => void;
}

export function PromptDialogModal({ modal, onClose }: PromptDialogModalProps) {
  const [value, setValue] = useState('');
  const [exportDesktop, setExportDesktop] = useState(false);
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (modal.kind === 'input') setValue(modal.initialValue || '');
    if (modal.kind === 'review-submit') {
      setValue(modal.initialFinalName);
      setExportDesktop(modal.defaultExportDesktop);
      setCheckedMap({ ...modal.initialChecked });
    }
    if (modal.kind === 'paste-gemini') setValue('');
    if (modal.kind === 'link-chapter') setValue(modal.currentLink || '');
  }, [modal]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Enter' && modal.kind === 'confirm') {
        e.preventDefault();
        modal.onConfirm();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, onClose]);

  const handleSubmit = () => {
    if (modal.kind === 'confirm') {
      modal.onConfirm();
      onClose();
      return;
    }
    if (modal.kind === 'input') {
      const trimmed = value.trim();
      if (!trimmed) return;
      modal.onConfirm(trimmed);
      onClose();
      return;
    }
    if (modal.kind === 'review-submit') {
      const trimmed = value.trim();
      if (!trimmed) return;
      modal.onConfirm({
        targetFinalFilename: trimmed,
        alsoExportDesktop: exportDesktop,
        guardrailsChecked: checkedMap,
      });
      onClose();
      return;
    }
    if (modal.kind === 'paste-gemini') {
      if (!value.trim()) return;
      modal.onConfirm(value.trim());
      onClose();
      return;
    }
    if (modal.kind === 'link-chapter') {
      modal.onConfirm(value);
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: modal.kind === 'paste-gemini' ? 'min(640px, 100%)' : 'min(480px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>{modal.title}</span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          {modal.kind === 'confirm' && (
            <div style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--text-primary)' }}>{modal.description}</div>
          )}

          {modal.kind === 'input' && (
            <div>
              <label className="field-label">{modal.label}</label>
              <input
                className="input"
                autoFocus
                placeholder={modal.placeholder || ''}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSubmit();
                }}
              />
              {modal.hint && <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 6 }}>{modal.hint}</div>}
            </div>
          )}

          {modal.kind === 'review-submit' && (
            <>
              <div>
                <label className="field-label">确认无误后落入 finals/ 的文件名</label>
                <input
                  className="input"
                  autoFocus
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSubmit();
                  }}
                />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={exportDesktop}
                  onChange={(e) => setExportDesktop(e.target.checked)}
                />
                定稿通过时同步导出到桌面目录（同名文件仍会弹窗二次确认）
              </label>
              <div className="card" style={{ padding: '8px 10px' }}>
                <div className="card-title" style={{ marginBottom: 6 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <ShieldCheck size={13} color="var(--ok)" /> 6 项硬护栏自检（未勾选项会重点交由反重力复核）
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {modal.guardrails.map((g) => (
                    <label key={g.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 11.5, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(checkedMap[g.id])}
                        onChange={(e) => setCheckedMap((prev) => ({ ...prev, [g.id]: e.target.checked }))}
                        style={{ marginTop: 2 }}
                      />
                      <span>{g.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </>
          )}

          {modal.kind === 'paste-gemini' && (
            <>
              {modal.hint && <div className="alert-banner info">{modal.hint}</div>}
              <textarea
                className="textarea"
                rows={10}
                autoFocus
                placeholder="在这里粘贴 Gemini 网页版生成的完整正文…"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </>
          )}

          {modal.kind === 'link-chapter' && (
            <div>
              <label className="field-label">将草稿组 <code>{modal.chapterKey}</code> 绑定到哪个 FINAL 定稿？</label>
              <AppleSelect
                style={{ width: '100%' }}
                value={value}
                options={[
                  { value: '', label: '（取消绑定，单独显示为草稿组）' },
                  ...modal.finals.map((name) => ({ value: name, label: name })),
                ]}
                onChange={(v) => setValue(v)}
              />
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button
            className={`btn ${modal.kind === 'confirm' && modal.danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={handleSubmit}
          >
            {modal.kind === 'confirm'
              ? modal.confirmLabel || '确定'
              : modal.kind === 'review-submit'
              ? '提交反重力终审'
              : modal.kind === 'paste-gemini'
              ? '回传并转交反重力审查'
              : modal.kind === 'link-chapter'
              ? '保存绑定'
              : modal.confirmLabel || '确定'}
          </button>
        </div>
      </div>
    </div>
  );
}
