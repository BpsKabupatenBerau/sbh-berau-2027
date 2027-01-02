import { useEffect, useMemo, useState } from 'react';
import { supabase, errMsg } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { readTable, pick, cell, padCode, hasAny } from '../../lib/excel';
import { fetchAll } from '../../lib/fetchAll';
import { findDuplicates, duplicateCounts, loadNotDup, saveNotDup, pairKey } from '../../lib/dupes';
import { TRIWULAN } from '../../lib/period';
import { Page, Card, Button, Icon, Loading, Empty, Modal, GoButton, useToast, usePaged, Pager } from '../../components/ui';
import RekapPergantian from './RekapPergantian';

const A = {
  nks: ['nks', 'nksi'],
  kode_kec: ['kodekec', 'kdkec', 'kodekecamatan'],
  kecamatan: ['kecamatan', 'namakecamatan', 'kec'],
  kode_desa: ['kodedesa', 'kddesa', 'kodekelurahan', 'kodedesakelurahan'],
  desa: ['desa', 'kelurahan', 'kelurahani', 'desakelurahan', 'namadesa'],
  sls: ['sls', 'slsi'],
  sub: ['sub', 'subi', 'subsls'],
  korlap_user: ['usernamekorlap'], korlap_name: ['namakorlap', 'korlap', 'koordinator'],
  pml_user: ['usernamepml'], pml_name: ['namapml', 'pml'],
  ppl_user: ['usernameppl'], ppl_name: ['namappl', 'ppl'],
  no_urut: ['nourut', 'nourutsampel', 'nus', 'noruta', 'nomorurut', 'nosampel', 'nourutruta', 'nourutkeluarga'],
  no_urut_keluarga: ['nourutkeluarga', 'nokeluarga'],
  no_urut_rt: ['nourutrt', 'nort', 'nourutrumahtangga'],
  no_urut_bangunan: ['nourutbangunan', 'nobangunan', 'nourutbgn', 'nobgn', 'nomorbangunan', 'nomorurutbangunan', 'nub'],
  nama_krt: ['namakrt', 'krt', 'namakepalarumahtangga', 'nama', 'namakeluarga', 'kepalakeluarga'],
  alamat: ['alamat'],
  lat: ['latitude', 'lat', 'lintang'],
  lng: ['longitude', 'long', 'lng', 'bujur'],
  code: ['codeidentity', 'kode', 'kodesampel', 'idbs', 'nobgs', 'nobangunan', 'segmen'],
  hasil_identifikasi: ['hasilidentifikasi', 'identifikasi', 'statusidentifikasi'],
  nama_terpilih: ['namakeluargaterpilih', 'namaterpilih'],
  golongan: ['golongankeluarga', 'golongan'],
  jumlah_ak: ['jumlahanggotakeluargaprelist', 'jumlahanggotakeluarga', 'jumlahak', 'ak'],
  pendidikan_kk: ['pendidikankepalakeluargaprelist', 'pendidikankepalakeluarga', 'pendidikankk'],
  kode_sls: ['kodesls', 'kdsls'],
  nama_sls: ['sls', 'namasls'],
};

/** Parse Hasil Identifikasi from data (1).xlsx into (status_keberadaan, is_eligible). */
function parseIdentifikasi(raw) {
  const s = String(raw || '').trim();
  const l = s.toLowerCase();
  if (!l) return { status_keberadaan: null, is_eligible: null, hasil_identifikasi: null };
  if (l === 'eligible') return { status_keberadaan: 'ditemukan', is_eligible: true, hasil_identifikasi: s };
  if (l.includes('tidak ditemukan')) return { status_keberadaan: 'tidak_ditemukan', is_eligible: null, hasil_identifikasi: s };
  if (l.includes('non respon') || l.includes('nonrespon')) return { status_keberadaan: 'non_respon', is_eligible: null, hasil_identifikasi: s };
  return { status_keberadaan: 'ditemukan', is_eligible: false, hasil_identifikasi: s };
}

function parseUpdatingRow(r) {
  let no = cell(pick(r, A.no_urut_keluarga)) || cell(pick(r, A.no_urut));
  if (!no) { const c = cell(pick(r, A.code)); if (c.includes('-')) { const m = c.split('-').pop().trim().match(/^\d+/); if (m) no = m[0]; } }
  const idf = parseIdentifikasi(pick(r, A.hasil_identifikasi));
  const namaKrt = cell(pick(r, A.nama_krt));
  const namaTerpilih = cell(pick(r, A.nama_terpilih));
  return {
    no_urut: padCode(no, 3),
    no_urut_keluarga: cell(pick(r, A.no_urut_keluarga)) || null,
    no_urut_rt: cell(pick(r, A.no_urut_rt)) || null,
    no_urut_bangunan: bangunanOrNull(pick(r, A.no_urut_bangunan)),
    nama_krt: namaKrt,
    alamat: cell(pick(r, A.alamat)) || null,
    latitude: numOrNull(pick(r, A.lat)),
    longitude: numOrNull(pick(r, A.lng)),
    golongan: cell(pick(r, A.golongan)) || null,
    jumlah_ak: cell(pick(r, A.jumlah_ak)) || null,
    pendidikan_kk: cell(pick(r, A.pendidikan_kk)) || null,
    kode_sls: cell(pick(r, A.kode_sls)) || null,
    nama_sls: cell(pick(r, A.nama_sls)) || null,
    ...idf,
    nama_terpilih: idf.is_eligible ? (namaTerpilih || namaKrt || null) : (namaTerpilih || null),
  };
}
const EMPTY_NKS = { nks: '', kode_kec: '', kecamatan: '', kode_desa: '', desa: '', sls: '', sub: '', korlap_id: '', pml_id: '', ppl_id: '' };

/** All active Pendataan rows (nks only), paged past Supabase's 1000-row cap. */
async function loadActiveRuta() {
  const { data } = await fetchAll(() => supabase.from('ruta').select('id, nks').eq('active', true).order('id'));
  return data;
}

/** No urut bangunan: keep as text, pad pure numbers to 3 digits (7 → 007); empty → null. */
const bangunanOrNull = (v) => {
  const t = cell(v).trim();
  if (!t) return null;
  return /^\d{1,3}$/.test(t) ? t.padStart(3, '0') : t;
};

/** Parse a decimal coordinate; accepts comma decimals; empty/garbage -> null. */
const numOrNull = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  let s = String(v).trim().replace(/\s/g, '');
  if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** Small click-to-open dropdown for grouping header actions. Closes on outside click or item click. */
function Menu({ label, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="menu-wrap">
      <button className="btn btn-ghost" onClick={() => setOpen((o) => !o)}>{label} ▾</button>
      {open && (<>
        <div className="menu-backdrop" onClick={() => setOpen(false)} />
        <div className="menu-pop" onClick={() => setOpen(false)}>{children}</div>
      </>)}
    </div>
  );
}

export default function Samples() {
  const toast = useToast();
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const [tab, setTab] = useState('nks');       // nks | penggantian
  const [nks, setNks] = useState(null);
  const [rutaCount, setRutaCount] = useState({});
  const [people, setPeople] = useState([]);
  const [q, setQ] = useState('');
  const [fKec, setFKec] = useState('');
  const [fKorlap, setFKorlap] = useState('');
  const [fPml, setFPml] = useState('');
  const [fPpl, setFPpl] = useState('');
  const [fTodo, setFTodo] = useState('');   // Pemutakhiran progress: todo | keb | elig | done | none
  const [edit, setEdit] = useState(null);
  const [rutaOf, setRutaOf] = useState(null);
  const [updOf, setUpdOf] = useState(null);   // NKS whose Pemutakhiran (30) list to view
  const [imp, setImp] = useState(null);   // {type, file, rows}
  const [busy, setBusy] = useState(false);
  const yNow = new Date().getFullYear(), twNow = Math.ceil((new Date().getMonth() + 1) / 3);
  const [uqp, setUqp] = useState({ tahun: yNow, tw: twNow });   // quarter for the page-level updating tools
  const [replaceRuta, setReplaceRuta] = useState(false);       // "Ganti": deactivate non-listed ruta on import
  const [updCount, setUpdCount] = useState({});                // nks -> # updating ruta for the selected quarter
  const [updTodo, setUpdTodo] = useState({});                  // nks -> { keb, elig } still to fill in Pemutakhiran
  const [updDup, setUpdDup] = useState({});                    // nks -> # possible duplicate pairs (same NKS)
  const [openDup, setOpenDup] = useState(false);               // open the Pemutakhiran editor straight on "Cek duplikat"

  async function loadUpdCount() {
    // Page through all rows: a single select is capped (≈1000), which under-counts
    // once the quarter's total titik across every NKS passes that cap.
    const c = {}; const todo = {}; const all = []; const size = 1000;
    for (let from = 0; ; from += size) {
      const { data, error } = await supabase.from('updating')
        .select('nks, no_urut, status_keberadaan, is_eligible, nama_krt, nama_terpilih, alamat, latitude, longitude, hasil_identifikasi')
        .eq('tahun', uqp.tahun).eq('triwulan', uqp.tw).eq('active', true)
        .range(from, from + size - 1);
      if (error) break;
      (data || []).forEach((x) => {
        all.push(x);
        c[x.nks] = (c[x.nks] || 0) + 1;
        const t = (todo[x.nks] ||= { keb: 0, elig: 0 });
        if (!x.status_keberadaan) t.keb += 1;                                                   // status keberadaan not set yet
        else if (x.status_keberadaan === 'ditemukan' && x.is_eligible == null) t.elig += 1;     // found, eligibility not set yet
      });
      if (!data || data.length < size) break;
    }
    setUpdCount(c); setUpdTodo(todo);
    setUpdDup(duplicateCounts(all, (code) => loadNotDup(uqp.tahun, uqp.tw, code)));
  }
  useEffect(() => { loadUpdCount(); }, [uqp.tahun, uqp.tw]); // eslint-disable-line

  async function clearPendataan() {
    if (!window.confirm('Hapus SEMUA ruta Pendataan? Foto lapangan (jika ada) ikut terhapus. Data Pemutakhiran tidak terpengaruh.')) return;
    setBusy(true);
    const { error } = await supabase.from('ruta').delete().gte('id', 0);
    setBusy(false);
    if (error) return toast(errMsg(error), 'err');
    toast('Semua ruta Pendataan dihapus', 'ok'); load();
  }

  async function load() {
    const [{ data: n, error }, r, { data: p }] = await Promise.all([
      supabase.from('nks').select('*').order('nks'),
      loadActiveRuta(),
      supabase.from('profiles').select('id, full_name, username, role, active').order('full_name'),
    ]);
    if (error) { toast(errMsg(error), 'err'); setNks([]); return; }
    const c = {};
    r.forEach((x) => { c[x.nks] = (c[x.nks] || 0) + 1; });
    setNks(n); setRutaCount(c); setPeople(p || []);
  }
  useEffect(() => { load(); }, []); // eslint-disable-line

  const name = (id) => { const p = people.find((x) => x.id === id); return p ? p.full_name || p.username : ''; };
  const byRole = (r) => people.filter((p) => p.role === r && p.active);
  const normKec = (s) => String(s || '').trim().toUpperCase().replace(/[\s-]+/g, ' ');
  const kecOpts = useMemo(() => [...new Set((nks || []).map((n) => normKec(n.kecamatan)).filter(Boolean))].sort(), [nks]);
  // Pemutakhiran progress of one NKS for the selected quarter.
  const todoState = (code) => {
    const t = updTodo[code];
    if (!updCount[code] || !t) return 'none';
    return t.keb || t.elig ? 'todo' : 'done';
  };
  const todoCounts = useMemo(() => {
    const c = { todo: 0, keb: 0, elig: 0, done: 0, none: 0, dup: 0 };
    (nks || []).forEach((n) => {
      const st = todoState(n.nks); c[st] += 1;
      if (updTodo[n.nks]?.keb) c.keb += 1;
      if (updTodo[n.nks]?.elig) c.elig += 1;
      if (updDup[n.nks]) c.dup += 1;
    });
    return c;
  }, [nks, updTodo, updCount, updDup]); // eslint-disable-line
  const list = useMemo(() => (nks || [])
    .filter((n) => !fTodo
      || (fTodo === 'keb' ? updTodo[n.nks]?.keb > 0 : fTodo === 'elig' ? updTodo[n.nks]?.elig > 0
        : fTodo === 'dup' ? updDup[n.nks] > 0 : todoState(n.nks) === fTodo))
    .filter((n) => !fKec || normKec(n.kecamatan) === fKec)
    .filter((n) => !fKorlap || n.korlap_id === fKorlap)
    .filter((n) => !fPml || n.pml_id === fPml)
    .filter((n) => !fPpl || n.ppl_id === fPpl)
    .filter((n) => !q || `${n.nks} ${n.kecamatan} ${n.desa} ${name(n.korlap_id)} ${name(n.pml_id)} ${name(n.ppl_id)}`.toLowerCase().includes(q.toLowerCase())),
    [nks, q, people, fKec, fKorlap, fPml, fPpl, fTodo, updTodo, updCount, updDup]); // eslint-disable-line
  const totalRuta = Object.values(rutaCount).reduce((a, b) => a + b, 0);
  const pg = usePaged(list);

  /* ---------- NKS add / edit ---------- */
  async function saveNks() {
    const row = { ...edit, nks: padCode(edit.nks, 5), korlap_id: edit.korlap_id || null, pml_id: edit.pml_id || null, ppl_id: edit.ppl_id || null };
    delete row.created_at; delete row.isNew;
    if (!/^\d{5}$/.test(row.nks)) return toast('NKS harus 5 digit', 'err');
    setBusy(true);
    const { error } = edit.isNew ? await supabase.from('nks').insert(row) : await supabase.from('nks').update(row).eq('nks', row.nks);
    setBusy(false);
    if (error) return toast(/duplicate/i.test(error.message) ? 'NKS sudah ada' : errMsg(error), 'err');
    toast('NKS disimpan', 'ok'); setEdit(null); load();
  }
  async function delNks(n) {
    if ((rutaCount[n.nks] || 0) > 0) return toast('Hapus/nonaktifkan semua ruta dulu', 'err');
    if (!window.confirm(`Hapus NKS ${n.nks}?`)) return;
    const { error } = await supabase.from('nks').delete().eq('nks', n.nks);
    if (error) return toast(errMsg(error), 'err');
    setEdit(null); load();
  }

  /* ---------- updating (tahap pemutakhiran) ---------- */
  async function copyRutaToUpdating() {
    if (!window.confirm(`Salin SEMUA ruta aktif ke daftar Pemutakhiran untuk Triwulan ${TRIWULAN[uqp.tw - 1]} ${uqp.tahun}?`)) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('copy_ruta_to_updating', { p_tahun: uqp.tahun, p_triwulan: uqp.tw });
    setBusy(false);
    if (error) return toast(errMsg(error), 'err');
    toast(`${data ?? 0} ruta disalin ke Pemutakhiran (TW ${TRIWULAN[uqp.tw - 1]} ${uqp.tahun})`, 'ok');
  }

  async function onImportUpdatingBulk(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setBusy(true);
    try {
      const { headers, rows } = await readTable(f);
      if (!hasAny(headers, A.nks)) { setBusy(false); return toast('Kolom NKS tidak ditemukan', 'err'); }
      const known = new Set((nks || []).map((n) => n.nks));
      const parsed = rows.map((r) => ({
        nks: padCode(pick(r, A.nks), 5),
        ...parseUpdatingRow(r),
      })).filter((r) => /^\d{5}$/.test(r.nks) && /^\d{3}$/.test(r.no_urut) && known.has(r.nks));
      if (!parsed.length) { setBusy(false); return toast('Tidak ada baris valid (NKS harus sudah ada & No Urut 3 digit)', 'err'); }
      const uniq = Object.values(Object.fromEntries(parsed.map((r) => [`${r.nks}-${r.no_urut}`, r])));   // last wins on dup
      if (!window.confirm(`Impor ${uniq.length} ruta pemutakhiran ke Triwulan ${TRIWULAN[uqp.tw - 1]} ${uqp.tahun}?`)) { setBusy(false); return; }
      const payload = uniq.map((r) => ({ tahun: uqp.tahun, triwulan: uqp.tw, active: true, ...r }));
      for (let i = 0; i < payload.length; i += 500) {
        const { error } = await supabase.from('updating').upsert(payload.slice(i, i + 500), { onConflict: 'tahun,triwulan,nks,no_urut' });
        if (error) { setBusy(false); return toast(errMsg(error), 'err'); }
      }
      toast(`${payload.length} ruta pemutakhiran disimpan (TW ${TRIWULAN[uqp.tw - 1]} ${uqp.tahun})`, 'ok');
      loadUpdCount();   // refresh the Pemutakhiran column
    } catch (err) { toast(`Berkas tidak terbaca: ${errMsg(err)}`, 'err'); }
    setBusy(false);
  }

  /* ---------- import ---------- */
  function resolvePerson(row, userKeys, nameKeys, role) {
    const u = cell(pick(row, userKeys)).toLowerCase();
    const n = cell(pick(row, nameKeys));
    if (!u && !n) return { id: null };
    const p = u ? people.find((x) => x.username === u) : people.find((x) => (x.full_name || '').toLowerCase() === n.toLowerCase());
    if (!p) return { id: null, warn: `${role.toUpperCase()} "${u || n}" belum punya akun` };
    if (p.role !== role) return { id: null, warn: `"${u || n}" berperan ${p.role.toUpperCase()}, bukan ${role.toUpperCase()}` };
    return { id: p.id };
  }

  async function onImport(type, e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setReplaceRuta(false);
    try {
      const { headers, rows } = await readTable(f);
      if (!hasAny(headers, A.nks)) return toast('Kolom NKS tidak ditemukan di baris pertama', 'err');
      let parsed;
      if (type === 'nks') {
        parsed = rows.map((r) => {
          const korlap = resolvePerson(r, A.korlap_user, A.korlap_name, 'korlap');
          const pml = resolvePerson(r, A.pml_user, A.pml_name, 'pml');
          const ppl = resolvePerson(r, A.ppl_user, A.ppl_name, 'ppl');
          const row = {
            nks: padCode(pick(r, A.nks), 5), kode_kec: padCode(pick(r, A.kode_kec), 3), kecamatan: cell(pick(r, A.kecamatan)),
            kode_desa: padCode(pick(r, A.kode_desa), 3), desa: cell(pick(r, A.desa)),
            sls: padCode(pick(r, A.sls), 4), sub: padCode(pick(r, A.sub), 2), korlap_id: korlap.id, pml_id: pml.id, ppl_id: ppl.id,
          };
          return { row, error: /^\d{5}$/.test(row.nks) ? '' : 'NKS harus 5 digit', warn: [korlap.warn, pml.warn, ppl.warn].filter(Boolean).join('; '),
                   show: [row.nks, row.desa, row.sls, row.sub, name(korlap.id) || '—', name(pml.id) || '—', name(ppl.id) || '—'] };
        });
      } else {
        if (!hasAny(headers, A.no_urut)) return toast('Kolom No Urut tidak ditemukan', 'err');
        const known = new Set((nks || []).map((n) => n.nks));
        parsed = rows.map((r) => {
          const lat = numOrNull(pick(r, A.lat)), lng = numOrNull(pick(r, A.lng));
          const row = { nks: padCode(pick(r, A.nks), 5), no_urut: padCode(pick(r, A.no_urut), 3),
                        nama_krt: cell(pick(r, A.nama_krt)), alamat: cell(pick(r, A.alamat)) || null,
                        latitude: lat, longitude: lng, active: true };
          let error = '';
          if (!known.has(row.nks)) error = `NKS ${row.nks} belum ada — impor NKS dulu`;
          else if (!/^\d{3}$/.test(row.no_urut)) error = 'No urut harus 3 digit';
          const geo = lat != null && lng != null;
          return { row, error, warn: row.nama_krt ? '' : 'Nama KRT kosong',
                   show: [row.nks, row.no_urut, row.nama_krt, row.alamat || '', geo ? '📍' : '—'] };
        });
      }
      // duplicates inside the file
      const seen = new Set();
      parsed.forEach((p) => {
        const k = type === 'nks' ? p.row.nks : `${p.row.nks}-${p.row.no_urut}`;
        if (!p.error && seen.has(k)) p.error = 'Duplikat di berkas';
        seen.add(k);
      });
      setImp({ type, file: f.name, rows: parsed });
    } catch (err) { toast(`Berkas tidak terbaca: ${errMsg(err)}`, 'err'); }
  }

  async function runImport() {
    const good = imp.rows.filter((r) => !r.error).map((r) => r.row);
    setBusy(true);
    for (let i = 0; i < good.length; i += 500) {
      const chunk = good.slice(i, i + 500);
      const { error } = imp.type === 'nks'
        ? await supabase.from('nks').upsert(chunk, { onConflict: 'nks' })
        : await supabase.from('ruta').upsert(chunk, { onConflict: 'nks,no_urut' });
      if (error) { setBusy(false); return toast(errMsg(error), 'err'); }
    }
    // "Ganti": in each NKS present in the file, deactivate active ruta NOT listed (keeps only the selected set).
    if (imp.type === 'ruta' && replaceRuta) {
      const byNks = {};
      good.forEach((r) => (byNks[r.nks] ||= new Set()).add(r.no_urut));
      for (const [nksv, set] of Object.entries(byNks)) {
        const { error } = await supabase.from('ruta').update({ active: false })
          .eq('nks', nksv).eq('active', true).not('no_urut', 'in', `(${[...set].join(',')})`);
        if (error) { setBusy(false); return toast(errMsg(error), 'err'); }
      }
    }
    setBusy(false);
    toast(`${good.length} ${imp.type === 'nks' ? 'NKS' : 'ruta Pendataan'} disimpan`, 'ok');
    setImp(null); setReplaceRuta(false); load();
  }

  return (
    <Page title="Sampel" subtitle={nks ? `${nks.length} NKS · ${totalRuta} ruta aktif` : ' '} wide
          actions={<>
            <Menu label="NKS">
              <button className="menu-item" onClick={() => setEdit({ ...EMPTY_NKS, isNew: true })}><Icon name="plus" size={18} /> Tambah NKS</button>
              <label className="menu-item"><Icon name="upload" size={18} /> Impor NKS<input type="file" accept=".xlsx,.csv" hidden onChange={(e) => onImport('nks', e)} /></label>
            </Menu>
            <Menu label="Ruta">
              <label className="menu-item"><Icon name="upload" size={18} /> Impor Pendataan<input type="file" accept=".xlsx,.csv" hidden onChange={(e) => onImport('ruta', e)} /></label>
              <label className="menu-item"><Icon name="upload" size={18} /> Impor Pemutakhiran<input type="file" accept=".xlsx,.csv" hidden onChange={onImportUpdatingBulk} /></label>
              <button className="menu-item" onClick={copyRutaToUpdating}><Icon name="refresh" size={18} /> Salin Pendataan → Pemutakhiran</button>
              <div className="menu-sep" />
              <button className="menu-item danger" onClick={clearPendataan}><Icon name="x" size={18} /> Hapus semua Pendataan</button>
            </Menu>
          </>}>
      <div className="seg seg-tabs" style={{ marginBottom: 14 }}>
        <button className={tab === 'nks' ? 'on' : ''} onClick={() => setTab('nks')}>Daftar Sampel (NKS)</button>
        <button className={tab === 'penggantian' ? 'on' : ''} onClick={() => setTab('penggantian')}>Rekap Penggantian</button>
      </div>

      <div className="upd-bar" style={{ marginBottom: 14 }}>
        <div className="upd-when" style={{ flexWrap: 'nowrap', alignItems: 'center' }}>
          <span className="upd-lbl" style={{ whiteSpace: 'nowrap' }}><Icon name="nav" size={16} /> Periode</span>
          <select style={{ maxWidth: 160, width: 'auto' }} value={uqp.tw} onChange={(e) => setUqp((x) => ({ ...x, tw: Number(e.target.value) }))}>
            {[1, 2, 3, 4].map((t) => <option key={t} value={t}>Triwulan {TRIWULAN[t - 1]}</option>)}
          </select>
          <input className="upd-year" style={{ width: 90, flex: '0 0 auto' }} inputMode="numeric" maxLength={4} value={uqp.tahun}
                 onChange={(e) => setUqp((x) => ({ ...x, tahun: Number(e.target.value) || x.tahun }))} />
        </div>
        <span className="muted">Kolom <b>Pemutakhiran</b>, <b>Rekap Penggantian</b> &amp; menu <b>Ruta → Impor/Salin Pemutakhiran</b> mengikuti triwulan ini.</span>
      </div>

      {tab === 'penggantian' ? (
        <RekapPergantian tahun={uqp.tahun} tw={uqp.tw} nksList={nks || []} people={people} />
      ) : (
      <>
      <div className="toolbar" style={{ flexWrap: 'wrap' }}>
        <select className="fsel" value={fKec} onChange={(e) => setFKec(e.target.value)}>
          <option value="">Semua Kecamatan</option>
          {kecOpts.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <select className="fsel" value={fKorlap} onChange={(e) => setFKorlap(e.target.value)}>
          <option value="">Semua Korlap</option>
          {byRole('korlap').map((p) => <option key={p.id} value={p.id}>{p.full_name || p.username}</option>)}
        </select>
        <select className="fsel" value={fPml} onChange={(e) => setFPml(e.target.value)}>
          <option value="">Semua PML</option>
          {byRole('pml').map((p) => <option key={p.id} value={p.id}>{p.full_name || p.username}</option>)}
        </select>
        <select className="fsel" value={fPpl} onChange={(e) => setFPpl(e.target.value)}>
          <option value="">Semua PPL</option>
          {byRole('ppl').map((p) => <option key={p.id} value={p.id}>{p.full_name || p.username}</option>)}
        </select>
        <select className="fsel" value={fTodo} onChange={(e) => setFTodo(e.target.value)} title={`Kelengkapan Pemutakhiran TW ${TRIWULAN[uqp.tw - 1]} ${uqp.tahun}`}>
          <option value="">Semua kelengkapan</option>
          <option value="todo">Perlu dilengkapi ({todoCounts.todo} NKS)</option>
          <option value="keb">Belum status keberadaan ({todoCounts.keb} NKS)</option>
          <option value="elig">Belum status eligible ({todoCounts.elig} NKS)</option>
          <option value="dup">Kemungkinan duplikat ({todoCounts.dup} NKS)</option>
          <option value="done">Pemutakhiran lengkap ({todoCounts.done} NKS)</option>
          <option value="none">Belum diimpor ({todoCounts.none} NKS)</option>
        </select>
        <div className="search"><Icon name="search" size={18} /><input placeholder="Cari NKS, desa, PML, PPL…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {(fKec || fKorlap || fPml || fPpl || q || fTodo) && <button type="button" className="linkish reset-f" onClick={() => { setFKec(''); setFKorlap(''); setFPml(''); setFPpl(''); setQ(''); setFTodo(''); }}>Reset</button>}
        <a className="linkish" href="./templates/template-nks.xlsx" download><Icon name="download" size={16} /> Template NKS</a>
        <a className="linkish" href="./templates/template-ruta.xlsx" download><Icon name="download" size={16} /> Template Ruta</a>
      </div>

      {!nks ? <Loading /> : !nks.length ? (
        <Empty icon="map" title="Belum ada NKS">
          Urutan: 1) buat akun PML & PPL di <b>Pengguna</b>, 2) <b>Impor NKS</b> (berkas Anda yang berkolom NKS-I, Kelurahan-I, SLS-I, Sub-I, Nama-PML, Nama-PPL juga bisa), 3) <b>Impor Ruta</b>.
        </Empty>
      ) : (
        <Card className="table-card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>NKS</th><th>Kecamatan</th><th>Desa</th><th>SLS/Sub</th><th>Korlap</th><th>PML</th><th>PPL</th><th className="num">Pemutakhiran</th><th className="num">Pendataan</th><th /></tr></thead>
              <tbody>
                {pg.slice.map((n) => (
                  <tr key={n.nks}>
                    <td>
                      <span className="mono">{n.nks}</span>
                      {(() => {
                        const t = updTodo[n.nks];
                        if (!t || !updCount[n.nks]) return null;
                        const d = updDup[n.nks] || 0;
                        return (
                          <div className="nks-todo">
                            {t.keb > 0 && <button type="button" className="chip chip-warn" title={`${t.keb} sampel belum diisi status keberadaan`} onClick={() => setUpdOf(n)}>{t.keb} belum keberadaan</button>}
                            {t.elig > 0 && <button type="button" className="chip chip-info" title={`${t.elig} sampel ditemukan belum diisi status eligible`} onClick={() => setUpdOf(n)}>{t.elig} belum eligible</button>}
                            {d > 0 && <button type="button" className="chip chip-err" title={`${d} pasang sampel kemungkinan orang yang sama (nama prelist / terpilih)`} onClick={() => { setOpenDup(true); setUpdOf(n); }}>{d} kemungkinan duplikat</button>}
                            {!t.keb && !t.elig && !d && <span className="chip chip-ok">Pemutakhiran lengkap</span>}
                          </div>
                        );
                      })()}
                    </td>
                    <td>{n.kecamatan}</td>
                    <td>{n.desa}</td>
                    <td className="mono">{n.sls}{n.sub ? `/${n.sub}` : ''}</td>
                    <td>{name(n.korlap_id) || <span className="muted">—</span>}</td>
                    <td>{name(n.pml_id) || <span className="t-warn">belum</span>}</td>
                    <td>{name(n.ppl_id) || <span className="t-warn">belum</span>}</td>
                    <td className="num"><button className="linkish" onClick={() => setUpdOf(n)}>{updCount[n.nks] || 0}</button></td>
                    <td className="num"><button className="linkish" onClick={() => setRutaOf(n)}>{rutaCount[n.nks] || 0}</button></td>
                    <td className="row-actions"><button className="icon-btn" title="Ubah" onClick={() => setEdit({ ...n, pml_id: n.pml_id || '', ppl_id: n.ppl_id || '' })}><Icon name="edit" size={18} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager {...pg} />
        </Card>
      )}
      </>
      )}

      {/* NKS form */}
      <Modal open={!!edit} title={edit?.isNew ? 'Tambah NKS' : `NKS ${edit?.nks}`} onClose={() => setEdit(null)}
             footer={<>
               {!edit?.isNew && <Button variant="danger-ghost" onClick={() => delNks(edit)}>Hapus</Button>}
               <span className="grow" />
               <Button variant="ghost" onClick={() => setEdit(null)}>Batal</Button>
               <Button busy={busy} onClick={saveNks}>Simpan</Button>
             </>}>
        {edit && (
          <div className="form grid2">
            <label>NKS<input value={edit.nks} disabled={!edit.isNew} inputMode="numeric" maxLength={5} onChange={(e) => setEdit((x) => ({ ...x, nks: e.target.value }))} /></label>
            <label>SLS / Sub<div className="pair"><input value={edit.sls || ''} onChange={(e) => setEdit((x) => ({ ...x, sls: e.target.value }))} /><input value={edit.sub || ''} onChange={(e) => setEdit((x) => ({ ...x, sub: e.target.value }))} /></div></label>
            <label>Kode Kec.<input value={edit.kode_kec || ''} onChange={(e) => setEdit((x) => ({ ...x, kode_kec: e.target.value }))} /></label>
            <label>Kecamatan<input value={edit.kecamatan || ''} onChange={(e) => setEdit((x) => ({ ...x, kecamatan: e.target.value }))} /></label>
            <label>Kode Desa<input value={edit.kode_desa || ''} onChange={(e) => setEdit((x) => ({ ...x, kode_desa: e.target.value }))} /></label>
            <label>Desa/Kelurahan<input value={edit.desa || ''} onChange={(e) => setEdit((x) => ({ ...x, desa: e.target.value }))} /></label>
            <label>Korlap<select value={edit.korlap_id || ''} onChange={(e) => setEdit((x) => ({ ...x, korlap_id: e.target.value }))}>
              <option value="">— belum —</option>{byRole('korlap').map((p) => <option key={p.id} value={p.id}>{p.full_name || p.username}</option>)}</select></label>
            <label>PML<select value={edit.pml_id} onChange={(e) => setEdit((x) => ({ ...x, pml_id: e.target.value }))}>
              <option value="">— belum —</option>{byRole('pml').map((p) => <option key={p.id} value={p.id}>{p.full_name || p.username}</option>)}</select></label>
            <label>PPL<select value={edit.ppl_id} onChange={(e) => setEdit((x) => ({ ...x, ppl_id: e.target.value }))}>
              <option value="">— belum —</option>{byRole('ppl').map((p) => <option key={p.id} value={p.id}>{p.full_name || p.username}</option>)}</select></label>
          </div>
        )}
      </Modal>

      {rutaOf && <RutaEditor nks={rutaOf} onClose={() => { setRutaOf(null); load(); }} />}
      {updOf && <PemutakhiranEditor nks={updOf} tahun={uqp.tahun} tw={uqp.tw} isAdmin={isAdmin} openDup={openDup}
                                    onClose={() => { setUpdOf(null); setOpenDup(false); load(); loadUpdCount(); }} />}

      {/* import preview */}
      <Modal open={!!imp} wide title={`Impor ${imp?.type === 'nks' ? 'NKS' : 'Pendataan'} — ${imp?.file || ''}`} onClose={() => !busy && setImp(null)}
             footer={<><Button variant="ghost" onClick={() => setImp(null)}>Batal</Button>
               <Button busy={busy} disabled={!imp?.rows.some((r) => !r.error)} onClick={runImport}>Simpan {imp?.rows.filter((r) => !r.error).length} baris</Button></>}>
        {imp && (
          <>
            <p className="muted">
              {imp.rows.length} baris · <span className="t-err">{imp.rows.filter((r) => r.error).length} error (dilewati)</span> · <span className="t-warn">{imp.rows.filter((r) => !r.error && r.warn).length} peringatan</span>.
              {' '}Baris yang sudah ada akan <b>diperbarui</b>.
            </p>
            {imp.type === 'ruta' && (
              <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', margin: '2px 0 12px' }}>
                <input type="checkbox" checked={replaceRuta} onChange={(e) => setReplaceRuta(e.target.checked)} style={{ marginTop: 3 }} />
                <span><b>Ganti</b> — nonaktifkan ruta lain di NKS yang sama yang tidak ada di berkas ini (mis. untuk menyisakan hanya 10 sampel terpilih). Foto lama tetap tersimpan.</span>
              </label>
            )}
            <div className="table-wrap tall">
              <table className="table compact">
                <thead><tr>{(imp.type === 'nks' ? ['NKS', 'Desa', 'SLS', 'Sub', 'Korlap', 'PML', 'PPL'] : ['NKS', 'No Urut', 'Nama KRT', 'Alamat', 'Titik']).map((h) => <th key={h}>{h}</th>)}<th>Cek</th></tr></thead>
                <tbody>
                  {imp.rows.map((r, i) => (
                    <tr key={i} className={r.error ? 'bad' : r.warn ? 'warn' : ''}>
                      {r.show.map((v, j) => <td key={j} className={j < 2 ? 'mono' : ''}>{v}</td>)}
                      <td>{r.error ? <span className="t-err">{r.error}</span> : r.warn ? <span className="t-warn">{r.warn}</span> : <span className="t-ok">OK</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Modal>
    </Page>
  );
}

// Pendataan editor: the selected sample ruta to be collected (view / edit / toggle).
// Import, add, and sample-picking live in the Pemutakhiran modal now.
function RutaEditor({ nks, onClose }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [dirty, setDirty] = useState({});
  const [rq, setRq] = useState('');

  async function load() {
    const { data, error } = await supabase.from('ruta').select('*').eq('nks', nks.nks).order('no_urut');
    if (error) toast(errMsg(error), 'err');
    setRows(data || []); setDirty({});
  }
  useEffect(() => { load(); }, []); // eslint-disable-line

  const change = (id, k, v) => { setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: v } : r))); setDirty((d) => ({ ...d, [id]: true })); };
  async function save(r) {
    const { error } = await supabase.from('ruta').update({
      nama_krt: r.nama_krt, alamat: r.alamat || null, active: r.active,
      latitude: numOrNull(r.latitude), longitude: numOrNull(r.longitude),
    }).eq('id', r.id);
    if (error) return toast(errMsg(error), 'err');
    setDirty((d) => ({ ...d, [r.id]: false })); toast('Disimpan', 'ok');
  }
  async function toggle(r) {
    const { error } = await supabase.from('ruta').update({ active: !r.active }).eq('id', r.id);
    if (error) return toast(errMsg(error), 'err');
    load();
  }

  return (
    <Modal open wide title={`Pendataan · NKS ${nks.nks} ${nks.desa || ''}`} onClose={onClose} footer={<Button onClick={onClose}>Selesai</Button>}>
      <p className="hint" style={{ marginTop: 0, justifyContent: 'flex-start' }}>
        Daftar ruta terpilih yang akan dicacah. Impor titik, tambah ruta &amp; pemilihan sampel ada di kolom <b>Pemutakhiran</b>. PPL/PML mengunggah foto pendataan untuk ruta aktif di sini.
      </p>
      {rows && rows.length > 0 && (
        <div className="search" style={{ margin: '2px 0 10px' }}>
          <Icon name="search" size={18} /><input placeholder="Cari ruta (no urut, nama, alamat)…" value={rq} onChange={(e) => setRq(e.target.value)} />
        </div>
      )}
      {!rows ? <Loading /> : !rows.length ? (
        <Empty icon="map" title="Belum ada ruta terpilih">Pilih sampel dari kolom <b>Pemutakhiran</b> dulu, atau tambah ruta manual di sana.</Empty>
      ) : (
        <div className="table-wrap tall">
          <table className="table compact">
            <thead><tr><th>No</th><th>Jenis</th><th>Nama KRT</th><th>Alamat</th><th>Koordinat</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rows.filter((r) => !rq || `${r.no_urut} ${r.nama_krt} ${r.alamat || ''}`.toLowerCase().includes(rq.toLowerCase())).map((r) => (
                <tr key={r.id} className={r.active ? '' : 'dim'}>
                  <td className="mono">{r.no_urut}</td>
                  <td>
                    {r.jenis_sampel === 'utama'
                      ? <span className="chip chip-ok">Utama</span>
                      : r.jenis_sampel === 'pengganti'
                        ? <span className="chip chip-info">{r.replaces_id ? 'Pengganti (dipakai)' : 'Pengganti'}</span>
                        : <span className="muted">—</span>}
                    {r.replaced_by_id && <small className="block t-err">Diganti ({r.replace_reason})</small>}
                  </td>
                  <td><input className="cellin" value={r.nama_krt} onChange={(e) => change(r.id, 'nama_krt', e.target.value)} /></td>
                  <td><input className="cellin" value={r.alamat || ''} onChange={(e) => change(r.id, 'alamat', e.target.value)} /></td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input className="cellin sm" placeholder="lat" inputMode="decimal" value={r.latitude ?? ''} onChange={(e) => change(r.id, 'latitude', e.target.value)} />
                      <input className="cellin sm" placeholder="long" inputMode="decimal" value={r.longitude ?? ''} onChange={(e) => change(r.id, 'longitude', e.target.value)} />
                      <GoButton lat={r.latitude} lng={r.longitude} small />
                    </div>
                  </td>
                  <td>{r.active ? <span className="t-ok">Aktif</span> : <span className="muted">Nonaktif</span>}</td>
                  <td className="row-actions">
                    {dirty[r.id] && <Button variant="ok" onClick={() => save(r)}>Simpan</Button>}
                    <button className="linkish" onClick={() => toggle(r)}>{r.active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint">Ruta nonaktif tidak muncul di daftar PPL; foto lamanya tetap tersimpan.</p>
    </Modal>
  );
}

// Pemutakhiran editor: the sampling frame for one NKS + quarter (Admin only writes).
// Step-by-step: Status Keberadaan -> (if Ditemukan) Eligible -> (if Eligible) Nama Terpilih.
// Then select 10 Utama + rest Pengganti to Pendataan.
function PemutakhiranEditor({ nks, tahun, tw, isAdmin, openDup, onClose }) {
  const toast = useToast();
  const [uq, setUq] = useState({ tahun, tw });
  const [updRows, setUpdRows] = useState(null);
  const [dirtyMap, setDirtyMap] = useState({});   // no_urut -> true
  const [rq, setRq] = useState('');
  const [ubusy, setUbusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [locOpen, setLocOpen] = useState(null);   // no_urut whose lat/long editor is open
  const [selectedSamples, setSelectedSamples] = useState({});   // no_urut -> { jenis }
  const EMPTY_ADD = { no_urut: '', no_urut_bangunan: '', nama_krt: '', alamat: '', lat: '', lng: '' };
  const [add, setAdd] = useState(EMPTY_ADD);
  const [dupOpen, setDupOpen] = useState(!!openDup);      // "Cek duplikat" panel
  const [notDup, setNotDup] = useState(() => loadNotDup(tahun, tw, nks.nks));
  const [dupRuta, setDupRuta] = useState({});              // no_urut -> 'Utama' | 'Pengganti' (already a sample in Pendataan)

  async function load() {
    setUpdRows(null); setPicking(false); setDirtyMap({}); setLocOpen(null);
    const { data, error } = await supabase.from('updating')
      .select('no_urut, no_urut_keluarga, no_urut_rt, no_urut_bangunan, nama_krt, nama_terpilih, alamat, latitude, longitude, active, status_keberadaan, is_eligible, hasil_identifikasi, golongan, jumlah_ak, pendidikan_kk, kode_sls, nama_sls')
      .eq('tahun', uq.tahun).eq('triwulan', uq.tw).eq('nks', nks.nks).order('no_urut');
    if (error) toast(errMsg(error), 'err');
    setUpdRows(data || []);
  }
  useEffect(() => { load(); setNotDup(loadNotDup(uq.tahun, uq.tw, nks.nks)); }, [uq.tahun, uq.tw]); // eslint-disable-line

  // ---- possible duplicates: same household under two numbers (nama prelist & nama terpilih) ----
  const dupPairs = useMemo(() => findDuplicates(updRows || [], notDup), [updRows, notDup]);
  useEffect(() => {
    if (!dupOpen) return;
    supabase.from('ruta').select('no_urut, jenis_sampel').eq('nks', nks.nks).then(({ data }) => {
      const m = {}; (data || []).forEach((r) => { if (r.jenis_sampel) m[r.no_urut] = r.jenis_sampel === 'utama' ? 'Utama' : 'Pengganti'; });
      setDupRuta(m);
    });
  }, [dupOpen, nks.nks]);
  async function markDup(r, keep) {
    const asSample = dupRuta[r.no_urut];
    const msg = `Tandai No. ${r.no_urut} sebagai DUPLIKAT dari No. ${keep.no_urut}?\n\nNo. ${r.no_urut} menjadi "Ditemukan · Tidak eligible" (Duplikat dari No. ${keep.no_urut}) dan tidak bisa dipilih sebagai sampel.`
      + (asSample ? `\n\nPerhatian: No. ${r.no_urut} sudah menjadi sampel ${asSample} di Pendataan — ganti atau nonaktifkan di kolom Pendataan.` : '');
    if (!window.confirm(msg)) return;
    const patch = { status_keberadaan: 'ditemukan', is_eligible: false, nama_terpilih: null, hasil_identifikasi: `Duplikat dari No. ${keep.no_urut}` };
    setUbusy(true);
    const { error } = await supabase.from('updating').update(patch)
      .eq('tahun', uq.tahun).eq('triwulan', uq.tw).eq('nks', nks.nks).eq('no_urut', r.no_urut);
    setUbusy(false);
    if (error) return toast(errMsg(error), 'err');
    setUpdRows((rs) => rs.map((x) => (x.no_urut === r.no_urut ? { ...x, ...patch } : x)));
    setDirtyMap((d) => { const n = { ...d }; delete n[r.no_urut]; return n; });
    toast(`No. ${r.no_urut} ditandai duplikat dari No. ${keep.no_urut}`, 'ok');
  }
  function markNotDup(p) {
    const next = new Set(notDup); next.add(pairKey(p.a.no_urut, p.b.no_urut));
    saveNotDup(uq.tahun, uq.tw, nks.nks, next); setNotDup(next);
  }
  const statusLabel = (u) => (u.status_keberadaan === 'ditemukan'
    ? (u.is_eligible === true ? <span className="chip chip-ok">Eligible</span> : u.is_eligible === false ? <span className="chip chip-err">Tidak eligible</span> : <span className="chip chip-info">Ditemukan</span>)
    : u.status_keberadaan === 'tidak_ditemukan' ? <span className="chip chip-warn">Tidak ditemukan</span>
      : u.status_keberadaan === 'non_respon' ? <span className="chip chip-warn">Non respon</span> : <span className="chip chip-idle">Belum diisi</span>);

  function editRow(no_urut, patch) {
    setUpdRows((rs) => rs.map((r) => (r.no_urut === no_urut ? { ...r, ...patch } : r)));
    setDirtyMap((d) => ({ ...d, [no_urut]: true }));
  }

  async function saveDirty() {
    const keys = Object.keys(dirtyMap);
    if (!keys.length) return;
    setUbusy(true);
    const payload = (updRows || []).filter((u) => dirtyMap[u.no_urut]).map((u) => ({
      tahun: uq.tahun,
      triwulan: uq.tw,
      nks: nks.nks,
      no_urut: u.no_urut,
      no_urut_bangunan: bangunanOrNull(u.no_urut_bangunan),
      nama_krt: u.nama_krt || '',
      alamat: u.alamat || null,
      latitude: numOrNull(u.latitude),
      longitude: numOrNull(u.longitude),
      active: u.active !== false,
      status_keberadaan: u.status_keberadaan || null,
      is_eligible: u.status_keberadaan === 'ditemukan' ? (u.is_eligible ?? null) : null,
      nama_terpilih: (u.status_keberadaan === 'ditemukan' && u.is_eligible) ? (u.nama_terpilih || u.nama_krt || null) : null,
    }));
    const { error } = await supabase.from('updating').upsert(payload, { onConflict: 'tahun,triwulan,nks,no_urut' });
    setUbusy(false);
    if (error) return toast(errMsg(error), 'err');
    setDirtyMap({});
    toast(`${payload.length} baris pemutakhiran disimpan`, 'ok');
  }

  async function onImportUpdating(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setUbusy(true);
    try {
      const { rows: raw } = await readTable(f);
      const parsed = raw.map((r) => parseUpdatingRow(r)).filter((r) => /^\d{3}$/.test(r.no_urut));
      if (!parsed.length) { setUbusy(false); return toast('Tidak ada baris bernomor — cek kolom codeIdentity atau No Urut', 'err'); }
      const uniq = Object.values(Object.fromEntries(parsed.map((r) => [r.no_urut, r])));   // last wins on dup
      const payload = uniq.map((r) => ({ tahun: uq.tahun, triwulan: uq.tw, nks: nks.nks, active: true, ...r }));
      for (let i = 0; i < payload.length; i += 500) {
        const { error } = await supabase.from('updating').upsert(payload.slice(i, i + 500), { onConflict: 'tahun,triwulan,nks,no_urut' });
        if (error) { setUbusy(false); return toast(errMsg(error), 'err'); }
      }
      toast(`${payload.length} titik pemutakhiran disimpan (TW ${TRIWULAN[uq.tw - 1]} ${uq.tahun})`, 'ok');
      load();
    } catch (err) { toast(`Berkas tidak terbaca: ${errMsg(err)}`, 'err'); }
    setUbusy(false);
  }

  async function create() {
    const no = padCode(add.no_urut, 3);
    if (!/^\d{3}$/.test(no)) return toast('No urut 3 digit', 'err');
    if (!add.nama_krt.trim()) return toast('Nama KRT wajib diisi', 'err');
    if ((updRows || []).some((r) => r.no_urut === no)) return toast(`No urut ${no} sudah ada di Pemutakhiran TW ${TRIWULAN[uq.tw - 1]} ${uq.tahun}`, 'err');
    if (Object.keys(dirtyMap).length) return toast('Simpan perubahan pemutakhiran dulu sebelum menambah ruta.', 'err');
    const row = {
      tahun: uq.tahun, triwulan: uq.tw, nks: nks.nks, no_urut: no,
      no_urut_bangunan: bangunanOrNull(add.no_urut_bangunan),
      nama_krt: add.nama_krt.trim(), alamat: add.alamat.trim() || null,
      latitude: numOrNull(add.lat), longitude: numOrNull(add.lng), active: true,
    };
    setUbusy(true);
    const { error } = await supabase.from('updating').insert(row);
    setUbusy(false);
    if (error) return toast(/duplicate/i.test(error.message) ? `No urut ${no} sudah ada di Pemutakhiran` : errMsg(error), 'err');
    setAdd(EMPTY_ADD);
    toast(`No. ${no} ditambahkan ke Pemutakhiran — isi status keberadaan & eligible`, 'ok');
    load();
  }

  const eligibleRows = (updRows || []).filter((u) => u.status_keberadaan === 'ditemukan' && u.is_eligible === true);

  async function enterPick() {
    if (Object.keys(dirtyMap).length) {
      toast('Simpan perubahan pemutakhiran dulu sebelum memilih sampel.', 'err');
      return;
    }
    const { data: rt } = await supabase.from('ruta').select('no_urut, jenis_sampel, active').eq('nks', nks.nks);
    const cur = {};
    (rt || []).filter((r) => r.jenis_sampel === 'utama').forEach((r) => { cur[r.no_urut] = true; });
    setSelectedSamples(cur); setPicking(true);
  }

  function toggleUtama(no_urut, checked) {
    setSelectedSamples((p) => {
      const next = { ...p };
      if (checked) {
        if (Object.keys(next).length >= 10) {
          toast('Maksimal 10 sampel utama. Sisanya otomatis menjadi pengganti.', 'err');
          return p;
        }
        next[no_urut] = true;
      } else {
        delete next[no_urut];
      }
      return next;
    });
  }

  function autoPick10() {
    const next = {};
    eligibleRows.slice(0, 10).forEach((u) => { next[u.no_urut] = true; });
    setSelectedSamples(next);
    toast(`${Math.min(10, eligibleRows.length)} utama dicentang · ${Math.max(0, eligibleRows.length - 10)} lainnya otomatis Pengganti.`, 'ok');
  }

  async function saveSelection() {
    if (!eligibleRows.length) return toast('Tidak ada ruta eligible untuk disimpan', 'err');
    const utamaCount = eligibleRows.filter((u) => selectedSamples[u.no_urut]).length;
    if (!utamaCount) return toast('Centang minimal satu sampel utama', 'err');
    setUbusy(true);
    const payload = eligibleRows.map((u) => {
      const jenis = selectedSamples[u.no_urut] ? 'utama' : 'pengganti';
      return {
        nks: nks.nks,
        no_urut: u.no_urut,
        nama_krt: (u.nama_terpilih || u.nama_krt || '').trim(),
        alamat: u.alamat || null,
        latitude: numOrNull(u.latitude),
        longitude: numOrNull(u.longitude),
        golongan: u.golongan || null,
        pendidikan_kk: u.pendidikan_kk || null,
        jumlah_ak: u.jumlah_ak || null,
        no_urut_keluarga: u.no_urut_keluarga || null,
        no_urut_rt: u.no_urut_rt || null,
        no_urut_bangunan: bangunanOrNull(u.no_urut_bangunan),
        no_urut_pemutakhiran: u.no_urut,
        jenis_sampel: jenis,
        active: jenis === 'utama',
      };
    });
    const up = await supabase.from('ruta').upsert(payload, { onConflict: 'nks,no_urut' });
    if (up.error) { setUbusy(false); return toast(errMsg(up.error), 'err'); }
    setUbusy(false); setPicking(false);
    const nU = payload.filter((p) => p.jenis_sampel === 'utama').length;
    const nP = payload.filter((p) => p.jenis_sampel === 'pengganti').length;
    toast(`${nU} utama (aktif) + ${nP} pengganti (otomatis cadangan) disimpan ke Pendataan`, 'ok');
  }

  const dirtyCount = Object.keys(dirtyMap).length;
  const active = (updRows || []).filter((r) => r.active).length;
  const baseList = picking ? eligibleRows : (updRows || []);
  const filtered = baseList.filter((r) => !rq || `${r.no_urut} ${r.no_urut_bangunan || ''} ${r.nama_krt} ${r.nama_terpilih || ''} ${r.alamat || ''} ${r.hasil_identifikasi || ''}`.toLowerCase().includes(rq.toLowerCase()));

  return (
    <Modal open wide title={`Pemutakhiran · NKS ${nks.nks} ${nks.desa || ''}`} onClose={onClose} footer={<Button onClick={onClose}>Selesai</Button>}>
      <div className="upd-bar" style={{ alignItems: 'center', gap: 12 }}>
        <div className="upd-when" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <span className="upd-lbl" style={{ whiteSpace: 'nowrap' }}><Icon name="nav" size={16} /> Pemutakhiran</span>
          <select style={{ width: 'auto', minWidth: 140 }} value={uq.tw} onChange={(e) => setUq((x) => ({ ...x, tw: Number(e.target.value) }))}>
            {[1, 2, 3, 4].map((t) => <option key={t} value={t}>Triwulan {TRIWULAN[t - 1]}</option>)}
          </select>
          <input className="upd-year" style={{ width: 84, flex: '0 0 auto' }} inputMode="numeric" maxLength={4} value={uq.tahun}
                 onChange={(e) => setUq((x) => ({ ...x, tahun: Number(e.target.value) || x.tahun }))} />
          <span className="muted" style={{ whiteSpace: 'nowrap' }}>
            {updRows == null ? '…' : `${updRows.length} titik · ${eligibleRows.length} eligible${updRows.length && active !== updRows.length ? ` · ${active} aktif` : ''}`}
          </span>
        </div>
        {isAdmin && (
          <label className={`btn btn-ghost ${ubusy ? 'disabled' : ''}`}>
            <Icon name="upload" size={18} /><span>{ubusy ? 'Mengimpor…' : 'Impor Pemutakhiran'}</span>
            <input type="file" accept=".xlsx,.csv" hidden disabled={ubusy} onChange={onImportUpdating} />
          </label>
        )}
      </div>
      <p className="hint" style={{ marginTop: 0, justifyContent: 'flex-start' }}>
        Mendukung berkas <b>data (1).xlsx</b> (kolom <b>Hasil Identifikasi</b> otomatis dipetakan ke Status Keberadaan &amp; Eligible) atau Wilkerstat.
      </p>

      {isAdmin && (
        <>
          <form className="addbar" style={{ display: 'grid', gridTemplateColumns: '90px 90px 1.3fr 1.2fr 95px 95px auto', gap: 8, alignItems: 'center' }} onSubmit={(e) => { e.preventDefault(); create(); }}>
            <input placeholder="No urut" inputMode="numeric" maxLength={3} value={add.no_urut} onChange={(e) => setAdd((a) => ({ ...a, no_urut: e.target.value }))} />
            <input placeholder="No bangunan" inputMode="numeric" maxLength={6} value={add.no_urut_bangunan} onChange={(e) => setAdd((a) => ({ ...a, no_urut_bangunan: e.target.value }))} />
            <input placeholder="Nama KRT" value={add.nama_krt} onChange={(e) => setAdd((a) => ({ ...a, nama_krt: e.target.value }))} />
            <input placeholder="Alamat (opsional)" value={add.alamat} onChange={(e) => setAdd((a) => ({ ...a, alamat: e.target.value }))} />
            <input placeholder="Lat" inputMode="decimal" value={add.lat} onChange={(e) => setAdd((a) => ({ ...a, lat: e.target.value }))} />
            <input placeholder="Long" inputMode="decimal" value={add.lng} onChange={(e) => setAdd((a) => ({ ...a, lng: e.target.value }))} />
            <Button icon="plus" busy={ubusy}>Tambah ke Pemutakhiran</Button>
          </form>

          <div className="toolbar" style={{ margin: '0 0 12px', flexWrap: 'wrap' }}>
            <Button variant="ghost" icon="check" disabled={!eligibleRows.length} onClick={picking ? () => setPicking(false) : enterPick}>
              {picking ? 'Tutup pemilihan' : `Pilih sampel dari Eligible (${eligibleRows.length})`}
            </Button>
            {!picking && (
              <Button variant={dupPairs.length ? 'danger-ghost' : 'ghost'} icon="users" disabled={!updRows?.length} onClick={() => setDupOpen((o) => !o)}>
                {dupOpen ? 'Tutup cek duplikat' : `Cek duplikat (${dupPairs.length})`}
              </Button>
            )}
            {picking && (
              <>
                <Button variant="ghost" icon="layers" onClick={autoPick10}>
                  Centang 10 Pertama (Utama)
                </Button>
                <span className="muted" style={{ fontSize: 13 }}>
                  <b>{eligibleRows.filter((u) => selectedSamples[u.no_urut]).length}/10</b> Utama ·{' '}
                  <b>{eligibleRows.filter((u) => !selectedSamples[u.no_urut]).length}</b> otomatis Pengganti
                </span>
              </>
            )}
            {!picking && dirtyCount > 0 && (
              <Button variant="ok" icon="check" busy={ubusy} onClick={saveDirty}>
                Simpan perubahan ({dirtyCount})
              </Button>
            )}
          </div>
        </>
      )}

      {dupOpen && !picking && updRows && (
        <div className="dup-panel">
          <div className="dup-head">
            <b>Kemungkinan duplikat</b>
            <span className="muted">dalam NKS {nks.nks} · nama prelist &amp; nama terpilih dibandingkan silang, dibantu lokasi &amp; alamat</span>
            <button type="button" className="linkish" onClick={() => setDupOpen(false)}>Tutup</button>
          </div>
          {!dupPairs.length ? <p className="hint" style={{ justifyContent: 'flex-start', margin: '6px 0 0' }}>Tidak ada kemungkinan duplikat di NKS ini.</p> : dupPairs.map((p) => (
            <div key={pairKey(p.a.no_urut, p.b.no_urut)} className={`dup-pair ${p.level}`}>
              <div className="dup-top">
                <span className={`chip ${p.level === 'pasti' ? 'chip-err' : 'chip-warn'}`}>{p.level === 'pasti' ? 'Hampir pasti sama' : 'Perlu dicek'}</span>
                <small>{p.reasons.join(' · ')}</small>
              </div>
              <div className="dup-sides">
                {[[p.a, p.b], [p.b, p.a]].map(([r, other]) => (
                  <div key={r.no_urut} className="dup-side">
                    <div className="dup-no">No. {r.no_urut}{r.no_urut_bangunan && <small className="muted" style={{ fontWeight: 400 }}>· Bangunan {r.no_urut_bangunan}</small>} {dupRuta[r.no_urut] && <span className="chip chip-info">Sampel {dupRuta[r.no_urut]}</span>}</div>
                    <div><small className="muted">Nama prelist</small>{r.nama_krt || '—'}</div>
                    <div><small className="muted">Nama terpilih</small>{r.nama_terpilih || '—'}</div>
                    <div><small className="muted">Alamat</small>{r.alamat || '—'}</div>
                    <div className="dup-meta">{statusLabel(r)}<GoButton lat={numOrNull(r.latitude)} lng={numOrNull(r.longitude)} small /></div>
                    {isAdmin && <Button variant="danger-ghost" busy={ubusy} onClick={() => markDup(r, other)}>No. {r.no_urut} duplikat</Button>}
                  </div>
                ))}
              </div>
              {isAdmin && <button type="button" className="linkish dup-not" onClick={() => markNotDup(p)}>Bukan duplikat — orang berbeda</button>}
            </div>
          ))}
        </div>
      )}

      {updRows == null ? <Loading /> : !updRows.length ? (
        <Empty icon="inbox" title="Belum ada data Pemutakhiran">Impor sampling frame untuk Triwulan {TRIWULAN[uq.tw - 1]} {uq.tahun} di atas.</Empty>
      ) : (
        <>
          <div className="search" style={{ margin: '2px 0 10px' }}>
            <Icon name="search" size={18} /><input placeholder="Cari (no urut, nama, alamat, hasil identifikasi)…" value={rq} onChange={(e) => setRq(e.target.value)} />
          </div>
          <div className="table-wrap tall">
            <table className="table compact">
              <thead>
                <tr>
                  {picking && <th style={{ width: 64, textAlign: 'center' }}>Utama</th>}
                  <th style={{ width: 52 }}>No</th>
                  <th style={{ width: 84, whiteSpace: 'nowrap' }} title="No urut bangunan">Bangunan</th>
                  <th style={{ minWidth: 210 }}>Nama Prelist</th>
                  <th style={{ minWidth: 162, whiteSpace: 'nowrap' }}>Status Keberadaan</th>
                  <th style={{ minWidth: 142, whiteSpace: 'nowrap' }}>Eligible?</th>
                  <th style={{ minWidth: 190, whiteSpace: 'nowrap' }}>Nama Terpilih</th>
                  <th style={{ width: isAdmin && !picking ? 90 : 54, textAlign: 'center', whiteSpace: 'nowrap' }}>Rute</th>
                  {picking && <th style={{ minWidth: 120 }}>Jenis</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((u) => {
                  const on = !!selectedSamples[u.no_urut];
                  const ditemukan = u.status_keberadaan === 'ditemukan';
                  const eligible = ditemukan && u.is_eligible === true;
                  const openLoc = locOpen === u.no_urut && isAdmin && !picking && ditemukan;
                  const rowsOut = [
                    <tr key={u.no_urut}>
                      {picking && (
                        <td style={{ textAlign: 'center', verticalAlign: 'middle' }}>
                          <input type="checkbox" className="bigcheck" checked={on} onChange={(e) => toggleUtama(u.no_urut, e.target.checked)} />
                        </td>
                      )}
                      <td className="mono">{u.no_urut}</td>
                      <td className="mono" style={{ verticalAlign: 'middle' }}>
                        {isAdmin && !picking ? (
                          <input className="cellin mono" style={{ width: 66 }} inputMode="numeric" maxLength={6} placeholder="—"
                                 value={u.no_urut_bangunan ?? ''}
                                 onChange={(e) => editRow(u.no_urut, { no_urut_bangunan: e.target.value })}
                                 onBlur={(e) => { const v = bangunanOrNull(e.target.value); if ((v ?? '') !== e.target.value) editRow(u.no_urut, { no_urut_bangunan: v }); }} />
                        ) : (u.no_urut_bangunan || <span className="muted">—</span>)}
                      </td>
                      <td>
                        <b>{u.nama_krt || '—'}</b>
                        {u.alamat && <small className="block muted">{u.alamat}</small>}
                        {u.hasil_identifikasi && <small className="block muted">{u.hasil_identifikasi}</small>}
                      </td>
                      <td style={{ verticalAlign: 'middle' }}>
                        {isAdmin && !picking ? (
                          <select className="cellin" style={{ width: '100%', minWidth: 146 }} value={u.status_keberadaan || ''}
                                  onChange={(e) => {
                                    const st = e.target.value || null;
                                    editRow(u.no_urut, { status_keberadaan: st, ...(st !== 'ditemukan' ? { is_eligible: null, nama_terpilih: null } : {}) });
                                  }}>
                            <option value="">— pilih —</option>
                            <option value="ditemukan">Ditemukan</option>
                            <option value="tidak_ditemukan">Tidak Ditemukan</option>
                            <option value="non_respon">Non Respon</option>
                          </select>
                        ) : (
                          u.status_keberadaan === 'ditemukan' ? 'Ditemukan'
                            : u.status_keberadaan === 'tidak_ditemukan' ? 'Tidak Ditemukan'
                              : u.status_keberadaan === 'non_respon' ? 'Non Respon' : <span className="muted">—</span>
                        )}
                      </td>
                      <td style={{ verticalAlign: 'middle' }}>
                        {!ditemukan ? <span className="muted">—</span>
                          : isAdmin && !picking ? (
                            <select className="cellin" style={{ width: '100%', minWidth: 128 }} value={u.is_eligible === true ? 'yes' : u.is_eligible === false ? 'no' : ''}
                                    onChange={(e) => {
                                      const val = e.target.value === 'yes' ? true : e.target.value === 'no' ? false : null;
                                      editRow(u.no_urut, { is_eligible: val, nama_terpilih: val ? (u.nama_terpilih || u.nama_krt || '') : null });
                                    }}>
                              <option value="">— pilih —</option>
                              <option value="yes">Eligible</option>
                              <option value="no">Tidak Eligible</option>
                            </select>
                          ) : u.is_eligible === true ? <span className="chip chip-ok">Eligible</span>
                            : u.is_eligible === false ? <span className="chip chip-err">Tidak Eligible</span>
                              : <span className="muted">—</span>}
                      </td>
                      <td style={{ verticalAlign: 'middle' }}>
                        {!eligible ? <span className="muted">—</span>
                          : isAdmin && !picking ? (
                            <input className="cellin" style={{ width: '100%', minWidth: 175 }} value={u.nama_terpilih ?? u.nama_krt ?? ''}
                                   placeholder="Nama terpilih"
                                   onChange={(e) => editRow(u.no_urut, { nama_terpilih: e.target.value })} />
                          ) : <b>{u.nama_terpilih || u.nama_krt || '—'}</b>}
                      </td>
                      <td style={{ verticalAlign: 'middle', textAlign: 'center' }}>
                        <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                          <GoButton lat={numOrNull(u.latitude)} lng={numOrNull(u.longitude)} small />
                          {isAdmin && !picking && ditemukan && (
                            <button type="button" className="icon-btn" title={openLoc ? 'Tutup edit lokasi' : 'Edit lokasi (Lat/Long)'}
                                    aria-label="Edit lokasi"
                                    onClick={() => setLocOpen(openLoc ? null : u.no_urut)}>
                              <Icon name="edit" size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                      {picking && (
                        <td style={{ verticalAlign: 'middle' }}>
                          {on
                            ? <span className="chip chip-ok">Utama</span>
                            : <span className="chip chip-info">Pengganti</span>}
                        </td>
                      )}
                    </tr>,
                  ];
                  if (openLoc) {
                    rowsOut.push(
                      <tr key={`${u.no_urut}-loc`} style={{ background: 'var(--bg-soft, #f6f8fb)' }}>
                        <td colSpan={7} style={{ padding: '10px 12px' }}>
                          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span className="muted" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                              <Icon name="map" size={14} /> <b>Lokasi No. {u.no_urut}</b>:
                            </span>
                            <input className="cellin" style={{ width: 140 }} placeholder="Latitude" inputMode="decimal"
                                   value={u.latitude ?? ''} onChange={(e) => editRow(u.no_urut, { latitude: e.target.value })} />
                            <input className="cellin" style={{ width: 140 }} placeholder="Longitude" inputMode="decimal"
                                   value={u.longitude ?? ''} onChange={(e) => editRow(u.no_urut, { longitude: e.target.value })} />
                            <GoButton lat={numOrNull(u.latitude)} lng={numOrNull(u.longitude)} small />
                            <button type="button" className="linkish" style={{ marginLeft: 'auto', fontSize: 12 }} onClick={() => setLocOpen(null)}>Tutup</button>
                          </div>
                        </td>
                      </tr>
                    );
                  }
                  return rowsOut;
                })}
              </tbody>
            </table>
          </div>
          {picking && (
            <div style={{ marginTop: 10 }}>
              <Button busy={ubusy} icon="check" onClick={saveSelection}>
                Simpan ({eligibleRows.filter((u) => selectedSamples[u.no_urut]).length} Utama + {eligibleRows.filter((u) => !selectedSamples[u.no_urut]).length} Pengganti) ke Pendataan
              </Button>
            </div>
          )}
        </>
      )}
      <p className="hint">Urutan: Status Keberadaan → (jika Ditemukan) Eligible → (jika Eligible) Nama Terpilih. Hanya baris Eligible yang masuk ke pemilihan Utama/Pengganti.</p>
    </Modal>
  );
}