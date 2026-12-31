import { useState } from 'react';
import { ClipboardCopy, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { BookFileEntry, GuardrailDef, PrescanResult } from '../types/studio';

interface PrescanDrawerProps {
  prescan: PrescanResult | null;
  versions: BookFileEntry[];
  activeRelPath: string;
  beforeRelPath: string;
  guardrails: GuardrailDef[];
  guardrailsChecked: Record<string, boolean>;
  onToggleGuardrail: (id: string) => void;
  onChangeBefore: (relPath: string) => void;
  onRescan: (beforeRel?: string) => void;
  onJumpToLine: (line: number) => void;
  onCopyMarkdown: (md: string) => void;
  onClose: () => void;
}

export function PrescanDrawer({
  prescan,
  versions,
  activeRelPath,
  beforeRelPath,
  guardrails,
  guardrailsChecked,
  onToggleGuardrail,
  onChangeBefore,
  onRescan,
  onJumpToLine,
  onCopyMarkdown,
  onClose,
}: PrescanDrawerProps) {
  const [tab, setTab] = useState<'hits' | 'report' | 'guardrails'>('hits');

  const pp = prescan?.report.pain_points;
  const cmp = prescan?.report.comparison;

  return (
    <div className="prescan-drawer">
      <div className="prescan-drawer-head">
        <strong>prescan.py 预检面板</strong>
        <div style={{ display: 'flex', gap: 4 }}>
          <button className="btn btn-sm" onClick={() => onRescan(beforeRelPath)}>
            <RefreshCw size={11} /> 重扫
          </button>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="prescan-drawer-tabs">
        <button className={`filter-pill ${tab === 'hits' ? 'active' : ''}`} onClick={() => setTab('hits')}>痛点定位</button>
        <button className={`filter-pill ${tab === 'report' ? 'active' : ''}`} onClick={() => setTab('report')}>完整报告</button>
        <button className={`filter-pill ${tab === 'guardrails' ? 'active' : ''}`} onClick={() => setTab('guardrails')}>
          6项护栏 ({Object.values(guardrailsChecked).filter(Boolean).length}/{guardrails.length})
        </button>
      </div>

      <div className="prescan-drawer-body">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>对照旧稿 (--before):</span>
          <select
            className="select"
            style={{ fontSize: 11, padding: '2px 5px' }}
            value={beforeRelPath}
            onChange={(e) => {
              onChangeBefore(e.target.value);
              onRescan(e.target.value);
            }}
          >
            <option value="">（无）</option>
            {versions
              .filter((v) => v.relPath !== activeRelPath)
              .map((v) => (
                <option key={v.relPath} value={v.relPath}>{v.name}</option>
              ))}
          </select>
        </div>

        {!prescan && (
          <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>
            点击右上角「重扫」运行 prescan.py
          </div>
        )}

        {prescan && tab === 'hits' && pp && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="card" style={{ padding: '7px 9px', fontSize: 11.5 }}>
              <div>
                汉字 <strong>{prescan.report.metrics.cjk_chars}</strong> · 句数 {prescan.report.metrics.sentences} · 句长 CV <strong>{prescan.report.metrics.sentence_cv}</strong> · 对话 <strong>{(prescan.report.metrics.dialogue_ratio * 100).toFixed(1)}%</strong>
              </div>
              {prescan.historyUsed.length > 0 && (
                <div style={{ color: 'var(--text-muted)', marginTop: 3 }}>
                  跨章查重：{prescan.historyUsed.join('、')}
                </div>
              )}
              {cmp && (
                <div style={{ color: 'var(--info)', marginTop: 3 }}>
                  对照变化：字数 {cmp.cjk_delta ?? cmp.char_delta ?? 0} · 否定词 {cmp.P6_neg_delta ?? cmp.negation_delta ?? 0} · 缓冲词 {cmp.P2_buffer_per_1k_delta ?? cmp.buffer_delta ?? 0}
                </div>
              )}
            </div>

            {/* P1 */}
            <div className="hit-group">
              <div className={`hit-group-title ${pp.P1_contrast.alert ? 'warn' : ''}`}>
                P1 对比转折（{pp.P1_contrast.count} 处 / {pp.P1_contrast.per_1k.toFixed(2)}‰）
              </div>
              {pp.P1_contrast.hits.map((h, i) => (
                <button key={`p1_${i}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                  <strong>L{h.line}</strong>：{h.snippet}
                </button>
              ))}
            </div>

            {/* P2 */}
            <div className="hit-group">
              <div className={`hit-group-title ${pp.P2_compression.alert ? 'warn' : ''}`}>
                P2 压缩与书面动词（硬压 {pp.P2_compression.forced_total} / 书面 {pp.P2_compression.stiff_verb_total} / 缓冲 {pp.P2_compression.buffer_per_1k.toFixed(2)}‰）
              </div>
              {Object.entries(pp.P2_compression.forced_hits).map(([t, hs]) =>
                hs.map((h, idx) => (
                  <button key={`p2f_${t}_${idx}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                    <strong>L{h.line} 硬压「{t}」</strong>：{h.snippet}
                  </button>
                ))
              )}
              {Object.entries(pp.P2_compression.stiff_verb_hits).map(([t, hs]) =>
                hs.map((h, idx) => (
                  <button key={`p2s_${t}_${idx}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                    <strong>L{h.line} 书面「{t}」</strong>：{h.snippet}
                  </button>
                ))
              )}
              {Object.entries(pp.P2_compression.pseudo_literary_hits || {}).map(([t, hs]) =>
                hs.map((h, idx) => (
                  <button key={`p2p_${t}_${idx}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                    <strong>L{h.line} 伪书面「{t}」</strong>：{h.snippet}
                  </button>
                ))
              )}
              {(pp.P2_compression.compression_formula_hits || []).map((h, i) => (
                <button key={`p2c_${i}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                  <strong>L{h.line} X一Y「{h.match}」</strong>：{h.snippet}
                </button>
              ))}
            </div>

            {/* P3 */}
            <div className="hit-group">
              <div className={`hit-group-title ${pp.P3_precision.alert ? 'danger' : ''}`}>
                P3 精确数字/微尺度（{pp.P3_precision.count} 处）
              </div>
              {pp.P3_precision.hits.map((h, i) => (
                <button key={`p3_${i}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                  <strong>L{h.line}「{h.match}」</strong>：{h.snippet}
                </button>
              ))}
            </div>

            {/* P4 */}
            <div className="hit-group">
              <div className={`hit-group-title ${pp.P4_inflation.alert || pp.P4_inflation.rear_inflating ? 'warn' : ''}`}>
                P4 修饰堆叠/后段膨胀（{pp.P4_inflation.total} 处 / {pp.P4_inflation.per_1k.toFixed(2)}‰{pp.P4_inflation.rear_inflating ? ' · 后段飙升!' : ''}）
              </div>
              {Object.entries(pp.P4_inflation.hits || {}).map(([t, hs]) =>
                hs.map((h, idx) => (
                  <button key={`p4_${t}_${idx}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                    <strong>L{h.line}「{t}」</strong>：{h.snippet}
                  </button>
                ))
              )}
              {(pp.P4_inflation.adj_stacks || []).map((s, i) => (
                <button key={`p4s_${i}`} className="hit-btn" onClick={() => onJumpToLine(s.line)}>
                  <strong>L{s.line} {s.reason}</strong>：{s.snippet}
                </button>
              ))}
            </div>

            {/* P5 */}
            <div className="hit-group">
              <div className={`hit-group-title ${pp.P5_jargon.alert ? 'danger' : ''}`}>
                P5 黑话与串台词（{pp.P5_jargon.total} 处）
              </div>
              {Object.entries({ ...pp.P5_jargon.modern_hits, ...pp.P5_jargon.era_hits }).map(([t, hs]) =>
                hs.map((h, idx) => (
                  <button key={`p5_${t}_${idx}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                    <strong>L{h.line}「{t}」</strong>：{h.snippet}
                  </button>
                ))
              )}
            </div>

            {/* P6 */}
            <div className="hit-group">
              <div className={`hit-group-title ${pp.P6_defensive_negation.alert ? 'danger' : ''}`}>
                P6 反向自证清白（{pp.P6_defensive_negation.pattern_count} 处）
              </div>
              {pp.P6_defensive_negation.pattern_hits.map((h, i) => (
                <button key={`p6_${i}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                  <strong>L{h.line}</strong>：{h.snippet}
                </button>
              ))}
            </div>

            {/* M7 */}
            <div className="hit-group">
              <div className={`hit-group-title ${pp.M7_cliches.burst_alert || (pp.M7_cliches.word_families_alert_count || 0) > 0 ? 'warn' : ''}`}>
                M7 通用 AI 套词 {pp.M7_cliches.ai_total} 处 · 突发副词 {pp.M7_cliches.burst_per_1k.toFixed(2)}‰
                {(pp.M7_cliches.word_families_alert_count || 0) > 0 ? ` · ${pp.M7_cliches.word_families_alert_count} 词族超标` : ''}
              </div>
              {Object.entries(pp.M7_cliches.word_families || {})
                .filter(([, f]) => f.alert)
                .map(([fk, f]) => (
                  <div key={fk} style={{ fontSize: 11, color: 'var(--warn)', padding: '2px 6px' }}>
                    {f.label}：{f.total} 处（{f.per_1k.toFixed(2)}‰ / 软上限 {f.max_per_1k}）
                  </div>
                ))}
            </div>

            {/* V2 Structure */}
            {pp.V2_structure && pp.V2_structure.alert && (
              <div className="hit-group">
                <div className="hit-group-title warn">V2 结构与章尾专项</div>
                {pp.V2_structure.tail_preach.hits.map((h, i) => (
                  <button key={`v2t_${i}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                    <strong>L{h.line} 章尾小结</strong>：{h.snippet}
                  </button>
                ))}
                {pp.V2_structure.multi_smell.hits.map((h, i) => (
                  <button key={`v2m_${i}`} className="hit-btn" onClick={() => onJumpToLine(h.line)}>
                    <strong>L{h.line} 三联气味</strong>：{h.snippet}
                  </button>
                ))}
                {pp.V2_structure.short_para_runs.runs.map((r, i) => (
                  <button key={`v2s_${i}`} className="hit-btn" onClick={() => onJumpToLine(r.start_line)}>
                    <strong>L{r.start_line}-L{r.end_line} 独行短段({r.count}段)</strong>：{r.sample}
                  </button>
                ))}
                {pp.V2_structure.similes.alert && (
                  <div style={{ fontSize: 11, color: 'var(--warn)', padding: '2px 6px' }}>
                    明喻密度偏高：{pp.V2_structure.similes.count} 处（{pp.V2_structure.similes.per_1k.toFixed(2)}‰）
                  </div>
                )}
                {pp.V2_structure.platform?.alert && (
                  <>
                    {(pp.V2_structure.platform.long_paras || []).map((lp, i) => (
                      <button key={`plp_${i}`} className="hit-btn" onClick={() => onJumpToLine(lp.line)}>
                        <strong>L{lp.line} 长段墙({lp.cjk}字)</strong>：{lp.snippet}
                      </button>
                    ))}
                    {pp.V2_structure.platform.opening_wall && (
                      <div style={{ fontSize: 11, color: 'var(--warn)', padding: '2px 6px' }}>
                        前 300 字开局灌水墙：首段偏长且无对话切入
                      </div>
                    )}
                    {pp.V2_structure.platform.uniform_alert && (
                      <div style={{ fontSize: 11, color: 'var(--warn)', padding: '2px 6px' }}>
                        章长均质度预警：{pp.V2_structure.platform.uniform_detail}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Cross chapter */}
            {(prescan.report.cross_chapter || []).length > 0 && (
              <div className="hit-group">
                <div className="hit-group-title">跨章复读（近10章）</div>
                {(prescan.report.cross_chapter || []).slice(0, 8).map((c, i) => (
                  <div key={`cc_${i}`} style={{ fontSize: 11, color: 'var(--text-secondary)', padding: '2px 6px' }}>
                    <code>{c.phrase}</code>
                    {c.slow_burn ? ` [跨${c.chapters}章慢毒]` : ` ×${c.current_count}`}
                    {' · '}{c.sources.slice(0, 2).join('、')}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {prescan && tab === 'report' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}>
              <button className="btn btn-sm" onClick={() => onCopyMarkdown(prescan.markdown)}>
                <ClipboardCopy size={11} /> 复制报告
              </button>
            </div>
            <pre className="md-code-pre" style={{ maxHeight: 'none', whiteSpace: 'pre-wrap' }}>{prescan.markdown}</pre>
          </div>
        )}

        {tab === 'guardrails' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 5 }}>
              <ShieldCheck size={13} color="var(--ok)" /> 勾选状态随本章自动保存，提交终审时会同步传给反重力。
            </div>
            {guardrails.map((g) => (
              <label key={g.id} className="card" style={{ padding: '7px 9px', display: 'flex', gap: 7, alignItems: 'flex-start', cursor: 'pointer', fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={Boolean(guardrailsChecked[g.id])}
                  onChange={() => onToggleGuardrail(g.id)}
                  style={{ marginTop: 2 }}
                />
                <span>{g.label}</span>
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
