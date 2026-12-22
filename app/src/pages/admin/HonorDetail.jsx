import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase, errMsg } from '../../lib/supabase';
import { BULAN_FULL, fmtDate } from '../../lib/period';
import { bruto, neto, terbilangRupiah, exportNominatif, saveTtd } from '../../lib/honorExport';
import { Page, Card, Button, Icon, Loading, Empty, Modal, useToast } from '../../components/ui';
import { rp, maskRek } from './Honor';

const HEAD = [['judul', 'Judul'], ['sk', 'Baris SK'], ['program', 'PROGRAM'], ['kegiatan', 'KEGIATAN'], ['kro', 'KRO'], ['ro', 'RO'], ['komponen', 'KOMPONEN'],
  ['akun', 'AKUN'], ['bulan_label', 'BULAN (teks)'], ['tempat', 'Tempat'], ['tanggal', 'Tanggal tanda tangan'], ['bendahara_nama', 'Bendahara'], ['bendahara_nip', 'NIP Bendahara'],
  ['ppk_nama', 'PPK'], ['ppk_nip', 'NIP PPK']];

const JENIS_LABEL = { ob: 'OB (nilai rata)', dokumen: 'Dokumen', ok: 'OK' };
// Rupiah typed as "150.000", "150,000" or "150000" -> 150000 (integers only).
const rupiah = (v) => Number(String(v ?? '').replace(/\D/g, '')) || 0;

async function suggest(k, items, petugas) {
  if (!k.tahun || !k.bulan) return {};
  const uids = items.map((it) => petugas[it.petugas_id]?.user_id).filter(Boolean);
  if (!uids.length) return {};
  const [nks, up] = await Promise.all([
    supabase.from('nks').select('nks, ppl_id, pml_id'),
    supabase.from('uploads').select('user_id, kind, status, nks, ruta_id, period_part').in('user_id', uids)
      .eq('period_year', k.tahun).eq('period_month', k.bulan).in('kind', ['kunjungan', 'pengawasan', 'surat_tugas']).limit(20000),
  ]);
  const nksCodes = [...new Set((nks.data || []).filter((n) => uids.includes(n.ppl_id) || uids.includes(n.pml_id)).map((n) => n.nks))];
  const ruta = nksCodes.length
    ? await supabase.from('ruta').select('id, nks, active').in('nks', nksCodes).eq('active', true)
    : { data: [] };
  const rutaPerNks = {};
  (ruta.data || []).forEach((r) => { rutaPerNks[r.nks] = (rutaPerNks[r.nks] || 0) + 1; });
  const out = {};
  for (const it of items) {
    const uid = petugas[it.petugas_id]?.user_id;
    if (!uid) continue;
    const mine = (up.data || []).filter((u) => u.user_id === uid);
    const st = mine.find((u) => u.kind === 'surat_tugas');
    const asPpl = (nks.data || []).filter((n) => n.ppl_id === uid).map((n) => n.nks);
    const asPml = (nks.data || []).filter((n) => n.pml_id === uid).map((n) => n.nks);
    let need = 0, ok = 0, label;
    if (asPpl.length) {
      need = asPpl.reduce((a, n) => a + (rutaPerNks[n] || 0) * 3, 0);
      ok = mine.filter((u) => u.kind === 'kunjungan' && u.status === 'approved').length;
      label = 'foto pendataan';
    } else {
      need = asPml.reduce((a, n) => a + (rutaPerNks[n] || 0), 0);
      ok = mine.filter((u) => u.kind === 'pengawasan' && u.status === 'approved').length;
      label = 'foto pengawasan';
    }
    const pct = need ? Math.min(100, Math.round((ok / need) * 100)) : 0;
    out[it.id] = { pct, ok, need, label, st: st?.status || 'none', layak: need > 0 && ok >= need && st?.status === 'approved' };
  }
  return out;
}

// Admin: one honor kegiatan — petugas rows, eligibility, and the Excel nominatif.
export default function HonorDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [k, setK] = useState(null);
  const [items, setItems] = useState(null);
  const [petugas, setPetugas] = useState({});
  const [people, setPeople] = useState({});
  const [head, setHead] = useState(null);
  const [add, setAdd] = useState(null);
  const [exp, setExp] = useState(null);
  const [sug, setSug] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [pph, setPph] = useState('');
  const [delK, setDelK] = useState(false);
  const [dirtyIds, setDirtyIds] = useState(new Set());
  const [confirmNotif, setConfirmNotif] = useState(false);

  async function load() {
    const [a, b, c, d] = await Promise.all([
      supabase.from('honor_kegiatan').select('*').eq('id', id).single(),
      supabase.from('honor_item').select('*').eq('kegiatan_id', id).order('urut').order('id'),
      supabase.from('honor_petugas').select('*').order('nama'),
      supabase.from('profiles').select('id, full_name, username, role'),
    ]);
    if (a.error) { toast(errMsg(a.error), 'err'); return; }
    setK(a.data); setItems(b.data || []); setDirtyIds(new Set());
    setPetugas(Object.fromEntries((c.data || []).map((p) => [p.id, p])));
    setPeople(Object.fromEntries((d.data || []).map((p) => [p.id, p])));
  }
  useEffect(() => { load(); }, [id]); // eslint-disable-line

  const jenis = k?.jenis_pembayaran || 'ob';
  const showVol = jenis !== 'ob';                               // OB is flat (vol = 1)
  const volLabel = jenis === 'dokumen' ? 'Jml dok' : 'Vol';
  const unitLabel = jenis === 'dokumen' ? 'Honor / dok' : jenis === 'ok' ? 'Honor / OK' : 'Honor / OB';
  const showAsal = jenis === 'ok';
  const unitEditable = jenis === 'ok';                           // OK: nilai satuan diisi per petugas
  const missingUnit = unitEditable ? (items || []).filter((it) => !Number(it.honor_ob)).length : 0;

  // Unsaved edits live only in this tab: warn before reload/close and before in-app navigation.
  useEffect(() => {
    if (!dirtyIds.size) return undefined;
    const msg = `${dirtyIds.size} baris honor belum disimpan. Tinggalkan halaman tanpa menyimpan?`;
    const onUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    const onClick = (e) => {   // sidebar / bottom-nav links are <a href="#/…">
      const a = e.target.closest?.('a[href^="#/"]');
      if (a && a.target !== '_blank' && !window.confirm(msg)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => { window.removeEventListener('beforeunload', onUnload); document.removeEventListener('click', onClick, true); };
  }, [dirtyIds.size]);
  const goBack = () => {
    if (dirtyIds.size && !window.confirm(`${dirtyIds.size} baris honor belum disimpan. Tinggalkan halaman tanpa menyimpan?`)) return;
    nav('/honor');
  };

  const rows = useMemo(() => (items || []).map((it) => ({ ...it, p: petugas[it.petugas_id] || {} }))
    .filter((it) => !q || `${it.p.nama} ${it.p.jabatan} ${it.p.bank} ${it.asal_kel || ''} ${it.asal_kec || ''}`.toLowerCase().includes(q.toLowerCase())), [items, petugas, q]);
  const tot = useMemo(() => (items || []).reduce((a, it) => ({ n: a.n + 1, ok: a.ok + (it.eligible ? 1 : 0), b: a.b + bruto(it), p: a.p + (Number(it.pph21) || 0), t: a.t + neto(it), te: a.te + (it.eligible ? neto(it) : 0) }),
    { n: 0, ok: 0, b: 0, p: 0, t: 0, te: 0 }), [items]);

  function patch(it, change) {
    setItems((x) => x.map((y) => (y.id === it.id ? { ...y, ...change } : y)));
    setDirtyIds((d) => { const n = new Set(d); n.add(it.id); return n; });
  }
  function patchMany(list, change) {
    if (!list.length) return;
    const ids = new Set(list.map((x) => x.id));
    setItems((x) => x.map((y) => (ids.has(y.id) ? { ...y, ...(typeof change === 'function' ? change(y) : change) } : y)));
    setDirtyIds((d) => { const n = new Set(d); ids.forEach((id2) => n.add(id2)); return n; });
  }
  const linkedUids = useMemo(() => [...new Set((items || []).map((it) => petugas[it.petugas_id]?.user_id).filter(Boolean))], [items, petugas]);
  const unlinkedCount = useMemo(() => (items || []).filter((it) => !petugas[it.petugas_id]?.user_id).length, [items, petugas]);

  // Write every edited row in one request. Upsert on the primary key (id) — every row here
  // already exists, so this never depends on a composite unique index.
  async function persistDirty() {
    const toSave = (items || []).filter((it) => dirtyIds.has(it.id)).map((it) => ({
      id: it.id,
      kegiatan_id: it.kegiatan_id,
      petugas_id: it.petugas_id,
      urut: it.urut,
      honor_ob: Number(it.honor_ob) || 0,
      volume: Number(it.volume) || 0,
      pph21: Number(it.pph21) || 0,
      eligible: !!it.eligible,
      asal_kel: it.asal_kel || null,
      asal_kec: it.asal_kec || null,
    }));
    if (toSave.length) {
      const { error } = await supabase.from('honor_item').upsert(toSave, { onConflict: 'id' });
      if (error) throw error;
    }
    setDirtyIds(new Set());
    return toSave.length;
  }

  async function saveAll(sendNotif = false) {
    setBusy(true);
    try {
      const saved = await persistDirty();
      if (sendNotif) {
        if (!linkedUids.length) {
          toast('Perubahan disimpan, tetapi tidak ada petugas yang terhubung ke akun aplikasi.', 'err');
        } else {
          const { data: sent, error: nErr } = await supabase.rpc('notify_honor', {
            p_kegiatan_id: Number(id),
            p_user_ids: linkedUids,
            p_message: `Honor "${k.judul}" sedang dalam proses pencairan.`,
          });
          if (nErr) throw nErr;
          toast(`${saved ? `${saved} baris disimpan & ` : ''}Notifikasi dikirim ke ${sent || linkedUids.length} petugas`, 'ok');
        }
      } else {
        toast(saved ? `${saved} baris perubahan disimpan` : 'Tidak ada perubahan untuk disimpan', 'ok');
      }
      setConfirmNotif(false);
    } catch (e) {
      toast(errMsg(e), 'err');
    }
    setBusy(false);
  }
  async function remove(it) {
    const { error } = await supabase.from('honor_item').delete().eq('id', it.id);
    if (error) return toast(errMsg(error), 'err');
    setItems((x) => x.filter((y) => y.id !== it.id));
    setDirtyIds((d) => { if (!d.has(it.id)) return d; const n = new Set(d); n.delete(it.id); return n; });
  }

  // ---------- add petugas ----------
  const inKeg = new Set((items || []).map((it) => it.petugas_id));
  function openAdd() {
    const want = (k.jabatan || '').toLowerCase();
    const cand = Object.values(petugas).filter((p) => !inKeg.has(p.id));
    setAdd({ cand, sel: new Set(cand.filter((p) => !want || String(p.jabatan || '').toLowerCase() === want).map((p) => p.id)), q: '' });
  }
  async function runAdd() {
    setBusy(true);
    try {
      const saved = await persistDirty();   // keep unsaved edits — load() below refetches everything
      const start = (items || []).reduce((a, it) => Math.max(a, it.urut || 0), 0);
      const list = add.cand.filter((p) => add.sel.has(p.id)).map((p, i) => ({
        kegiatan_id: Number(id), petugas_id: p.id, urut: start + i + 1, honor_ob: Number(k.honor_ob) || 0, volume: 1, pph21: 0,
      }));
      const { error } = await supabase.from('honor_item').insert(list);
      if (error) throw error;
      setAdd(null);
      toast(`${list.length} petugas ditambahkan${saved ? ` · ${saved} perubahan ikut disimpan` : ''}`, 'ok');
      await load();
    } catch (e) { toast(errMsg(e), 'err'); }
    setBusy(false);
  }

  async function saveHead() {
    setBusy(true);
    try {
      const saved = await persistDirty();   // keep unsaved edits — load() below refetches everything
      const j = head.jenis_pembayaran || 'ob';
      const row = { ...head, honor_ob: Number(head.honor_ob) || 0, tahun: Number(head.tahun) || null, bulan: Number(head.bulan) || null, tanggal: head.tanggal || null, jenis_pembayaran: j };
      delete row.id; delete row.created_at;
      const { error } = await supabase.from('honor_kegiatan').update(row).eq('id', id);
      if (error) throw error;
      // OB & Dokumen: one shared unit value for everyone (OB also flat: vol = 1).
      // OK: the unit value is per petugas, so leave the rows alone.
      if (j !== 'ok') {
        const upd = { honor_ob: Number(head.honor_ob) || 0 };
        if (j === 'ob') upd.volume = 1;
        const r = await supabase.from('honor_item').update(upd).eq('kegiatan_id', id);
        if (r.error) throw r.error;
      }
      saveTtd(row);
      setHead(null);
      if (saved) toast(`${saved} perubahan baris ikut disimpan`, 'ok');
      await load();
    } catch (e) { toast(errMsg(e), 'err'); }
    setBusy(false);
  }
  async function deleteKegiatan() {
    const { error } = await supabase.from('honor_kegiatan').delete().eq('id', id);
    if (error) return toast(errMsg(error), 'err');
    nav('/honor', { replace: true });
  }
  async function runSuggest() {
    setBusy(true);
    try { setSug(await suggest(k, items, petugas)); } catch (e) { toast(errMsg(e), 'err'); }
    setBusy(false);
  }
  async function doExport() {
    setBusy(true);
    try {
      await persistDirty();   // the Excel must match what is stored
      const list = (items || []).map((it) => { const p = petugas[it.petugas_id] || {}; return { ...it, nama: p.nama, bank: p.bank, norek: p.norek }; });
      const r = await exportNominatif(k, list, exp);
      toast(`Excel dibuat: ${r.rows} petugas, ${r.sheets} sheet`, 'ok'); setExp(null);
    } catch (e) { toast(`Gagal membuat Excel: ${errMsg(e)}`, 'err'); }
    setBusy(false);
  }

  if (!k || !items) return <Page title="Honor" back={() => nav('/honor')}><Loading /></Page>;
  const missingBank = (items || []).filter((it) => !petugas[it.petugas_id]?.bank || !petugas[it.petugas_id]?.norek).length;
  return (
    <Page title={k.judul} back={goBack} wide
          subtitle={`${JENIS_LABEL[jenis]} · ${k.jabatan || 'Semua petugas'} · bulan kerja ${k.bulan ? BULAN_FULL[k.bulan - 1] : '—'} ${k.tahun || ''}${k.tanggal ? ` · ttd ${fmtDate(k.tanggal)}` : ''}`}
          actions={<>
            <Button variant="ghost" icon="edit" onClick={() => setHead({ ...k })}>Kepala surat</Button>
            <Button icon="download" disabled={!items.length} onClick={() => setExp({ onlyEligible: false, byBank: true })}>Excel nominatif</Button></>}>
      <div className="kpis">
        <Card className="kpi"><span>Petugas</span><b>{tot.n}</b><em>{tot.ok} ditandai layak dicairkan</em></Card>
        <Card className="kpi"><span>Jumlah bruto</span><b className="kpi-sm">{rp(tot.b)}</b><em>PPh 21 {rp(tot.p)}</em></Card>
        <Card className="kpi"><span>Jumlah diterima</span><b className="kpi-sm">{rp(tot.t)}</b><em>{terbilangRupiah(tot.t)}</em></Card>
        <Card className={`kpi ${missingBank ? 'kpi-alert' : ''}`}><span>Yang layak saja</span><b className="kpi-sm">{rp(tot.te)}</b>
          <em>{missingBank ? <span className="t-err">{missingBank} petugas tanpa rekening</span> : 'Rekening lengkap'}</em></Card>
      </div>

      <div className="toolbar">
        <Button variant="ghost" icon="plus" onClick={openAdd}>Tambah petugas</Button>
        <Button variant="ghost" icon="shield" busy={busy && !exp} onClick={runSuggest} disabled={!items.length}>Saran kelayakan</Button>
        {sug && <Button variant="ghost" icon="check" onClick={() => patchMany(items.filter((it) => sug[it.id]), (it) => ({ eligible: !!sug[it.id]?.layak }))}>Terapkan saran</Button>}
        <span className="inline-field">PPh 21 <input value={pph} onChange={(e) => setPph(e.target.value)} placeholder="%" inputMode="decimal" />%
          <Button variant="ghost" disabled={pph === ''} onClick={() => patchMany(items, (it) => ({ pph21: Math.round(bruto(it) * (Number(pph.replace(',', '.')) || 0) / 100) }))}>Terapkan</Button></span>
        <div className="search"><Icon name="search" size={18} /><input placeholder="Cari nama, jabatan, bank…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <div className="toolbar" style={{ marginTop: 8, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div className="hint" style={{ margin: 0, justifyContent: 'flex-start' }}>
          {dirtyIds.size > 0
            ? <span className="t-warn"><b>{dirtyIds.size} baris</b> belum disimpan.</span>
            : <span>Semua perubahan sudah tersimpan.</span>}
        </div>
        <div className="btn-row">
          <Button variant="ghost" icon="check" busy={busy} disabled={!dirtyIds.size} onClick={() => saveAll(false)}>Simpan Saja</Button>
          <Button icon="send" busy={busy} disabled={!items.length} onClick={() => setConfirmNotif(true)}>Simpan dan Kirim Notifikasi</Button>
        </div>
      </div>
      <p className="hint" style={{ justifyContent: 'flex-start' }}>{unitEditable
        ? <>Nilai satuan ({unitLabel}) <b>diisi per petugas</b> di tabel. Nilai di Kepala surat (opsional) hanya dipakai sebagai nilai awal untuk petugas yang baru ditambahkan. Bruto = nilai satuan × vol. Isi asal kel/kampung &amp; kecamatan per petugas.
            {missingUnit > 0 && <span className="t-warn"> <b>{missingUnit} petugas</b> belum diisi nilai satuan.</span>}</>
        : <>Nilai satuan ({unitLabel}) disetel sekali di <b>Kepala surat</b> dan berlaku untuk semua petugas. Bruto = nilai satuan × {showVol ? volLabel.toLowerCase() : '1'}.</>}</p>
      {sug && <p className="hint" style={{ justifyContent: 'flex-start' }}>Saran: layak bila semua foto {k.jabatan === 'PML' ? 'pengawasan' : 'pendataan'} bulan {BULAN_FULL[(k.bulan || 1) - 1]} disetujui dan surat tugas bulan itu disetujui. Petugas yang belum terhubung ke akun aplikasi tidak bisa dinilai.</p>}

      {!items.length ? <Empty icon="users" title="Belum ada petugas">Klik “Tambah petugas” untuk mengambil dari database rekening.</Empty> : (
        <Card className="table-card">
          <div className="table-wrap tall honor-wrap">
            <table className="table compact honor-table">
              <thead><tr><th>No</th><th>Nama</th><th className="num">{unitLabel}</th>{showVol && <th className="num">{volLabel}</th>}<th className="num">Bruto</th><th className="num">PPh 21</th>
                <th className="num">Diterima</th><th>Bank / rekening</th>{showAsal && <><th>Asal kel/kampung</th><th>Asal kecamatan</th></>}<th>{sug ? 'Layak · saran' : 'Layak'}</th><th /></tr></thead>
              <tbody>
                {rows.map((it, i) => (
                  <tr key={it.id} className={!it.p.norek ? 'bad' : ''}>
                    <td className="num">{i + 1}</td>
                    <td><b>{it.p.nama}</b><small className="block muted">{it.p.jabatan}</small></td>
                    <td className="num">{unitEditable
                      ? <input className={`cellin num${Number(it.honor_ob) ? '' : ' need'}`} defaultValue={Number(it.honor_ob) || ''} key={`h${it.id}${it.honor_ob}`}
                               inputMode="numeric" placeholder="isi" onBlur={(e) => { const v = rupiah(e.target.value); if (v !== (Number(it.honor_ob) || 0)) patch(it, { honor_ob: v }); }} />
                      : Number(it.honor_ob).toLocaleString('id-ID')}</td>
                    {showVol && <td><input className="cellin num sm" defaultValue={it.volume} key={`v${it.id}${it.volume}`} inputMode="decimal"
                               onBlur={(e) => Number(e.target.value.replace(',', '.')) !== Number(it.volume) && patch(it, { volume: Number(e.target.value.replace(',', '.')) || 0 })} /></td>}
                    <td className="num">{bruto(it).toLocaleString('id-ID')}</td>
                    <td><input className="cellin num" defaultValue={it.pph21} key={`p${it.id}${it.pph21}`} inputMode="numeric"
                               onBlur={(e) => { const v = rupiah(e.target.value); if (v !== (Number(it.pph21) || 0)) patch(it, { pph21: v }); }} /></td>
                    <td className="num"><b>{neto(it).toLocaleString('id-ID')}</b></td>
                    <td>{it.p.bank || <span className="t-err">tanpa bank</span>}<small className="block mono muted">{maskRek(it.p.norek)}</small></td>
                    {showAsal && <>
                      <td><input className="cellin" defaultValue={it.asal_kel || ''} key={`ak${it.id}${it.asal_kel}`} onBlur={(e) => e.target.value !== (it.asal_kel || '') && patch(it, { asal_kel: e.target.value || null })} /></td>
                      <td><input className="cellin" defaultValue={it.asal_kec || ''} key={`ac${it.id}${it.asal_kec}`} onBlur={(e) => e.target.value !== (it.asal_kec || '') && patch(it, { asal_kec: e.target.value || null })} /></td>
                    </>}
                    <td><div className="layak-cell"><input type="checkbox" className="bigcheck" checked={it.eligible} onChange={(e) => patch(it, { eligible: e.target.checked })} />
                      {sug && (sug[it.id] ? <span className={`chip chip-${sug[it.id].layak ? 'ok' : sug[it.id].pct >= 80 ? 'warn' : 'err'}`}
                                                title={`${sug[it.id].ok}/${sug[it.id].need} ${sug[it.id].label} disetujui · surat tugas: ${sug[it.id].st}`}>{sug[it.id].pct}%{sug[it.id].st === 'approved' ? '' : ' · ST'}</span>
                        : <small className="muted">tanpa akun</small>)}</div></td>
                    <td className="row-actions"><button className="icon-btn" title="Keluarkan" onClick={() => remove(it)}><Icon name="x" size={16} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <div className="btn-row mt" style={{ maxWidth: 260 }}><Button variant="danger-ghost" onClick={() => setDelK(true)}>Hapus kegiatan ini</Button></div>

      <Modal open={!!add} title="Tambah petugas dari database" wide onClose={() => setAdd(null)}
             footer={<div className="btn-row" style={{ flex: 1 }}><Button variant="ghost" onClick={() => setAdd(null)}>Batal</Button>
               <Button busy={busy} disabled={!add?.sel.size} onClick={runAdd}>Tambah {add?.sel.size || 0} petugas</Button></div>}>
        {add && (!add.cand.length ? <Empty icon="users" title="Semua petugas sudah masuk">Tambah petugas baru di Database rekening.</Empty> : (
          <>
            <div className="toolbar">
              {['PPL', 'PML'].map((j) => <Button key={j} variant="ghost" onClick={() => setAdd((a) => ({ ...a, sel: new Set(a.cand.filter((p) => String(p.jabatan || '').toUpperCase() === j).map((p) => p.id)) }))}>Pilih semua {j}</Button>)}
              <Button variant="ghost" onClick={() => setAdd((a) => ({ ...a, sel: new Set() }))}>Kosongkan</Button>
              <div className="search"><Icon name="search" size={18} /><input value={add.q} placeholder="Cari…" onChange={(e) => setAdd((a) => ({ ...a, q: e.target.value }))} /></div>
            </div>
            <div className="table-wrap tall">
              <table className="table compact">
                <thead><tr><th /><th>Nama</th><th>Jabatan</th><th>Bank</th></tr></thead>
                <tbody>{add.cand.filter((p) => !add.q || p.nama.toLowerCase().includes(add.q.toLowerCase())).map((p) => (
                  <tr key={p.id} className="click" onClick={() => setAdd((a) => { const s = new Set(a.sel); s.has(p.id) ? s.delete(p.id) : s.add(p.id); return { ...a, sel: s }; })}>
                    <td><input type="checkbox" readOnly checked={add.sel.has(p.id)} /></td><td>{p.nama}</td><td>{p.jabatan}</td><td>{p.bank || <span className="t-err">kosong</span>}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </>
        ))}
      </Modal>

      <Modal open={!!exp} title="Unduh Excel nominatif" onClose={() => setExp(null)}
             footer={<div className="btn-row" style={{ flex: 1 }}><Button variant="ghost" onClick={() => setExp(null)}>Batal</Button>
               <Button icon="download" busy={busy} onClick={doExport}>Unduh .xlsx</Button></div>}>
        {exp && (
          <div className="form">
            <label className="check"><input type="checkbox" checked={exp.onlyEligible} onChange={(e) => setExp((x) => ({ ...x, onlyEligible: e.target.checked }))} /> Hanya petugas yang ditandai layak ({tot.ok})</label>
            <label className="check"><input type="checkbox" checked={exp.byBank} onChange={(e) => setExp((x) => ({ ...x, byBank: e.target.checked }))} /> Sheet terpisah per bank</label>
            <p className="hint" style={{ justifyContent: 'flex-start' }}>Rumus bruto, diterima, dan jumlah tetap aktif di Excel.</p>
          </div>
        )}
      </Modal>

      <Modal open={!!head} title="Kepala surat & tanda tangan" wide onClose={() => setHead(null)}
             footer={<div className="btn-row" style={{ flex: 1 }}><Button variant="ghost" onClick={() => setHead(null)}>Batal</Button><Button busy={busy} onClick={saveHead}>Simpan</Button></div>}>
        {head && (
          <div className="form grid2">
            {HEAD.map(([key, l]) => <label key={key} className={key === 'judul' || key === 'sk' ? 'span2' : ''}>{l}
              <input type={key === 'tanggal' ? 'date' : 'text'} value={head[key] || ''} onChange={(e) => setHead((h) => ({ ...h, [key]: e.target.value }))} /></label>)}
            <label>Petugas<select value={head.jabatan || ''} onChange={(e) => setHead((h) => ({ ...h, jabatan: e.target.value || null }))}>
              <option value="PPL">PPL</option><option value="PML">PML</option><option value="">Semua</option></select></label>
            <label>Jenis pembayaran<select value={head.jenis_pembayaran || 'ob'} onChange={(e) => setHead((h) => ({ ...h, jenis_pembayaran: e.target.value }))}>
              <option value="ob">OB — nilai rata</option><option value="dokumen">Dokumen</option><option value="ok">OK</option></select></label>
            <label>{(head.jenis_pembayaran || 'ob') === 'ok' ? 'Nilai satuan awal (Rp) — opsional' : 'Nilai satuan (Rp)'}
              <input value={head.honor_ob || ''} inputMode="numeric" placeholder={(head.jenis_pembayaran || 'ob') === 'ok' ? 'Kosongkan, isi per petugas' : ''}
                     onChange={(e) => setHead((h) => ({ ...h, honor_ob: e.target.value }))} /></label>
            <label>Bulan kerja<select value={head.bulan || ''} onChange={(e) => setHead((h) => ({ ...h, bulan: e.target.value }))}>
              {BULAN_FULL.map((b, i) => <option key={b} value={i + 1}>{b}</option>)}</select></label>
            <label>Tahun<input value={head.tahun || ''} inputMode="numeric" onChange={(e) => setHead((h) => ({ ...h, tahun: e.target.value }))} /></label>
            {jenis === 'ok' && (head.jenis_pembayaran || 'ob') !== 'ok' && (
              <p className="hint t-warn span2" style={{ justifyContent: 'flex-start', margin: 0 }}>Mengganti dari OK: nilai satuan per petugas akan diseragamkan ke nilai di atas.</p>
            )}
          </div>
        )}
      </Modal>
      <Modal open={confirmNotif} title="Kirim notifikasi honor?" onClose={() => setConfirmNotif(false)}
             footer={<div className="btn-row" style={{ flex: 1 }}>
               <Button variant="ghost" onClick={() => setConfirmNotif(false)}>Batal</Button>
               <Button icon="send" busy={busy} onClick={() => saveAll(true)}>Ya, Simpan &amp; Kirim</Button>
             </div>}>
        <p>Semua perubahan honor ({dirtyIds.size} baris belum disimpan) akan disimpan sekaligus, lalu notifikasi bahwa honor sedang diproses akan dikirim ke <b>{linkedUids.length} petugas</b> (PPL/PML) yang terhubung ke akun aplikasi.</p>
        {unlinkedCount > 0 && <p className="hint t-warn" style={{ justifyContent: 'flex-start' }}>{unlinkedCount} petugas belum terhubung ke akun aplikasi dan tidak akan menerima notifikasi.</p>}
        {missingUnit > 0 && <p className="hint t-warn" style={{ justifyContent: 'flex-start' }}>{missingUnit} petugas belum diisi nilai satuan (Rp 0).</p>}
      </Modal>
      <Modal open={delK} title="Hapus kegiatan honor?" onClose={() => setDelK(false)}
             footer={<div className="btn-row" style={{ flex: 1 }}><Button variant="ghost" onClick={() => setDelK(false)}>Batal</Button><Button variant="danger" onClick={deleteKegiatan}>Hapus</Button></div>}>
        <p>Kegiatan <b>{k.judul}</b> dan {items.length} baris petugasnya akan dihapus. Database rekening tidak terpengaruh.</p>
      </Modal>
    </Page>
  );
}