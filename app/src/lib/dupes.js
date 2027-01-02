// Possible duplicate households inside ONE NKS: the same family listed twice under different numbers.
// Compares every name of every row — nama prelist (nama_krt) and nama terpilih — against every name of
// every other row, prelist↔prelist, terpilih↔terpilih and prelist↔terpilih. Names are cleaned first
// (titles/degrees removed, MUH./M. → MUHAMMAD, "KRT / pasangan" split), then scored with Jaro-Winkler
// on both the plain and token-sorted forms. Coordinates and alamat add or remove confidence.
// Nothing is decided automatically: the admin confirms each pair.

const TITLES = new Set([
  'H', 'HJ', 'HAJI', 'HAJJAH', 'IR', 'DR', 'DRS', 'DRA', 'PROF', 'IBU', 'BAPAK', 'BPK', 'SDR', 'SDRI', 'ALM', 'ALMH',
  'S', 'SE', 'SH', 'ST', 'SS', 'SPD', 'SPDI', 'SAG', 'SKM', 'SKEP', 'SSOS', 'SSI', 'SIP', 'SKOM', 'SPSI', 'SHI', 'SKG', 'SFARM',
  'AMD', 'AMK', 'AMKEB', 'AMDKEB', 'MPD', 'MM', 'MSI', 'MT', 'MH', 'MAG', 'SPT', 'STP', 'SP', 'SSTP', 'MKES', 'SSIT', 'SSTR',
  // second halves of dotted degrees: "S.Pd" -> S + PD, "A.Md.Keb" -> A + MD + KEB
  'PD', 'PDI', 'AG', 'KM', 'KEP', 'SOS', 'SI', 'IP', 'KOM', 'PSI', 'HI', 'FARM', 'KEB', 'MD', 'TP', 'STR', 'KES', 'HUM', 'IK', 'KG',
]);
const ALIAS = { MUH: 'MUHAMMAD', MUHD: 'MUHAMMAD', MOH: 'MUHAMMAD', MOCH: 'MUHAMMAD', MOHD: 'MUHAMMAD', MHD: 'MUHAMMAD', MUHAMAD: 'MUHAMMAD', MOHAMMAD: 'MUHAMMAD', MOHAMAD: 'MUHAMMAD', ABD: 'ABDUL', ABDL: 'ABDUL' };

/** Clean one person name into tokens. */
export function nameTokens(raw) {
  const t = String(raw || '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const out = [];
  t.forEach((w, i) => {
    if (TITLES.has(w)) return;
    if (w === 'M' && i < t.length - 1) { out.push('MUHAMMAD'); return; }   // "M. RIDWAN"
    if (w.length === 1) return;                                             // stray initials
    out.push(ALIAS[w] || w);
  });
  return out;
}

/** "KRT / pasangan" -> list of cleaned names (each at least 3 letters). */
export function splitNames(field) {
  return String(field || '').split(/\/|\||;/).map((p) => nameTokens(p).join(' ')).filter((n) => n.replace(/ /g, '').length >= 3);
}

function jaroWinkler(a, b) {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const m = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array(a.length).fill(false), bm = new Array(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i += 1) {
    for (let j = Math.max(0, i - m); j < Math.min(b.length, i + m + 1); j += 1) {
      if (!bm[j] && a[i] === b[j]) { am[i] = bm[j] = true; matches += 1; break; }
    }
  }
  if (!matches) return 0;
  let k = 0, trans = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!am[i]) continue;
    while (!bm[k]) k += 1;
    if (a[i] !== b[k]) trans += 1;
    k += 1;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - trans / 2) / matches) / 3;
  let p = 0;
  while (p < 4 && a[p] === b[p]) p += 1;
  return jaro + p * 0.1 * (1 - jaro);
}

/** Similarity 0..1 of two cleaned names: best of plain and token-sorted Jaro-Winkler. */
export function nameSim(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const sa = a.split(' ').sort().join(' '), sb = b.split(' ').sort().join(' ');
  return Math.max(jaroWinkler(a, b), jaroWinkler(sa, sb));
}

function meters(a, b) {
  const la1 = Number(a.latitude), lo1 = Number(a.longitude), la2 = Number(b.latitude), lo2 = Number(b.longitude);
  if (![la1, lo1, la2, lo2].every(Number.isFinite) || (!la1 && !lo1) || (!la2 && !lo2)) return null;
  const R = 6371000, r = Math.PI / 180;
  const dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// distance thresholds (meters)
const FAR_M = 150;         // names alike but farther than this → never "hampir pasti"
const NEAR_M = 30;         // close enough to back up a name match
const SPOT_M = 2;          // same point → flag only if the names are also somewhat alike (neighbours are often tagged from one spot)
const normAlamat = (s) => String(s || '').toUpperCase().replace(/\bGANG\b/g, 'GG').replace(/\bJALAN\b/g, 'JL').replace(/[^A-Z0-9]+/g, ' ').trim();

const rowNames = (r) => [
  ...splitNames(r.nama_krt).map((n, i) => ({ n, src: 'prelist', head: i === 0 })),
  ...splitNames(r.nama_terpilih).map((n) => ({ n, src: 'terpilih', head: true })),
];
const SRC = { prelist: 'prelist', terpilih: 'terpilih' };

/**
 * Pairs of rows (same NKS) that may be the same household.
 * rows: [{ no_urut, nama_krt, nama_terpilih, alamat, latitude, longitude, hasil_identifikasi, ... }]
 * skip: Set of "a|b" keys (no_urut pair, sorted) already judged "bukan duplikat".
 * Returns [{ a, b, level: 'pasti'|'cek', score, dist, reasons: [..] }] — strongest first.
 */
export function findDuplicates(rows, skip = new Set()) {
  const live = (rows || []).filter((r) => !/^duplikat/i.test(r.hasil_identifikasi || ''));
  const names = live.map(rowNames);
  const out = [];
  for (let i = 0; i < live.length; i += 1) {
    for (let j = i + 1; j < live.length; j += 1) {
      const A = live[i], B = live[j];
      const key = pairKey(A.no_urut, B.no_urut);
      if (skip.has(key)) continue;
      // best name match, remembering which names matched
      let best = { s: 0 }, matchedA = new Set(), matchedB = new Set(), headHit = false;
      for (const x of names[i]) {
        for (const y of names[j]) {
          if (!x.head && !y.head) continue;            // spouse vs spouse is judged by the spouse rule below
          const s = nameSim(x.n, y.n);
          if (s >= 0.9) { matchedA.add(x.n); matchedB.add(y.n); if (x.head && y.head) headHit = true; }
          if (s > best.s) best = { s, x, y };
        }
      }
      const dist = meters(A, B);
      const sameAlamat = !!normAlamat(A.alamat) && normAlamat(A.alamat) === normAlamat(B.alamat);
      const far = dist != null && dist > FAR_M;
      const near = dist != null && dist <= NEAR_M;

      // spouse (prelist "KRT / pasangan"): same spouse even when the KRT name differs
      let sp = { s: 0 };
      for (const x of names[i]) if (!x.head) for (const y of names[j]) if (!y.head) {
        const s = nameSim(x.n, y.n); if (s > sp.s) sp = { s, x: x.n, y: y.n };
      }
      const spTokens = sp.s ? Math.min(sp.x.split(' ').length, sp.y.split(' ').length) : 0;
      const spouseHit = !far && (sp.s === 1 ? (spTokens >= 2 || near || sameAlamat) : sp.s >= 0.96 && spTokens >= 2);

      // location: (almost) the same point — supports a looser name match, never flags a pair by itself
      const sameSpot = dist != null && dist <= SPOT_M;

      const bestTokens = best.s ? Math.min(best.x.n.split(' ').length, best.y.n.split(' ').length) : 0;
      const nameOk = best.s >= 0.88;
      const pairHit = nameOk && ((matchedA.size >= 2 && matchedB.size >= 2) || (headHit && sp.s >= 0.9));   // head AND spouse both match
      const strongName = pairHit || (nameOk && best.s >= 0.96 && bestTokens >= 2 && headHit);

      let level = null;
      if (strongName && !far && (pairHit || near || sameAlamat || dist == null)) level = 'pasti';
      else if (spouseHit && best.s >= 0.75 && (near || sameAlamat)) level = 'pasti';          // same spouse + similar KRT, same place
      else if (nameOk && (strongName || (best.s >= 0.92 && (near || sameAlamat))) && !(far && !pairHit)) level = 'cek';
      else if (strongName && far) level = 'cek';
      else if (spouseHit || (sameSpot && best.s >= 0.8)) level = 'cek';
      if (!level) continue;

      const reasons = [];
      if (nameOk) reasons.push(`Nama ${SRC[best.x.src]} No. ${A.no_urut} “${best.x.n}” ${best.s === 1 ? '=' : '≈'} nama ${SRC[best.y.src]} No. ${B.no_urut} “${best.y.n}”${best.s < 1 ? ` (${Math.round(best.s * 100)}%)` : ''}`);
      if (pairHit) reasons.push('Nama pasangan juga cocok');
      else if (spouseHit) reasons.push(`Pasangan sama: “${sp.x}” ${sp.s === 1 ? '=' : '≈'} “${sp.y}”${sp.s < 1 ? ` (${Math.round(sp.s * 100)}%)` : ''}`);
      if (spouseHit && !nameOk && best.s >= 0.75) reasons.push(`KRT mirip: “${best.x.n}” ≈ “${best.y.n}” (${Math.round(best.s * 100)}%)`);
      if (dist != null) reasons.push(dist < 1 ? 'Titik lokasi sama persis' : sameSpot && !nameOk && !spouseHit ? `Titik lokasi berdempetan (${Math.round(dist)} m)` : `Jarak ${dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`}`);
      else reasons.push('Koordinat tidak lengkap');
      if (sameAlamat) reasons.push('Alamat sama');
      if (A.no_urut_bangunan && A.no_urut_bangunan === B.no_urut_bangunan) reasons.push(`No bangunan sama (${A.no_urut_bangunan})`);
      if (!nameOk && !spouseHit && best.s >= 0.8) reasons.push(`Nama mirip: “${best.x.n}” ≈ “${best.y.n}” (${Math.round(best.s * 100)}%)`);
      const score = best.s + (pairHit ? 0.5 : 0) + (spouseHit ? 0.3 : 0) + (sameSpot ? 0.2 : 0) + (near ? 0.2 : 0) + (sameAlamat ? 0.1 : 0) - (far ? 0.3 : 0);
      out.push({ a: A, b: B, level, score, dist, reasons });
    }
  }
  return out.sort((x, y) => (x.level === y.level ? y.score - x.score : x.level === 'pasti' ? -1 : 1));
}

/** Count of open possible-duplicate pairs per NKS (for chips/filters): { nks: n }. */
export function duplicateCounts(allRows, skipFor = () => new Set()) {
  const by = {};
  (allRows || []).forEach((r) => { (by[r.nks] ||= []).push(r); });
  const c = {};
  Object.entries(by).forEach(([nks, rs]) => { const n = findDuplicates(rs, skipFor(nks)).length; if (n) c[nks] = n; });
  return c;
}

// "Bukan duplikat" decisions, remembered on this device per NKS + triwulan.
const ndKey = (tahun, tw, nks) => `spkrt-notdup:${tahun}-${tw}-${nks}`;
export function loadNotDup(tahun, tw, nks) {
  try { return new Set(JSON.parse(localStorage.getItem(ndKey(tahun, tw, nks)) || '[]')); } catch { return new Set(); }
}
export function saveNotDup(tahun, tw, nks, set) {
  try { localStorage.setItem(ndKey(tahun, tw, nks), JSON.stringify([...set])); } catch { /* private mode */ }
}
export const pairKey = (a, b) => [a, b].sort().join('|');