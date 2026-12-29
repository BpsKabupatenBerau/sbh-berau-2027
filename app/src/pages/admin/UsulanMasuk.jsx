import { useEffect, useMemo, useState } from 'react';
import { supabase, errMsg } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { downloadCsv } from '../../lib/excel';
import { fmtDateTime } from '../../lib/period';
import { Page, Card, Button, Icon, Loading, Empty, Modal, useToast, usePaged, Pager } from '../../components/ui';

const STATUS = { menunggu: ['Menunggu', 'warn'], disetujui: ['Disetujui', 'ok'], ditolak: ['Ditolak', 'err'] };
const MASTER = 'Sudah ada di master';
const REASONS = [MASTER, 'Duplikat usulan', 'Tidak sesuai komoditas/kelompok', 'Nama tidak jelas', 'Bukan pengeluaran rumah tangga'];
const statusOf = (r) => r.status || 'menunggu';

export function UsulanStatus({ r, small }) {
  const s = statusOf(r);
  const [label, tone] = STATUS[s] || STATUS.menunggu;
  return (
    <>
      <span className={`chip chip-${tone}`}>{label}</span>
      {s === 'disetujui' && (r.kode_usulan
        ? <small className="block">Kode <b className="mono">{r.kode_usulan}</b></small>
        : <small className="block t-warn">Kode belum diisi</small>)}
      {s === 'ditolak' && <>
        {r.alasan_tolak && <small className="block">{r.alasan_tolak}</small>}
        {r.kode_benar && <small className="block">Kode yang benar: <b className="mono">{r.kode_benar}</b></small>}
      </>}
      {!small && r.reviewed_at && s !== 'menunggu' && <small className="block muted">{fmtDateTime(r.reviewed_at)}</small>}
    </>
  );
}

// Admin: every usulan from the PMLs — review (approve with kode / reject with reason), filter, export, delete.
export default function UsulanMasuk() {
  const toast = useToast();
  const { uid } = useAuth();
  const [rows, setRows] = useState(null);
  const [status, setStatus] = useState('menunggu');
  const [jenis, setJenis] = useState('all');
  const [q, setQ] = useState('');
  const [del, setDel] = useState(null);
  const [approve, setApprove] = useState(null);   // { r, kode, edit }  edit = only change the kode of an approved usulan
  const [reject, setReject] = useState(null);     // { r, chip, alasan, kode }
  const [busy, setBusy] = useState(false);

  async function load() {
    const { data, error } = await supabase.from('usulan').select('*').order('created_at', { ascending: false }).limit(5000);
    if (error) { toast(errMsg(error), 'err'); setRows([]); return; }
    setRows(data);
  }
  useEffect(() => { load(); }, []); // eslint-disable-line

  const counts = useMemo(() => {
    const c = { menunggu: 0, disetujui: 0, ditolak: 0, all: 0 };
    (rows || []).forEach((r) => { c[statusOf(r)] += 1; c.all += 1; });
    return c;
  }, [rows]);
  const list = useMemo(() => (rows || [])
    .filter((r) => status === 'all' || statusOf(r) === status)
    .filter((r) => jenis === 'all' || r.jenis === jenis)
    .filter((r) => !q || `${r.usulan} ${r.nama_komoditas} ${r.kelompok} ${r.nks} ${r.nama_pml} ${r.kode_usulan || ''} ${r.kode_benar || ''} ${r.alasan_tolak || ''}`
      .toLowerCase().includes(q.toLowerCase())), [rows, status, jenis, q]);
  const pg = usePaged(list);

  function exportCsv() {
    downloadCsv(`usulan-komoditas-${new Date().toISOString().slice(0, 10)}.csv`, list.map((r) => ({
      Tanggal: fmtDateTime(r.created_at), Triwulan: r.triwulan, NKS: r.nks, Kelurahan: r.kelurahan, SLS: r.sls, Sub: r.sub,
      PML: r.nama_pml, PPL: r.nama_ppl, Jenis: r.jenis === 'kualitas_baru' ? 'Kualitas baru' : 'Komoditas baru',
      'Kode Kelompok': r.kelompok_kode, Kelompok: r.kelompok, 'Kode Komoditas': r.kode_komoditas || '', 'Nama Komoditas': r.nama_komoditas || '',
      Usulan: r.usulan, Status: STATUS[statusOf(r)][0], 'Kode Usulan': r.kode_usulan || '',
      'Alasan Ditolak': r.alasan_tolak || '', 'Kode yang Benar': r.kode_benar || '', Direview: r.reviewed_at ? fmtDateTime(r.reviewed_at) : '',
    })));
  }

  async function save(r, patch, msg) {
    setBusy(true);
    const { error } = await supabase.from('usulan').update(patch).eq('id', r.id);
    setBusy(false);
    if (error) { toast(errMsg(error), 'err'); return false; }
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, ...patch } : x)));
    toast(msg, 'ok');
    return true;
  }
  const stamp = () => ({ reviewed_by: uid, reviewed_at: new Date().toISOString() });

  async function doApprove() {
    const kode = approve.kode.trim() || null;
    const ok = approve.edit
      ? await save(approve.r, { kode_usulan: kode }, kode ? 'Kode usulan disimpan' : 'Kode usulan dikosongkan')
      : await save(approve.r, { status: 'disetujui', kode_usulan: kode, alasan_tolak: null, kode_benar: null, ...stamp() },
        kode ? 'Usulan disetujui · kode disimpan' : 'Usulan disetujui · kode bisa diisi nanti');
    if (ok) setApprove(null);
  }
  async function doReject() {
    const alasan = reject.alasan.trim();
    const kode = reject.kode.trim() || null;
    if (!alasan) return toast('Pilih atau tulis alasan penolakan', 'err');
    if (reject.chip === MASTER && !kode) return toast('Isi kode yang benar dari master', 'err');
    const ok = await save(reject.r, { status: 'ditolak', alasan_tolak: alasan, kode_benar: kode, kode_usulan: null, ...stamp() }, 'Usulan ditolak');
    if (ok) setReject(null);
  }
  async function undo(r) {
    if (!window.confirm(`Kembalikan “${r.usulan}” ke Menunggu? Kode dan alasan yang sudah diisi akan dihapus.`)) return;
    await save(r, { status: 'menunggu', kode_usulan: null, alasan_tolak: null, kode_benar: null, reviewed_by: null, reviewed_at: null }, 'Dikembalikan ke Menunggu');
  }
  async function remove() {
    const { error } = await supabase.from('usulan').delete().eq('id', del.id);
    if (error) return toast(errMsg(error), 'err');
    setRows((r) => r.filter((x) => x.id !== del.id)); setDel(null); toast('Usulan dihapus', 'ok');
  }
  const openReject = (r) => setReject({
    r, chip: REASONS.includes(r.alasan_tolak) ? r.alasan_tolak : '', alasan: r.alasan_tolak || '', kode: r.kode_benar || '',
  });
  const pickChip = (c) => setReject((x) => (x.chip === c
    ? { ...x, chip: '', alasan: x.alasan === c ? '' : x.alasan }
    : { ...x, chip: c, alasan: !x.alasan || REASONS.includes(x.alasan) ? c : x.alasan }));

  const context = (r) => (
    <div className="usl-ctx">
      <b>{r.usulan}</b>
      <small className="block muted">
        {r.jenis === 'kualitas_baru' ? <>Kualitas baru · {r.nama_komoditas} <span className="mono">{r.kode_komoditas}</span></>
          : <>Komoditas baru · {r.kelompok} <span className="mono">{r.kelompok_kode}</span></>}
        {' '}· NKS {r.nks} · {r.nama_pml}
      </small>
    </div>
  );

  return (
    <Page title="Usulan Komoditas" subtitle={rows ? `${counts.menunggu} menunggu · ${rows.length} usulan dari PML` : ' '} wide
          actions={<Button variant="ghost" icon="download" onClick={exportCsv} disabled={!list.length}>Unduh CSV</Button>}>
      <div className="seg seg-tabs">
        {[['menunggu', 'Menunggu'], ['disetujui', 'Disetujui'], ['ditolak', 'Ditolak'], ['all', 'Semua']].map(([k, l]) => (
          <button key={k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l} <small>({counts[k]})</small></button>
        ))}
      </div>
      <div className="toolbar">
        <div className="seg">{[['all', 'Semua jenis'], ['komoditas_baru', 'Komoditas baru'], ['kualitas_baru', 'Kualitas baru']].map(([k, l]) =>
          <button key={k} className={jenis === k ? 'on' : ''} onClick={() => setJenis(k)}>{l}</button>)}</div>
        <div className="search"><Icon name="search" size={18} /><input placeholder="Cari usulan, komoditas, NKS, PML, kode…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>

      {!rows ? <Loading /> : !list.length ? <Empty icon="send" title={status === 'menunggu' ? 'Tidak ada usulan yang menunggu' : 'Belum ada usulan'} /> : (
        <Card className="table-card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Usulan</th><th>Jenis</th><th>Komoditas / Kelompok</th><th>NKS</th><th>PML</th><th>Waktu</th><th>Status</th><th /></tr></thead>
              <tbody>
                {pg.slice.map((r) => {
                  const s = statusOf(r);
                  return (
                    <tr key={r.id} className={s === 'ditolak' ? 'dim' : ''}>
                      <td><b>{r.usulan}</b></td>
                      <td>{r.jenis === 'kualitas_baru' ? 'Kualitas' : 'Komoditas'}</td>
                      <td>{r.jenis === 'kualitas_baru' ? <>{r.nama_komoditas}<small className="block muted mono">{r.kode_komoditas}</small></> : <>{r.kelompok}<small className="block muted mono">{r.kelompok_kode}</small></>}</td>
                      <td className="mono">{r.nks}<small className="block muted">{r.kelurahan}</small></td>
                      <td>{r.nama_pml}</td>
                      <td>{fmtDateTime(r.created_at)}<small className="block muted">TW {r.triwulan}</small></td>
                      <td style={{ minWidth: 150 }}><UsulanStatus r={r} /></td>
                      <td className="row-actions usl-act">
                        {s === 'menunggu' && <>
                          <Button variant="ok" icon="check" onClick={() => setApprove({ r, kode: '', edit: false })}>Setujui</Button>
                          <Button variant="danger-ghost" onClick={() => openReject(r)}>Tolak</Button>
                        </>}
                        {s === 'disetujui' && <>
                          <Button variant="ghost" icon="edit" onClick={() => setApprove({ r, kode: r.kode_usulan || '', edit: true })}>{r.kode_usulan ? 'Ubah kode' : 'Isi kode'}</Button>
                          <button className="linkish" onClick={() => undo(r)}>Batalkan</button>
                        </>}
                        {s === 'ditolak' && <>
                          <Button variant="ghost" icon="edit" onClick={() => openReject(r)}>Ubah</Button>
                          <button className="linkish" onClick={() => undo(r)}>Batalkan</button>
                        </>}
                        <button className="icon-btn danger" title="Hapus" onClick={() => setDel(r)}><Icon name="x" size={18} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager {...pg} />
        </Card>
      )}

      {/* Approve (or change the kode of an approved usulan) */}
      <Modal open={!!approve} title={approve?.edit ? 'Kode usulan' : 'Setujui usulan'} onClose={() => !busy && setApprove(null)}
             footer={<div className="btn-row" style={{ flex: 1 }}>
               <Button variant="ghost" onClick={() => setApprove(null)}>Batal</Button>
               <Button variant={approve?.edit ? 'primary' : 'ok'} icon="check" busy={busy} onClick={doApprove}>{approve?.edit ? 'Simpan kode' : 'Setujui'}</Button></div>}>
        {approve && (
          <div className="form">
            {context(approve.r)}
            <label>Kode usulan <small className="muted">(boleh dikosongkan, isi nanti)</small>
              <input className="mono" autoFocus value={approve.kode} maxLength={30}
                     placeholder={approve.r.jenis === 'kualitas_baru' ? `mis. ${approve.r.kode_komoditas || ''}…` : `mis. ${approve.r.kelompok_kode || ''}…`}
                     onChange={(e) => setApprove((x) => ({ ...x, kode: e.target.value }))}
                     onKeyDown={(e) => { if (e.key === 'Enter') doApprove(); }} /></label>
          </div>
        )}
      </Modal>

      {/* Reject: reason required; "Sudah ada di master" also needs the correct kode */}
      <Modal open={!!reject} title="Tolak usulan" onClose={() => !busy && setReject(null)}
             footer={<div className="btn-row" style={{ flex: 1 }}>
               <Button variant="ghost" onClick={() => setReject(null)}>Batal</Button>
               <Button variant="danger" busy={busy} disabled={!reject?.alasan.trim() || (reject?.chip === MASTER && !reject?.kode.trim())} onClick={doReject}>Tolak usulan</Button></div>}>
        {reject && (
          <div className="form">
            {context(reject.r)}
            <div>
              <div className="lbl">Alasan</div>
              <div className="reasons">{REASONS.map((c) => <button key={c} type="button" className={reject.chip === c ? 'on' : ''} onClick={() => pickChip(c)}>{c}</button>)}</div>
            </div>
            <label>Keterangan alasan
              <textarea rows={2} value={reject.alasan} placeholder="Pilih alasan di atas atau tulis sendiri"
                        onChange={(e) => setReject((x) => ({ ...x, alasan: e.target.value }))} /></label>
            <label>Kode yang benar <small className={reject.chip === MASTER ? 't-err' : 'muted'}>{reject.chip === MASTER ? '(wajib)' : '(opsional)'}</small>
              <input className="mono" value={reject.kode} maxLength={30} placeholder="Kode komoditas/kualitas di master"
                     onChange={(e) => setReject((x) => ({ ...x, kode: e.target.value }))} /></label>
            <p className="hint" style={{ justifyContent: 'flex-start', margin: 0 }}>PML akan melihat alasan dan kode yang benar di halaman Usulan.</p>
          </div>
        )}
      </Modal>

      <Modal open={!!del} title="Hapus usulan?" onClose={() => setDel(null)}
             footer={<><Button variant="ghost" onClick={() => setDel(null)}>Batal</Button><Button variant="danger" onClick={remove}>Hapus</Button></>}>
        <p>“{del?.usulan}” dari {del?.nama_pml} akan dihapus.</p>
      </Modal>
    </Page>
  );
}
