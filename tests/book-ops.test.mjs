import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-bookops-data-'));
process.env.NOVEL_STUDIO_DATA_DIR = tmpDataDir;

const { updateState, loadState } = await import('../backend/state.mjs');
const { deleteBook, exportFullBookManuscript, listBooks, renameBookTitle } = await import('../backend/core.mjs');

function makeTempRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-bookops-repo-'));
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  for (const [slug, title] of [
    ['book_a', '第一本书'],
    ['book_b', '第二本书'],
  ]) {
    const dir = path.join(repo, 'books', slug);
    fs.mkdirSync(path.join(dir, 'finals'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'drafts'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'book_config.json'), JSON.stringify({ slug, title, packs: [] }), 'utf-8');
    fs.writeFileSync(path.join(dir, 'finals', '001 - 开篇.md'), '这是第一章正文。\n\n第二段。', 'utf-8');
    fs.writeFileSync(path.join(dir, 'finals', '002 - 转折.md'), '这是第二章正文。', 'utf-8');
  }
  updateState((s) => ({
    ...s,
    repoPath: repo,
    activeBook: 'book_a',
    chapterLinks: { book_a: { ch01: '001 - 开篇.md' } },
    chapterMeta: { 'book_a::ch01': { stage: 2 } },
  }));
  return repo;
}

test('renameBookTitle updates title cleanly', () => {
  const repo = makeTempRepo();
  const res = renameBookTitle(repo, 'book_a', '新书名测试');
  assert.equal(res.ok, true);
  assert.equal(res.title, '新书名测试');
  const books = listBooks(repo);
  assert.equal(books.find((b) => b.slug === 'book_a')?.title, '新书名测试');
});

test('exportFullBookManuscript merges finals in order', () => {
  const repo = makeTempRepo();
  const res = exportFullBookManuscript(repo, 'book_a');
  assert.equal(res.ok, true);
  assert.equal(res.chapterCount, 2);
  assert.ok(fs.existsSync(res.filePath));
  const text = fs.readFileSync(res.filePath, 'utf-8');
  assert.ok(text.includes('《第一本书》'));
  assert.ok(text.includes('001 - 开篇'));
  assert.ok(text.includes('002 - 转折'));
});

test('deleteBook soft-moves book to .trash, hides from listBooks, and switches activeBook', () => {
  const repo = makeTempRepo();
  const res = deleteBook(repo, 'book_a');
  assert.equal(res.ok, true);
  assert.ok(fs.existsSync(res.trashedPath));
  assert.ok(res.trashedPath.includes(`${path.sep}.trash${path.sep}`));
  assert.equal(res.nextActiveBook, 'book_b');

  const books = listBooks(repo);
  assert.equal(books.length, 1);
  assert.equal(books[0].slug, 'book_b');

  const st = loadState();
  assert.equal(st.activeBook, 'book_b');
  assert.equal(st.chapterLinks?.book_a, undefined);
  assert.equal(st.chapterMeta?.['book_a::ch01'], undefined);
});
