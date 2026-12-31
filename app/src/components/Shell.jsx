import { useEffect, useState, useCallback, useRef } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { Icon, useToast, Spinner, Modal, Button } from './ui';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { queuedFor, flushQueue, onQueueChange } from '../lib/uploads';
import { pushSupported, pushActive, syncPush, PUSH_ASKED_KEY, pendingReads, queueRead, clearReads, closeTray } from '../lib/push';
import { startUpdateWatch, onUpdate, updateReady } from '../lib/version';

export const APP_NAME = 'SPKRT 2027';

export const NAV = {
  ppl: [
    { to: '/', icon: 'home', label: 'Beranda', end: true },
    { to: '/updating', icon: 'map', label: 'Pemutakhiran', phase: 'pemutakhiran' },
    { to: '/pendataan', icon: 'check', label: 'Pendataan', phase: 'pendataan' },
    { to: '/transportasi', icon: 'coins', label: 'Transportasi' },
    { to: '/status', icon: 'clock', label: 'Status' },
    { to: '/materi', icon: 'file', label: 'Materi' },
    { to: '/akun', icon: 'user', label: 'Akun' },
  ],
  pml: [
    { to: '/', icon: 'home', label: 'Beranda', end: true },
    { to: '/updating', icon: 'map', label: 'Pemutakhiran', phase: 'pemutakhiran' },
    { to: '/pengawasan', icon: 'shield', label: 'Pengawasan', phase: 'pendataan' },
    { to: '/bl', icon: 'file', label: 'BL', phase: 'pendataan' },
    { to: '/hr', icon: 'inbox', label: 'HR', phase: 'pendataan' },
    { to: '/usulan', icon: 'send', label: 'Usulan' },
    { to: '/rekap-bl', icon: 'layers', label: 'Rekap BL' },
    { to: '/transportasi', icon: 'coins', label: 'Transportasi' },
    { to: '/materi', icon: 'file', label: 'Materi' },
    { to: '/akun', icon: 'user', label: 'Akun' },
  ],
  pengolahan: [
    { to: '/entri', icon: 'list', label: 'Entri', end: true },
    { to: '/akun', icon: 'user', label: 'Akun' },
  ],
  korlap: [
    { to: '/', icon: 'grid', label: 'Dashboard', end: true, sec: 'Lapangan' },
    { to: '/verifikasi', icon: 'shield', label: 'Verifikasi' },
    { to: '/rekap', icon: 'inbox', label: 'Rekap Setoran' },
    { to: '/sampel', icon: 'map', label: 'Sampel' },
    { to: '/fase', icon: 'clock', label: 'Fase Bulan' },
    { to: '/pengguna', icon: 'users', label: 'Pengguna' },
    { to: '/surat-nomor', icon: 'file', label: 'Nomor Surat' },
    { to: '/rekap-bl', icon: 'layers', label: 'Rekap BL' },
    { to: '/usulan-masuk', icon: 'send', label: 'Usulan' },
    { to: '/master', icon: 'db', label: 'Master Komoditas' },
    { to: '/materi', icon: 'file', label: 'Materi & Alat Bantu' },
    { to: '/akun', icon: 'user', label: 'Akun', sec: ' ' },
  ],
  admin: [
    { to: '/', icon: 'grid', label: 'Dashboard', end: true, sec: 'Lapangan' },
    { to: '/verifikasi', icon: 'shield', label: 'Verifikasi' },
    { to: '/rekap', icon: 'inbox', label: 'Rekap Setoran' },
    { to: '/sampel', icon: 'map', label: 'Sampel' },
    { to: '/fase', icon: 'clock', label: 'Fase Bulan' },
    { to: '/pengguna', icon: 'users', label: 'Pengguna' },
    { to: '/surat-nomor', icon: 'file', label: 'Nomor Surat' },
    { to: '/rekap-bl', icon: 'layers', label: 'Rekap BL' },
    { to: '/usulan-masuk', icon: 'send', label: 'Usulan' },
    { to: '/master', icon: 'db', label: 'Master Komoditas' },
    { to: '/materi', icon: 'file', label: 'Materi & Alat Bantu' },
    { to: '/penerimaan', icon: 'inbox', label: 'Penerimaan', sec: 'Pengolahan' },
    { to: '/batching', icon: 'layers', label: 'Batching' },
    { to: '/entri', icon: 'list', label: 'Entri' },
    { to: '/fasih', icon: 'db', label: 'FASIH' },
    { to: '/honor', icon: 'coins', label: 'Honor', sec: 'Keuangan' },
    { to: '/akun', icon: 'user', label: 'Akun', sec: ' ' },
  ],
};
const ROLE_LABEL = { ppl: 'PPL · Pendata', pml: 'PML · Pengawas', korlap: 'Korlap · Koordinator', admin: 'Admin', pengolahan: 'Pengolahan' };
export const roleLabel = (r) => ROLE_LABEL[r] || r;
const BOTTOM_MAX = 5;

/** Count + auto-send of files waiting for signal. */
export function useQueue() {
  const { uid } = useAuth();
  const toast = useToast();
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => { if (uid) setCount((await queuedFor(uid)).length); }, [uid]);
  const flush = useCallback(async (manual) => {
    if (!uid) return;
    if (!navigator.onLine) { if (manual) toast('Masih belum ada sinyal internet', 'err'); return; }
    setBusy(true);
    const { sent, failed } = await flushQueue(uid);
    setBusy(false);
    if (sent) toast(`${sent} berkas antrian berhasil terkirim`, 'ok');
    failed.forEach((f) => toast(`${f.label || 'Unggahan'} ditolak server: ${f.error}`, 'err'));
    refresh();
  }, [uid, toast, refresh]);

  useEffect(() => {
    refresh();
    flush(false);
    const off = onQueueChange(refresh);
    const online = () => flush(false);
    window.addEventListener('online', online);
    const t = setInterval(() => flush(false), 60000);
    return () => { off(); window.removeEventListener('online', online); clearInterval(t); };
  }, [refresh, flush]);

  return { count, busy, flush };
}

function QueueBanner() {
  const { count, busy, flush } = useQueue();
  if (!count) return null;
  return (
    <div className="qbanner">
      <Icon name="wifi" />
      <span><b>{count} berkas</b> tersimpan di HP, menunggu sinyal untuk dikirim.</span>
      <button onClick={() => flush(true)} disabled={busy}>{busy ? <Spinner small /> : 'Kirim sekarang'}</button>
    </div>
  );
}

// ---- phone / browser notification for honor alerts ----
// Android Chrome (and installed iOS PWAs) refuse `new Notification()`; they only accept
// notifications shown through the service worker. Desktop browsers accept both.
const NOTIF_SEEN_KEY = 'spkrt-notif-shown';
function loadShown() { try { return new Set(JSON.parse(localStorage.getItem(NOTIF_SEEN_KEY) || '[]')); } catch { return new Set(); } }
function saveShown(set) { try { localStorage.setItem(NOTIF_SEEN_KEY, JSON.stringify([...set].slice(-50))); } catch { /* private mode */ } }
async function showPhoneNotif(title, body, tag, id) {
  const opts = { body, tag, icon: './icons/icon-192.png', badge: './icons/icon-192.png', data: { url: './#/', id } };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) { await reg.showNotification(title, opts); return; }
    new Notification(title, opts);   // desktop / dev without a service worker
  } catch { /* unsupported browser: the in-app banner still shows */ }
}

/** Coalesced in-app notifications: korlap (files to review), PPL/PML (files reviewed & honor in progress). Polls every 45s. */
function NotifBanner() {
  const { uid, profile } = useAuth();
  const nav = useNavigate();
  const [notifs, setNotifs] = useState([]);
  const shown = useRef(loadShown());   // honor alerts already pushed to the phone (survives reloads)
  const hidden = useRef(new Set());    // closed in this session: never re-shown, even if the server write is still pending
  const markSeenRef = useRef(null);
  const [perm, setPerm] = useState(() => (typeof Notification !== 'undefined' ? Notification.permission : 'denied'));
  const load = useCallback(async () => {
    if (!uid) return;
    // Notifications tapped or swiped away on the phone (or whose in-app close failed to save): mark read first.
    const reads = await pendingReads();
    if (reads.length) {
      reads.forEach((id) => hidden.current.add(id));
      const { error } = await supabase.from('notifications').update({ seen: true }).in('id', reads).eq('user_id', uid);
      if (!error) clearReads(reads);
    }
    const { data } = await supabase.from('notifications').select('*').eq('user_id', uid).eq('seen', false).order('updated_at', { ascending: false });
    const rows = (data || []).filter((n) => !hidden.current.has(n.id));
    setNotifs(rows);
    // Push each unread honor alert to the phone once, when notification permission is granted.
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && !pushActive()) {
      rows.filter((n) => n.kind === 'honor').forEach((n) => {
        const key = `${n.id}:${n.updated_at || n.count}`;
        if (shown.current.has(key)) return;
        shown.current.add(key); saveShown(shown.current);
        showPhoneNotif('SPKRT 2027 · Info Honor', n.message || 'Honor Anda sedang dalam proses pencairan.', `honor-${n.id}`, n.id);
      });
    }
  }, [uid]);
  useEffect(() => {
    if (uid && typeof Notification !== 'undefined' && Notification.permission === 'granted') syncPush().catch(() => {});   // skipped if switched off in Akun
  }, [uid]);
  useEffect(() => {   // tap on a phone notification while the app is open -> go to its page
    if (!('serviceWorker' in navigator)) return undefined;
    const onMsg = (e) => {
      if (e.data?.type !== 'spkrt-open') return;
      if (e.data.id) markSeenRef.current?.(e.data.id);
      try { const h = new URL(e.data.url).hash; if (h) window.location.hash = h; } catch { /* ignore */ }
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 45000);
    const online = () => load();
    window.addEventListener('online', online);
    return () => { clearInterval(t); window.removeEventListener('online', online); };
  }, [load]);

  const askPerm = async (e) => {
    e.stopPropagation();
    if (typeof Notification === 'undefined') return;
    try {
      const r = await Notification.requestPermission(); setPerm(r);
      if (r === 'granted') { await syncPush({ force: true }).catch(() => false); load(); }
    } catch { /* ignore */ }
  };

  // Close = read everywhere: hide now, remove it from the phone tray, save it; if saving fails, retry on the next check.
  async function markSeen(id) {
    hidden.current.add(id);
    setNotifs((x) => x.filter((m) => m.id !== id));
    closeTray(id);
    const { error } = await supabase.from('notifications').update({ seen: true }).eq('id', id);
    if (error) queueRead(id);
  }
  markSeenRef.current = markSeen;
  const dismiss = (n) => { markSeen(n.id); };
  const open = (n) => { dismiss(n); nav(n.kind === 'review_due' ? '/verifikasi' : n.kind === 'honor' ? '/' : (profile.role === 'ppl' ? '/status' : '/')); };

  return notifs.map((n) => (
    <div key={n.id} className={`alert alert-info click notif${n.kind === 'honor' ? ' notif-honor' : ''}`} onClick={() => open(n)}>
      <Icon name={n.kind === 'review_due' ? 'shield' : n.kind === 'honor' ? 'coins' : 'clock'} />
      <span className="notif-tx">{n.kind === 'review_due'
        ? <><b>{n.count} berkas baru</b> menunggu diverifikasi. Ketuk untuk membuka Verifikasi.</>
        : n.kind === 'honor'
          ? <>
              {n.message || <><b>Honor Anda</b> sedang dalam proses pencairan.</>}
              {perm === 'default' && (
                <button type="button" className="notif-perm" onClick={askPerm}>Aktifkan notif HP</button>
              )}
            </>
          : <><b>{n.count} berkas Anda</b> telah diverifikasi{n.rejected ? ` (${n.rejected} ditolak)` : ''}. Ketuk untuk melihat.</>}
      </span>
      <button className="notif-x" aria-label="Tutup" onClick={(e) => { e.stopPropagation(); dismiss(n); }}><Icon name="x" size={16} /></button>
    </div>
  ));
}

/** One-time popup asking PPL/PML/korlap to allow phone notifications (Web Push: arrives even when
 *  the app is closed). Once answered or closed it never shows again on that phone; Akun page has the switch. */
function PushPopup() {
  const { profile } = useAuth();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (loc.pathname === '/akun') { setOpen(false); return undefined; }
    if (!['ppl', 'pml', 'korlap'].includes(profile.role) || !pushSupported() || Notification.permission !== 'default') return undefined;
    let asked = false;
    try { asked = !!localStorage.getItem(PUSH_ASKED_KEY); } catch { /* private mode */ }
    if (asked) return undefined;
    const t = setTimeout(() => setOpen(true), 1500);   // let the home screen appear first
    return () => clearTimeout(t);
  }, [profile.role, loc.pathname]);
  const done = () => { try { localStorage.setItem(PUSH_ASKED_KEY, '1'); } catch { /* private mode */ } setOpen(false); };
  const enable = async () => {
    setBusy(true);
    try {
      const r = await Notification.requestPermission();
      if (r === 'granted') await syncPush({ force: true }).catch(() => false);
    } catch { /* ignore */ }
    setBusy(false); done();
  };
  return (
    <Modal open={open} title="Aktifkan notifikasi HP?" onClose={done}
           footer={<div className="btn-row" style={{ flex: 1 }}>
             <Button variant="ghost" onClick={done}>Nanti saja</Button>
             <Button icon="bell" busy={busy} onClick={enable}>Aktifkan</Button></div>}>
      <div className="push-pop">
        <span className="push-pop-ic"><Icon name="bell" size={30} /></span>
        <p>Info {profile.role === 'korlap' ? <><b>berkas baru yang menunggu verifikasi</b></> : <><b>berkas yang sudah diverifikasi</b> dan <b>pencairan honor</b></>} langsung masuk ke HP, <b>walau aplikasi sedang ditutup</b>.</p>
        <p className="muted">Bisa diubah kapan saja di menu <b>Akun</b>.</p>
      </div>
    </Modal>
  );
}

export default function Shell({ children }) {
  const { profile } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [menu, setMenu] = useState(false);
  const [sbHidden, setSbHidden] = useState(() => {
    try { return localStorage.getItem('spkrt-sb-hide') === '1'; } catch { return false; }
  });
  const [sbPeek, setSbPeek] = useState(false);
  const toggleSb = () => setSbHidden((v) => {
    const next = !v;
    try { localStorage.setItem('spkrt-sb-hide', next ? '1' : '0'); } catch { /* private mode */ }
    if (!next) setSbPeek(false);
    return next;
  });
  // New version deployed while the app is open: banner now, reload on the next page change.
  const [newVersion, setNewVersion] = useState(updateReady());
  useEffect(() => { startUpdateWatch(); return onUpdate(() => setNewVersion(true)); }, []);
  const lastPath = useRef(loc.pathname);
  useEffect(() => {
    if (loc.pathname !== lastPath.current && updateReady()) { window.location.reload(); return; }
    lastPath.current = loc.pathname;
  }, [loc.pathname]);
  // Monthly phase gate: PPL/PML only see the menus of phases active this month (default: pendataan on).
  const isField = profile.role === 'ppl' || profile.role === 'pml';
  const [phase, setPhase] = useState(() => (isField ? null : { pemutakhiran_on: true, pendataan_on: true }));
  useEffect(() => {
    if (!isField) return;
    let alive = true;
    (async () => {
      const d = new Date();
      const { data } = await supabase.from('app_phase').select('pemutakhiran_on, pendataan_on')
        .eq('tahun', d.getFullYear()).eq('bulan', d.getMonth() + 1).maybeSingle();
      if (alive) setPhase(data || { pemutakhiran_on: false, pendataan_on: true });
    })();
    return () => { alive = false; };
  }, [isField]);
  // Sample-change nudge: poll the global revision; if it moves while PPL/PML is logged in, offer a reload.
  const [sampleChanged, setSampleChanged] = useState(false);
  useEffect(() => {
    if (profile.role !== 'ppl' && profile.role !== 'pml') return;
    let base = null, alive = true;
    const check = async () => {
      const { data } = await supabase.from('sample_rev').select('rev').eq('id', 1).maybeSingle();
      if (!alive || !data) return;
      if (base === null) base = data.rev; else if (data.rev !== base) setSampleChanged(true);
    };
    check();
    const t = setInterval(check, 60000);
    return () => { alive = false; clearInterval(t); };
  }, [profile.role]);

  const items = (NAV[profile.role] || []).filter((it) => !it.phase || (phase && phase[`${it.phase}_on`]));
  const initials = (profile.full_name || profile.username).split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  const overflow = items.length > BOTTOM_MAX;
  const bottom = overflow ? items.slice(0, BOTTOM_MAX - 1) : items;
  const rest = overflow ? items.slice(BOTTOM_MAX - 1) : [];
  const restActive = rest.some((it) => (it.end ? loc.pathname === it.to : loc.pathname.startsWith(it.to)));

  return (
    <div className={`shell shell-${profile.role}${sbHidden ? ' sb-hidden' : ''}${sbHidden && sbPeek ? ' sb-peek' : ''}`}>
      {sbHidden && (
        <>
          <div className="sb-edge" onMouseEnter={() => setSbPeek(true)} aria-hidden="true" />
          <button type="button" className="sb-open-btn" onClick={toggleSb} title="Tampilkan panel" aria-label="Tampilkan panel">
            <Icon name="menu" size={20} />
          </button>
        </>
      )}
      <aside className="sidebar" onMouseLeave={() => sbHidden && setSbPeek(false)}>
        <div className="sb-brand">
          <div className="logo">SPKRT</div>
          <div style={{ minWidth: 0, flex: 1 }}><b>{APP_NAME}</b><small>BPS Kabupaten Berau</small></div>
          <button type="button" className="sb-toggle" onClick={toggleSb}
                  title={sbHidden ? 'Sematkan panel' : 'Sembunyikan panel'}
                  aria-label={sbHidden ? 'Sematkan panel' : 'Sembunyikan panel'}>
            <Icon name={sbHidden ? 'right' : 'left'} size={18} />
          </button>
        </div>
        <nav className="sb-nav">
          {items.map((it) => [
            it.sec && <div key={`s-${it.to}`} className="sb-sec">{it.sec}</div>,
            <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => (isActive ? 'on' : '')}>
              <Icon name={it.icon} /> {it.label}
            </NavLink>,
          ])}
        </nav>
        <div className="sb-user">
          <div className="avatar">{initials}</div>
          <div><b>{profile.full_name || profile.username}</b><small>{roleLabel(profile.role)}</small></div>
        </div>
      </aside>

      <main className="main">
        <QueueBanner />
        {newVersion && (
          <div className="alert alert-info click" onClick={() => window.location.reload()}>
            <Icon name="refresh" /><span><b>Versi baru SPKRT tersedia.</b> Ketuk untuk memuat ulang (otomatis saat pindah halaman).</span>
          </div>
        )}
        <NotifBanner />
        <PushPopup />
        {sampleChanged && (
          <div className="alert alert-info click" onClick={() => window.location.reload()}>
            <Icon name="refresh" /><span><b>Daftar sampel diperbarui.</b> Ketuk untuk muat ulang.</span>
          </div>
        )}
        {children}
      </main>

      <nav className="bottomnav" style={{ gridTemplateColumns: `repeat(${bottom.length + (overflow ? 1 : 0)}, 1fr)` }}>
        {bottom.map((it) => (
          <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => (isActive ? 'on' : '')}>
            <Icon name={it.icon} size={23} />
            <span>{it.label}</span>
          </NavLink>
        ))}
        {overflow && (
          <a href="#menu" className={restActive ? 'on' : ''} onClick={(e) => { e.preventDefault(); setMenu(true); }}>
            <Icon name="menu" size={23} />
            <span>Menu</span>
          </a>
        )}
      </nav>

      <Modal open={menu} title="Menu" onClose={() => setMenu(false)}>
        <div className="card list menu-sheet">
          {rest.map((it) => (
            <button key={it.to} className="row" onClick={() => { setMenu(false); nav(it.to); }}>
              <span className="num"><Icon name={it.icon} size={18} /></span>
              <span className="row-tx"><b>{it.label}</b></span>
              <Icon name="right" className="row-arw" />
            </button>
          ))}
        </div>
      </Modal>
    </div>
  );
}