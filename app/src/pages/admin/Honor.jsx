import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase, errMsg } from '../../lib/supabase';
import { readTableFind, pick, cell } from '../../lib/excel';
import { ymNow, BULAN_FULL, fmtDate } from '../../lib/period';
import { neto, loadTtd, saveTtd } from '../../lib/honorExport';
import { Page, Card, Button, Icon, Loading, Empty, Modal, useToast, usePaged, Pager } from '../../components/ui';

export const rp = (n) => `Rp ${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;
const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
export const maskRek = (s) => (s ? `${'•'.repeat(Math.max(String(s).length - 4, 0))}${String(s).slice(-4)}` : '');

const HEADER_KEYS = ['sk', 'program', 'kegiatan', 'kro', 'ro', 'komponen', 'akun', 'tempat', 'bendahara_nama', 'bendahara_nip', 'ppk_nama', 'ppk_nip'];

// Type-to-search account picker: shows matches as you type instead of one long list.
function AccountPicker({ people, value, onPick }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const opts = useMemo(() => people.filter((p) => p.role === 'ppl' || p.role === 'pml'), [people]);
  const sel = opts.find((p) => p.id === value);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return opts.filter((p) => !s || `${p.full_name || ''} ${p.username || ''}`.toLowerCase().includes(s)).slice(0, 60);
  }, [opts, q]);
  return (
    <div className="combo">
      <input value={open ? q : (sel ? `${sel.full_name} (${sel.username})` : '')}
             placeholder="Ketik nama / username petugas…"
             onFocus={() => { setQ(''); setOpen(true); }}
             onChange={(e) => { setQ(e.target.value); setOpen(true); }}
             onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {open && (
        <ul className="combo-list">
          <li className="muted" onMouseDown={() => { onPick(null); setOpen(false); }}>— tidak terhubung —</li>
          {filtered.map((p) => (
            <li key={p.id} className={p.id === value ? 'on' : ''} onMouseDown={() => { onPick(p); setOpen(false); }}>
              {p.full_name} <small className="muted">{p.username} · {p.role.toUpperCase()}</small>
            </li>
          ))}
          {!filtered.length && <li className="muted">Tidak ada yang cocok</li>}
        </ul>
      )}
    </div>
  );
}

// Admin: honor petugas — kegiatan (daftar nominatif) and the bank-account database.
export default function Honor() {
  const toast = useToast();
  const nav = useNavigate();
  const [tab, setTab] = useState('kegiatan');
  const [keg, setKeg] = useState(null);
  const [sums, setSums] = useState({});
  const [pet, setPet] = useState(null);
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState(null);
  const [pform, setPform] = useState(null);
  const [imp, setImp] = useState(null);
  const [q, setQ] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  async function load() {
    const [k, sumRes, p, pr] = await Promise.all([
      supabase.from('honor_kegiatan').select('*').order('created_at', { ascending: false }),
      supabase.rpc('honor_summary'),
      supabase.from('honor_petugas').select('*').order('nama'),
      supabase.from('profiles').select('id, full_name, username, role, active'),
    ]);
    const err = k.error || p.error;
    if (err) toast(errMsg(err), 'err');
    const s = {};
    if (!sumRes.error && Array.isArray(sumRes.data)) {
      sumRes.data.forEach((x) => { s[x.kegiatan_id] = { n: Number(x.n) || 0, ok: Number(x.ok) || 0, total: Number(x.total) || 0 }; });
    } else {
      // Fallback if 024_honor_notif.sql has not been executed yet
      const it = await supabase.from('honor_item').select('kegiatan_id, honor_ob, volume, pph21, eligible').limit(20000);
      if (it.error) toast(errMsg(it.error), 'err');
      (it.data || []).forEach((x) => { const a = (s[x.kegiatan_id] ||= { n: 0, ok: 0, total: 0 }); a.n++; if (x.eligible) a.ok++; a.total += neto(x); });
    }
    setKeg(k.data || []); setSums(s); setPet(p.data || []); setPeople(pr.data || []);
  }
  useEffect(() => { load(); }, []); // eslint-disable-line

  const byName = useMemo(() => new Map(people.map((p) => [normName(p.full_name), p])), [people]);
  const byId = useMemo(() => Object.fromEntries(people.map((p) => [p.id, p])), [people]);
  const petList = useMemo(() => (pet || []).filter((p) => !q || `${p.nama} ${p.jabatan} ${p.bank}`.toLowerCase().includes(q.toLowerCase())), [pet, q]);
  const petPg = usePaged(petList);

  // ---------- kegiatan ----------
  function newKegiatan() {
    const last = keg?.[0] || {};
    const ttd = loadTtd();  // fixed bendahara/PPK/tempat, typed once and remembered
    const now = ymNow();
    setForm({
      ...Object.fromEntries(HEADER_KEYS.map((k) => [k, ttd[k] ?? last[k] ?? (k === 'tempat' ? 'Tanjung Redeb' : '')])),
      tahun: now.year, bulan: now.month, jabatan: 'PPL', honor_ob: last.honor_ob || '', jenis_pembayaran: 'ob',
      judul: `HONOR PETUGAS PENDATAAN SPKRT BULAN ${BULAN_FULL[now.month - 1].toUpperCase()} ${now.year}`,
      bulan_label: BULAN_FULL[now.month - 1].toUpperCase(), tanggal: '',
    });
  }
  async function saveKegiatan() {
    setBusy(true);
    const row = { ...form, honor_ob: Number(form.honor_ob) || 0, tahun: Number(form.tahun) || null, bulan: Number(form.bulan) || null, tanggal: form.tanggal || null, jabatan: form.jabatan || null, jenis_pembayaran: form.jenis_pembayaran || 'ob' };
    const { data, error } = await supabase.from('honor_kegiatan').insert(row).select().single();
    setBusy(false);
    if (error) return toast(errMsg(error), 'err');
    saveTtd(row);  // remember the signatories for next time
    setForm(null); nav(`/honor/${data.id}`);
  }

  // ---------- petugas database ----------
  async function savePetugas() {
    setBusy(true);
    const row = { nama: pform.nama.trim(), jabatan: pform.jabatan || null,
                  bank: pform.bank || null, norek: String(pform.norek || '').replace(/\s+/g, '') || null,
                  user_id: pform.user_id || null, updated_at: new Date().toISOString() };
    const { error } = pform.id ? await supabase.from('honor_petugas').update(row).eq('id', pform.id) : await supabase.from('honor_petugas').insert(row);
    setBusy(false);
    if (error) return toast(errMsg(error), 'err');
    setPform(null); toast('Tersimpan', 'ok'); load();
  }
  async function deletePetugas() {
    const { error } = await supabase.from('honor_petugas').delete().eq('id', pform.id);
    if (error) return toast(/foreign key|violates/i.test(error.message) ? 'Petugas ini sudah dipakai di kegiatan honor; tidak bisa dihapus.' : errMsg(error), 'err');
    setPform(null); load();
  }
  async function onImport(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try {
      const { rows, sheet } = await readTableFind(f, ['nama', 'jabatan', 'bank', 'norek']);
      const seen = new Set();
      const list = rows.map((r) => {
        const nama = cell(pick(r, ['nama', 'namapetugas', 'namalengkap']));
        const norek = cell(pick(r, ['norek', 'norekening', 'nomorrekening', 'rekening'])).replace(/\s+/g, '').replace(/\.0+$/, '');
        const x = { nama, jabatan: cell(pick(r, ['jabatan', 'peran'])) || null, bank: cell(pick(r, ['bank', 'namabank'])) || null,
                    norek: norek || null };
        x.user_id = byName.get(normName(nama))?.id || null;
        x.error = !nama ? 'Nama kosong' : seen.has(normName(nama)) ? 'Nama ganda' : (!x.bank || !x.norek) ? 'Bank/no. rekening kosong' : '';
        x.warnOnly = x.error === 'Bank/no. rekening kosong';
        if (nama) seen.add(normName(nama));
        return x;
      });
      setImp({ sheet, list });
    } catch (err) { toast(`Berkas tidak terbaca: ${errMsg(err)}`, 'err'); }
  }
  async function runImport() {
    setBusy(true);
    const good = imp.list.filter((x) => !x.error || x.warnOnly).map(({ error, warnOnly, ...x }) => ({ ...x, updated_at: new Date().toISOString() })); // eslint-disable-line no-unused-vars
    const { error } = await supabase.from('honor_petugas').upsert(good, { onConflict: 'nama' });
    setBusy(false);
    if (error) return toast(errMsg(error), 'err');
    toast(`${good.length} petugas tersimpan`, 'ok'); setImp(null); load();
  }

  const F = (k, label, extra = {}) => (
    <label key={k}>{label}<input value={form[k] ?? ''} {...extra} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} /></label>
  );
  return (
    <Page title="Honor" subtitle="Daftar nominatif & database rekening petugas (hanya admin)" wide
          actions={tab === 'kegiatan' ? <Button icon="plus" onClick={newKegiatan}>Kegiatan baru</Button> : <>
            <label className="btn btn-ghost"><Icon name="upload" size={18} /><span>Impor Excel</span><input type="file" accept=".xlsx,.csv" hidden onChange={onImport} /></label>
            <Button icon="plus" onClick={() => setPform({ nama: '', jabatan: 'PPL' })}>Tambah</Button></>}>
      <div className="toolbar">
        <div className="seg">
          <button className={tab === 'kegiatan' ? 'on' : ''} onClick={() => setTab('kegiatan')}>Kegiatan <small>{keg?.length ?? ''}</small></button>
          <button className={tab === 'petugas' ? 'on' : ''} onClick={() => setTab('petugas')}>Database rekening <small>{pet?.length ?? ''}</small></button>
        </div>
        {tab === 'petugas' && <>
          <div className="search"><Icon name="search" size={18} /><input placeholder="Cari nama, jabatan, bank…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <label className="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Tampilkan no. rekening</label>
        </>}
      </div>

      {!keg ? <Loading /> : tab === 'kegiatan' ? (
        !keg.length ? <Empty icon="coins" title="Belum ada kegiatan honor">Isi dulu database rekening, lalu buat kegiatan baru.<div style={{ marginTop: 12 }}><Button icon="plus" onClick={newKegiatan}>Kegiatan baru</Button></div></Empty> : (
          <Card className="list">
            {keg.map((k) => {
              const s = sums[k.id] || { n: 0, ok: 0, total: 0 };
              return (
                <button key={k.id} className="row" onClick={() => nav(`/honor/${k.id}`)}>
                  <span className="num"><Icon name="coins" size={18} /></span>
                  <span className="row-tx"><b>{k.judul}</b>
                    <small>{k.jabatan || 'Semua'} · {s.n} petugas · {s.ok} ditandai layak · {rp(s.total)}{k.tanggal ? ` · ${fmtDate(k.tanggal)}` : ''}</small></span>
                  <Icon name="right" className="row-arw" />
                </button>
              );
            })}
          </Card>
        )
      ) : !petList.length ? <Empty icon="users" title="Database rekening kosong">Impor Excel berkolom Nama, Jabatan, Asal Kel, Asal Kec, Bank, Norek, Korwil.</Empty> : (
        <Card className="table-card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Nama</th><th>Jabatan</th><th>Bank</th><th>No. rekening</th><th>Akun aplikasi</th></tr></thead>
              <tbody>
                {petPg.slice.map((p) => (
                  <tr key={p.id} className="click" onClick={() => setPform({ ...p })}>
                    <td><b>{p.nama}</b></td><td>{p.jabatan}</td>
                    <td>{p.bank || <span className="t-err">kosong</span>}</td>
                    <td className="mono">{show ? p.norek : maskRek(p.norek)}</td>
                    <td>{p.user_id ? <span className="mono">{byId[p.user_id]?.username}</span> : <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager {...petPg} />
        </Card>
      )}
      <p className="hint">Nomor rekening hanya tersimpan di Supabase dan hanya bisa dibaca admin — tidak ada di repo GitHub.</p>

      <Modal open={!!form} title="Kegiatan honor baru" wide onClose={() => setForm(null)}
             footer={<div className="btn-row" style={{ flex: 1 }}><Button variant="ghost" onClick={() => setForm(null)}>Batal</Button>
               <Button busy={busy} disabled={!form?.judul?.trim()} onClick={saveKegiatan}>Buat & isi petugas</Button></div>}>
        {form && (
          <div className="form">
            {F('judul', 'Judul (baris 2)')}
            {F('sk', 'Baris SK', { placeholder: 'SESUAI SK KEPALA BPS KAB.BERAU NOMOR …' })}
            <div className="form grid2">
              <label>Petugas
                <select value={form.jabatan} onChange={(e) => setForm((f) => ({ ...f, jabatan: e.target.value }))}>
                  <option value="PPL">PPL</option><option value="PML">PML</option><option value="">Semua</option></select></label>
              <label>Jenis pembayaran
                <select value={form.jenis_pembayaran} onChange={(e) => setForm((f) => ({ ...f, jenis_pembayaran: e.target.value, honor_ob: e.target.value === 'ok' ? '' : f.honor_ob }))}>
                  <option value="ob">OB — nilai rata untuk semua</option>
                  <option value="dokumen">Dokumen — nilai × jumlah dokumen</option>
                  <option value="ok">OK — nilai × volume (dengan asal)</option></select></label>
              {form.jenis_pembayaran === 'ok'
                ? F('honor_ob', 'Nilai satuan (Rp) — opsional', { inputMode: 'numeric', placeholder: 'Kosongkan, isi per petugas di detail' })
                : F('honor_ob', form.jenis_pembayaran === 'dokumen' ? 'Nilai satuan (Rp) — per dokumen' : 'Nilai satuan (Rp) — per OB', { inputMode: 'numeric' })}
              <label>Bulan kerja <small className="muted">(untuk saran kelayakan)</small>
                <select value={form.bulan} onChange={(e) => setForm((f) => ({ ...f, bulan: e.target.value }))}>
                  {BULAN_FULL.map((b, i) => <option key={b} value={i + 1}>{b}</option>)}</select></label>
              {F('tahun', 'Tahun', { inputMode: 'numeric' })}
              {F('program', 'PROGRAM')}{F('kegiatan', 'KEGIATAN')}{F('kro', 'KRO')}{F('ro', 'RO')}
              {F('komponen', 'KOMPONEN')}{F('akun', 'AKUN')}{F('bulan_label', 'BULAN (teks)')}{F('tempat', 'Tempat')}
              {F('tanggal', 'Tanggal tanda tangan', { type: 'date' })}
              {F('bendahara_nama', 'Bendahara Pengeluaran')}{F('bendahara_nip', 'NIP Bendahara')}
              {F('ppk_nama', 'Pejabat Pembuat Komitmen')}{F('ppk_nip', 'NIP PPK')}
            </div>
            <p className="hint">Isian kepala surat disalin dari kegiatan terakhir.</p>
          </div>
        )}
      </Modal>

      <Modal open={!!pform} title={pform?.id ? 'Ubah petugas' : 'Tambah petugas'} onClose={() => setPform(null)}
             footer={<div className="btn-row" style={{ flex: 1 }}>
               {pform?.id && <Button variant="danger-ghost" onClick={deletePetugas}>Hapus</Button>}
               <Button variant="ghost" onClick={() => setPform(null)}>Batal</Button>
               <Button busy={busy} disabled={!pform?.nama?.trim()} onClick={savePetugas}>Simpan</Button></div>}>
        {pform && (
          <div className="form grid2">
            <label className="span2">Akun aplikasi <small className="muted">(mengisi nama &amp; jabatan)</small>
              <AccountPicker people={people} value={pform.user_id}
                onPick={(u) => setPform((f) => ({ ...f, user_id: u?.id || null,
                  nama: u ? (u.full_name || f.nama) : f.nama,
                  jabatan: u ? (u.role === 'pml' ? 'PML' : u.role === 'ppl' ? 'PPL' : f.jabatan) : f.jabatan }))} /></label>
            <label>Nama <small className="muted">(dari akun)</small><input value={pform.nama || ''} readOnly placeholder="Pilih akun aplikasi dulu" /></label>
            <label>Jabatan <small className="muted">(dari akun)</small><input value={pform.jabatan || ''} readOnly placeholder="—" /></label>
            {[['bank', 'Bank'], ['norek', 'No. rekening']].map(([k, l]) => (
              <label key={k}>{l}<input value={pform[k] || ''} inputMode={k === 'norek' ? 'numeric' : undefined} onChange={(e) => setPform((f) => ({ ...f, [k]: e.target.value }))} /></label>
            ))}
          </div>
        )}
      </Modal>

      <Modal open={!!imp} title={`Impor database rekening${imp?.sheet ? ` · sheet "${imp.sheet}"` : ''}`} wide onClose={() => setImp(null)}
             footer={<div className="btn-row" style={{ flex: 1 }}><Button variant="ghost" onClick={() => setImp(null)}>Batal</Button>
               <Button busy={busy} onClick={runImport}>Simpan {imp?.list.filter((x) => !x.error || x.warnOnly).length} petugas</Button></div>}>
        {imp && (
          <>
            <p className="hint" style={{ justifyContent: 'flex-start' }}>Nama yang sudah ada akan diperbarui. Akun aplikasi dicocokkan otomatis dari nama lengkap.</p>
            <div className="table-wrap tall">
              <table className="table compact">
                <thead><tr><th>Nama</th><th>Jabatan</th><th>Bank</th><th>No. rek</th><th>Akun</th><th>Cek</th></tr></thead>
                <tbody>{imp.list.map((x, i) => (
                  <tr key={i} className={x.error && !x.warnOnly ? 'bad' : x.error ? 'warn' : ''}>
                    <td>{x.nama}</td><td>{x.jabatan}</td><td>{x.bank}</td><td className="mono">{maskRek(x.norek)}</td>
                    <td>{x.user_id ? byId[x.user_id]?.username : '—'}</td><td>{x.error || 'OK'}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </>
        )}
      </Modal>
    </Page>
  );
}