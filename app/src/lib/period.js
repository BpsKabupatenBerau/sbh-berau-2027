// Reporting periods (device local time = WITA in Berau).
//  PPL pendataan : 3 periods per month  -> part 1 = 1–15, part 2 = 16–25, part 3 = 26–(5th of next month)
//  PML pengawasan: 1 period per month   -> part 0
//  Part 3 crosses into the next month; it BELONGS to its start month. During days 1–5 the
//  "current" period defaults to the previous month's part 3 (still being finished).
// Change the rules here only.
export const PERIOD_RULE = { kunjungan: 'dasarian', pengawasan: 'bulan', surat_tugas: 'bulan' };

export const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export const BULAN_FULL = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

export const lastDay = (y, m) => new Date(y, m, 0).getDate();

// First month of PENDATAAN. Pemutakhiran TW IV 2026 feeds pendataan TW I 2027, so no
// pendataan/pengawasan period exists before Januari 2027 — even on 1–5 Jan, when the
// dasarian rule would otherwise point at "Desember Periode 3". Change here only.
export const PENDATAAN_START = { year: 2027, month: 1 };
const CLAMPED = new Set(['kunjungan', 'pengawasan']);
/** Move a pendataan/pengawasan period that falls before PENDATAAN_START to the first period. */
export function clampToStart(kind, p) {
  if (!CLAMPED.has(kind) || !p?.year) return p;
  if (p.year * 12 + p.month >= PENDATAAN_START.year * 12 + PENDATAAN_START.month) return p;
  return { ...p, year: PENDATAAN_START.year, month: PENDATAAN_START.month, part: isMonthly(kind) ? 0 : 1 };
}
export const isMonthly = (kind) => PERIOD_RULE[kind] === 'bulan';

export function currentPeriod(kind = 'kunjungan', d = new Date()) {
  const y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
  if (isMonthly(kind)) return clampToStart(kind, { year: y, month: m, part: 0 });
  if (day <= 5) { const t = y * 12 + (m - 1) - 1; return clampToStart(kind, { year: Math.floor(t / 12), month: (t % 12) + 1, part: 3 }); } // finishing prev month's P3
  return clampToStart(kind, { year: y, month: m, part: day <= 15 ? 1 : day <= 25 ? 2 : 3 });
}

/** [first day, last day] of a period as local Date objects. Part 3 ends on the 5th of next month. */
export function periodRange({ year, month, part }) {
  if (!part) return [new Date(year, month - 1, 1), new Date(year, month - 1, lastDay(year, month))];
  if (part === 3) return [new Date(year, month - 1, 26), new Date(year, month, 5)]; // month index `month` = next month
  const start = part === 1 ? 1 : 16;
  const end = part === 1 ? 15 : 25;
  return [new Date(year, month - 1, start), new Date(year, month - 1, end)];
}

export function shiftPeriod(p, delta) {
  if (!p.part) {
    const d = new Date(p.year, p.month - 1 + delta, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1, part: 0 };
  }
  const idx = (p.year * 12 + (p.month - 1)) * 3 + (p.part - 1) + delta;
  const mi = Math.floor(idx / 3);
  return { year: Math.floor(mi / 12), month: (mi % 12) + 1, part: (idx % 3) + 1 };
}

export const monthStartPeriod = (kind = 'kunjungan', d = new Date()) => {
  const n = currentPeriod(kind, d);
  return { year: n.year, month: n.month, part: isMonthly(kind) ? 0 : 1 };
};
export const cmpPeriod = (a, b) => (a.year - b.year) || (a.month - b.month) || ((a.part || 0) - (b.part || 0));

export function periodTitle(p) {
  return p.part ? `Periode ${p.part} · ${BULAN_FULL[p.month - 1]}` : `${BULAN_FULL[p.month - 1]} ${p.year}`;
}
export function periodRangeLabel(p) {
  const [s, e] = periodRange(p);
  if (s.getMonth() === e.getMonth()) return `${s.getDate()}–${e.getDate()} ${BULAN[s.getMonth()]} ${s.getFullYear()}`;
  return `${s.getDate()} ${BULAN[s.getMonth()]} – ${e.getDate()} ${BULAN[e.getMonth()]} ${e.getFullYear()}`;
}
export function periodDeadline(p) {
  const [, e] = periodRange(p);
  return `${HARI[e.getDay()]}, ${e.getDate()} ${BULAN[e.getMonth()]} pukul 23.59`;
}
export function inPeriod(date, p) {
  const [s, e] = periodRange(p);
  const t = new Date(date);
  const end = new Date(e); end.setDate(end.getDate() + 1);
  return t >= s && t < end;
}

/** Period from URL search params (?y=&m=&p=), falling back to the current one. */
export function periodFromParams(sp, kind) {
  const now = currentPeriod(kind);
  if (!sp.get('y')) return now;
  return clampToStart(kind, { year: +sp.get('y'), month: +sp.get('m'), part: isMonthly(kind) ? 0 : +(sp.get('p') || 1) });
}
export const periodQuery = (p) => `y=${p.year}&m=${p.month}${p.part ? `&p=${p.part}` : ''}`;

export const monthLabel = (y, m) => `${BULAN_FULL[m - 1]} ${y}`;

export const fmtDateTime = (v) => v ? new Date(v).toLocaleString('id-ID', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
}) : '—';
export const fmtDate = (v) => v ? new Date(v).toLocaleDateString('id-ID', {
  day: '2-digit', month: 'short', year: 'numeric',
}) : '—';

// ---- month helpers (office pages: receiving, batching, FASIH, honor) ----
export const ymNow = () => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() + 1 }; };
export function shiftYm({ year, month }, delta) {
  const t = year * 12 + (month - 1) + delta;
  return { year: Math.floor(t / 12), month: (t % 12) + 1 };
}
export const triwulanOf = (month) => Math.ceil(month / 3);
export const TRIWULAN = ['I', 'II', 'III', 'IV'];
