import { useEffect, useState } from 'react';
import { AppleSelect } from './AppleSelect';
import {
  Download,
  ExternalLink,
  Eye,
  FolderInput,
  Globe,
  Link2,
  MessageSquare,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BookDialogs,
  DialogItem,
  ExternalDialogPreview,
  ExternalDialogRef,
  WebHistoryLinkItem,
} from '../types/studio';
import { studio } from '../lib/transport';

interface DialogTransferModalProps {
  activeBook: string;
  initialTab?: 'gemini_web' | 'desktop' | 'cli' | 'paste';
  defaultLane?: 'antigravity' | 'gemini';
  savedGeminiDialogs?: DialogItem[];
  onScanWebHistory?: () => Promise<WebHistoryLinkItem[]>;
  onSyncCurrentWebChat?: () => Promise<{ syncedCount: number; title?: string }>;
  onClose: () => void;
  onUpdated: (dialogs: BookDialogs, switchLane: 'antigravity' | 'gemini', msg: string) => void;
}

function formatSize(bytes: number) {
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function DialogTransferModal({
  activeBook,
  initialTab = 'desktop',
  defaultLane = 'antigravity',
  savedGeminiDialogs = [],
  onScanWebHistory,
  onSyncCurrentWebChat,
  onClose,
  onUpdated,
}: DialogTransferModalProps) {
  const [tab, setTab] = useState<'gemini_web' | 'desktop' | 'cli' | 'paste'>(initialTab);
  const [desktopList, setDesktopList] = useState<ExternalDialogRef[]>([]);
  const [cliList, setCliList] = useState<ExternalDialogRef[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  // Preview state for desktop / CLI transcripts
  const [previewId, setPreviewId] = useState('');
  const [previewData, setPreviewData] = useState<ExternalDialogPreview | null>(null);

  // Gemini Web History Connector state
  const [webLinks, setWebLinks] = useState<WebHistoryLinkItem[]>([]);
  const [scanningWeb, setScanningWeb] = useState(false);
  const [syncingWeb, setSyncingWeb] = useState(false);
  const [manualWebUrl, setManualWebUrl] = useState('');
  const [manualWebTitle, setManualWebTitle] = useState('');
  const [localSavedWeb, setLocalSavedWeb] = useState<DialogItem[]>(savedGeminiDialogs.filter((d) => Boolean(d.webUrl)));

  const [pasteLane, setPasteLane] = useState<'antigravity' | 'gemini'>(defaultLane);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');

  useEffect(() => {
    setLocalSavedWeb(savedGeminiDialogs.filter((d) => Boolean(d.webUrl)));
  }, [savedGeminiDialogs]);

  const fetchDialogs = (q = '') => {
    setLoading(true);
    studio
      .getDialogs(activeBook, q)
      .then((res) => {
        setDesktopList(res.desktopHistory || []);
        setCliList(res.cliHistory || []);
        setLocalSavedWeb((res.dialogs?.gemini || []).filter((d) => Boolean(d.webUrl)));
      })
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const timer = window.setTimeout(() => fetchDialogs(searchQ), searchQ ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [activeBook, searchQ]);

  const handleTogglePreview = async (source: 'desktop_import' | 'agy_cli', conversationId: string) => {
    if (previewId === conversationId) {
      setPreviewId('');
      setPreviewData(null);
      return;
    }
    setPreviewId(conversationId);
    setPreviewData(null);
    try {
      const data = await studio.previewExternalDialog(source, conversationId);
      setPreviewData(data);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleImportDesktop = async (item: ExternalDialogRef) => {
    setBusyId(item.conversationId);
    setError('');
    try {
      const res = await studio.importDesktopDialog({
        book: activeBook,
        conversationId: item.conversationId,
      });
      onUpdated(
        res.dialogs,
        'antigravity',
        `已转移桌面对话（载入 ${res.importedTurns} 条消息，下次发消息自动接续记忆）`
      );
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleOpenCli = async (item: ExternalDialogRef) => {
    setBusyId(item.conversationId);
    setError('');
    try {
      const res = await studio.selectDialog({
        book: activeBook,
        lane: 'antigravity',
        cliConversationId: item.conversationId,
      });
      onUpdated(res.dialogs, 'antigravity', `已打开 agy CLI 原对话：${res.dialog.title}`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleScanWeb = async () => {
    if (!onScanWebHistory) {
      setError('当前不在内嵌 Gemini 网页模式，请先点上方「打开宽屏独立 Gemini 选窗」直接点击历史对话并绑定！');
      return;
    }
    setScanningWeb(true);
    setError('');
    try {
      const list = await onScanWebHistory();
      setWebLinks(list || []);
      if (!list?.length) {
        setError('未扫描到侧栏历史链接（可能侧栏被折叠）。建议点「打开宽屏独立 Gemini 选窗」直接展开侧栏并一键连接！');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setScanningWeb(false);
    }
  };

  const handleSyncWeb = async () => {
    if (!onSyncCurrentWebChat) {
      setError('请先切到内嵌 Gemini 网页版并打开目标对话，或在宽屏选窗中点「同步聊天记录」。');
      return;
    }
    setSyncingWeb(true);
    setError('');
    try {
      const res = await onSyncCurrentWebChat();
      fetchDialogs(searchQ);
      onUpdated(
        (await studio.getDialogs(activeBook)).dialogs,
        'gemini',
        `已同步 ${res.syncedCount} 条 Gemini 网页记录到当前对话框`
      );
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSyncingWeb(false);
    }
  };

  const handleBindWebUrl = async (url: string, title = '') => {
    setBusyId(url);
    setError('');
    try {
      const res = await studio.bindWebDialogUrl({
        book: activeBook,
        webUrl: url.trim(),
        title: title.trim(),
      });
      onUpdated(res.dialogs, 'gemini', `已连接 Gemini 网页历史对话：${res.dialog.title}`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleUnbindWeb = async (dialogId: string) => {
    try {
      const res = await studio.deleteDialog({ book: activeBook, lane: 'gemini', dialogId });
      setLocalSavedWeb((res.dialogs.gemini || []).filter((d) => Boolean(d.webUrl)));
      onUpdated(res.dialogs, 'gemini', '已移除该网页对话绑定');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleImportPaste = async () => {
    if (!pasteText.trim()) {
      setError('请粘贴要导入的历史对话或设定摘要');
      return;
    }
    setBusyId('paste');
    setError('');
    try {
      const res = await studio.importTextDialog({
        book: activeBook,
        lane: pasteLane,
        title: pasteTitle.trim() || '导入的历史记录',
        rawText: pasteText.trim(),
      });
      onUpdated(res.dialogs, pasteLane, `已导入到「${pasteLane === 'gemini' ? 'Gemini' : '反重力'}」新对话框`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const filteredSavedWeb = localSavedWeb.filter((d) => {
    const q = searchQ.trim().toLowerCase();
    return !q || d.title.toLowerCase().includes(q) || (d.webUrl || '').toLowerCase().includes(q);
  });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 'min(780px, 100%)', maxHeight: '90vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <FolderInput size={16} color="var(--accent)" /> 历史对话连接与转移
          </span>
          <button className="btn btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', background: 'var(--bg-panel)', overflowX: 'auto' }}>
          <button className={`ai-tab ${tab === 'gemini_web' ? 'active' : ''}`} onClick={() => setTab('gemini_web')}>
            <Globe size={13} /> Gemini 网页历史
          </button>
          <button className={`ai-tab ${tab === 'desktop' ? 'active' : ''}`} onClick={() => setTab('desktop')}>
            <MessageSquare size={13} /> 反重力桌面 ({desktopList.length})
          </button>
          <button className={`ai-tab ${tab === 'cli' ? 'active' : ''}`} onClick={() => setTab('cli')}>
            <Terminal size={13} /> agy CLI ({cliList.length})
          </button>
          <button className={`ai-tab ${tab === 'paste' ? 'active' : ''}`} onClick={() => setTab('paste')}>
            <Download size={13} /> 粘贴导入
          </button>
        </div>

        <div className="modal-body" style={{ minHeight: 340 }}>
          {error && <div className="alert-banner danger">{error}</div>}

          {tab === 'gemini_web' && (
            <>
              <div className="card" style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}>
                <div className="card-title">
                  <span>推荐方案：独立宽屏 Gemini 历史连接窗口</span>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => studio.openGeminiWindow?.({ book: activeBook })}
                  >
                    <ExternalLink size={12} /> 打开宽屏选窗
                  </button>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  主编辑器右侧栏较窄，Gemini 网页默认会收起左侧历史列表。点击上方打开<strong>宽屏独立窗口</strong>（共享同一份登录 Cookie），直接展开左侧历史记录点开任意旧对话，再点窗口顶部的<strong>「🔗 连接到主编辑器」</strong>或<strong>「📥 同步聊天记录」</strong>即可立即接通！
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className="btn btn-sm" disabled={scanningWeb} onClick={handleScanWeb}>
                  <RefreshCw size={12} /> {scanningWeb ? '扫描中…' : '扫描当前内嵌网页历史'}
                </button>
                <button className="btn btn-sm" disabled={syncingWeb} onClick={handleSyncWeb}>
                  <Download size={12} /> {syncingWeb ? '同步中…' : '同步当前打开对话记录'}
                </button>
              </div>

              {webLinks.length > 0 && (
                <div className="card">
                  <div className="card-title">扫描到的 Gemini 网页历史（{webLinks.length}）</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 180, overflowY: 'auto' }}>
                    {webLinks.map((item) => (
                      <div key={item.chatId} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 6px', borderRadius: 5, background: 'var(--bg-canvas)' }}>
                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}>
                          {item.title}
                        </span>
                        <button
                          className="btn btn-primary btn-sm"
                          disabled={Boolean(busyId)}
                          onClick={() => handleBindWebUrl(item.url, item.title)}
                        >
                          连接并打开
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="card">
                <div className="card-title">粘贴 Gemini 对话链接直连</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    style={{ flex: 2, minWidth: 200 }}
                    placeholder="https://gemini.google.com/app/xxxxxxxx"
                    value={manualWebUrl}
                    onChange={(e) => setManualWebUrl(e.target.value)}
                  />
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 130 }}
                    placeholder="别名（可选）"
                    value={manualWebTitle}
                    onChange={(e) => setManualWebTitle(e.target.value)}
                  />
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={!manualWebUrl.trim() || Boolean(busyId)}
                    onClick={() => handleBindWebUrl(manualWebUrl, manualWebTitle)}
                  >
                    <Link2 size={12} /> 绑定
                  </button>
                </div>
              </div>

              <div className="card">
                <div className="card-title">本书已连接的 Gemini 网页对话（{filteredSavedWeb.length}）</div>
                {filteredSavedWeb.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>暂未绑定网页对话。</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {filteredSavedWeb.map((d) => (
                      <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 7px', borderRadius: 5, background: 'var(--bg-canvas)' }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.title}</div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {d.webUrl} · 本地已同步 {d.messages?.length || 0} 条
                          </div>
                        </div>
                        <button className="btn btn-sm btn-primary" onClick={() => handleBindWebUrl(d.webUrl || '', d.title)}>打开</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => handleUnbindWeb(d.id)} title="移除绑定"><Trash2 size={12} /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {(tab === 'desktop' || tab === 'cli') && (
            <>
              <div className="search-box" style={{ background: 'var(--bg-canvas)', padding: '5px 9px' }}>
                <Search size={13} color="var(--text-muted)" />
                <input
                  placeholder="搜索历史对话标题、内容关键词或 ID…"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                />
              </div>

              {tab === 'desktop' && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  只读扫描本机 <code>~/.gemini/antigravity/brain/</code>（最多 200 条，不会修改原对话）。点「预览」可查看最近几轮内容后再转移。
                </div>
              )}
              {tab === 'cli' && (
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  原生 <code>agy</code> CLI 会话，点击「直接打开」会绑定同一个 <code>--conversation</code> ID 原地续聊。
                </div>
              )}

              {loading ? (
                <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>扫描中…</div>
              ) : (tab === 'desktop' ? desktopList : cliList).length === 0 ? (
                <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>未找到匹配的历史对话。</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {(tab === 'desktop' ? desktopList : cliList).map((item) => (
                    <div key={item.conversationId} className="card">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.title}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {item.updatedAt.slice(0, 16).replace('T', ' ')} · {formatSize(item.sizeBytes)} · ID {item.conversationId.slice(0, 8)}
                          </div>
                        </div>
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => handleTogglePreview(item.source, item.conversationId)}
                        >
                          <Eye size={12} /> 预览
                        </button>
                        <button
                          className="btn btn-primary btn-sm"
                          disabled={Boolean(busyId)}
                          onClick={() => (tab === 'desktop' ? handleImportDesktop(item) : handleOpenCli(item))}
                        >
                          {busyId === item.conversationId ? '处理中…' : tab === 'desktop' ? '转移并续聊' : '直接打开'}
                        </button>
                      </div>

                      {previewId === item.conversationId && (
                        <div className="preview-box">
                          {!previewData ? (
                            <span style={{ color: 'var(--text-muted)' }}>加载预览中…</span>
                          ) : (
                            <>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                                共 {previewData.totalMessages} 条消息（用户 {previewData.userTurns} 轮），以下为最近记录：
                              </div>
                              {previewData.preview.map((p, idx) => (
                                <div key={idx} style={{ fontSize: 11.5, marginBottom: 4, lineHeight: 1.5 }}>
                                  <strong>{p.role === 'user' ? '我' : '助手'}：</strong>
                                  <span>{p.text}</span>
                                </div>
                              ))}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'paste' && (
            <>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                适合粘贴导入外部记录或 Gemini 网页总结，创建为独立对话框并在下次发送时自动带入接续记忆。
              </div>
              <div className="form-grid">
                <div>
                  <label className="field-label">导入到哪一栏</label>
                  <AppleSelect
                    style={{ width: '100%' }}
                    value={pasteLane}
                    options={[
                      { value: 'gemini', label: 'Gemini（执笔）对话框' },
                      { value: 'antigravity', label: '反重力（编辑）对话框' },
                    ]}
                    onChange={(v) => setPasteLane(v as 'antigravity' | 'gemini')}
                  />
                </div>
                <div>
                  <label className="field-label">对话框名称</label>
                  <input className="input" placeholder="如：第 202 章前情设定" value={pasteTitle} onChange={(e) => setPasteTitle(e.target.value)} />
                </div>
              </div>
              <div>
                <label className="field-label">粘贴历史对话内容 / 摘要</label>
                <textarea
                  className="textarea"
                  rows={8}
                  placeholder="粘贴你从 Gemini 网页版或别处复制的对话内容…"
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button className="btn btn-primary" disabled={busyId === 'paste'} onClick={handleImportPaste}>
                  {busyId === 'paste' ? '导入中…' : '创建新对话框并导入'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
