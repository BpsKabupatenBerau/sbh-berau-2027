// Count the commodities in a Rekap BL PDF ("Tabel Rekapitulasi Pengeluaran Rumah Tangga").
// Every commodity is one numbered row: "<No> <7-digit code> <name> <bulan 1> <bulan 2> <jumlah>".
// We rebuild the text lines, keep the row numbers that are followed by a 7-digit code, and return
// the highest unbroken run 1..N — so wrapped names, headers, the TOTAL line and page footers are ignored.
// pdf.js is loaded only when needed (admin upload), and its worker file is served as-is.

let libPromise;
function pdfjs() {
  if (!libPromise) {
    libPromise = Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
      .then(([lib, worker]) => { lib.GlobalWorkerOptions.workerSrc = worker.default; return lib; });
  }
  return libPromise;
}

/** pdf.js text items -> lines (top to bottom, left to right). */
export function linesOf(items) {
  const rows = [];
  for (const it of items) {
    const s = (it.str || '').trim();
    if (!s) continue;
    const y = it.transform[5], x = it.transform[4];
    let row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
    if (!row) { row = { y, parts: [] }; rows.push(row); }
    row.parts.push({ x, s });
  }
  return rows.sort((a, b) => b.y - a.y)
    .map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(' '))
    .join('\n');
}

/** Number of commodity rows in the extracted text, or null when none are recognised. */
export function countFromText(text) {
  const nos = new Set(), codes = new Set();
  for (const line of String(text).split('\n')) {
    const m = line.match(/^\s*(\d{1,3})\s+(\d{7})(?:\s|$)/);
    if (m) { nos.add(Number(m[1])); codes.add(m[2]); }
  }
  if (!nos.size) return null;
  let n = 0;
  while (nos.has(n + 1)) n += 1;
  return n || codes.size;
}

/** Count commodities in a PDF given as ArrayBuffer / Uint8Array / Blob. Returns a number or null. */
export async function countKomoditas(data) {
  const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : new Uint8Array(data);
  const lib = await pdfjs();
  const task = lib.getDocument({ data: bytes, verbosity: 0, isEvalSupported: false });
  try {
    const doc = await task.promise;
    let text = '';
    for (let i = 1; i <= doc.numPages; i += 1) {
      const page = await doc.getPage(i);
      text += `\n${linesOf((await page.getTextContent()).items)}`;
    }
    return countFromText(text);
  } finally {
    task.destroy();   // frees the worker resources (pdf.js 6: on the loading task)
  }
}
