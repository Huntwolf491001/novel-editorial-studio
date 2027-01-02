import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-export-state-'));
process.env.NOVEL_STUDIO_DATA_DIR = tmpStateDir;

const { exportEditorContent } = await import('../backend/export.mjs');
const { createStudioHttpServer } = await import('../backend/http.mjs');

test('exportEditorContent generates valid TXT, MD, and OOXML DOCX buffers', () => {
  const prose = '晚上十点，台灯还亮着。\n\n易方看着旧画框里的 <特殊> & "引号" \'单引号\'。\u0007';
  const txt = exportEditorContent({ content: prose, format: 'txt', filenameBase: '第 3 章: 测试?' });
  assert.equal(txt.filename, '第 3 章_ 测试_.txt');
  assert.ok(txt.buffer.toString('utf-8').includes('\r\n\r\n'));

  const md = exportEditorContent({ content: '# 大纲\n- **要点**：推进冲突\n', format: 'md', filenameBase: 'story_bible.md', isMarkdown: true });
  assert.equal(md.filename, 'story_bible.md');
  assert.ok(md.buffer.toString('utf-8').endsWith('\n'));

  const docx = exportEditorContent({
    content: prose,
    format: 'docx',
    filenameBase: '第 3 章',
    title: '第 3 章',
    isMarkdown: false,
  });
  assert.equal(docx.filename, '第 3 章.docx');
  assert.equal(docx.buffer[0], 0x50); // P
  assert.equal(docx.buffer[1], 0x4b); // K
  assert.equal(docx.buffer[2], 0x03);
  assert.equal(docx.buffer[3], 0x04);

  const tmpDocx = path.join(os.tmpdir(), `moshu-export-test-${Date.now()}.docx`);
  fs.writeFileSync(tmpDocx, docx.buffer);
  try {
    const pyCheck = execFileSync(
      'python',
      [
        '-c',
        [
          'import sys, zipfile, xml.etree.ElementTree as ET',
          'p = sys.argv[1]',
          'with zipfile.ZipFile(p, "r") as z:',
          '    names = z.namelist()',
          '    assert "word/document.xml" in names, names',
          '    for n in names:',
          '        data = z.read(n)',
          '        ET.fromstring(data)',
          '    doc = z.read("word/document.xml").decode("utf-8")',
          '    assert "晚上十点" in doc and "&lt;特殊&gt;" in doc',
          'print("DOCX_OK", len(names))',
        ].join('\n'),
        tmpDocx,
      ],
      { encoding: 'utf-8' }
    );
    assert.ok(pyCheck.includes('DOCX_OK 5'));
  } finally {
    try { fs.unlinkSync(tmpDocx); } catch {}
  }
});

test('POST /api/export/content returns base64 payload for txt, md, and docx', async () => {
  const srv = createStudioHttpServer({ staticDir: os.tmpdir(), preferredPort: 18977 });
  const meta = await srv.start();
  const baseUrl = meta.url || `http://127.0.0.1:${meta.port}`;
  try {
    for (const fmt of ['txt', 'md', 'docx']) {
      const resp = await fetch(`${baseUrl}/api/export/content`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: '# 标题\n\n正文段落一。\n\n正文段落二。',
          format: fmt,
          filenameBase: '测试导出',
          title: '测试导出',
          isMarkdown: fmt === 'md',
        }),
      });
      assert.equal(resp.status, 200);
      const data = await resp.json();
      assert.equal(data.ok, true);
      assert.equal(data.filename, `测试导出.${fmt}`);
      assert.ok(typeof data.base64 === 'string' && data.base64.length > 0);
      const raw = Buffer.from(data.base64, 'base64');
      assert.equal(raw.length, data.sizeBytes);
      if (fmt === 'docx') {
        assert.equal(raw[0], 0x50);
        assert.equal(raw[1], 0x4b);
      }
    }
  } finally {
    await srv.close();
  }
});
