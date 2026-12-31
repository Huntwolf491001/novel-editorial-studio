import { useEffect, useState } from 'react';
import { BarChart3, RefreshCw, X } from 'lucide-react';
import type { BookAuditRow } from '../types/studio';
import { studio } from '../lib/transport';

interface BookAuditModalProps {
  book: string;
  onJumpToFile: (relPath: string, chapterKey: string) => void;
  onClose: () => void;
}

export function BookAuditModal({ book, onJumpToFile, onClose }: BookAuditModalProps) {
  const [group, setGroup] = useState<'finals' | 'drafts'>('finals');
  const [rows, setRows] = useState<BookAuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const runAudit = async (targetGroup: 'finals' | 'drafts') => {
    setLoading(true);
    setError('');
    try {
      const res = await studio.auditBook(book, targetGroup);
      setRows(res.rows || []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    runAudit(group);
  }, [book, group]);

  const totalRed = rows.reduce((s, r) => s + r.redAlerts, 0);
  const totalYellow = rows.reduce((s, r) => s + r.yellowAlerts, 0);
  const totalChars = rows.reduce((s, r) => s + r.cjkChars, 0);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(960px, 100%)', maxHeight: '90vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <BarChart3 size={16} color="var(--accent)" /> 全书质量体检 · {book}
          </span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="modal-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 4 }}>
              <button className={`filter-pill ${group === 'finals' ? 'active' : ''}`} style={{ flex: 'none', padding: '3px 10px' }} onClick={() => setGroup('finals')}>
                FINAL 定稿
              </button>
              <button className={`filter-pill ${group === 'drafts' ? 'active' : ''}`} style={{ flex: 'none', padding: '3px 10px' }} onClick={() => setGroup('drafts')}>
                草稿
              </button>
            </div>
            <div style={{ flex: 1 }} />
            <span className="badge badge-muted">共 {rows.length} 章 · {totalChars.toLocaleString()} 字</span>
            <span className={`badge ${totalRed > 0 ? 'badge-danger' : 'badge-ok'}`}>红灯 {totalRed}</span>
            <span className={`badge ${totalYellow > 0 ? 'badge-warn' : 'badge-ok'}`}>黄灯 {totalYellow}</span>
            <button className="btn btn-sm" disabled={loading} onClick={() => runAudit(group)}>
              <RefreshCw size={12} /> 重扫
            </button>
          </div>

          {error && <div className="alert-banner danger">{error}</div>}
          {loading ? (
            <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
              正在批量运行 prescan.py 体检……
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>章节</th>
                    <th>汉字</th>
                    <th>句长CV</th>
                    <th>对话%</th>
                    <th>P1</th>
                    <th>P2(硬/书)</th>
                    <th>P3</th>
                    <th>P4</th>
                    <th>P5</th>
                    <th>P6</th>
                    <th>突发/k</th>
                    <th>灯号</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.relPath}
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        onJumpToFile(r.relPath, r.chapterKey);
                        onClose();
                      }}
                    >
                      <td style={{ fontWeight: 600 }}>{r.name}</td>
                      <td>{r.cjkChars.toLocaleString()}</td>
                      <td>{r.sentenceCv.toFixed(2)}</td>
                      <td>{(r.dialogueRatio * 100).toFixed(0)}%</td>
                      <td>{r.p1}</td>
                      <td>{r.p2Forced}/{r.p2Stiff}</td>
                      <td>{r.p3}</td>
                      <td>{r.p4}</td>
                      <td>{r.p5}</td>
                      <td>{r.p6}</td>
                      <td style={{ color: r.burstPer1k > 2.5 ? 'var(--warn)' : undefined }}>
                        {r.burstPer1k.toFixed(2)}
                      </td>
                      <td>
                        {r.redAlerts > 0 ? (
                          <span className="badge badge-danger">{r.redAlerts}红</span>
                        ) : r.yellowAlerts > 0 ? (
                          <span className="badge badge-warn">{r.yellowAlerts}黄</span>
                        ) : (
                          <span className="badge badge-ok">全绿</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
