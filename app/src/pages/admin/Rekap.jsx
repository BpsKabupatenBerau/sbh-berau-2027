import { useEffect, useMemo, useState } from 'react';
import { supabase, errMsg } from '../../lib/supabase';
import { currentPeriod, shiftPeriod, cmpPeriod, periodTitle, periodRangeLabel, ymNow, triwulanOf, TRIWULAN } from '../../lib/period';
import { Page, Card, Icon, Chip, Loading, Empty, PeriodPicker, usePaged, Pager, useToast } from '../../components/ui';

// Rekap setoran: siapa (PPL/PML) yang sudah menyetor foto/berkas, per fase (Pendataan / Pemutakhiran).
// Memakai RPC period_progress & pemutakhiran_progress — otomatis discope untuk korlap (can_see_nks).
function Stat({ done, tot }) {
  const cls = tot > 0 && done >= tot ? 't-ok' : done ? 't-warn' : 't-err';
  return <span className={cls}>{done}/{tot}</span>;
}

export default function Rekap() {
  const toast = useToast();
  const now = currentPeriod('kunjungan');
  const yn = ymNow();
  const [phase, setPhase] = useState('pendataan');   // 'pendataan' | 'pemutakhiran'
  const [view, setView] = useState('petugas');       // 'petugas' | 'nks'
  const [per, setPer] = useState(now);
  const [twp, setTwp] = useState({ year: yn.year, tw: triwulanOf(yn.month) });
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    setRows(null);
    const call = phase === 'pendataan'
      ? supabase.rpc('period_progress', { p_year: per.year, p_month: per.month, p_part: per.part })
      : supabase.rpc('pemutakhiran_progress', { p_year: twp.year, p_tw: twp.tw });
    call.then(({ data, error }) => { if (error) toast(errMsg(error), 'err'); setRows(data || []); });
  }, [phase, per.year, per.month, per.part, twp.year, twp.tw]); // eslint-disable-line

  const movePer = (d) => { const n = shiftPeriod(per, d); if (cmpPeriod(n, now) <= 0) setPer(n); };
  const stepTw = (d) => { const t = twp.year * 4 + (twp.tw - 1) + d; setTwp({ year: Math.floor(t / 4), tw: (t % 4) + 1 }); };

  const nksRows = useMemo(() => (rows || []).map((r) => phase === 'pendataan'
    ? { nks: r.nks, desa: r.desa, kec: r.kecamatan, ppl: r.ppl_name, pml: r.pml_name, pplDone: r.uploaded, pplTot: r.total, pmlDone: r.awas_uploaded, pmlTot: r.total }
    : { nks: r.nks, desa: r.desa, kec: r.kecamatan, ppl: r.ppl_name, pml: r.pml_name, pplDone: r.ppl_photos, pplTot: 2, pmlDone: r.pml_photos, pmlTot: 2 }
  ), [rows, phase]);

  const petugasRows = useMemo(() => {
    const m = new Map();
    const add = (role, name, done, tot) => {
      if (!name) return;
      const key = `${role}|${name}`;
      const cur = m.get(key) || { role, name, done: 0, tot: 0, nks: 0, full: 0 };
      cur.done += done; cur.tot += tot; cur.nks += 1; if (tot > 0 && done >= tot) cur.full += 1;
      m.set(key, cur);
    };
    nksRows.forEach((r) => { add('PPL', r.ppl, r.pplDone, r.pplTot); add('PML', r.pml, r.pmlDone, r.pmlTot); });
    return [...m.values()].sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  }, [nksRows]);

  const qq = q.trim().toLowerCase();
  const fNks = useMemo(() => nksRows.filter((r) => !qq || `${r.nks} ${r.desa} ${r.ppl} ${r.pml}`.toLowerCase().includes(qq)), [nksRows, qq]);
  const fPet = useMemo(() => petugasRows.filter((r) => !qq || `${r.name} ${r.role}`.toLowerCase().includes(qq)), [petugasRows, qq]);
  const pgN = usePaged(fNks);
  const pgP = usePaged(fPet);
  const unit = phase === 'pemutakhiran' ? 'Foto' : 'Berkas';

  return (
    <Page title="Rekap Setoran" subtitle="Siapa yang sudah menyetor foto / berkas per fase">
      <div className="seg seg-tabs">
        <button className={phase === 'pendataan' ? 'on' : ''} onClick={() => setPhase('pendataan')}>Pendataan</button>
        <button className={phase === 'pemutakhiran' ? 'on' : ''} onClick={() => setPhase('pemutakhiran')}>Pemutakhiran</button>
      </div>

      {phase === 'pendataan' ? (
        <PeriodPicker value={per} max={now} onChange={movePer} label={periodTitle(per)} range={periodRangeLabel(per)} />
      ) : (
        <div className="weekpick monthpick">
          <button className="icon-btn soft" onClick={() => stepTw(-1)} aria-label="Triwulan sebelumnya"><Icon name="left" /></button>
          <div className="weekpick-mid"><b>Triwulan {TRIWULAN[twp.tw - 1]} {twp.year}</b><span>Pemutakhiran</span></div>
          <button className="icon-btn soft" onClick={() => stepTw(1)} aria-label="Triwulan berikutnya"><Icon name="right" /></button>
        </div>
      )}

      <div className="filters-2">
        <div className="seg">
          <button className={view === 'petugas' ? 'on' : ''} onClick={() => setView('petugas')}>Per petugas</button>
          <button className={view === 'nks' ? 'on' : ''} onClick={() => setView('nks')}>Per NKS</button>
        </div>
        <div className="search sm"><Icon name="search" size={16} /><input placeholder={view === 'petugas' ? 'Cari nama…' : 'Cari NKS / desa / nama…'} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>

      {!rows ? <Loading /> : view === 'petugas' ? (
        !fPet.length ? <Empty icon="users" title="Belum ada data" /> : (
          <Card className="table-card">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Petugas</th><th>Peran</th><th className="num">NKS lengkap</th><th className="num">{unit}</th><th>Status</th></tr></thead>
                <tbody>
                  {pgP.slice.map((r) => (
                    <tr key={r.role + r.name}>
                      <td><b>{r.name}</b></td>
                      <td>{r.role}</td>
                      <td className="num">{r.full}/{r.nks}</td>
                      <td className="num"><Stat done={r.done} tot={r.tot} /></td>
                      <td>{r.tot > 0 && r.done >= r.tot ? <Chip status="approved">Lengkap</Chip> : r.done === 0 ? <Chip status="rejected">Belum</Chip> : <Chip status="pending">Sebagian</Chip>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager {...pgP} />
          </Card>
        )
      ) : (
        !fNks.length ? <Empty icon="map" title="Belum ada data" /> : (
          <Card className="table-card">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>NKS</th><th>Desa / Kec.</th><th>PPL</th><th className="num">{unit} PPL</th><th>PML</th><th className="num">{unit} PML</th></tr></thead>
                <tbody>
                  {pgN.slice.map((r) => (
                    <tr key={r.nks}>
                      <td className="mono">{r.nks}</td>
                      <td>{r.desa}<small className="block muted">{r.kec}</small></td>
                      <td>{r.ppl || <span className="muted">—</span>}</td>
                      <td className="num"><Stat done={r.pplDone} tot={r.pplTot} /></td>
                      <td>{r.pml || <span className="muted">—</span>}</td>
                      <td className="num"><Stat done={r.pmlDone} tot={r.pmlTot} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager {...pgN} />
          </Card>
        )
      )}
    </Page>
  );
}