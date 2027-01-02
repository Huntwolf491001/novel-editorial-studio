import type { BookFileEntry, BookFiles, ChapterBanner, VolumeConfig, VolumeDef } from '../types/studio';

export interface ChapterNode extends ChapterBanner {
  keys: string[];
  final?: BookFileEntry;
  drafts: BookFileEntry[];
  outline?: BookFileEntry;
  prompt?: BookFileEntry;
  cjkChars: number;
  volumeId: string;
}

export interface VolumeNode {
  id: string;
  title: string;
  def: VolumeDef | null;
  chapters: ChapterNode[];
  finalCount: number;
  draftCount: number;
  cjkChars: number;
}

export const UNASSIGNED_VOLUME_ID = '__unassigned__';
const NO_NUMBER = 999999;

function stemKey(name: string) {
  return name.replace(/\.(md|txt)$/i, '').toLowerCase();
}

export function buildVolumeTree(
  chapters: ChapterBanner[],
  files: BookFiles,
  config: VolumeConfig | undefined,
  sortDir: 'asc' | 'desc' = 'asc'
): VolumeNode[] {
  const volumes = config?.volumes || [];
  const outlineMap = new Map<string, BookFileEntry>();
  const promptMap = new Map<string, BookFileEntry>();
  for (const o of files.outlines || []) outlineMap.set(stemKey(o.name), o);
  for (const p of files.prompts || []) promptMap.set(stemKey(p.name), p);

  const explicit = new Map<string, string>();
  for (const v of volumes) for (const k of v.chapterKeys) explicit.set(k.toLowerCase(), v.id);

  const nodes: ChapterNode[] = chapters.map((ch) => {
    const keys = Array.from(
      new Set([ch.chapterKey, ...ch.versions.map((v) => v.chapterKey)].filter(Boolean).map((k) => k.toLowerCase()))
    );
    const final = ch.versions.find((v) => v.group === 'final');
    const drafts = ch.versions.filter((v) => v.group !== 'final');
    const outline =
      keys.map((k) => outlineMap.get(k)).find(Boolean) ||
      (ch.status === 'planned' && ch.defaultFile?.group === 'outline' ? ch.defaultFile : undefined);
    const prompt = keys.map((k) => promptMap.get(k)).find(Boolean);

    let volumeId = UNASSIGNED_VOLUME_ID;
    const exp = keys.map((k) => explicit.get(k)).find(Boolean);
    if (exp) {
      volumeId = exp;
    } else if (ch.sortOrder < NO_NUMBER) {
      const hit = volumes.find(
        (v) =>
          (v.rangeStart !== null || v.rangeEnd !== null) &&
          (v.rangeStart === null || ch.sortOrder >= v.rangeStart) &&
          (v.rangeEnd === null || ch.sortOrder <= v.rangeEnd)
      );
      if (hit) volumeId = hit.id;
    }

    return {
      ...ch,
      keys,
      final,
      drafts,
      outline,
      prompt,
      cjkChars: ch.status === 'planned' ? 0 : ch.defaultFile?.cjkChars || 0,
      volumeId,
    };
  });

  const sorter = (a: ChapterNode, b: ChapterNode) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.title.localeCompare(b.title, 'zh-CN', { numeric: true });
  };

  const makeVol = (id: string, title: string, def: VolumeDef | null): VolumeNode => {
    const list = nodes.filter((n) => n.volumeId === id).sort(sorter);
    if (sortDir === 'desc') list.reverse();
    return {
      id,
      title,
      def,
      chapters: list,
      finalCount: list.filter((c) => c.status === 'final').length,
      draftCount: list.filter((c) => c.status === 'draft').length,
      cjkChars: list.reduce((s, c) => s + c.cjkChars, 0),
    };
  };

  const result = volumes.map((v) => makeVol(v.id, v.title, v));
  const unassigned = makeVol(UNASSIGNED_VOLUME_ID, volumes.length ? '未分卷' : '全部章节', null);
  if (unassigned.chapters.length > 0 || volumes.length === 0) result.push(unassigned);
  return result;
}

/** Move a chapter (all its keys) into target volume (or unassigned when volumeId is null). */
export function moveChapterToVolume(config: VolumeConfig | undefined, chapter: ChapterNode, volumeId: string | null): VolumeConfig {
  const keySet = new Set(chapter.keys);
  const volumes = (config?.volumes || []).map((v) => ({
    ...v,
    chapterKeys: v.chapterKeys.filter((k) => !keySet.has(k.toLowerCase())),
  }));
  if (volumeId) {
    const target = volumes.find((v) => v.id === volumeId);
    if (target) target.chapterKeys = [...target.chapterKeys, chapter.chapterKey.toLowerCase()];
  }
  return { volumes };
}

export function formatWan(chars: number) {
  if (!chars) return '0';
  if (chars >= 10000) return `${(chars / 10000).toFixed(1)}万`;
  return `${(chars / 1000).toFixed(1)}k`;
}
