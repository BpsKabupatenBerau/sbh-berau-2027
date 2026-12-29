import { useEffect, useMemo, useState } from 'react';
import { supabase, errMsg } from '../../lib/supabase';
import { currentPeriod, shiftPeriod, cmpPeriod, periodTitle, periodRangeLabel, ymNow, monthLabel, triwulanOf, TRIWULAN } from '../../lib/period';
import { Page, Card, Button, Icon, Chip, Loading, Empty, PeriodPicker, usePaged, Pager, useToast } from '../../components/ui';

// Rekap setoran: siapa (PPL/PML) yang sudah menyetor foto/berkas, per fase.
// Pendataan & Pemutakhiran pakai RPC progress; Kendaraan & Dokumen view-only (seperti Verifikasi).
// Semua discope otomatis untuk korlap (RLS + can_see_nks).
const HR_MONTHS = [3, 6, 9, 12];
const TERM = (s) => s === 'approved' || s === 'di_kantor';
const ST_LABEL = { approved: 'Disetujui', pending: 'Menunggu', rejected: 'Ditolak', di_kantor: 'Di kantor' };
const stLabel = (s) => ST_LABEL[s] || 'Belum';

function Stat({ done, tot }) {
  const cls = tot > 0 && done >= tot ? 't-ok' : done ? 't-warn' : 't-err';
  return <span className={cls}>{done}/{tot}</span>;
}

// Build and download an .xlsx from a header row + data rows (reuses the bundled exceljs).
async function downloadXlsx(filename, headers, data) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Rekap');
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true };
  data.forEach((r) => ws.addRow(r));
  ws.columns.forEach((c, i) => { c.width = i === 0 ? 14 : 20; });
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename.replace(/[\\/:*?"<>|]/g, ' ');
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function Rekap() {
  const toast = useToast();
  const now = currentPeriod('kunjungan');
  const yn = ymNow();
  const [phase, setPhase] = useState('pendataan');   // pendataan | pemutakhiran | kendaraan | dokumen
  const [view, setView] = useState('petugas');       // petugas | nks  (pendataan/pemutakhiran only)
  const [per, setPer] = useState(now);
  const [twp, setTwp] = useState({ year: yn.year, tw: triwulanOf(yn.month) });
  const [dper, setDper] = useState({ year: yn.year, month: yn.month });
  const [rows, setRows] = useState(null);            // tagged payload, see loader
  const [q, setQ] = useState('');
  const [fKec, setFKec] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fRole, setFRole] = useState('');
  const [dl, setDl] = useState(false);

  const isQE = HR_MONTHS.includes(dper.month);
  const dtw = triwulanOf(dper.month);

  useEffect(() => {
    setRows(null);
    let dead = false;
    (async () => {
      try {
        if (phase === 'pendataan') {
          const { data, error } = await supabase.rpc('period_progress', { p_year: per.year, p_month: per.month, p_part: per.part });
          if (error) throw error;
          if (!dead) setRows({ phase, data: data || [] });
        } else if (phase === 'pemutakhiran') {
          const { data, error } = await supabase.rpc('pemutakhiran_progress', { p_year: twp.year, p_tw: twp.tw });
          if (error) throw error;
          if (!dead) setRows({ phase, data: data || [] });
        } else if (phase === 'kendaraan') {
          const [prog, ups] = await Promise.all([
            supabase.rpc('period_progress', { p_year: now.year, p_month: now.month, p_part: now.part }),
            supabase.from('uploads').select('user_id, kind, status').in('kind', ['stnk', 'kendaraan']),
          ]);
          if (prog.error) throw prog.error; if (ups.error) throw ups.error;
          if (!dead) setRows({ phase, prog: prog.data || [], ups: ups.data || [] });
        } else {
          const calls = [
            supabase.rpc('period_progress', { p_year: dper.year, p_month: dper.month, p_part: 1 }),
            supabase.from('uploads').select('nks, ruta_id, status').eq('kind', 'bl').eq('period_year', dper.year).eq('period_month', dper.month),
            supabase.from('uploads').select('user_id, status').eq('kind', 'surat_tugas').eq('period_year', dper.year).eq('period_month', dper.month),
          ];
          if (isQE) calls.push(supabase.from('uploads').select('nks, ruta_id, status').eq('kind', 'hr').eq('period_year', dper.year).eq('period_part', dtw));
          const [prog, bl, st, hr] = await Promise.all(calls);
          if (prog.error) throw prog.error; if (bl.error) throw bl.error; if (st.error) throw st.error; if (hr?.error) throw hr.error;
          if (!dead) setRows({ phase, prog: prog.data || [], bl: bl.data || [], st: st.data || [], hr: hr ? hr.data || [] : null });
        }
      } catch (e) { if (!dead) { toast(errMsg(e), 'err'); setRows({ phase, data: [], prog: [], ups: [], bl: [], hr: null }); } }
    })();
    return () => { dead = true; };
  }, [phase, per.year, per.month, per.part, twp.year, twp.tw, dper.year, dper.month]); // eslint-disable-line

  const movePer = (d) => { const n = shiftPeriod(per, d); if (cmpPeriod(n, now) <= 0) setPer(n); };
  const stepTw = (d) => { const t = twp.year * 4 + (twp.tw - 1) + d; const n = { year: Math.floor(t / 4), tw: (t % 4) + 1 }; if (n.year * 4 + n.tw <= yn.year * 4 + triwulanOf(yn.month)) setTwp(n); };
  const stepDok = (d) => { const t = dper.year * 12 + dper.month - 1 + d; const n = { year: Math.floor(t / 12), month: (t % 12) + 1 }; if (n.year * 12 + n.month <= yn.year * 12 + yn.month) setDper(n); };
  const atMaxDok = dper.year === yn.year && dper.month === yn.month;

  // ---- Pendataan / Pemutakhiran (per-NKS & per-petugas) ----
  const prog = rows && (rows.phase === 'pendataan' || rows.phase === 'pemutakhiran') ? rows.data : [];
  const nksRows = useMemo(() => prog.map((r) => phase === 'pendataan'
    ? { nks: r.nks, desa: r.desa, kec: r.kecamatan, ppl: r.ppl_name, pml: r.pml_name, pplDone: r.uploaded, pplTot: r.total, pmlDone: r.awas_uploaded, pmlTot: r.total }
    : { nks: r.nks, desa: r.desa, kec: r.kecamatan, ppl: r.ppl_name, pml: r.pml_name, pplDone: r.ppl_photos, pplTot: 2, pmlDone: r.pml_photos, pmlTot: 2 }
  ), [prog, phase]);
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

  // ---- Kendaraan (per petugas: STNK + Foto Kendaraan) ----
  const kenRows = useMemo(() => {
    if (!rows || rows.phase !== 'kendaraan') return [];
    const up = {};
    rows.ups.forEach((u) => { (up[u.user_id] ||= {})[u.kind] = u.status; });
    const m = new Map();
    const add = (role, id, name) => { if (!id || m.has(id)) return; m.set(id, { role, id, name: name || '—', stnk: up[id]?.stnk, kendaraan: up[id]?.kendaraan }); };
    rows.prog.forEach((r) => { add('PPL', r.ppl_id, r.ppl_name); add('PML', r.pml_id, r.pml_name); });
    return [...m.values()].sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  }, [rows]);

  // ---- Dokumen (per NKS: Surat Tugas PML & PPL, BL, + HR di akhir triwulan) ----
  const dokRows = useMemo(() => {
    if (!rows || rows.phase !== 'dokumen') return [];
    const cnt = (arr) => { const m = {}; (arr || []).forEach((u) => { (m[u.nks] ||= new Set()).add(u.ruta_id); }); return m; };
    const bl = cnt(rows.bl); const hr = rows.hr ? cnt(rows.hr) : null;
    const stByUser = {}; (rows.st || []).forEach((u) => { stByUser[u.user_id] = u.status; });
    return rows.prog.map((r) => ({ nks: r.nks, desa: r.desa, kec: r.kecamatan, pml: r.pml_name, ppl: r.ppl_name, tot: r.total,
      stPml: stByUser[r.pml_id] || null, stPpl: stByUser[r.ppl_id] || null,
      blDone: bl[r.nks]?.size || 0, hrDone: hr ? (hr[r.nks]?.size || 0) : null }));
  }, [rows]);

  const normKec = (s) => String(s || '').trim().toUpperCase().replace(/[\s-]+/g, ' ');
  const kecOpts = useMemo(() => {
    const src = phase === 'dokumen' ? dokRows : nksRows;
    return [...new Set(src.map((r) => normKec(r.kec)).filter(Boolean))].sort();
  }, [phase, dokRows, nksRows]);

  const qq = q.trim().toLowerCase();
  const statusOf = (done, tot) => (tot > 0 && done >= tot ? 'approved' : done === 0 ? 'rejected' : 'pending');
  const fNks = useMemo(() => nksRows
    .filter((r) => !fKec || normKec(r.kec) === fKec)
    .filter((r) => !fStatus || statusOf(r.pplDone, r.pplTot) === fStatus || statusOf(r.pmlDone, r.pmlTot) === fStatus)
    .filter((r) => !qq || `${r.nks} ${r.desa} ${r.ppl} ${r.pml}`.toLowerCase().includes(qq)), [nksRows, fKec, fStatus, qq]);
  const fPet = useMemo(() => petugasRows
    .filter((r) => !fRole || r.role === fRole)
    .filter((r) => !fStatus || statusOf(r.done, r.tot) === fStatus)
    .filter((r) => !qq || `${r.name} ${r.role}`.toLowerCase().includes(qq)), [petugasRows, fRole, fStatus, qq]);
  const fKen = useMemo(() => kenRows
    .filter((r) => !fRole || r.role === fRole)
    .filter((r) => !fStatus || ((TERM(r.stnk) && TERM(r.kendaraan)) ? 'approved' : (r.stnk || r.kendaraan) ? 'pending' : 'rejected') === fStatus)
    .filter((r) => !qq || `${r.name} ${r.role}`.toLowerCase().includes(qq)), [kenRows, fRole, fStatus, qq]);
  const fDok = useMemo(() => dokRows
    .filter((r) => !fKec || normKec(r.kec) === fKec)
    .filter((r) => !qq || `${r.nks} ${r.desa} ${r.kec} ${r.pml} ${r.ppl}`.toLowerCase().includes(qq)), [dokRows, fKec, qq]);
  const pgN = usePaged(fNks); const pgP = usePaged(fPet); const pgK = usePaged(fKen); const pgD = usePaged(fDok);
  const unit = phase === 'pemutakhiran' ? 'Foto' : 'Berkas';
  const kenStatus = (r) => (TERM(r.stnk) && TERM(r.kendaraan)) ? <Chip status="approved">Lengkap</Chip>
    : (r.stnk || r.kendaraan) ? <Chip status="pending">Sebagian</Chip> : <Chip status="rejected">Belum</Chip>;

  async function exportCurrent() {
    setDl(true);
    try {
      let name, headers, data;
      if (phase === 'pendataan' || phase === 'pemutakhiran') {
        const tag = phase === 'pendataan' ? periodTitle(per) : `TW ${TRIWULAN[twp.tw - 1]} ${twp.year}`;
        if (view === 'petugas') {
          headers = ['Petugas', 'Peran', 'NKS lengkap', 'NKS total', `${unit} terkumpul`, `${unit} target`, 'Status'];
          data = fPet.map((r) => [r.name, r.role, r.full, r.nks, r.done, r.tot, r.tot > 0 && r.done >= r.tot ? 'Lengkap' : r.done === 0 ? 'Belum' : 'Sebagian']);
        } else {
          headers = ['NKS', 'Desa', 'Kecamatan', 'PPL', `${unit} PPL`, 'Target PPL', 'PML', `${unit} PML`, 'Target PML'];
          data = fNks.map((r) => [r.nks, r.desa, r.kec, r.ppl || '', r.pplDone, r.pplTot, r.pml || '', r.pmlDone, r.pmlTot]);
        }
        name = `Rekap ${phase} ${tag}`;
      } else if (phase === 'kendaraan') {
        headers = ['Petugas', 'Peran', 'STNK', 'Foto Kendaraan', 'Status'];
        data = fKen.map((r) => [r.name, r.role, stLabel(r.stnk), stLabel(r.kendaraan),
          (TERM(r.stnk) && TERM(r.kendaraan)) ? 'Lengkap' : (r.stnk || r.kendaraan) ? 'Sebagian' : 'Belum']);
        name = 'Rekap Kendaraan';
      } else {
        headers = isQE
          ? ['NKS', 'Desa', 'Kecamatan', 'PML', 'PPL', 'Surat Tugas PML', 'Surat Tugas PPL', 'BL terkumpul', 'Target', 'HR terkumpul', 'Target HR']
          : ['NKS', 'Desa', 'Kecamatan', 'PML', 'PPL', 'Surat Tugas PML', 'Surat Tugas PPL', 'BL terkumpul', 'Target'];
        data = fDok.map((r) => isQE
          ? [r.nks, r.desa, r.kec, r.pml || '', r.ppl || '', stLabel(r.stPml), stLabel(r.stPpl), r.blDone, r.tot, r.hrDone, r.tot]
          : [r.nks, r.desa, r.kec, r.pml || '', r.ppl || '', stLabel(r.stPml), stLabel(r.stPpl), r.blDone, r.tot]);
        name = `Rekap Dokumen ${monthLabel(dper.year, dper.month)}`;
      }
      if (!data.length) { toast('Tidak ada data untuk diunduh', 'err'); return; }
      await downloadXlsx(`${name}.xlsx`, headers, data);
    } catch (e) { toast(errMsg(e), 'err'); }
    setDl(false);
  }

  const tabs = [['pendataan', 'Pendataan'], ['pemutakhiran', 'Pemutakhiran'], ['kendaraan', 'Kendaraan'], ['dokumen', 'Dokumen']];

  return (
    <Page title="Rekap Setoran" subtitle="Siapa yang sudah menyetor foto / berkas per fase"
          actions={<Button variant="ghost" icon="download" busy={dl} disabled={!rows} onClick={exportCurrent}>Unduh Excel</Button>}>
      <div className="seg seg-tabs">
        {tabs.map(([k, l]) => <button key={k} className={phase === k ? 'on' : ''} onClick={() => { setPhase(k); setQ(''); }}>{l}</button>)}
      </div>

      {phase === 'pendataan' && <PeriodPicker value={per} max={now} onChange={movePer} label={periodTitle(per)} range={periodRangeLabel(per)} />}
      {phase === 'pemutakhiran' && (
        <div className="weekpick monthpick">
          <button className="icon-btn soft" onClick={() => stepTw(-1)} aria-label="Triwulan sebelumnya"><Icon name="left" /></button>
          <div className="weekpick-mid"><b>Triwulan {TRIWULAN[twp.tw - 1]} {twp.year}</b><span>Pemutakhiran</span></div>
          <button className="icon-btn soft" onClick={() => stepTw(1)} aria-label="Triwulan berikutnya"><Icon name="right" /></button>
        </div>
      )}
      {phase === 'dokumen' && (
        <div className="weekpick monthpick">
          <button className="icon-btn soft" onClick={() => stepDok(-1)} aria-label="Bulan sebelumnya"><Icon name="left" /></button>
          <div className="weekpick-mid"><b>{monthLabel(dper.year, dper.month)}</b><span>{isQE ? `BL + HR (akhir TW ${TRIWULAN[dtw - 1]})` : 'BL saja'}</span></div>
          <button className="icon-btn soft" onClick={() => stepDok(1)} disabled={atMaxDok} aria-label="Bulan berikutnya"><Icon name="right" /></button>
        </div>
      )}

      <div className="filters-2" style={{ marginBottom: 14 }}>
        {(phase === 'pendataan' || phase === 'pemutakhiran') ? (
          <div className="seg">
            <button className={view === 'petugas' ? 'on' : ''} onClick={() => setView('petugas')}>Per petugas</button>
            <button className={view === 'nks' ? 'on' : ''} onClick={() => setView('nks')}>Per NKS</button>
          </div>
        ) : <span />}
        {(phase === 'kendaraan' || ((phase === 'pendataan' || phase === 'pemutakhiran') && view === 'petugas')) && (
          <select className="fsel" value={fRole} onChange={(e) => setFRole(e.target.value)}>
            <option value="">Semua Peran</option>
            <option value="PPL">PPL</option>
            <option value="PML">PML</option>
          </select>
        )}
        {(phase === 'dokumen' || ((phase === 'pendataan' || phase === 'pemutakhiran') && view === 'nks')) && kecOpts.length > 0 && (
          <select className="fsel" value={fKec} onChange={(e) => setFKec(e.target.value)}>
            <option value="">Semua Kecamatan</option>
            {kecOpts.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        )}
        {phase !== 'dokumen' && (
          <select className="fsel" value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
            <option value="">Semua Status</option>
            <option value="approved">Lengkap</option>
            <option value="pending">Sebagian</option>
            <option value="rejected">Belum</option>
          </select>
        )}
        <div className="search sm"><Icon name="search" size={16} />
          <input placeholder={phase === 'kendaraan' ? 'Cari nama petugas…' : phase === 'dokumen' ? 'Cari NKS / desa / PML / PPL…' : view === 'petugas' ? 'Cari nama…' : 'Cari NKS / desa / nama…'}
                 value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {(fKec || fStatus || fRole || q) && (
          <button type="button" className="linkish reset-f" onClick={() => { setFKec(''); setFStatus(''); setFRole(''); setQ(''); }}>Reset</button>
        )}
      </div>

      {!rows ? <Loading />
        : phase === 'kendaraan' ? (
          !fKen.length ? <Empty icon="shield" title="Belum ada data" /> : (
            <Card className="table-card">
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Petugas</th><th>Peran</th><th>STNK</th><th>Foto Kendaraan</th><th>Status</th></tr></thead>
                  <tbody>
                    {pgK.slice.map((r) => (
                      <tr key={r.id}>
                        <td><b>{r.name}</b></td>
                        <td>{r.role}</td>
                        <td><Chip status={r.stnk || 'none'} /></td>
                        <td><Chip status={r.kendaraan || 'none'} /></td>
                        <td>{kenStatus(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager {...pgK} />
            </Card>
          )
        ) : phase === 'dokumen' ? (
          !fDok.length ? <Empty icon="inbox" title="Belum ada data" /> : (
            <Card className="table-card">
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>NKS</th><th>Desa / Kec.</th><th>PML</th><th>Surat Tugas</th><th className="num">BL</th>{isQE && <th className="num">HR</th>}</tr></thead>
                  <tbody>
                    {pgD.slice.map((r) => (
                      <tr key={r.nks}>
                        <td className="mono">{r.nks}</td>
                        <td>{r.desa}<small className="block muted">{r.kec}</small></td>
                        <td>{r.pml || <span className="muted">—</span>}</td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <small style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="muted" style={{ minWidth: 28 }}>PML</span> <Chip status={r.stPml || 'none'} /></small>
                            <small style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="muted" style={{ minWidth: 28 }}>PPL</span> <Chip status={r.stPpl || 'none'} /></small>
                          </div>
                        </td>
                        <td className="num"><Stat done={r.blDone} tot={r.tot} /></td>
                        {isQE && <td className="num"><Stat done={r.hrDone} tot={r.tot} /></td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager {...pgD} />
            </Card>
          )
        ) : view === 'petugas' ? (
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