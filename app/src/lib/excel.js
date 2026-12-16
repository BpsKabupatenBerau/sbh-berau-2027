// Read .xlsx / .csv into objects keyed by normalized header, and export CSV.
// Parsing uses exceljs (lazy-loaded) — the same library the honor export relies on.
// We moved off read-excel-file because its browser build gets mangled by the
// production bundler and throws "z is not a function" at runtime.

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

// ---------- xlsx via exceljs ----------
let _ExcelJS;
async function xlsx() { _ExcelJS = _ExcelJS || (await import('exceljs')).default; return _ExcelJS; }

// Flatten one cell to a primitive: handles rich text, hyperlinks, formulas, dates.
const cellVal = (v) => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return v.text;
    if ('result' in v) return v.result;
    if ('error' in v) return null;
    return String(v);
  }
  return v;
};

function sheetGrid(ws) {
  const grid = [];
  const cc = ws.columnCount || 0;
  ws.eachRow({ includeEmpty: true }, (row) => {
    const a = [];
    for (let c = 1; c <= cc; c++) a.push(cellVal(row.getCell(c).value));
    grid.push(a);
  });
  return grid;
}

/** Load every worksheet of a File as [{ sheet, data }] (data = 2-D array of cell values). */
async function loadSheets(file) {
  const ExcelJS = await xlsx();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  return wb.worksheets.map((ws) => ({ sheet: ws.name, data: sheetGrid(ws) }));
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