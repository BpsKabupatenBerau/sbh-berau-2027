import { useEffect, useState } from 'react';
import { supabase, errMsg } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { ymNow, triwulanOf, TRIWULAN, BULAN } from '../../lib/period';
import { Page, Card, Chip, Icon, Loading, Empty, useToast } from '../../components/ui';

// Kelengkapan Transportasi (v1): kesiapan pengajuan biaya transportasi per bulan, dari data unggahan yang ada.
// PPL: pendataan (kunjungan) = 3 kunjungan/ruta/bulan. PML: pengawasan = 1 foto/ruta/bulan. + surat tugas per bulan.
export default function Transportasi() {
  const toast = useToast();
  const { profile } = useAuth();
  const isPml = profile?.role === 'pml';
  const now = ymNow();
  const [per, setPer] = useState({ year: now.year, tw: triwulanOf(now.month) });
  const [data, setData] = useState(null);

  async function load() {
    setData(null);
    const months = [0, 1, 2].map((i) => (per.tw - 1) * 3 + 1 + i);
    const kind = isPml ? 'pengawasan' : 'kunjungan';
    try {
      const [{ data: ruta, error: e1 }, { data: ups, error: e2 }, { data: st }] = await Promise.all([
        supabase.from('ruta').select('id').eq('active', true),
        supabase.from('uploads').select('ruta_id, period_month, period_part, status').eq('kind', kind).eq('period_year', per.year).in('period_month', months),
        supabase.from('uploads').select('period_month, status').eq('kind', 'surat_tugas').eq('period_year', per.year).in('period_month', months),
      ]);
      if (e1 || e2) throw e1 || e2;
      const total = (ruta || []).length;
      const stByM = {}; (st || []).forEach((s) => { stByM[s.period_month] = s.status; });
      const months3 = months.map((m) => {
        const perRuta = {};
        (ups || []).filter((u) => u.period_month === m).forEach((u) => { (perRuta[u.ruta_id] ||= new Set()); if (u.status === 'approved') perRuta[u.ruta_id].add(u.period_part ?? 0); });
        let done = 0;
        Object.values(perRuta).forEach((parts) => { if (isPml ? parts.size >= 1 : (parts.has(1) && parts.has(2) && parts.has(3))) done++; });
        const surat = stByM[m] || null;
        const ready = total > 0 && done >= total && (surat === 'approved' || surat === 'di_kantor');
        return { month: m, total, done, surat, ready };
      });
      setData({ total, months3 });
    } catch (e) { toast(errMsg(e), 'err'); setData({ total: 0, months3: [] }); }
  }
  useEffect(() => { load(); }, [per.year, per.tw]); // eslint-disable-line

  const step = (d) => { let t = per.tw - 1 + d, y = per.year; if (t < 0) { t = 3; y--; } if (t > 3) { t = 0; y++; } setPer({ year: y, tw: t + 1 }); };

  return (
    <Page title="Transportasi" subtitle="Kesiapan pengajuan biaya transportasi per bulan">
      <div className="weekpick monthpick">
        <button className="icon-btn soft" onClick={() => step(-1)} aria-label="Triwulan sebelumnya"><Icon name="left" /></button>
        <div className="weekpick-mid"><b>Triwulan {TRIWULAN[per.tw - 1]} {per.year}</b><span>{isPml ? 'Pengawasan (PML)' : 'Pendataan (PPL)'}</span></div>
        <button className="icon-btn soft" onClick={() => step(1)} aria-label="Triwulan berikutnya"><Icon name="right" /></button>
      </div>
      {!data ? <Loading /> : !data.total ? (
        <Empty icon="inbox" title="Belum ada sampel">Belum ada ruta terpilih untuk Anda. Hubungi admin.</Empty>
      ) : data.months3.map((m) => (
        <Card key={m.month} className="pad mt">
          <div className="kv"><b>{BULAN[m.month - 1]} {per.year}</b>{m.ready ? <Chip status="approved">Siap diajukan</Chip> : <Chip status="pending">Proses</Chip>}</div>
          <div className="kv"><span>Foto lengkap &amp; disetujui</span><b>{m.done}/{m.total} ruta</b></div>
          <div className="kv"><span>Surat tugas</span><b>{m.surat ? <Chip status={m.surat} /> : <span className="muted">belum</span>}</b></div>
        </Card>
      ))}
      <p className="hint">"Siap diajukan" muncul bila semua ruta lengkap &amp; disetujui dan surat tugas sudah disetujui / di kantor. Laporkan ke {isPml ? 'KORLAP' : 'PML'} untuk pencairan.</p>
    </Page>
  );
}