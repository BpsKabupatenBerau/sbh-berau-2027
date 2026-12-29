import { useEffect, useState, useCallback, useMemo } from 'react';
import { supabase, errMsg } from '../../lib/supabase';
import { currentPeriod, shiftPeriod, periodTitle, periodRangeLabel, inPeriod, monthLabel, fmtDateTime, fmtDate, TRIWULAN } from '../../lib/period';
import { mapsLink } from '../../lib/media';
import { signedUrls, signedUrl, KIND_LABEL } from '../../lib/uploads';
import { useAuth } from '../../lib/auth';
import { Page, Card, Chip, Button, Icon, Loading, Empty, Modal, SignedImg, Lightbox, Pager, usePaged, useToast } from '../../components/ui';

const KINDS = ['kunjungan', 'pengawasan', 'pemutakhiran', 'bl', 'hr', 'surat_tugas', 'stnk', 'kendaraan', 'kendaraan_pair'];
const TAB_LABEL = { ...KIND_LABEL, kendaraan_pair: 'STNK + Kendaraan' };
const STATUSES = [['pending', 'Menunggu'], ['rejected', 'Ditolak'], ['approved', 'Disetujui'], ['all', 'Semua']];
const TERMINAL = (s) => s === 'approved' || s === 'di_kantor';
const REASONS = {
  kunjungan: ['Foto buram / gelap', 'Rumah/ruta tidak terlihat', 'Bukan di lokasi ruta', 'Foto bukan periode ini'],
  pengawasan: ['Foto buram / gelap', 'PML tidak terlihat di lokasi', 'Bukan di lokasi ruta', 'Foto bukan bulan ini'],
  surat_tugas: ['Berkas tidak terbaca', 'Belum ditandatangani', 'Halaman tidak lengkap', 'Bukan surat tugas bulan ini'],
  stnk: ['STNK tidak terbaca', 'STNK sudah habis masa berlaku', 'Nomor polisi tidak sama', 'Halaman tidak lengkap'],
  kendaraan: ['Pelat nomor tidak terlihat', 'Kendaraan tidak sesuai STNK', 'Foto buram / gelap'],
  bl: ['Berkas tidak terbaca', 'Halaman tidak lengkap', 'Bukan BL ruta ini', 'Bukan bulan ini'],
  hr: ['Berkas tidak terbaca', 'Halaman tidak lengkap', 'Bukan HR ruta ini', 'Bukan triwulan ini'],
  pemutakhiran: ['Foto buram / gelap', 'Bukan di lokasi NKS', 'Foto tidak relevan', 'Bukan triwulan ini'],
};
const hasPeriod = (k) => k === 'kunjungan' || k === 'pengawasan' || k === 'surat_tugas';

function flags(u) {
  const f = [];
  if ((u.kind === 'kunjungan' || u.kind === 'pengawasan' || u.kind === 'kendaraan' || u.kind === 'pemutakhiran') && u.lat == null) f.push('Tanpa lokasi');
  if (u.accuracy_m > 200) f.push(`GPS kasar ±${Math.round(u.accuracy_m)} m`);
  if ((u.kind === 'kunjungan' || u.kind === 'pengawasan') && u.taken_at && u.period_month) {
    const p = { year: u.period_year, month: u.period_month, part: u.kind === 'kunjungan' ? u.period_part : 0 };
    if (!inPeriod(u.taken_at, p)) f.push('Diambil di luar periode');
  }
  if (u.kind === 'stnk' && u.meta?.berlaku && new Date(u.meta.berlaku) < new Date()) f.push('STNK habis masa berlaku');
  return f;
}

// Large view for the compare overlay: image inline, or PDF rendered in an iframe.
function CmpView({ path }) {
  const [url, setUrl] = useState(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true; setUrl(null); setErr(false);
    signedUrl(path).then((u) => { if (live) (u ? setUrl(u) : setErr(true)); });
    return () => { live = false; };
  }, [path]);
  if (err) return <div className="pair-missing">Gagal memuat berkas</div>;
  if (!url) return <div className="thumb thumb-load cmp-img" />;
  if (path?.endsWith('.pdf')) {
    return (
      <div className="cmp-pdf-wrap">
        <iframe title="STNK" src={url} />
        <a href={url} target="_blank" rel="noreferrer" className="cmp-open">Buka di tab baru ↗</a>
      </div>
    );
  }
  return <img src={url} className="cmp-img" alt="" />;
}

export default function Review() {
  const toast = useToast();
  const { profile } = useAuth();
  const [kind, setKind] = useState('kunjungan');
  const [status, setStatus] = useState('pending');
  const [per, setPer] = useState(null);           // null = all periods
  const [nksQ, setNksQ] = useState('');
  const [items, setItems] = useState(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const [total, setTotal] = useState(0);
  const [maps, setMaps] = useState({ people: {}, ruta: {} });
  const [sel, setSel] = useState(new Set());
  const [zoom, setZoom] = useState(null);
  const [compare, setCompare] = useState(null);
  const [hist, setHist] = useState(null);
  const [reject, setReject] = useState(null);
  const [busy, setBusy] = useState(false);
  const [staff, setStaff] = useState([]);       // korlap/pml/ppl for filter dropdowns
  const [nksList, setNksList] = useState([]);    // {nks, korlap_id, pml_id, ppl_id}
  const [fKorlap, setFKorlap] = useState('');
  const [fPml, setFPml] = useState('');
  const [fPpl, setFPpl] = useState('');

  const isPair = kind === 'kendaraan_pair';
  const nksTied = ['kunjungan', 'pengawasan', 'pemutakhiran', 'bl', 'hr'].includes(kind);

  useEffect(() => {
    supabase.from('profiles').select('id, full_name, username, role').in('role', ['korlap', 'pml', 'ppl']).order('full_name')
      .then(({ data }) => setStaff(data || []));
    supabase.from('nks').select('nks, korlap_id, pml_id, ppl_id').then(({ data }) => setNksList(data || []));
  }, []);

  const staffMatch = useCallback((qq) => {
    const s = qq.toLowerCase();
    return staff.filter((p) => `${p.full_name || ''} ${p.username || ''}`.toLowerCase().includes(s)).map((p) => p.id);
  }, [staff]);
  // Dropdown selection -> set of NKS (for nks-tied kinds) and set of uploader ids (for petugas kinds).
  const allowedNksCodes = useMemo(() => {
    if (!fKorlap && !fPml && !fPpl) return null;
    return nksList.filter((n) => (!fKorlap || n.korlap_id === fKorlap) && (!fPml || n.pml_id === fPml) && (!fPpl || n.ppl_id === fPpl)).map((n) => n.nks);
  }, [fKorlap, fPml, fPpl, nksList]);
  const allowedUserIds = useMemo(() => {
    if (!fKorlap && !fPml && !fPpl) return null;
    const set = new Set();
    if (fPpl) set.add(fPpl);
    if (fPml) set.add(fPml);
    if (fKorlap) nksList.filter((n) => n.korlap_id === fKorlap).forEach((n) => { if (n.pml_id) set.add(n.pml_id); if (n.ppl_id) set.add(n.ppl_id); });
    return [...set];
  }, [fKorlap, fPml, fPpl, nksList]);
  const relevant = useMemo(() => ({
    pml: new Set(nksList.map((n) => n.pml_id).filter(Boolean)),
    ppl: new Set(nksList.map((n) => n.ppl_id).filter(Boolean)),
  }), [nksList]);
  const korlapOpts = useMemo(() => staff.filter((s) => s.role === 'korlap'), [staff]);
  const pmlOpts = useMemo(() => staff.filter((s) => s.role === 'pml' && relevant.pml.has(s.id)), [staff, relevant]);
  const pplOpts = useMemo(() => staff.filter((s) => s.role === 'ppl' && relevant.ppl.has(s.id)), [staff, relevant]);

  const load = useCallback(async (pg) => {
    setItems(null); setSel(new Set());
    if (isPair) {
      // Load every petugas's STNK + vehicle photo together so they can be compared side by side.
      const { data, error } = await supabase.from('uploads').select('*').in('kind', ['stnk', 'kendaraan']).order('created_at', { ascending: false });
      if (error) { toast(errMsg(error), 'err'); setItems([]); return; }
      setItems(data); setTotal(0);
      signedUrls(data.map((u) => u.file_path));
      const pIds = [...new Set(data.map((u) => u.user_id))].filter((id) => !maps.people[id]);
      if (pIds.length) {
        const { data: ps } = await supabase.from('profiles').select('id, full_name, username, role').in('id', pIds);
        setMaps((m) => ({ ...m, people: { ...m.people, ...Object.fromEntries((ps || []).map((p) => [p.id, p])) } }));
      }
      return;
    }
    const from = (pg - 1) * size;
    let q = supabase.from('uploads').select('*', { count: 'exact' }).eq('kind', kind)
      .order('created_at', { ascending: status === 'pending' }).range(from, from + size - 1);
    if (status !== 'all') q = q.eq('status', status);
    if (per && hasPeriod(kind)) {
      q = q.eq('period_year', per.year).eq('period_month', per.month);
      if (kind === 'kunjungan') q = q.eq('period_part', per.part);
    }
    // Person filters (Korlap/PML/PPL) + text search. nks-tied kinds filter by NKS set; others by uploader set.
    const qq = nksQ.trim();
    if (nksTied) {
      let codes = allowedNksCodes;
      if (codes) { if (!codes.length) { setItems([]); setTotal(0); return; } q = q.in('nks', codes); }
      if (qq && /^\d+$/.test(qq)) {
        q = q.ilike('nks', `${qq}%`);
      } else if (qq) {
        // Filter strictly by uploader so searching a PML name only shows that PML's own uploads.
        const ids = staffMatch(qq);
        if (!ids.length) { setItems([]); setTotal(0); return; }
        q = q.in('user_id', ids);
      }
    } else {
      let ids = allowedUserIds;
      if (qq) { const m = staffMatch(qq); ids = ids ? ids.filter((i) => m.includes(i)) : m; }
      if (ids) { if (!ids.length) { setItems([]); setTotal(0); return; } q = q.in('user_id', ids); }
    }
    const { data, error, count } = await q;
    if (error) { toast(errMsg(error), 'err'); setItems([]); return; }
    setItems(data); setTotal(count || 0);
    signedUrls(data.map((u) => u.file_path));
    const pIds = [...new Set(data.map((u) => u.user_id))].filter((id) => !maps.people[id]);
    const rIds = [...new Set(data.map((u) => u.ruta_id).filter(Boolean))].filter((id) => !maps.ruta[id]);
    const [{ data: ps }, { data: rs }] = await Promise.all([
      pIds.length ? supabase.from('profiles').select('id, full_name, username, role').in('id', pIds) : { data: [] },
      rIds.length ? supabase.from('ruta').select('id, no_urut, nama_krt').in('id', rIds) : { data: [] },
    ]);
    setMaps((m) => ({
      people: { ...m.people, ...Object.fromEntries((ps || []).map((p) => [p.id, p])) },
      ruta: { ...m.ruta, ...Object.fromEntries((rs || []).map((r) => [r.id, r])) },
    }));
  }, [kind, status, per, nksQ, size, maps, toast, nksTied, allowedNksCodes, allowedUserIds, staffMatch, nksList]);

  useEffect(() => { load(page); }, [kind, status, per?.year, per?.month, per?.part, size, page, fKorlap, fPml, fPpl]); // eslint-disable-line
  useEffect(() => {
    if (isPair) return undefined;
    const t = setTimeout(() => { if (page === 1) load(1); else setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [nksQ]); // eslint-disable-line
  // Re-fetch when the admin returns to the tab, so a re-uploaded (replaced) file is never shown stale.
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') load(page); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [load, page]);

  async function openHist(u) {
    setHist({ id: u.id, events: null });
    const { data, error } = await supabase.from('upload_events')
      .select('event, status, note, file_path, created_at, actor:actor_id(full_name, username), uploader:user_id(full_name, username)')
      .eq('upload_id', u.id).order('created_at', { ascending: true }).order('id', { ascending: true });
    if (error) toast(errMsg(error), 'err');
    setHist((h) => (h && h.id === u.id ? { ...h, events: data || [] } : h));
  }

  function pickKind(k) {
    setPage(1);
    setNksQ('');
    setKind(k);
    setPer((p) => (p && hasPeriod(k) ? { ...p, part: k === 'kunjungan' ? (p.part || currentPeriod('kunjungan').part) : 0 } : null));
  }

  async function decide(ids, st, note = null) {
    setBusy(true);
    const { data, error } = await supabase.rpc('review_uploads', { p_ids: ids, p_status: st, p_note: note });
    setBusy(false);
    if (error) return toast(errMsg(error), 'err');
    const verb = { approved: 'disetujui', rejected: 'ditolak', di_kantor: 'ditandai sudah di kantor', pending: 'dikembalikan' }[st] || 'diperbarui';
    toast(`${data} berkas ${verb}`, st === 'rejected' ? 'dark' : 'ok');
    setSel(new Set()); setReject(null);
    const removing = !isPair && !(status === 'all' || status === st);
    setItems((cur) => (removing
      ? cur.filter((u) => !ids.includes(u.id))
      : cur.map((u) => (ids.includes(u.id) ? { ...u, status: st, review_note: note } : u))));
    if (removing) setTotal((t) => Math.max(0, t - ids.length));
  }

  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allIds = (items || []).filter((u) => !TERMINAL(u.status)).map((u) => u.id);
  const who = (id) => maps.people[id]?.full_name || maps.people[id]?.username || '…';
  const role = (id) => maps.people[id]?.role?.toUpperCase() || '';

  // Pair tab: group STNK + vehicle photo by petugas, filter by status/name client-side.
  const pairs = useMemo(() => {
    if (!isPair || !items) return [];
    const g = {};
    items.forEach((u) => { (g[u.user_id] ||= { uid: u.user_id })[u.kind] = u; });
    let arr = Object.values(g);
    if (status !== 'all') arr = arr.filter((p) => p.stnk?.status === status || p.kendaraan?.status === status);
    if (allowedUserIds) arr = arr.filter((p) => allowedUserIds.includes(p.uid));
    const qq = nksQ.trim().toLowerCase();
    if (qq) arr = arr.filter((p) => (who(p.uid) || '').toLowerCase().includes(qq));
    return arr.sort((a, b) => (who(a.uid) || '').localeCompare(who(b.uid) || ''));
  }, [isPair, items, status, nksQ, maps, allowedUserIds]); // eslint-disable-line
  const pairPg = usePaged(pairs);

  const title = (u) => {
    if (u.kind === 'pemutakhiran') return `NKS ${u.nks} · foto ${u.period_part}`;
    if (['kunjungan', 'pengawasan', 'bl', 'hr'].includes(u.kind)) {
      const r = maps.ruta[u.ruta_id];
      return `NKS ${u.nks}${r ? ` · Ruta ${r.no_urut} ${r.nama_krt}` : ''}`;
    }
    return `${who(u.user_id)} · ${role(u.user_id)}`;
  };
  const subline = (u) => {
    if (u.kind === 'kunjungan') return `${periodTitle({ year: u.period_year, month: u.period_month, part: u.period_part })} · oleh ${who(u.user_id)}`;
    if (u.kind === 'pengawasan') return `${monthLabel(u.period_year, u.period_month)} · oleh ${who(u.user_id)}`;
    if (u.kind === 'bl') return `BL ${monthLabel(u.period_year, u.period_month)} · oleh ${who(u.user_id)}`;
    if (u.kind === 'hr') return `HR Triwulan ${TRIWULAN[(u.period_part || 1) - 1]} ${u.period_year} · oleh ${who(u.user_id)}`;
    if (u.kind === 'pemutakhiran') return `Pemutakhiran TW ${TRIWULAN[(u.period_month || 1) - 1]} ${u.period_year} · oleh ${who(u.user_id)} (${role(u.user_id)})`;
    if (u.kind === 'surat_tugas') return `${monthLabel(u.period_year, u.period_month)} · No. ${u.meta?.nomor || '—'}`;
    const m = u.meta || {};
    return [m.nomor_polisi, m.jenis, m.berlaku && `berlaku s.d. ${fmtDate(m.berlaku)}`].filter(Boolean).join(' · ');
  };

  return (
    <Page title="Verifikasi" subtitle="Periksa foto & berkas dari lapangan" wide>
      <div className="filters">
        <div className="seg">{KINDS.map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => pickKind(k)}>{TAB_LABEL[k]}</button>)}</div>
        <div className="seg">{STATUSES.map(([k, l]) => <button key={k} className={status === k ? 'on' : ''} onClick={() => { setPage(1); setStatus(k); }}>{l}</button>)}</div>
        {hasPeriod(kind) && (
          <div className="seg">
            <button className={!per ? 'on' : ''} onClick={() => { setPage(1); setPer(null); }}>Semua periode</button>
            <button className={per ? 'on' : ''} onClick={() => { setPage(1); setPer(per || currentPeriod(kind)); }}>{per ? periodTitle(per) : 'Pilih periode'}</button>
            {per && <>
              <button onClick={() => { setPage(1); setPer(shiftPeriod(per, -1)); }} aria-label="Sebelumnya"><Icon name="left" size={16} /></button>
              <button onClick={() => { setPage(1); setPer(shiftPeriod(per, 1)); }} aria-label="Berikutnya"><Icon name="right" size={16} /></button>
            </>}
          </div>
        )}
      </div>
      <div className="filters filters-2">
        {profile.role === 'admin' && (
          <select className="fsel" value={fKorlap} onChange={(e) => { setPage(1); setFKorlap(e.target.value); }}>
            <option value="">Semua Korlap</option>
            {korlapOpts.map((s) => <option key={s.id} value={s.id}>{s.full_name || s.username}</option>)}
          </select>
        )}
        <select className="fsel" value={fPml} onChange={(e) => { setPage(1); setFPml(e.target.value); }}>
          <option value="">Semua PML</option>
          {pmlOpts.map((s) => <option key={s.id} value={s.id}>{s.full_name || s.username}</option>)}
        </select>
        <select className="fsel" value={fPpl} onChange={(e) => { setPage(1); setFPpl(e.target.value); }}>
          <option value="">Semua PPL</option>
          {pplOpts.map((s) => <option key={s.id} value={s.id}>{s.full_name || s.username}</option>)}
        </select>
        <form className="search sm" onSubmit={(e) => { e.preventDefault(); if (isPair) return; if (page === 1) load(1); else setPage(1); }}>
          <Icon name="search" size={16} />
          <input placeholder={nksTied ? 'Cari NKS / nama petugas…' : 'Cari nama petugas…'} value={nksQ} onChange={(e) => setNksQ(e.target.value)} />
        </form>
        {(fKorlap || fPml || fPpl || nksQ) && <button type="button" className="linkish reset-f" onClick={() => { setPage(1); setFKorlap(''); setFPml(''); setFPpl(''); setNksQ(''); }}>Reset</button>}
      </div>
      {per && kind === 'kunjungan' && <p className="hint">{periodRangeLabel(per)}</p>}

      {!isPair && items && items.length > 0 && !TERMINAL(status) && (
        <div className="bulkbar">
          <label className="toggle"><input type="checkbox" checked={sel.size > 0 && sel.size === allIds.length}
            onChange={(e) => setSel(e.target.checked ? new Set(allIds) : new Set())} /> Pilih semua ({allIds.length})</label>
          {sel.size > 0 && <>
            <span className="muted">{sel.size} dipilih</span>
            <Button variant="ok" icon="check" busy={busy} onClick={() => decide([...sel], 'approved')}>Setujui</Button>
            <Button variant="danger" icon="x" onClick={() => setReject({ ids: [...sel], note: '' })}>Tolak</Button>
          </>}
        </div>
      )}

      {!items ? <Loading /> : isPair ? (
        pairs.length === 0 ? (
          <Empty icon="shield" title="Tidak ada data">Tidak ada STNK / kendaraan untuk filter ini.</Empty>
        ) : (
          <div className="review-grid pairgrid">
            {pairPg.slice.map((p) => (
              <Card key={p.uid} className="rcard pair-card">
                <div className="rbody"><div className="rtitle"><b>{who(p.uid)} · {role(p.uid)}</b>
                  {(p.stnk || p.kendaraan) && <button type="button" className="cmp-btn" onClick={() => setCompare(p)}><Icon name="search" size={14} /> Bandingkan</button>}
                </div></div>
                <div className="pair-imgs">
                  {[['stnk', 'STNK'], ['kendaraan', 'Kendaraan']].map(([kk, lab]) => {
                    const u = p[kk];
                    return (
                      <div key={kk} className="pair-col">
                        <div className="pair-lab"><span>{lab}</span>{u && <Chip status={u.status} />}</div>
                        {u ? <SignedImg path={u.file_path} className="rimg" onClick={() => !u.file_path.endsWith('.pdf') && setZoom(u)} />
                           : <div className="pair-missing">Belum diunggah</div>}
                        {u && u.status === 'rejected' && u.review_note && <small className="t-err">“{u.review_note}”</small>}
                        {u && <button className="linkish" onClick={() => openHist(u)}>Riwayat</button>}
                        {u && (
                          <div className="ract sm">
                            {!TERMINAL(u.status) && <Button variant="ok" icon="check" busy={busy} onClick={() => decide([u.id], 'approved')}>Setujui</Button>}
                            {u.status !== 'rejected' && u.status !== 'di_kantor' && <Button variant="danger-ghost" icon="x" onClick={() => setReject({ ids: [u.id], note: '', rk: kk })}>Tolak</Button>}
                            {u.status !== 'pending' && <Button variant="ghost" onClick={() => decide([u.id], 'pending')}>Batalkan</Button>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {p.stnk && p.kendaraan && !TERMINAL(p.stnk.status) && !TERMINAL(p.kendaraan.status) && (
                  <div className="ract"><Button variant="ok" icon="check" busy={busy} onClick={() => decide([p.stnk.id, p.kendaraan.id], 'approved')}>Setujui keduanya</Button></div>
                )}
              </Card>
            ))}
          </div>
        )
      ) : !items.length ? (
        <Empty icon="shield" title={status === 'pending' ? 'Semua sudah diperiksa 🎉' : 'Tidak ada data'}>Tidak ada berkas untuk filter ini.</Empty>
      ) : (
        <div className="review-grid">
          {items.map((u) => {
            const f = flags(u);
            return (
              <Card key={u.id} className={`rcard ${sel.has(u.id) ? 'sel' : ''}`}>
                <div className="rimg-wrap">
                  <SignedImg path={u.file_path} className="rimg" onClick={() => !u.file_path.endsWith('.pdf') && setZoom(u)} />
                  {u.status !== 'approved' && (
                    <label className="rcheck" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={sel.has(u.id)} onChange={() => toggle(u.id)} />
                    </label>
                  )}
                  {u.kind === 'kunjungan' && u.period_part ? <span className="rweek">P{u.period_part}</span> : null}
                </div>
                <div className="rbody">
                  <div className="rtitle"><b>{title(u)}</b><Chip status={u.status} /></div>
                  <small>{subline(u)}</small>
                  <small>{fmtDateTime(u.taken_at || u.created_at)}</small>
                  {u.lat != null && <small><a href={mapsLink(u.lat, u.lng)} target="_blank" rel="noreferrer"><Icon name="map" size={13} /> {u.lat.toFixed(5)}, {u.lng.toFixed(5)}</a> ±{Math.round(u.accuracy_m || 0)} m</small>}
                  {f.length > 0 && <div className="rflags">{f.map((x) => <span key={x}>{x}</span>)}</div>}
                  {u.status === 'rejected' && u.review_note && <small className="t-err">“{u.review_note}”</small>}
                  <button className="linkish" onClick={() => openHist(u)}>Riwayat berkas</button>
                </div>
                <div className="ract">
                  {!TERMINAL(u.status) && <Button variant="ok" icon="check" busy={busy} onClick={() => decide([u.id], 'approved')}>Setujui</Button>}
                  {u.status !== 'rejected' && u.status !== 'di_kantor' && <Button variant="danger-ghost" icon="x" onClick={() => setReject({ ids: [u.id], note: '' })}>Tolak</Button>}
                  {u.status !== 'pending' && <Button variant="ghost" onClick={() => decide([u.id], 'pending')}>Batalkan</Button>}
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {isPair ? (pairs.length > 0 && <Pager {...pairPg} />) : (total > 0 && (
        <Pager page={page} pages={Math.max(1, Math.ceil(total / size))} size={size} total={total}
               setSize={(n) => { setPage(1); setSize(n); }} setPage={setPage} />
      ))}

      {zoom && <Lightbox path={zoom.file_path} onClose={() => setZoom(null)} caption={zoom._hist ? '' : `${title(zoom)} · ${subline(zoom)}`} />}

      {compare && (
        <div className="cmp" onClick={() => setCompare(null)}>
          <button className="icon-btn lb-close" aria-label="Tutup" onClick={() => setCompare(null)}><Icon name="x" /></button>
          <div className="cmp-head">{who(compare.uid)} · {role(compare.uid)}</div>
          <div className="cmp-grid" onClick={(e) => e.stopPropagation()}>
            {[['stnk', 'STNK'], ['kendaraan', 'Foto Kendaraan']].map(([kk, lab]) => {
              const u = compare[kk];
              return (
                <figure key={kk} className="cmp-fig">
                  <figcaption>{lab}{u && <Chip status={u.status} />}</figcaption>
                  {u ? <CmpView path={u.file_path} /> : <div className="pair-missing">Belum diunggah</div>}
                  {u && (u.meta?.nomor_polisi || u.meta?.jenis) && <small className="cmp-meta">{[u.meta.nomor_polisi, u.meta.jenis].filter(Boolean).join(' · ')}</small>}
                </figure>
              );
            })}
          </div>
        </div>
      )}

      <Modal open={!!hist} title="Riwayat berkas" onClose={() => setHist(null)}>
        {!hist?.events ? <Loading /> : !hist.events.length ? <Empty title="Belum ada riwayat" /> : (
          <ol className="timeline">
            {hist.events.map((e, i) => (
              <li key={i} className={e.event === 'reviewed' ? `tl-${e.status}` : 'tl-up'}>
                <SignedImg path={e.file_path} className="tl-thumb" onClick={() => !e.file_path?.endsWith('.pdf') && setZoom({ file_path: e.file_path, _hist: true })} />
                <div className="tl-body">
                  <div className="tl-head">
                    <b>{e.event === 'uploaded' ? 'Diunggah' : e.status === 'approved' ? 'Disetujui' : e.status === 'rejected' ? 'Ditolak' : 'Ditandai di kantor'}</b>
                    <span className="muted">{fmtDateTime(e.created_at)}</span>
                  </div>
                  <small className="muted">oleh {(e.event === 'uploaded' ? e.uploader : e.actor)?.full_name || (e.event === 'uploaded' ? e.uploader : e.actor)?.username || '—'}</small>
                  {e.note && <small className="t-err">“{e.note}”</small>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Modal>

      <Modal open={!!reject} title={`Tolak ${reject?.ids.length || ''} berkas`} onClose={() => setReject(null)}
             footer={<>
               <Button variant="ghost" onClick={() => setReject(null)}>Batal</Button>
               <Button variant="danger" busy={busy} disabled={!reject?.note.trim()} onClick={() => decide(reject.ids, 'rejected', reject.note.trim())}>Tolak</Button>
             </>}>
        <p className="muted">Catatan ini dilihat petugas, lalu mereka mengunggah ulang.</p>
        <div className="reasons">{(REASONS[reject?.rk || kind] || []).map((r) => <button key={r} type="button" className={reject?.note === r ? 'on' : ''} onClick={() => setReject((x) => ({ ...x, note: x?.note === r ? '' : r }))}>{r}</button>)}</div>
        <textarea rows={3} value={reject?.note || ''} onChange={(e) => setReject((x) => ({ ...x, note: e.target.value }))} placeholder="Tulis alasan penolakan…" autoFocus />
      </Modal>
    </Page>
  );
}