import { useEffect, useState } from 'react';
import { Camera, GitCompare, RotateCcw, X } from 'lucide-react';
import type { SnapshotSummary } from '../types/studio';
import { studio } from '../lib/transport';

interface SnapshotModalProps {
  book: string;
  relPath: string;
  currentContent: string;
  onRestore: (content: string, label: string) => void;
  onDiff: (content: string, label: string) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export function SnapshotModal({
  book,
  relPath,
  currentContent,
  onRestore,
  onDiff,
  onToast,
  onClose,
}: SnapshotModalProps) {
  const [list, setList] = useState<SnapshotSummary[]>([]);
  const [note, setNote] = useState('');
  const [onlyCurrent, setOnlyCurrent] = useState(true);
  const [loading, setLoading] = useState(true);

  const load = async (filterCurrent: boolean) => {
    setLoading(true);
    try {
      const res = await studio.listSnapshots(book, filterCurrent ? relPath : '');
      setList(res.snapshots || []);
    } catch (err) {
      onToast(`加载快照失败：${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(onlyCurrent);
  }, [book, relPath, onlyCurrent]);

  const handleCreate = async () => {
    try {
      await studio.createSnapshot({
        book,
        relPath,
        content: currentContent,
        note: note.trim() || '大改前手动快照',
      });
      setNote('');
      onToast('已创建本地快照');
      await load(onlyCurrent);
    } catch (err) {
      onToast(`创建快照失败：${(err as Error).message}`);
    }
  };

  const handleAction = async (snap: SnapshotSummary, action: 'restore' | 'diff') => {
    try {
      const full = await studio.readSnapshot(book, snap.id);
      if (action === 'restore') {
        onRestore(full.content, snap.note);
        onClose();
      } else {
        onDiff(full.content, `快照：${snap.note}`);
        onClose();
      }
    } catch (err) {
      onToast(`读取快照失败：${(err as Error).message}`);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(620px, 100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Camera size={15} color="var(--accent)" /> 本地版本快照（最多保留 40 个/书）
          </span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              placeholder="输入快照备注（如：删改前备份）"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleCreate(); }}
            />
            <button className="btn btn-primary" onClick={handleCreate}>
              <Camera size={13} /> 立即快照
            </button>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={onlyCurrent} onChange={(e) => setOnlyCurrent(e.target.checked)} />
            仅显示当前文件（{relPath}）的快照
          </label>

          {loading ? (
            <div style={{ padding: 18, textAlign: 'center', color: 'var(--text-muted)' }}>读取中…</div>
          ) : list.length === 0 ? (
            <div style={{ padding: 18, textAlign: 'center', color: 'var(--text-muted)' }}>暂无快照记录。</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {list.map((snap) => (
                <div key={snap.id} className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>{snap.note}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {snap.createdAt.slice(0, 19).replace('T', ' ')} · {snap.cjkChars} 字 · {snap.relPath}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button className="btn btn-sm" onClick={() => handleAction(snap, 'diff')}>
                      <GitCompare size={12} /> 对比
                    </button>
                    <button className="btn btn-sm btn-primary" onClick={() => handleAction(snap, 'restore')}>
                      <RotateCcw size={12} /> 恢复
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
