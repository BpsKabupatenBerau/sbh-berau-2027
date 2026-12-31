import { useEffect, useMemo, useState } from 'react';
import { supabase, errMsg } from '../../lib/supabase';
import { TRIWULAN } from '../../lib/period';
import { Card, Button, Icon, Loading, Empty, useToast } from '../../components/ui';

const REASON_TEXT = {
  '2': '2: Tidak ada ART/responden yang dapat memberikan jawaban hingga masa pencacahan berakhir.',
  '3': '3: Responden menolak diwawancarai.',
  '4': '4: Rumah tangga sudah pindah atau bangunan sensus sudah tidak ada.',
};

async function exportPergantianXlsx(groups, tahun, tw) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  for (const g of groups) {
    const ws = wb.addWorksheet(`NKS ${g.nks.nks}`.slice(0, 31));
    ws.addRow(['PERMINTAAN PENGGANTIAN SAMPEL']);
    ws.getRow(1).font = { bold: true, size: 13 };
    ws.addRow(['PROVINSI', ': [64] KALIMANTAN TIMUR', '', 'KODE SLS', `: ${g.nks.sls || ''}`, '', 'TRIWULAN', `: Triwulan ${TRIWULAN[tw - 1]} ${tahun}`]);
    ws.addRow(['KABUPATEN / KOTA', ': [05] BERAU', '', 'NOMOR KODE SAMPEL', `: ${g.nks.nks}`, '', 'NAMA PML', `: ${g.pmlName || ''}`]);
    ws.addRow(['KECAMATAN', `: [${g.nks.kode_kec || ''}] ${g.nks.kecamatan || ''}`, '', '', '', '', 'NAMA PPL', `: ${g.pplName || ''}`]);
    ws.addRow(['DESA / KELURAHAN', `: [${g.nks.kode_desa || ''}] ${g.nks.desa || ''}`]);
    ws.addRow([]);
    const h = ws.addRow([
      'NO URUT', 'DAFTAR', 'NO URUT SAMPEL RUTA', 'NO URUT BANGUNAN', 'NO URUT KELUARGA',
      'NO URUT RUMAH TANGGA HASIL PEMUTAKHIRAN', 'NAMA KEPALA RUMAH TANGGA', 'ALAMAT',
      'GOLONGAN', 'PENDIDIKAN KEPALA KELUARGA', 'JUMLAH ANGGOTA KELUARGA', 'ALASAN DIGANTI',
    ]);
    h.font = { bold: true };
    g.items.forEach((it, idx) => {
      const u = it.utama || {};
      const p = it.pengganti || {};
      ws.addRow([
        idx + 1, 'VPKRT27-DSRTU', u.no_urut || '', u.no_urut_bangunan || '', u.no_urut_keluarga || '',
        u.no_urut_pemutakhiran || u.no_urut_rt || '', u.nama_krt || '', u.alamat || '',
        u.golongan || '', u.pendidikan_kk || '', u.jumlah_ak || '', it.reason_code || '',
      ]);
      ws.addRow([
        '', 'VPKRT27-DSRTP', p.no_urut || '', p.no_urut_bangunan || '', p.no_urut_keluarga || '',
        p.no_urut_pemutakhiran || p.no_urut_rt || '', p.nama_krt || '', p.alamat || '',
        p.golongan || '', p.pendidikan_kk || '', p.jumlah_ak || '', '',
      ]);
    });
    ws.addRow([]);
    ws.addRow(['Kolom (12)']);
    Object.values(REASON_TEXT).forEach((t) => ws.addRow([t]));
    ws.columns.forEach((c, i) => { c.width = i === 6 ? 26 : i === 7 ? 24 : i === 1 ? 16 : 13; });
  }
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `Rekap Penggantian Sampel TW ${TRIWULAN[tw - 1]} ${tahun}.xlsx`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Rekap Penggantian Sampel — format VPKRT27-DSRTU / VPKRT27-DSRTP sesuai pergantian_sampel.jpeg. */
export default function RekapPergantian({ tahun, tw, nksList, people }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [rutaMap, setRutaMap] = useState({});
  const [fNks, setFNks] = useState('');
  const [busy, setBusy] = useState(false);

  const nameOf = (id) => {
    const p = people.find((x) => x.id === id);
    return p ? p.full_name || p.username : '';
  };

  useEffect(() => {
    let alive = true;
    setRows(null);
    (async () => {
      const { data, error } = await supabase.from('sample_replacements')
        .select('*').eq('tahun', tahun).eq('triwulan', tw).order('nks').order('created_at');
      if (error) {
        if (alive) { toast(errMsg(error), 'err'); setRows([]); }
        return;
      }
      const list = data || [];
      const ids = [...new Set(list.flatMap((x) => [x.utama_ruta_id, x.pengganti_ruta_id]).filter(Boolean))];
      let rm = {};
      if (ids.length) {
        const { data: rs } = await supabase.from('ruta')
          .select('id, nks, no_urut, no_urut_bangunan, no_urut_keluarga, no_urut_rt, no_urut_pemutakhiran, nama_krt, alamat, golongan, pendidikan_kk, jumlah_ak')
          .in('id', ids);
        rm = Object.fromEntries((rs || []).map((r) => [r.id, r]));
      }
      if (alive) { setRutaMap(rm); setRows(list); }
    })();
    return () => { alive = false; };
  }, [tahun, tw]); // eslint-disable-line

  const nksById = useMemo(() => Object.fromEntries((nksList || []).map((n) => [n.nks, n])), [nksList]);

  const groups = useMemo(() => {
    const g = {};
    (rows || []).filter((x) => !fNks || x.nks === fNks).forEach((x) => {
      const info = nksById[x.nks] || { nks: x.nks };
      if (!g[x.nks]) {
        g[x.nks] = { nks: info, pmlName: nameOf(info.pml_id), pplName: nameOf(info.ppl_id), items: [] };
      }
      g[x.nks].items.push({ ...x, utama: rutaMap[x.utama_ruta_id], pengganti: rutaMap[x.pengganti_ruta_id] });
    });
    return Object.values(g);
  }, [rows, fNks, nksById, rutaMap, people]); // eslint-disable-line

  const nksOptions = useMemo(() => [...new Set((rows || []).map((r) => r.nks))].sort(), [rows]);

  async function onExport() {
    setBusy(true);
    try { await exportPergantianXlsx(groups, tahun, tw); }
    catch (e) { toast(errMsg(e), 'err'); }
    setBusy(false);
  }

  return (
    <div>
      <div className="toolbar" style={{ flexWrap: 'wrap', marginBottom: 14 }}>
        <select className="fsel" value={fNks} onChange={(e) => setFNks(e.target.value)}>
          <option value="">Semua NKS ({nksOptions.length})</option>
          {nksOptions.map((c) => <option key={c} value={c}>NKS {c} — {nksById[c]?.desa || ''}</option>)}
        </select>
        <div className="btn-row">
          <Button variant="ghost" icon="download" busy={busy} disabled={!groups.length} onClick={onExport}>Unduh Excel</Button>
          <Button variant="ghost" icon="file" disabled={!groups.length} onClick={() => window.print()}>Cetak / PDF</Button>
        </div>
      </div>

      {!rows ? <Loading /> : !groups.length ? (
        <Empty icon="refresh" title="Belum ada penggantian sampel">
          Belum ada penggantian sampel untuk Triwulan {TRIWULAN[tw - 1]} {tahun}.
        </Empty>
      ) : groups.map((g) => (
        <Card key={g.nks.nks} className="pad" style={{ marginBottom: 16 }}>
          <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 15, marginBottom: 10, letterSpacing: '.02em' }}>
            PERMINTAAN PENGGANTIAN SAMPEL
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 6, fontSize: 12, marginBottom: 12 }}>
            <div>
              <div><b>PROVINSI</b> : [64] KALIMANTAN TIMUR</div>
              <div><b>KABUPATEN / KOTA</b> : [05] BERAU</div>
              <div><b>KECAMATAN</b> : {g.nks.kode_kec ? `[${g.nks.kode_kec}] ` : ''}{g.nks.kecamatan || '—'}</div>
              <div><b>DESA / KELURAHAN</b> : {g.nks.kode_desa ? `[${g.nks.kode_desa}] ` : ''}{g.nks.desa || '—'}</div>
            </div>
            <div>
              <div><b>KODE SLS/NON-SLS/SUB-SLS</b> : {g.nks.sls || '—'}{g.nks.sub ? `/${g.nks.sub}` : ''}</div>
              <div><b>NOMOR KODE SAMPEL</b> : {g.nks.nks}</div>
            </div>
            <div>
              <div><b>TRIWULAN</b> : Triwulan {TRIWULAN[tw - 1]} {tahun}</div>
              <div><b>NAMA PML</b> : {g.pmlName || '—'}</div>
              <div><b>NAMA PPL</b> : {g.pplName || '—'}</div>
            </div>
          </div>

          <div className="table-wrap">
            <table className="table compact" style={{ fontSize: 12 }}>
              <thead>
                <tr>
                  <th rowSpan={2}>NO URUT</th>
                  <th rowSpan={2}>DAFTAR</th>
                  <th colSpan={4} style={{ textAlign: 'center' }}>NO URUT</th>
                  <th rowSpan={2}>NAMA KEPALA RUMAH TANGGA</th>
                  <th rowSpan={2}>ALAMAT</th>
                  <th rowSpan={2}>GOLONGAN</th>
                  <th rowSpan={2}>PENDIDIKAN KK</th>
                  <th rowSpan={2}>JUMLAH AK</th>
                  <th rowSpan={2}>ALASAN DIGANTI</th>
                </tr>
                <tr>
                  <th>SAMPEL RUTA</th>
                  <th>BANGUNAN</th>
                  <th>KELUARGA</th>
                  <th>RUTA HASIL PEMUTAKHIRAN</th>
                </tr>
              </thead>
              <tbody>
                {g.items.flatMap((it, idx) => {
                  const u = it.utama || {};
                  const p = it.pengganti || {};
                  return [
                    <tr key={`u-${it.id}`}>
                      <td rowSpan={2} className="num" style={{ verticalAlign: 'middle' }}>{idx + 1}</td>
                      <td className="mono"><b>VPKRT27-DSRTU</b></td>
                      <td className="mono">{u.no_urut || ''}</td>
                      <td className="mono">{u.no_urut_bangunan || ''}</td>
                      <td className="mono">{u.no_urut_keluarga || ''}</td>
                      <td className="mono">{u.no_urut_pemutakhiran || u.no_urut_rt || ''}</td>
                      <td>{u.nama_krt || '—'}</td>
                      <td>{u.alamat || ''}</td>
                      <td>{u.golongan || ''}</td>
                      <td>{u.pendidikan_kk || ''}</td>
                      <td>{u.jumlah_ak || ''}</td>
                      <td className="num"><b>{it.reason_code}</b></td>
                    </tr>,
                    <tr key={`p-${it.id}`} style={{ background: 'var(--bg-soft, #f6f8fb)' }}>
                      <td className="mono">VPKRT27-DSRTP</td>
                      <td className="mono">{p.no_urut || ''}</td>
                      <td className="mono">{p.no_urut_bangunan || ''}</td>
                      <td className="mono">{p.no_urut_keluarga || ''}</td>
                      <td className="mono">{p.no_urut_pemutakhiran || p.no_urut_rt || ''}</td>
                      <td>{p.nama_krt || '—'}</td>
                      <td>{p.alamat || ''}</td>
                      <td>{p.golongan || ''}</td>
                      <td>{p.pendidikan_kk || ''}</td>
                      <td>{p.jumlah_ak || ''}</td>
                      <td />
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--muted, #5c6670)' }}>
            <b>Kolom (12)</b>
            <div>{REASON_TEXT['2']}</div>
            <div>{REASON_TEXT['3']}</div>
            <div>{REASON_TEXT['4']}</div>
          </div>
        </Card>
      ))}
    </div>
  );
}
