import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve('.');
const IGNORE_DIRS = new Set(['node_modules', 'dist', 'release', 'data', '.git', '__pycache__', '.pytest_cache']);
const IGNORE_FILES = new Set(['package-lock.json', '.studio-deploy.local.json', '启动小说编审编辑器.bat']);
const TEXT_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.json', '.md', '.css', '.html', '.yml', '.yaml', '.cs', '.svg']);

const FORBIDDEN = [
  'MECHREVO',
  'D:\\Agent',
  'D:\\Desktop',
  'D:\\墨枢',
  'liaoya',
  '獠牙',
  '狩东',
  '尤金阳',
  '猄都',
  '狰州',
  '方舟',
  'limitless',
  'wolfbone',
  'ghp_',
  'github_pat_',
];

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (IGNORE_DIRS.has(ent.name)) continue;
      walk(path.join(dir, ent.name), out);
    } else if (ent.isFile()) {
      if (IGNORE_FILES.has(ent.name)) continue;
      if (ent.name === 'privacy.test.mjs' || ent.name === 'test_editorial_base.py') continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!TEXT_EXTS.has(ext) && ent.name !== '.gitignore') continue;
      out.push(path.join(dir, ent.name));
    }
  }
  return out;
}

test('repository contains zero hardcoded personal paths, private book identifiers, or tokens', () => {
  const files = walk(ROOT);
  const hits = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf-8');
    const rel = path.relative(ROOT, file);
    for (const bad of FORBIDDEN) {
      if (content.includes(bad)) {
        hits.push(`${rel} contains "${bad}"`);
      }
    }
  }
  assert.deepEqual(hits, [], `Privacy leaks found:\n${hits.join('\n')}`);
});
