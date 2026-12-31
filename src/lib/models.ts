export interface AgyModelOption {
  id: string;
  label: string;
}

export const FALLBACK_AGY_MODELS: AgyModelOption[] = [
  { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon) · 交响乐团' },
  { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon) · 交响乐团' },
  { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)' },
  { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
  { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
  { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
  { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
  { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
  { id: 'gemini-4-carbon-low', label: 'Gemini Carbon (Low)' },
  { id: 'gemini-helium-xhigh', label: 'Gemini Helium (XHigh)' },
  { id: 'gemini-helium-high', label: 'Gemini Helium (High)' },
  { id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)' },
  { id: 'gemini-helium-low', label: 'Gemini Helium (Low)' },
  { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini Hydrogen (XHigh)' },
  { id: 'gemini-4-hydrogen-high', label: 'Gemini Hydrogen (High)' },
  { id: 'gemini-4-hydrogen-medium', label: 'Gemini Hydrogen (Medium)' },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)' },
  { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
  { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
  { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
  { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
  { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
  { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
];

import type { AppleSelectOption } from '../components/AppleSelect';

export function buildModelOptions(
  models: AgyModelOption[] | undefined,
  currentId?: string
): AgyModelOption[] {
  const base = models && models.length > 0 ? models : FALLBACK_AGY_MODELS;
  const trimmed = String(currentId || '').trim();
  if (!trimmed || base.some((m) => m.id === trimmed)) {
    return base;
  }
  return [{ id: trimmed, label: trimmed }, ...base];
}

export function toGroupedModelSelectOptions(
  models: AgyModelOption[] | undefined,
  currentId?: string
): AppleSelectOption[] {
  const list = buildModelOptions(models, currentId);
  return list.map((m) => {
    const group = /orchestrator/i.test(m.id) || /交响乐团/.test(m.label)
      ? '交响乐团'
      : /gemini/i.test(m.id) || /gemini/i.test(m.label)
      ? 'Gemini'
      : /claude/i.test(m.id) || /claude/i.test(m.label)
      ? 'Claude'
      : '其他模型';
    return {
      value: m.id,
      label: m.label,
      group,
    };
  });
}
