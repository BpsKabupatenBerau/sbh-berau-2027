// Upload pipeline: storage file + submit_upload RPC, with an offline queue.
// When there is no signal the file is kept on the phone (IndexedDB) and sent
// automatically when the connection comes back.
// Photos live in Supabase Storage for now; only putFile/removeFiles/signedUrl(s) change if that moves.
import { get, set } from 'idb-keyval';
import { supabase } from './supabase';
import { clampToStart } from './period';

const BUCKET = 'uploads';
const QKEY = 'spkrt-queue-v2';   // v1 (weekly trial) queue is intentionally not read
const EVT = 'spkrt-queue';

export const KIND_LABEL = {
  kunjungan: 'Pendataan', pengawasan: 'Pengawasan', surat_tugas: 'Surat Tugas',
  stnk: 'STNK', kendaraan: 'Foto Kendaraan', supervisi: 'Supervisi',
  bl: 'BL', hr: 'HR', pemutakhiran: 'Pemutakhiran',
};

const rid = () => (crypto.randomUUID?.() || Math.random().toString(36).slice(2)).replace(/-/g, '').slice(0, 10);
const pad2 = (n) => String(n).padStart(2, '0');
export const isNetErr = (e) =>
  !navigator.onLine || /Failed to fetch|NetworkError|Load failed|network|timed? ?out|fetch/i.test(e?.message || '');

export function buildPath(uid, kind, meta, mime) {
  const ext = mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : 'jpg';
  const ym = meta.year ? `${meta.year}-${pad2(meta.month)}` : '';
  if (kind === 'kunjungan') return `${uid}/pendataan/${ym}-p${meta.part}/${meta.nks}_${meta.no_urut}_${rid()}.${ext}`;
  if (kind === 'pengawasan') return `${uid}/pengawasan/${ym}/${meta.nks}_${meta.no_urut}_${rid()}.${ext}`;
  if (kind === 'surat_tugas') return `${uid}/surat_tugas/${ym}/${rid()}.${ext}`;
  if (kind === 'bl') return `${uid}/bl/${meta.year}-${pad2(meta.month)}/${meta.nks}_${meta.no_urut}_${rid()}.${ext}`;
  if (kind === 'hr') return `${uid}/hr/${meta.year}-TW${meta.part}/${meta.nks}_${meta.no_urut}_${rid()}.${ext}`;
  if (kind === 'pemutakhiran') return `${uid}/pemutakhiran/${meta.year}-TW${meta.tw}/${meta.nks}_s${meta.slot}_${rid()}.${ext}`;
  return `${uid}/${kind}/${rid()}.${ext}`;
}

function jobKey(kind, m) {
  if (kind === 'kunjungan') return `k:${m.ruta_id}:${m.year}:${m.month}:${m.part}`;
  if (kind === 'pengawasan') return `w:${m.ruta_id}:${m.year}:${m.month}`;
  if (kind === 'surat_tugas') return `st:${m.year}:${m.month}`;
  if (kind === 'bl') return `bl:${m.ruta_id}:${m.year}:${m.month}`;
  if (kind === 'hr') return `hr:${m.ruta_id}:${m.year}:${m.part}`;
  if (kind === 'pemutakhiran') return `pm:${m.nks}:${m.year}:${m.tw}:${m.slot}`;
  return kind;
}

// ---------- storage primitives ----------
async function putFile(path, blob, mime) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw error;
}
export async function removeFiles(paths) {
  const list = paths.filter(Boolean);
  if (list.length) await supabase.storage.from(BUCKET).remove(list);
}
const urlCache = new Map();
export async function signedUrl(path) {
  if (!path) return null;
  const c = urlCache.get(path);
  if (c && c.exp > Date.now()) return c.url;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error) return null;
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60000 });
  return data.signedUrl;
}
export async function signedUrls(paths) {
  const need = [...new Set(paths.filter((p) => p && !(urlCache.get(p)?.exp > Date.now())))];
  for (let i = 0; i < need.length; i += 100) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(need.slice(i, i + 100), 3600);
    (data || []).forEach((d) => d.signedUrl && urlCache.set(d.path, { url: d.signedUrl, exp: Date.now() + 50 * 60000 }));
  }
  const out = {};
  paths.forEach((p) => { if (p) out[p] = urlCache.get(p)?.url || null; });
  return out;
}
/** Upload a file to an explicit path (admin bulk uploads, e.g. Rekap BL). */
export async function putRaw(path, blob, mime, upsert = true) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert });
  if (error) throw error;
}

// ---------- one send attempt ----------
async function sendJob(job) {
  // photos queued offline before this fix may still carry a pre-pendataan period (e.g. Desember 2026)
  if (job.args?.p_kind && job.args.p_year) {
    const p = clampToStart(job.args.p_kind, { year: job.args.p_year, month: job.args.p_month, part: job.args.p_part });
    if (p.year !== job.args.p_year || p.month !== job.args.p_month) {
      job = { ...job, args: { ...job.args, p_year: p.year, p_month: p.month, p_part: job.args.p_kind === 'kunjungan' ? p.part : job.args.p_part } };
    }
  }
  await putFile(job.path, job.blob, job.mime);
  const { data, error } = await supabase.rpc(job.rpc || 'submit_upload', job.args);
  if (error) {
    if (!isNetErr(error)) await removeFiles([job.path]);
    throw error;
  }
  // Keep replaced files (do NOT delete data.replaced_path): the upload history/audit trail
  // shows every version, so each past upload must remain viewable.
  return data.upload;
}

/**
 * Submit a photo/scan.
 * kind: 'kunjungan' | 'pengawasan' | 'surat_tugas' | 'stnk' | 'kendaraan'
 * meta: { ruta_id, nks, no_urut, year, month, part, lat, lng, acc, taken_at, label, extra }
 * Returns { upload } on success, { queued: true } when saved for later. Throws on server refusal.
 */
export async function submitUpload({ uid, kind, blob, mime, meta: rawMeta = {} }) {
  // never file pendataan/pengawasan photos before the first pendataan month (see period.js)
  const fixed = clampToStart(kind, { year: rawMeta.year, month: rawMeta.month, part: rawMeta.part });
  const meta = fixed === rawMeta || !rawMeta.year ? rawMeta : { ...rawMeta, year: fixed.year, month: fixed.month, part: fixed.part };
  const path = buildPath(uid, kind, meta, mime);
  const base = { id: rid(), uid, kind, path, blob, mime, label: meta.label || KIND_LABEL[kind], createdAt: Date.now(), key: jobKey(kind, meta) };
  const job = kind === 'pemutakhiran'
    ? { ...base, rpc: 'submit_pemutakhiran', args: {
        p_nks: meta.nks, p_year: meta.year, p_tw: meta.tw, p_slot: meta.slot, p_file_path: path,
        p_lat: meta.lat ?? null, p_lng: meta.lng ?? null, p_acc: meta.acc ?? null,
        p_taken_at: meta.taken_at ?? new Date().toISOString(), p_size: blob.size, p_mime: mime } }
    : { ...base, args: {
        p_kind: kind, p_file_path: path,
        p_ruta_id: meta.ruta_id ?? null,
        p_year: meta.year ?? null, p_month: meta.month ?? null, p_part: meta.part ?? null,
        p_lat: meta.lat ?? null, p_lng: meta.lng ?? null, p_acc: meta.acc ?? null,
        p_taken_at: meta.taken_at ?? new Date().toISOString(), p_size: blob.size, p_mime: mime,
        p_meta: meta.extra ?? null } };
  if (!navigator.onLine) { await enqueue(job); return { queued: true }; }
  try {
    return { upload: await sendJob(job) };
  } catch (e) {
    if (isNetErr(e)) { await enqueue(job); return { queued: true }; }
    throw e;
  }
}

// ---------- offline queue ----------
async function readQ() { return (await get(QKEY)) || []; }
async function writeQ(q) { await set(QKEY, q); window.dispatchEvent(new Event(EVT)); }

async function enqueue(job) {
  const q = (await readQ()).filter((j) => !(j.uid === job.uid && j.key === job.key));
  q.push(job);
  await writeQ(q);
}

export async function queuedFor(uid) { return (await readQ()).filter((j) => j.uid === uid); }

let flushing = false;
export async function flushQueue(uid) {
  if (flushing || !navigator.onLine) return { sent: 0, failed: [] };
  flushing = true;
  let sent = 0; const failed = [];
  try {
    for (const job of await queuedFor(uid)) {
      try {
        await sendJob(job);
        sent++;
        await writeQ((await readQ()).filter((j) => j.id !== job.id));
      } catch (e) {
        if (isNetErr(e)) break;
        failed.push({ label: job.label, error: e.message });
        await writeQ((await readQ()).filter((j) => j.id !== job.id));
      }
    }
  } finally { flushing = false; }
  return { sent, failed };
}

export function onQueueChange(fn) {
  window.addEventListener(EVT, fn);
  return () => window.removeEventListener(EVT, fn);
}