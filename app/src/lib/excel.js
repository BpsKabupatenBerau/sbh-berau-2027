// Read .xlsx / .csv into objects keyed by normalized header, and export CSV.
//
// xlsx parsing is done here with fflate (unzip) + a small XML scan, on purpose:
// both read-excel-file and exceljs ship PRE-MINIFIED browser bundles, and the
// production bundler re-minifies them into broken code that throws
// "z is not a function" at runtime. fflate is plain ESM and minifies cleanly,
// so this reader is immune to that. (exceljs is still fine for WRITING, which
// is why the honor export keeps using it.)
import { unzipSync, strFromU8 } from 'fflate';

export const norm = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Zero-pad numeric codes that Excel turned into numbers (59 -> "00059"). */
export function padCode(v, len) {
  if (v === null || v === undefined) return '';
  let s = String(v).trim();
  if (/^\d+(\.0+)?$/.test(s)) s = s.replace(/\.0+$/, '');
  if (/^\d+$/.test(s) && s.length < len) s = s.padStart(len, '0');
  return s;
}
export const cell = (v) => (v === null || v === undefined ? '' : String(v).trim());

// ---------- minimal xlsx reader (fflate) ----------
const unesc = (s) => String(s)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&amp;/g, '&');

// "AB12" -> 0-based column index (27 -> 26).
const colIdx = (ref) => {
  const m = /^([A-Z]+)/.exec(ref); if (!m) return 0;
  let n = 0; for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

function parseSharedStrings(xml) {
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => unesc(x[1])).join(''));
}

// Worksheet XML -> 2-D array of cell values (numbers kept, strings resolved).
function sheetGrid(xml, ss) {
  const rows = [];
  for (const rm of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = []; let max = -1;
    for (const cm of rm[1].matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ci = colIdx(cm[1]);
      const t = (cm[2].match(/t="([^"]*)"/) || [])[1];
      const inner = cm[3] || '';
      let val = null;
      if (t === 's') { const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1]; val = v != null ? (ss[+v] ?? '') : ''; }
      else if (t === 'inlineStr') { val = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => unesc(x[1])).join(''); }
      else if (t === 'str') { const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1]; val = v != null ? unesc(v) : null; }
      else if (t === 'b') { const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1]; val = v === '1'; }
      else { const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1]; val = v != null && v !== '' ? Number(v) : null; }
      cells[ci] = val; if (ci > max) max = ci;
    }
    const arr = []; for (let i = 0; i <= max; i++) arr.push(cells[i] === undefined ? null : cells[i]);
    rows.push(arr);
  }
  return rows;
}

/** Load every worksheet of a File as [{ sheet, data }], in workbook order. */
async function loadSheets(file) {
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const get = (p) => (zip[p] ? strFromU8(zip[p]) : '');
  const ss = parseSharedStrings(get('xl/sharedStrings.xml'));
  // Map sheet name -> worksheet file via workbook.xml + its rels.
  const wb = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels');
  const relMap = Object.fromEntries([...rels.matchAll(/<Relationship[^>]*Id="([^"]*)"[^>]*Target="([^"]*)"/g)]
    .map((m) => [m[1], m[2].replace(/^\//, '').replace(/^xl\//, '')]));
  let ordered = [...wb.matchAll(/<sheet[^>]*name="([^"]*)"[^>]*r:id="([^"]*)"/g)]
    .map((m) => ({ name: unesc(m[1]), path: relMap[m[2]] && `xl/${relMap[m[2]]}` }))
    .filter((s) => s.path && zip[s.path]);
  // Fallback: no usable mapping -> take sheetN.xml in numeric order.
  if (!ordered.length) {
    ordered = Object.keys(zip).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((path, i) => ({ name: `Sheet${i + 1}`, path }));
  }
  return ordered.map(({ name, path }) => ({ sheet: name, data: sheetGrid(get(path), ss) }));
}

// ---------- csv ----------
function parseCsv(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { f += '"'; i++; }
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); rows.push(row); row = []; f = '';
    } else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

/** Returns { headers: [normalized], rows: [{normHeader: value}] } — empty rows dropped. */
export async function readTable(file) {
  let grid;
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') grid = parseCsv((await file.text()).replace(/^﻿/, ''));
  else grid = (await loadSheets(file))[0]?.data || [];
  if (!grid?.length) return { headers: [], rows: [] };
  const headers = grid[0].map(norm);
  const rows = grid.slice(1)
    .filter((r) => r.some((v) => v !== null && v !== undefined && String(v).trim() !== ''))
    .map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]])));
  return { headers, rows };
}

/**
 * Like readTable, but searches every sheet and the first 25 rows for the header row
 * that contains the most of `aliases` (normalized). Returns { sheet, headers, rawHeaders, rows }.
 */
export async function readTableFind(file, aliases = []) {
  let sheets;
  if (/\.csv$/i.test(file.name) || file.type === 'text/csv') sheets = [{ sheet: file.name, data: parseCsv((await file.text()).replace(/^﻿/, '')) }];
  else sheets = await loadSheets(file);
  let best = null;
  for (const { sheet, data } of sheets) {
    for (let i = 0; i < Math.min(25, data.length); i++) {
      const h = (data[i] || []).map(norm);
      const score = aliases.filter((a) => h.includes(a)).length + (aliases.length ? 0 : h.filter(Boolean).length / 100);
      if (!best || score > best.score) best = { score, sheet, data, i };
    }
  }
  if (!best) return { sheet: null, headers: [], rawHeaders: [], rows: [] };
  const raw = best.data[best.i].map((v) => (v === null || v === undefined ? '' : String(v).trim()));
  const headers = raw.map((h, j) => norm(h) || `kolom${j + 1}`);
  const rows = best.data.slice(best.i + 1)
    .filter((r) => r.some((v) => v !== null && v !== undefined && String(v).trim() !== ''))
    .map((r) => Object.fromEntries(headers.map((h, j) => [h, r[j]])));
  return { sheet: best.sheet, headers, rawHeaders: raw.map((h, j) => h || `Kolom ${j + 1}`), rows };
}

/** First present column among aliases. */
export const pick = (row, aliases) => {
  for (const a of aliases) if (row[a] !== undefined && row[a] !== null && String(row[a]).trim() !== '') return row[a];
  return undefined;
};
export const hasAny = (headers, aliases) => aliases.some((a) => headers.includes(a));

export function downloadCsv(filename, rows) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const esc = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = '﻿' + [keys.join(';'), ...rows.map((r) => keys.map((k) => esc(r[k])).join(';'))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}