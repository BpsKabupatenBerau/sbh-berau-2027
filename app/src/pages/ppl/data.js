import { supabase } from '../../lib/supabase';
import { queuedFor } from '../../lib/uploads';

/** Active ruta the signed-in PPL/PML is assigned to (RLS limits rows), with NKS info. */
/** What field staff see to find a household: No. bangunan (same as in the field), else No. sampel. */
export const noLabel = (r) => (r?.no_urut_bangunan ? `No. bangunan ${r.no_urut_bangunan}` : `No. sampel ${r?.no_urut ?? ''}`);

export async function loadMyRuta() {
  const [{ data: nks, error: e1 }, { data: ruta, error: e2 }] = await Promise.all([
    supabase.from('nks').select('nks, kecamatan, desa, sls, sub, ppl_id, pml_id').order('nks'),
    supabase.from('ruta').select('id, nks, no_urut, no_urut_bangunan, nama_krt, alamat, latitude, longitude, jenis_sampel, replaces_id, replaced_by_id, replace_reason')
      .eq('active', true).order('nks').order('no_urut_bangunan', { nullsFirst: false }).order('no_urut'),
  ]);
  if (e1 || e2) throw e1 || e2;
  const info = Object.fromEntries((nks || []).map((n) => [n.nks, n]));
  return { nks: nks || [], ruta: (ruta || []).map((r) => ({ ...r, info: info[r.nks] })) };
}

/** Unused pengganti samples for a given NKS (never already selected to replace another sample). */
export async function loadAvailablePengganti(nks) {
  const { data, error } = await supabase.from('ruta')
    .select('id, nks, no_urut, no_urut_bangunan, nama_krt, alamat, golongan, pendidikan_kk, jumlah_ak, replaces_id')
    .eq('nks', nks)
    .eq('jenis_sampel', 'pengganti')
    .is('replaces_id', null)
    .order('no_urut');
  if (error) throw error;
  return data || [];
}

/** The 30 "updating" ruta for one quarter, limited by RLS to the user's assigned NKS, with NKS info. */
export async function loadUpdating(year, tw) {
  const [{ data: nks, error: e1 }, { data: rows, error: e2 }] = await Promise.all([
    supabase.from('nks').select('nks, kecamatan, desa, sls, sub, ppl_id, pml_id').order('nks'),
    supabase.from('updating').select('id, nks, no_urut, no_urut_bangunan, nama_krt, alamat, latitude, longitude')
      .eq('tahun', year).eq('triwulan', tw).eq('active', true).order('nks').order('no_urut'),
  ]);
  if (e1 || e2) throw e1 || e2;
  const info = Object.fromEntries((nks || []).map((n) => [n.nks, n]));
  return { rows: (rows || []).map((r) => ({ ...r, info: info[r.nks] })) };
}

/** Most recent quarter that has any updating rows visible to this user (for the default picker). */
export async function latestUpdatingQuarter() {
  const { data } = await supabase.from('updating').select('tahun, triwulan')
    .eq('active', true).order('tahun', { ascending: false }).order('triwulan', { ascending: false }).limit(1);
  return data?.[0] || null;
}

/** Map ruta_id -> upload for one kind in one period. */
export async function loadPeriodUploads(kind, { year, month, part }, userId) {
  let q = supabase.from('uploads')
    .select('id, ruta_id, user_id, status, review_note, file_path, taken_at, updated_at, lat, lng, accuracy_m')
    .eq('kind', kind).eq('period_year', year).eq('period_month', month);
  if (kind === 'kunjungan') q = q.eq('period_part', part);
  if (userId) q = q.eq('user_id', userId);
  const { data, error } = await q;
  if (error) throw error;
  return Object.fromEntries((data || []).map((u) => [u.ruta_id, u]));
}

/** Map ruta_id -> true for files of this kind/period still waiting on the phone. */
export async function loadQueuedKeys(uid, kind, { year, month, part }) {
  const q = await queuedFor(uid);
  const out = {};
  q.filter((j) => j.kind === kind && j.args.p_year === year && j.args.p_month === month
              && (kind !== 'kunjungan' || j.args.p_part === part))
   .forEach((j) => { out[j.args.p_ruta_id] = true; });
  return out;
}

/**
 * For kunjungan (dasarian): how many ruta are APPROVED in each part of the month,
 * so the UI can lock the next period until the current one is fully approved.
 * Returns { total, approved: { 1: n, 2: n, 3: n } }. Null for monthly kinds.
 */
export async function loadMonthApproval(kind, { year, month }, userId) {
  if (kind !== 'kunjungan') return null;
  const { ruta } = await loadMyRuta();
  let q = supabase.from('uploads').select('period_part, status')
    .eq('kind', 'kunjungan').eq('period_year', year).eq('period_month', month).eq('status', 'approved');
  if (userId) q = q.eq('user_id', userId);
  const { data, error } = await q;
  if (error) throw error;
  const approved = {};
  (data || []).forEach((u) => { approved[u.period_part] = (approved[u.period_part] || 0) + 1; });
  return { total: ruta.length, approved };
}

export function statusOf(ruta, uploads, queued) {
  if (queued[ruta.id]) return 'queued';
  return uploads[ruta.id]?.status || 'none';
}

/** This month's surat tugas (upload + nomor) for the signed-in user. */
export async function loadSuratMonth(uid, year, month) {
  const [{ data: up }, { data: no }] = await Promise.all([
    supabase.from('uploads').select('*').eq('kind', 'surat_tugas').eq('user_id', uid)
      .eq('period_year', year).eq('period_month', month).maybeSingle(),
    supabase.from('surat_tugas_nomor').select('*').eq('user_id', uid).eq('tahun', year).eq('bulan', month).maybeSingle(),
  ]);
  return { upload: up || null, nomor: no || null };
}

/** STNK + foto kendaraan of the signed-in user. */
export async function loadVehicle(uid) {
  const { data } = await supabase.from('uploads').select('*').eq('user_id', uid).in('kind', ['stnk', 'kendaraan']);
  const by = Object.fromEntries((data || []).map((u) => [u.kind, u]));
  return { stnk: by.stnk || null, kendaraan: by.kendaraan || null };
}

/** One summary status for a pair of uploads (worst wins). */
export function pairStatus(a, b) {
  const s = [a?.status || 'none', b?.status || 'none'];
  if (s.includes('rejected')) return 'rejected';
  if (s.includes('none')) return 'none';
  if (s.includes('pending')) return 'pending';
  return 'approved';
}
