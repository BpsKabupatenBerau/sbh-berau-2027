import { useEffect, useMemo, useState } from 'react';
import { errMsg } from '../../lib/supabase';
import { ymNow, triwulanOf, TRIWULAN } from '../../lib/period';
import { Page, Card, Icon, Loading, Empty, GoButton, useToast } from '../../components/ui';
import { loadUpdating, latestUpdatingQuarter } from '../ppl/data';

// Tahap updating (pemutakhiran) sebelum pencacahan: PPL/PML melihat 30 ruta per NKS
// untuk triwulan terpilih, lengkap dengan tombol Rute (arah ke lokasi). Tampilan saja.
export default function Updating() {
  const toast = useToast();
  const now = ymNow();
  const [per, setPer] = useState({ year: now.year, tw: triwulanOf(now.month) });
  const [inited, setInited] = useState(false);
  const [rows, setRows] = useState(null);

  // Default ke triwulan terakhir yang punya data untuk pengguna ini.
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
  useEffect(() => { if (inited) load(); }, [inited, per.year, per.tw]); // eslint-disable-line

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
        <div className="weekpick-mid"><b>Triwulan {TRIWULAN[per.tw - 1]} {per.year}</b><span>Daftar pemutakhiran — lihat & arahkan</span></div>
        <button className="icon-btn soft" onClick={() => step(1)} aria-label="Triwulan berikutnya"><Icon name="right" /></button>
      </div>

      {!rows ? <Loading /> : !rows.length ? (
        <Empty icon="map" title="Belum ada daftar pemutakhiran">Belum ada daftar pemutakhiran untuk triwulan ini. Hubungi admin.</Empty>
      ) : groups.map(([nks, g]) => (
        <div key={nks}>
          <h2 className="sec">NKS {nks}{g.info?.desa ? ` · ${g.info.desa}` : ''}</h2>
          <Card className="list">
            {g.list.map((r, i) => (
              <div key={r.id} className="row static">
                <span className="num">{String(i + 1).padStart(2, '0')}</span>
                <span className="row-tx"><b>{r.nama_krt || '(tanpa nama)'}</b><small>No. {r.no_urut}{r.alamat ? ` · ${r.alamat}` : ''}</small></span>
                <GoButton lat={r.latitude} lng={r.longitude} />
              </div>
            ))}
          </Card>
        </div>
      ))}
      <p className="hint center">Kunjungi tiap ruta untuk pemutakhiran. Tombol <b>Rute</b> membuka arah ke lokasi.</p>
    </Page>
  );
}
