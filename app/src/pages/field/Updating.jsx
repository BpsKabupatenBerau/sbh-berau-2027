import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, errMsg } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { ymNow, triwulanOf, TRIWULAN, fmtDateTime } from '../../lib/period';
import { compressImage, getPosition } from '../../lib/media';
import { submitUpload } from '../../lib/uploads';
import { Page, Card, Icon, Chip, Spinner, Loading, Empty, GoButton, SignedImg, Modal, useToast } from '../../components/ui';
import { loadUpdating, latestUpdatingQuarter } from '../ppl/data';

// Tahap updating (pemutakhiran) sebelum pencacahan: PPL/PML melihat 30 ruta per NKS
// untuk triwulan terpilih (lihat + rute), dan mengunggah 2 foto pemutakhiran per NKS.
export default function Updating() {
  const toast = useToast();
  const { uid } = useAuth();
  const now = ymNow();
  const [per, setPer] = useState({ year: now.year, tw: triwulanOf(now.month) });
  const [inited, setInited] = useState(false);
  const [rows, setRows] = useState(null);
  const [pem, setPem] = useState({});   // nks -> { [slot]: upload }

  useEffect(() => {
    (async () => {
      try { const q = await latestUpdatingQuarter(); if (q) setPer({ year: q.tahun, tw: q.triwulan }); } catch { /* pakai default */ }
      setInited(true);
    })();
  }, []);

  async function load() {
    setRows(null);
    try { const r = await loadUpdating(per.year, per.tw); setRows(r.rows); }
    catch (e) { toast(errMsg(e), 'err'); setRows([]); }
  }
  async function loadPem() {
    const { data } = await supabase.from('uploads').select('*').eq('kind', 'pemutakhiran').eq('user_id', uid)
      .eq('period_year', per.year).eq('period_month', per.tw);
    const m = {}; (data || []).forEach((u) => { (m[u.nks] ||= {})[u.period_part] = u; });
    setPem(m);
  }
  useEffect(() => { if (inited) { load(); loadPem(); } }, [inited, per.year, per.tw]); // eslint-disable-line

  const groups = useMemo(() => {
    const g = {};
    (rows || []).forEach((r) => { (g[r.nks] ||= { info: r.info, list: [] }).list.push(r); });
    return Object.entries(g);
  }, [rows]);
  const withGeo = rows ? rows.filter((r) => r.latitude != null && r.longitude != null).length : 0;

  const step = (d) => { const t = per.year * 4 + (per.tw - 1) + d; setPer({ year: Math.floor(t / 4), tw: (t % 4) + 1 }); };

  return (
    <Page title="Pemutakhiran" subtitle={rows ? `${rows.length} ruta · ${withGeo} berkoordinat` : 'Pemutakhiran sebelum pencacahan'}>
      <div className="weekpick monthpick">
        <button className="icon-btn soft" onClick={() => step(-1)} aria-label="Triwulan sebelumnya"><Icon name="left" /></button>
        <div className="weekpick-mid"><b>Triwulan {TRIWULAN[per.tw - 1]} {per.year}</b><span>Daftar pemutakhiran — lihat, arahkan & foto</span></div>
        <button className="icon-btn soft" onClick={() => step(1)} aria-label="Triwulan berikutnya"><Icon name="right" /></button>
      </div>

      {!rows ? <Loading /> : !rows.length ? (
        <Empty icon="map" title="Belum ada daftar pemutakhiran">Belum ada daftar pemutakhiran untuk triwulan ini. Hubungi admin.</Empty>
      ) : groups.map(([nks, g]) => (
        <div key={nks}>
          <h2 className="sec">NKS {nks}{g.info?.desa ? ` · ${g.info.desa}` : ''}</h2>
          <PemPhotos nks={nks} uid={uid} year={per.year} tw={per.tw} ups={pem[nks] || {}} onDone={loadPem} toast={toast} />
          <Card className="list">
            {g.list.map((r, i) => (
              <div key={r.id} className="row static">
                <span className="num">{String(i + 1).padStart(2, '0')}</span>
                <span className="row-tx"><b>{r.nama_krt || '(tanpa nama)'}</b><small>No. {r.no_urut}{r.no_urut_bangunan ? ` · Bangunan ${r.no_urut_bangunan}` : ''}{r.alamat ? ` · ${r.alamat}` : ''}</small></span>
                <GoButton lat={r.latitude} lng={r.longitude} />
              </div>
            ))}
          </Card>
        </div>
      ))}
      {rows && rows.length > 0 && (
        <p className="hint center">Ambil <b>2 foto pemutakhiran</b> per NKS. Tombol <b>Rute</b> membuka arah ke lokasi.</p>
      )}
    </Page>
  );
}

// Dua slot foto pemutakhiran per NKS untuk pengguna ini (PPL atau PML).
function PemPhotos({ nks, uid, year, tw, ups, onDone, toast }) {
  return (
    <Card className="pad">
      <div className="kv" style={{ marginBottom: 8 }}><span>Foto pemutakhiran</span><b>{Object.keys(ups).length}/2</b></div>
      <div style={{ display: 'flex', gap: 10 }}>
        {[1, 2].map((slot) => <PemSlot key={slot} nks={nks} uid={uid} year={year} tw={tw} slot={slot} up={ups[slot]} onDone={onDone} toast={toast} />)}
      </div>
    </Card>
  );
}

function PemSlot({ nks, uid, year, tw, slot, up, onDone, toast }) {
  const camRef = useRef();
  const galRef = useRef();
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(false);
  const locked = up?.status === 'approved';
  const choose = (ref) => { setPick(false); ref.current?.click(); };

  async function onFile(e) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    setBusy(true);
    try {
      const blob = await compressImage(f);
      const gps = await getPosition().catch(() => null);
      const taken = f.lastModified && Date.now() - f.lastModified < 7 * 86400000 ? new Date(f.lastModified) : new Date();
      const res = await submitUpload({
        uid, kind: 'pemutakhiran', blob, mime: 'image/jpeg',
        meta: { nks, year, tw, slot, lat: gps?.lat, lng: gps?.lng, acc: gps?.acc, taken_at: taken.toISOString(),
                label: `Pemutakhiran NKS ${nks} — foto ${slot}` },
      });
      toast(res.queued ? 'Tidak ada sinyal — foto disimpan & dikirim otomatis nanti' : 'Foto terkirim — menunggu verifikasi', res.queued ? 'dark' : 'ok');
      onDone();
    } catch (err) { toast(errMsg(err), 'err'); }
    setBusy(false);
  }

  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      {up ? (
        <div style={{ position: 'relative' }}>
          <SignedImg path={up.file_path} className="pemslot-img" />
          <span style={{ position: 'absolute', left: 6, bottom: 6 }}><Chip status={up.status} /></span>
        </div>
      ) : (
        <button type="button" className="drop pemslot-add" disabled={busy} onClick={() => setPick(true)}>
          {busy ? <Spinner small /> : <><Icon name="camera" size={26} /><b>Foto {slot}</b></>}
        </button>
      )}
      {up && (
        <div className="pemslot-meta">
          <small className="muted">🕒 {fmtDateTime(up.taken_at)}</small>
          {!locked && (busy ? <small className="muted">Mengunggah…</small>
            : <button className="linkish" onClick={() => setPick(true)}>Ganti foto</button>)}
          {up.status === 'rejected' && up.review_note && <small className="t-err">“{up.review_note}”</small>}
        </div>
      )}
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={onFile} />
      <input ref={galRef} type="file" accept="image/*" hidden onChange={onFile} />
      <Modal open={pick} title={`Foto ${slot} · NKS ${nks}`} onClose={() => setPick(false)}>
        <div className="pick-sheet">
          <button type="button" className="drop" onClick={() => choose(camRef)}><Icon name="camera" size={30} /><b>Kamera</b><small>Ambil foto langsung</small></button>
          <button type="button" className="drop" onClick={() => choose(galRef)}><Icon name="upload" size={30} /><b>Galeri</b><small>Pilih dari galeri</small></button>
        </div>
      </Modal>
    </div>
  );
}