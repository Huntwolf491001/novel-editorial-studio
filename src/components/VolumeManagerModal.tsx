import { useState } from 'react';
import { ArrowDown, ArrowUp, Layers, Plus, Trash2, X } from 'lucide-react';
import type { VolumeDef } from '../types/studio';

interface VolumeManagerModalProps {
  bookTitle: string;
  initialVolumes: VolumeDef[];
  onSave: (volumes: VolumeDef[]) => Promise<void>;
  onClose: () => void;
}

function toNullableInt(val: string): number | null {
  const s = val.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export function VolumeManagerModal({
  bookTitle,
  initialVolumes,
  onSave,
  onClose,
}: VolumeManagerModalProps) {
  const [volumes, setVolumes] = useState<VolumeDef[]>(() =>
    initialVolumes.map((v) => ({ ...v, chapterKeys: [...(v.chapterKeys || [])] }))
  );
  const [saving, setSaving] = useState(false);

  const addVolume = () => {
    const idx = volumes.length + 1;
    setVolumes((prev) => [
      ...prev,
      {
        id: `vol_${Date.now().toString(36)}_${idx}`,
        title: `第 ${idx} 卷`,
        rangeStart: null,
        rangeEnd: null,
        chapterKeys: [],
      },
    ]);
  };

  const updateVolume = (id: string, patch: Partial<VolumeDef>) => {
    setVolumes((prev) => prev.map((v) => (v.id === id ? { ...v, ...patch } : v)));
  };

  const removeVolume = (id: string) => {
    setVolumes((prev) => prev.filter((v) => v.id !== id));
  };

  const moveVolume = (index: number, delta: -1 | 1) => {
    setVolumes((prev) => {
      const next = prev.slice();
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(volumes);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(660px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Layers size={16} color="var(--accent)" />
            <span>管理分卷 · 《{bookTitle}》</span>
          </div>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          <div className="alert-banner info" style={{ fontSize: 11.5, lineHeight: 1.6 }}>
            <span>
              归卷优先级：<strong>手动右键移入的章节</strong> &gt; <strong>章号区间自动匹配</strong> &gt; <strong>未分卷</strong>。
              不填章号区间时，可直接在左侧目录右键任意章节「移动到分卷」。
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {volumes.length === 0 ? (
              <div style={{ padding: '20px 12px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                暂未划分分卷。点击下方「+ 新建分卷」开始整理目录。
              </div>
            ) : (
              volumes.map((v, idx) => (
                <div key={v.id} className="vol-edit-row">
                  <div className="vol-edit-order">
                    <button
                      className="mini-icon-btn"
                      disabled={idx === 0}
                      onClick={() => moveVolume(idx, -1)}
                      title="上移"
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      className="mini-icon-btn"
                      disabled={idx === volumes.length - 1}
                      onClick={() => moveVolume(idx, 1)}
                      title="下移"
                    >
                      <ArrowDown size={12} />
                    </button>
                  </div>

                  <input
                    className="input"
                    style={{ flex: 1, fontSize: 12.5, fontWeight: 600 }}
                    placeholder="分卷名称（如：第一卷 · 暗流）"
                    value={v.title}
                    onChange={(e) => updateVolume(v.id, { title: e.target.value })}
                  />

                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    <input
                      className="input"
                      type="number"
                      style={{ width: 64, fontSize: 11.5, textAlign: 'center', padding: '4px 5px' }}
                      placeholder="起章"
                      value={v.rangeStart ?? ''}
                      onChange={(e) => updateVolume(v.id, { rangeStart: toNullableInt(e.target.value) })}
                      title="自动归卷起始章号（含，留空不限）"
                    />
                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>~</span>
                    <input
                      className="input"
                      type="number"
                      style={{ width: 64, fontSize: 11.5, textAlign: 'center', padding: '4px 5px' }}
                      placeholder="止章"
                      value={v.rangeEnd ?? ''}
                      onChange={(e) => updateVolume(v.id, { rangeEnd: toNullableInt(e.target.value) })}
                      title="自动归卷结束章号（含，留空不限）"
                    />
                  </div>

                  <span className="badge badge-muted" title="已手动指定归入该卷的章节数">
                    手动 {v.chapterKeys.length}
                  </span>

                  <button
                    className="mini-icon-btn danger"
                    onClick={() => removeVolume(v.id)}
                    title="删除此分卷（章节不会删除，只会回到未分卷）"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>

          <div>
            <button className="btn btn-sm" onClick={addVolume}>
              <Plus size={13} /> 新建分卷
            </button>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={saving} onClick={handleSave}>
            {saving ? '保存中…' : '保存分卷结构'}
          </button>
        </div>
      </div>
    </div>
  );
}
