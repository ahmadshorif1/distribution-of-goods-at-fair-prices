import type { AppLanguage } from '../types';

export interface ReportSummaryMetric {
  label: string;
  value: string;
}

export interface ExportReportPayload {
  fileBaseName: string;
  sheetName: string;
  brandName: string;
  brandSubtitle?: string;
  reportTitle: string;
  reportCode: string;
  lang: AppLanguage;
  generatedBy: string;
  generatedByRole: 'admin' | 'sub_admin';
  dateRangeLabel: string;
  filterSummary: string;
  totalCountLabel: string;
  summaryMetrics: ReportSummaryMetric[];
  headers: string[];
  rows: Array<Array<string | number | boolean | null | undefined>>;
  privacyNote?: string;
}

/**
 * Neutralizes spreadsheet formula injection (=, +, -, @, tab, CR) when exporting text cells.
 */
export function neutralizeFormulaCell(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') return Number.isFinite(raw) ? String(raw) : '';
  if (typeof raw === 'boolean') return raw ? 'YES' : 'NO';
  const s = String(raw);
  if (/^\s*[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function excelColLetter(zeroIdx: number): string {
  let n = zeroIdx + 1;
  let col = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

// Standard CRC-32 table for PKZIP (.xlsx OOXML container)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBlob(entries: Array<{ name: string; content: string }>, mimeType: string): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((Math.floor(now.getSeconds() / 2) & 0x1f));
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const checksum = crc32(dataBytes);

    // Local file header (30 bytes + name)
    const lh = new ArrayBuffer(30);
    const lv = new DataView(lh);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // store (no compression)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);

    const lhBytes = new Uint8Array(lh);
    localParts.push(lhBytes, nameBytes, dataBytes);

    // Central directory header (46 bytes + name)
    const ch = new ArrayBuffer(46);
    const cv = new DataView(ch);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);

    centralParts.push(new Uint8Array(ch), nameBytes);
    offset += lhBytes.length + nameBytes.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  // End of central directory (22 bytes)
  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blobParts: BlobPart[] = [
    ...localParts.map((u) => new Uint8Array(u)),
    ...centralParts.map((u) => new Uint8Array(u)),
    new Uint8Array(eocd),
  ];
  return new Blob(blobParts, { type: mimeType });
}

/**
 * Generates and downloads a genuine OOXML Excel (.xlsx) workbook with styled header,
 * report metadata, summary row, UTF-8 Bengali support, and formula-injection protection.
 */
export function exportReportToXlsx(report: ExportReportPayload): void {
  const safeSheet = report.sheetName.replace(/[\\/*?:[\]]/g, '').trim().slice(0, 28) || 'Report';
  const colCount = Math.max(1, report.headers.length);
  const nowStr = new Date().toLocaleString(report.lang === 'en' ? 'en-GB' : 'bn-BD');

  const colWidths = report.headers.map((h, i) => {
    let maxLen = h.length + 4;
    for (let r = 0; r < Math.min(report.rows.length, 200); r++) {
      const cell = neutralizeFormulaCell(report.rows[r]?.[i]);
      if (cell.length + 3 > maxLen) maxLen = cell.length + 3;
    }
    return Math.min(48, Math.max(12, maxLen));
  });

  const makeInlineStrCell = (ref: string, text: string, styleIdx: number) =>
    `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(
      text
    )}</t></is></c>`;

  const makeNumCell = (ref: string, num: number, styleIdx: number) =>
    `<c r="${ref}" s="${styleIdx}"><v>${num}</v></c>`;

  const sheetRows: string[] = [];
  const lastCol = excelColLetter(colCount - 1);

  // Row 1: Brand Title
  sheetRows.push(
    `<row r="1" ht="26" customHeight="1">${makeInlineStrCell(
      'A1',
      `${report.brandName} — ${report.reportTitle}`,
      1
    )}</row>`
  );
  // Row 2: Subtitle & Report metadata
  sheetRows.push(
    `<row r="2" ht="18" customHeight="1">${makeInlineStrCell(
      'A2',
      `${report.reportCode} | ${report.dateRangeLabel} | ${
        report.lang === 'en' ? 'Generated' : 'তৈরির সময়'
      }: ${nowStr} | ${report.generatedBy} (${
        report.generatedByRole === 'admin' ? 'Admin' : 'Sub-Admin'
      })`,
      2
    )}</row>`
  );
  // Row 3: Active Filters & Summary
  const summaryInline = report.summaryMetrics.map((m) => `${m.label}: ${m.value}`).join('  |  ');
  sheetRows.push(
    `<row r="3" ht="18" customHeight="1">${makeInlineStrCell(
      'A3',
      `${report.totalCountLabel}${summaryInline ? `  |  ${summaryInline}` : ''}`,
      4
    )}</row>`
  );
  // Row 4: Filter string
  sheetRows.push(
    `<row r="4" ht="16" customHeight="1">${makeInlineStrCell('A4', report.filterSummary, 2)}</row>`
  );
  // Row 5: Blank spacer
  sheetRows.push(`<row r="5" ht="8" customHeight="1"/>`);

  // Row 6: Table Header
  const headerRowIdx = 6;
  const headerCells = report.headers
    .map((h, i) => makeInlineStrCell(`${excelColLetter(i)}${headerRowIdx}`, neutralizeFormulaCell(h), 3))
    .join('');
  sheetRows.push(`<row r="${headerRowIdx}" ht="22" customHeight="1">${headerCells}</row>`);

  // Data rows
  report.rows.forEach((row, rIdx) => {
    const excelRow = headerRowIdx + 1 + rIdx;
    const cells = report.headers
      .map((_h, cIdx) => {
        const raw = row[cIdx];
        const ref = `${excelColLetter(cIdx)}${excelRow}`;
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          return makeNumCell(ref, raw, rIdx % 2 === 0 ? 5 : 6);
        }
        return makeInlineStrCell(ref, neutralizeFormulaCell(raw), rIdx % 2 === 0 ? 5 : 6);
      })
      .join('');
    sheetRows.push(`<row r="${excelRow}">${cells}</row>`);
  });

  // Footer signature row
  const sigRow = headerRowIdx + report.rows.length + 2;
  const sigText =
    report.lang === 'en'
      ? 'Authorized Signature: ______________________    Verified By: ______________________    Official Seal'
      : 'অনুমোদিত স্বাক্ষর: ______________________    যাচাইকারী কর্মকর্তা: ______________________    অফিসিয়াল সিল';
  sheetRows.push(
    `<row r="${sigRow}" ht="22" customHeight="1">${makeInlineStrCell(`A${sigRow}`, sigText, 2)}</row>`
  );

  const merges =
    colCount > 1
      ? `<mergeCells count="5">
          <mergeCell ref="A1:${lastCol}1"/>
          <mergeCell ref="A2:${lastCol}2"/>
          <mergeCell ref="A3:${lastCol}3"/>
          <mergeCell ref="A4:${lastCol}4"/>
          <mergeCell ref="A${sigRow}:${lastCol}${sigRow}"/>
        </mergeCells>`
      : '';

  const colsXml = `<cols>${colWidths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')}</cols>`;

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="18"/>
  ${colsXml}
  <sheetData>${sheetRows.join('')}</sheetData>
  ${merges}
  <pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="5">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><sz val="9"/><color rgb="FF334155"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF065F46"/><name val="Calibri"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0A1B44"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0E4B8A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="7">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="left" indent="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="left"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="left" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="left"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${escapeXml(safeSheet)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const blob = buildZipBlob(
    [
      { name: '[Content_Types].xml', content: contentTypesXml },
      { name: '_rels/.rels', content: rootRelsXml },
      { name: 'xl/workbook.xml', content: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
      { name: 'xl/styles.xml', content: stylesXml },
      { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
    ],
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );

  const safeFile = report.fileBaseName.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
  const stamp = new Date().toISOString().slice(0, 10);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeFile}-${stamp}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Generates a print-ready vector PDF using a hidden iframe (never uses window.open).
 * Supports crisp native Bengali HarfBuzz typography, TCB emblem logo, summary KPI strip,
 * selected date range, filters, total count, and authorized signature block.
 */
export function exportReportToPdf(report: ExportReportPayload): void {
  const isEn = report.lang === 'en';
  const generatedAt = new Date().toLocaleString(isEn ? 'en-GB' : 'bn-BD', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const summaryHtml = report.summaryMetrics
    .map(
      (m) => `
      <div class="kpi">
        <div class="kpi-label">${escapeHtml(m.label)}</div>
        <div class="kpi-val">${escapeHtml(m.value)}</div>
      </div>`
    )
    .join('');

  const headersHtml = report.headers
    .map((h) => `<th>${escapeHtml(String(h))}</th>`)
    .join('');

  const bodyHtml =
    report.rows.length === 0
      ? `<tr><td colspan="${Math.max(1, report.headers.length)}" class="empty">${escapeHtml(
          isEn ? 'No records match the selected filters.' : 'নির্বাচিত ফিল্টারে কোনো তথ্য পাওয়া যায়নি।'
        )}</td></tr>`
      : report.rows
          .map(
            (row) =>
              `<tr>${report.headers
                .map((_h, i) => {
                  const val = row[i];
                  const str = val === null || val === undefined ? '—' : String(val);
                  return `<td>${escapeHtml(str)}</td>`;
                })
                .join('')}</tr>`
          )
          .join('');

  const isWide = report.headers.length >= 8;
  const html = `<!DOCTYPE html>
<html lang="${isEn ? 'en' : 'bn'}">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(report.reportTitle)} - ${escapeHtml(report.brandName)}</title>
<style>
  @page { size: A4 ${isWide ? 'landscape' : 'portrait'}; margin: 12mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    font-family: "Hind Siliguri", "Noto Sans Bengali", "SolaimanLipi", "Segoe UI", Arial, sans-serif;
    color: #0f172a;
    background: #ffffff;
    font-size: 10.5px;
    line-height: 1.4;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    border-bottom: 2.5px solid #0a1b44;
    padding-bottom: 10px;
    margin-bottom: 12px;
  }
  .brand-wrap { display: flex; align-items: center; gap: 12px; }
  .logo-box {
    width: 52px;
    height: 52px;
    border-radius: 12px;
    background: #0a1b44;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .brand-title { font-size: 18px; font-weight: 800; color: #0a1b44; margin: 0; }
  .brand-sub { font-size: 10px; color: #334155; margin: 2px 0 0; }
  .brand-tag {
    display: inline-block;
    margin-top: 3px;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: #065f46;
    background: #d1fae5;
    border: 1px solid #6ee7b7;
    padding: 1px 6px;
    border-radius: 4px;
  }
  .meta-right { text-align: right; font-size: 9.5px; color: #334155; }
  .meta-right strong { color: #0a1b44; }
  .report-banner {
    background: #f1f5f9;
    border: 1px solid #cbd5e1;
    border-left: 4px solid #0284c7;
    border-radius: 6px;
    padding: 8px 12px;
    margin-bottom: 10px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
  }
  .report-title { font-size: 14px; font-weight: 800; color: #0f172a; margin: 0; }
  .report-filter { font-size: 9px; color: #475569; margin: 2px 0 0; }
  .count-pill {
    font-size: 10.5px;
    font-weight: 800;
    color: #065f46;
    background: #ecfdf5;
    border: 1px solid #34d399;
    border-radius: 6px;
    padding: 4px 10px;
    white-space: nowrap;
  }
  .kpis {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
    gap: 8px;
    margin-bottom: 12px;
  }
  .kpi {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 6px 8px;
    background: #ffffff;
  }
  .kpi-label { font-size: 8.5px; color: #475569; font-weight: 600; }
  .kpi-val { font-size: 12.5px; font-weight: 800; color: #0a1b44; margin-top: 2px; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-top: 4px;
    font-size: 9.2px;
  }
  thead { display: table-header-group; }
  th {
    background: #0a1b44;
    color: #ffffff;
    font-weight: 700;
    text-align: left;
    padding: 6px 6px;
    border: 1px solid #0a1b44;
    white-space: nowrap;
  }
  td {
    padding: 5px 6px;
    border: 1px solid #cbd5e1;
    vertical-align: top;
    word-break: break-word;
  }
  tbody tr:nth-child(even) td { background: #f8fafc; }
  .empty { text-align: center; padding: 18px; color: #64748b; }
  .privacy-note {
    margin-top: 8px;
    font-size: 8.5px;
    color: #475569;
    background: #fffbeb;
    border: 1px solid #fcd34d;
    border-radius: 4px;
    padding: 4px 8px;
  }
  .signatures {
    margin-top: 28px;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 24px;
    page-break-inside: avoid;
  }
  .sig-box { text-align: center; padding-top: 28px; }
  .sig-line { border-top: 1px solid #0f172a; padding-top: 5px; font-size: 9.5px; font-weight: 700; color: #0f172a; }
  .sig-sub { font-size: 8.5px; color: #475569; margin-top: 2px; }
  .footer {
    margin-top: 14px;
    border-top: 1px dashed #cbd5e1;
    padding-top: 5px;
    display: flex;
    justify-content: space-between;
    font-size: 8px;
    color: #64748b;
  }
  @media print {
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
</style>
</head>
<body>
  <div class="header">
    <div class="brand-wrap">
      <div class="logo-box">
        <svg width="34" height="34" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M32 6L54 15V31C54 45 44.5 54.5 32 59C19.5 54.5 10 45 10 31V15L32 6Z" fill="#0E7490" stroke="#38BDF8" stroke-width="2.5"/>
          <path d="M22 33L29 40L43 24" stroke="#34D399" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
          <text x="32" y="19" text-anchor="middle" fill="#FFFFFF" font-size="9" font-weight="800" font-family="Arial">TCB</text>
        </svg>
      </div>
      <div>
        <h1 class="brand-title">${escapeHtml(report.brandName)}</h1>
        <p class="brand-sub">${escapeHtml(
          report.brandSubtitle ||
            (isEn
              ? 'TCB Digital Fair Price Distribution Management System'
              : 'টিসিবি ডিজিটাল ন্যায্যমূল্য পণ্য বিতরণ ব্যবস্থাপনা সিস্টেম')
        )}</p>
        <span class="brand-tag">${escapeHtml(
          isEn ? 'OFFICIAL TCB REPORT' : 'অফিসিয়াল টিসিবি রিপোর্ট'
        )}</span>
      </div>
    </div>
    <div class="meta-right">
      <div><strong>${isEn ? 'Report Code:' : 'রিপোর্ট কোড:'}</strong> ${escapeHtml(report.reportCode)}</div>
      <div><strong>${isEn ? 'Generated:' : 'তৈরির তারিখ:'}</strong> ${escapeHtml(generatedAt)}</div>
      <div><strong>${isEn ? 'Date Range:' : 'তারিখ সীমা:'}</strong> ${escapeHtml(report.dateRangeLabel)}</div>
      <div><strong>${isEn ? 'Prepared By:' : 'প্রস্তুতকারী:'}</strong> ${escapeHtml(report.generatedBy)} (${
        report.generatedByRole === 'admin'
          ? isEn ? 'Admin' : 'অ্যাডমিন'
          : isEn ? 'Sub-Admin' : 'সাব-অ্যাডমিন'
      })</div>
    </div>
  </div>

  <div class="report-banner">
    <div>
      <h2 class="report-title">${escapeHtml(report.reportTitle)}</h2>
      <p class="report-filter">${escapeHtml(report.filterSummary)}</p>
    </div>
    <div class="count-pill">${escapeHtml(report.totalCountLabel)}</div>
  </div>

  ${summaryHtml ? `<div class="kpis">${summaryHtml}</div>` : ''}

  <table>
    <thead><tr>${headersHtml}</tr></thead>
    <tbody>${bodyHtml}</tbody>
  </table>

  ${report.privacyNote ? `<div class="privacy-note">${escapeHtml(report.privacyNote)}</div>` : ''}

  <div class="signatures">
    <div class="sig-box">
      <div class="sig-line">${isEn ? 'Prepared By' : 'প্রস্তুতকারীর স্বাক্ষর'}</div>
      <div class="sig-sub">${escapeHtml(report.generatedBy)}</div>
    </div>
    <div class="sig-box">
      <div class="sig-line">${isEn ? 'Verified By (Dealer / Officer)' : 'যাচাইকারী (ডিলার / কর্মকর্তা)'}</div>
      <div class="sig-sub">${isEn ? 'Date & Official Seal' : 'তারিখ ও সিলমোহর'}</div>
    </div>
    <div class="sig-box">
      <div class="sig-line">${isEn ? 'Authorized Signature (Admin)' : 'অনুমোদিত স্বাক্ষর (অ্যাডমিন)'}</div>
      <div class="sig-sub">${isEn ? 'Official Authority Stamp' : 'কর্তৃপক্ষের সিল ও তারিখ'}</div>
    </div>
  </div>

  <div class="footer">
    <span>${escapeHtml(report.brandName)} · ${escapeHtml(report.reportCode)}</span>
    <span>${isEn ? 'System-generated report — verify authenticity before archive' : 'সিস্টেম জেনারেটেড অফিসিয়াল রিপোর্ট — সংরক্ষণের পূর্বে যাচাই করুন'}</span>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-modals allow-same-origin');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const docObj = iframe.contentWindow?.document;
  if (!docObj || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }

  docObj.open();
  docObj.write(html);
  docObj.close();

  const triggerPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }, 2000);
    }
  };

  setTimeout(triggerPrint, 250);
}
