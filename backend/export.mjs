import zlib from 'node:zlib';

// Standard IEEE 802.3 CRC-32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Pure-Node ZIP builder using deflateRawSync + CRC-32 + UTF-8 flag (0x0800).
 * @param {{ name: string, data: string | Buffer }[]} entries
 */
function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf-8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf-8');
    const compBuf = zlib.deflateRawSync(rawBuf, { level: 6 });
    const crc = crc32(rawBuf);

    // Local file header (30 bytes + name)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // signature
    lfh.writeUInt16LE(20, 4); // version needed to extract
    lfh.writeUInt16LE(0x0800, 6); // general purpose bit flag (UTF-8)
    lfh.writeUInt16LE(8, 8); // compression method (DEFLATE)
    lfh.writeUInt16LE(0, 10); // mod time
    lfh.writeUInt16LE(0x5421, 12); // mod date (2022-01-01)
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra length
    localParts.push(lfh, nameBuf, compBuf);

    // Central directory header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // signature
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8
    cdh.writeUInt16LE(8, 10); // DEFLATE
    cdh.writeUInt16LE(0, 12); // mod time
    cdh.writeUInt16LE(0x5421, 14); // mod date
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // extra length
    cdh.writeUInt16LE(0, 32); // file comment length
    cdh.writeUInt16LE(0, 34); // disk number start
    cdh.writeUInt16LE(0, 36); // internal file attributes
    cdh.writeUInt32LE(0, 38); // external file attributes
    cdh.writeUInt32LE(offset, 42); // relative offset of local header
    centralParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + compBuf.length;
  }

  const centralSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // start disk
  eocd.writeUInt16LE(entries.length, 8); // total entries on disk
  eocd.writeUInt16LE(entries.length, 10); // total entries
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function xmlEscape(str) {
  return String(str ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderInlineRuns(text) {
  // Supports **bold** segments cleanly for Markdown docs
  const parts = String(text ?? '').split(/(\*\*[^*]+\*\*)/g);
  return parts
    .filter((p) => p.length > 0)
    .map((part) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        const inner = part.slice(2, -2);
        return `<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">${xmlEscape(inner)}</w:t></w:r>`;
      }
      return `<w:r><w:t xml:space="preserve">${xmlEscape(part)}</w:t></w:r>`;
    })
    .join('');
}

function makeParagraphXml({ text, style = '', bold = false, center = false, indentChars = 0, spaceAfter = 160, inlineMarkdown = false }) {
  const pPr = [];
  if (style) pPr.push(`<w:pStyle w:val="${style}"/>`);
  if (center) pPr.push(`<w:jc w:val="center"/>`);
  if (indentChars > 0) pPr.push(`<w:ind w:firstLineChars="${indentChars}"/>`);
  pPr.push(`<w:spacing w:after="${spaceAfter}" w:line="360" w:lineRule="auto"/>`);

  const runs = inlineMarkdown
    ? renderInlineRuns(text)
    : bold
    ? `<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`
    : `<w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;

  return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${runs}</w:p>`;
}

export function buildDocxBuffer({ content, title = '', isMarkdown = false }) {
  const normalized = String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const paragraphs = [];

  if (isMarkdown) {
    const lines = normalized.split('\n');
    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line.trim()) continue;
      const h3 = line.match(/^###\s+(.+)$/);
      const h2 = line.match(/^##\s+(.+)$/);
      const h1 = line.match(/^#\s+(.+)$/);
      const bullet = line.match(/^\s*[-*]\s+(.+)$/);
      if (h1) {
        paragraphs.push(makeParagraphXml({ text: h1[1].trim(), style: 'Heading1', bold: true, spaceAfter: 200 }));
      } else if (h2) {
        paragraphs.push(makeParagraphXml({ text: h2[1].trim(), style: 'Heading2', bold: true, spaceAfter: 160 }));
      } else if (h3) {
        paragraphs.push(makeParagraphXml({ text: h3[1].trim(), style: 'Heading3', bold: true, spaceAfter: 120 }));
      } else if (bullet) {
        paragraphs.push(makeParagraphXml({ text: `• ${bullet[1].trim()}`, indentChars: 0, spaceAfter: 100, inlineMarkdown: true }));
      } else {
        paragraphs.push(makeParagraphXml({ text: line.trim(), spaceAfter: 140, inlineMarkdown: true }));
      }
    }
  } else {
    const blocks = normalized
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    const cleanTitle = String(title || '').trim();
    if (cleanTitle && blocks[0] !== cleanTitle) {
      paragraphs.push(makeParagraphXml({ text: cleanTitle, style: 'Heading1', bold: true, center: true, spaceAfter: 280 }));
    }
    for (const block of blocks) {
      paragraphs.push(makeParagraphXml({ text: block, indentChars: 200, spaceAfter: 160 }));
    }
  }

  if (paragraphs.length === 0) {
    paragraphs.push(makeParagraphXml({ text: '', spaceAfter: 160 }));
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/>
        <w:sz w:val="24"/>
        <w:szCs w:val="24"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:spacing w:after="160" w:line="360" w:lineRule="auto"/></w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/>
      <w:sz w:val="24"/><w:szCs w:val="24"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:spacing w:before="200" w:after="200" w:line="320" w:lineRule="auto"/></w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Microsoft YaHei" w:hAnsi="Microsoft YaHei" w:eastAsia="微软雅黑"/>
      <w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:spacing w:before="160" w:after="140" w:line="320" w:lineRule="auto"/></w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Microsoft YaHei" w:hAnsi="Microsoft YaHei" w:eastAsia="微软雅黑"/>
      <w:b/><w:bCs/><w:sz w:val="28"/><w:szCs w:val="28"/>
    </w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:spacing w:before="120" w:after="100" w:line="320" w:lineRule="auto"/></w:pPr>
    <w:rPr>
      <w:rFonts w:ascii="Microsoft YaHei" w:hAnsi="Microsoft YaHei" w:eastAsia="微软雅黑"/>
      <w:b/><w:bCs/><w:sz w:val="25"/><w:szCs w:val="25"/>
    </w:rPr>
  </w:style>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  return buildZipBuffer([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'word/_rels/document.xml.rels', data: docRelsXml },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/document.xml', data: documentXml },
  ]);
}

function sanitizeFilenameBase(name) {
  const cleaned = String(name ?? '')
    .replace(/\.(txt|md|docx)$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'chapter';
}

export function exportEditorContent({ content, format, filenameBase = 'export', title = '', isMarkdown = false }) {
  const fmt = String(format || '').toLowerCase();
  if (!['txt', 'md', 'docx'].includes(fmt)) {
    throw new Error(`不支持的导出格式：${format}`);
  }
  const text = String(content ?? '');
  if (!text.trim()) {
    throw new Error('当前编辑区为空，无法导出');
  }

  const base = sanitizeFilenameBase(filenameBase);
  if (fmt === 'txt') {
    const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
    const buffer = Buffer.from(normalized, 'utf-8');
    return {
      filename: `${base}.txt`,
      mimeType: 'text/plain; charset=utf-8',
      buffer,
      sizeBytes: buffer.length,
    };
  }
  if (fmt === 'md') {
    const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trimEnd() + '\n';
    const buffer = Buffer.from(normalized, 'utf-8');
    return {
      filename: `${base}.md`,
      mimeType: 'text/markdown; charset=utf-8',
      buffer,
      sizeBytes: buffer.length,
    };
  }

  const buffer = buildDocxBuffer({ content: text, title, isMarkdown });
  return {
    filename: `${base}.docx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer,
    sizeBytes: buffer.length,
  };
}
