export type AccentPresetId =
  | 'apple_blue'
  | 'graphite'
  | 'cinnabar'
  | 'pine'
  | 'amber'
  | 'iris'
  | 'rose'
  | 'custom';

export type SurfaceStyleId = 'apple' | 'paper' | 'tinted';

export interface AccentPresetDef {
  id: Exclude<AccentPresetId, 'custom'>;
  label: string;
  light: string;
  dark: string;
}

export const ACCENT_PRESETS: AccentPresetDef[] = [
  { id: 'apple_blue', label: '苹果海蓝', light: '#0071e3', dark: '#2997ff' },
  { id: 'graphite', label: '石墨极简', light: '#3a3a3c', dark: '#aeaeb2' },
  { id: 'cinnabar', label: '朱砂印泥', light: '#b84a32', dark: '#e37054' },
  { id: 'pine', label: '松柏黛青', light: '#1e7a56', dark: '#4bc593' },
  { id: 'amber', label: '琥珀暖金', light: '#b86a14', dark: '#f2a94b' },
  { id: 'iris', label: '暮色烟紫', light: '#6b52cc', dark: '#a089ff' },
  { id: 'rose', label: '霞光绯红', light: '#c83b63', dark: '#f57196' },
];

export const SURFACE_OPTIONS: { id: SurfaceStyleId; label: string; desc: string }[] = [
  { id: 'apple', label: '苹果极简', desc: '纯净黑白灰，低干扰' },
  { id: 'paper', label: '暖宣纸', desc: '微暖纸感，长读护眼' },
  { id: 'tinted', label: '色彩微染', desc: '轻度融入当前主题色' },
];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return '#' + [clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

export function hexToHsl(hex: string): [number, number, number] {
  const [rRaw, gRaw, bRaw] = hexToRgb(hex);
  const r = rRaw / 255;
  const g = gRaw / 255;
  const b = bRaw / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}

export function hslToHex(h: number, s: number, l: number): string {
  const hNorm = ((h % 360) + 360) % 360 / 360;
  const sNorm = Math.max(0, Math.min(100, s)) / 100;
  const lNorm = Math.max(0, Math.min(100, l)) / 100;

  if (sNorm === 0) {
    const v = lNorm * 255;
    return rgbToHex(v, v, v);
  }
  const q = lNorm < 0.5 ? lNorm * (1 + sNorm) : lNorm + sNorm - lNorm * sNorm;
  const p = 2 * lNorm - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return rgbToHex(hue2rgb(hNorm + 1 / 3) * 255, hue2rgb(hNorm) * 255, hue2rgb(hNorm - 1 / 3) * 255);
}

export function resolveAccentHex(
  theme: 'light' | 'dark',
  preset: string = 'apple_blue',
  customHex: string = '#0071e3'
): string {
  if (preset !== 'custom') {
    const found = ACCENT_PRESETS.find((p) => p.id === preset);
    if (found) return theme === 'dark' ? found.dark : found.light;
  }
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(customHex) ? customHex : '#0071e3';
  const [h, s, l] = hexToHsl(safeHex);
  // Auto-calibrate luminance so custom colors always remain legible in BOTH light & dark modes
  if (theme === 'dark') {
    const targetL = Math.max(62, Math.min(72, l < 52 ? 66 : l));
    const targetS = Math.min(90, s);
    return hslToHex(h, targetS, targetL);
  }
  const targetL = Math.max(36, Math.min(47, l > 56 ? 43 : l));
  return hslToHex(h, s, targetL);
}

export function applyStudioTheme({
  theme = 'light',
  accentPreset = 'apple_blue',
  accentCustomHex = '#0071e3',
  surfaceStyle = 'apple',
  reducedMotion = false,
}: {
  theme?: 'light' | 'dark';
  accentPreset?: string;
  accentCustomHex?: string;
  surfaceStyle?: SurfaceStyleId | string;
  reducedMotion?: boolean;
}) {
  const root = document.documentElement;
  const safeSurface: SurfaceStyleId =
    surfaceStyle === 'paper' || surfaceStyle === 'tinted' ? surfaceStyle : 'apple';

  root.setAttribute('data-theme', theme);
  root.setAttribute('data-surface', safeSurface);
  root.setAttribute('data-reduced-motion', reducedMotion ? 'true' : 'false');

  const accent = resolveAccentHex(theme, accentPreset, accentCustomHex);
  const [r, g, b] = hexToRgb(accent);
  const [h, s, l] = hexToHsl(accent);
  const hover = theme === 'dark' ? hslToHex(h, s, Math.min(82, l + 8)) : hslToHex(h, s, Math.max(24, l - 7));

  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-hover', hover);
  root.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, ${theme === 'dark' ? 0.2 : 0.11})`);
  root.style.setProperty('--accent-ring', `rgba(${r}, ${g}, ${b}, ${theme === 'dark' ? 0.34 : 0.24})`);
  root.style.setProperty('--bg-active', `rgba(${r}, ${g}, ${b}, ${theme === 'dark' ? 0.22 : 0.11})`);
  root.style.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
}
