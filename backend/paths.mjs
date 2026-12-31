import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = process.env.NOVEL_STUDIO_PROJECT_DIR || path.resolve(__dirname, '..');
export const DATA_DIR = process.env.NOVEL_STUDIO_DATA_DIR || path.join(PROJECT_ROOT, 'data');
export const STATE_FILE = path.join(DATA_DIR, 'studio-state.json');

export const DEFAULT_REPO_PATH =
  process.env.NOVEL_EDITORIAL_BASE_DIR || path.join(PROJECT_ROOT, 'base');

export const DEFAULT_DESKTOP_EXPORT_DIR =
  process.env.NOVEL_DESKTOP_EXPORT_DIR || '';

export const DEFAULT_PYTHON_CANDIDATES = (() => {
  const candidates = [];
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    for (const ver of ['Python313', 'Python312', 'Python311']) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Python', ver, 'python.exe'));
    }
  }
  candidates.push('python', 'python3');
  return candidates;
})();

export function resolvePythonExe() {
  for (const candidate of DEFAULT_PYTHON_CANDIDATES) {
    if (path.isAbsolute(candidate)) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } else {
      return candidate;
    }
  }
  return 'python';
}

export function getPythonEnv() {
  return {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
}
