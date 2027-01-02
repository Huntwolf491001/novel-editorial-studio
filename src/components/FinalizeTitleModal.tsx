import { useEffect, useState } from 'react';
import { CheckCircle2, Sparkles, X } from 'lucide-react';
import type { ReviewReadyToFinalize } from '../types/studio';

interface FinalizeTitleModalProps {
  info: ReviewReadyToFinalize;
  onConfirm: (payload: { targetFinalFilename: string; alsoExportDesktop: boolean }) => Promise<void>;
  onClose: () => void;
}

export function FinalizeTitleModal({ info, onConfirm, onClose }: FinalizeTitleModalProps) {
  const [filename, setFilename] = useState(`${info.nextSeq}.md`);
  const [exportDesktop, setExportDesktop] = useState(Boolean(info.alsoExportDesktop));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setFilename(`${info.nextSeq}.md`);
    setExportDesktop(Boolean(info.alsoExportDesktop));
  }, [info]);

  const handleConfirm = async () => {
    let clean = filename.trim();
    if (!clean) clean = `${info.nextSeq}.md`;
    if (!/\.(md|txt)$/i.test(clean)) clean += '.md';
    setSaving(true);
    try {
      await onConfirm({ targetFinalFilename: clean, alsoExportDesktop: exportDesktop });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(520px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={17} color="var(--ok)" />
            <span>{info.manual ? '手动落入定稿（FINAL）' : '终审通过 · 确认定稿入库'}</span>
          </div>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          <div className={`alert-banner ${info.manual ? 'info' : 'ok'}`} style={{ fontSize: 12 }}>
            <span>
              {info.manual
                ? <>直接将当前草稿归档至 <code>finals/</code>（下一序号：<strong>{info.nextSeq}</strong>），不消耗反重力额度。</>
                : <>反重力已确认无客观问题，准备正式落入 <code>finals/</code>（下一序号：<strong>{info.nextSeq}</strong>）。</>}
            </span>
          </div>

          <div>
            <label className="field-label">快捷选择章名（或直接输入自己的名字）</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              <button
                className={`filter-pill ${filename === `${info.nextSeq}.md` ? 'active' : ''}`}
                style={{ flex: 'none', padding: '4px 10px' }}
                onClick={() => setFilename(`${info.nextSeq}.md`)}
              >
                仅用序号（第 {Number(info.nextSeq) || info.nextSeq} 章）
              </button>
              {info.suggestedTitles.map((title) => {
                const candidate = `${info.nextSeq} - ${title}.md`;
                return (
                  <button
                    key={title}
                    className={`filter-pill ${filename === candidate ? 'active' : ''}`}
                    style={{ flex: 'none', padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    onClick={() => setFilename(candidate)}
                  >
                    <Sparkles size={11} /> {title}
                  </button>
                );
              })}
            </div>

            <label className="field-label">定稿文件名</label>
            <input
              className="input"
              autoFocus
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirm();
                if (e.key === 'Escape') onClose();
              }}
            />
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={exportDesktop} onChange={(e) => setExportDesktop(e.target.checked)} />
            同时导出到桌面小说文稿目录（同名文件仍会二次确认）
          </label>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>稍后入库</button>
          <button className="btn btn-ok" disabled={saving} onClick={handleConfirm}>
            {saving ? '入库中…' : '确认落入 Final'}
          </button>
        </div>
      </div>
    </div>
  );
}
