import { useEffect, useState } from 'react';
import { supabase, errMsg } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { queuedFor } from '../lib/uploads';
import { Page, Card, Button, useToast, Icon } from '../components/ui';
import { roleLabel, APP_NAME } from '../components/Shell';
import { pushSupported, pushActive, pushSwitchedOff, syncPush, disablePush, PUSH_ASKED_KEY } from '../lib/push';

// Phone notifications on this device: status + on/off. Shown to roles that receive notifications.
function PushCard() {
  const toast = useToast();
  const [perm, setPerm] = useState(() => (pushSupported() ? Notification.permission : 'unsupported'));
  const [on, setOn] = useState(() => pushActive() && !pushSwitchedOff());
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (perm === 'granted' && !pushSwitchedOff()) syncPush().then(setOn).catch(() => {}); }, [perm]);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);

  async function enable() {
    setBusy(true);
    try {
      const r = perm === 'granted' ? 'granted' : await Notification.requestPermission();
      setPerm(r);
      try { localStorage.setItem(PUSH_ASKED_KEY, '1'); } catch { /* private mode */ }
      if (r === 'granted') {
        const ok = await syncPush({ force: true });
        setOn(ok);
        toast(ok ? 'Notifikasi HP aktif' : 'Gagal menghubungkan HP ini. Coba lagi saat online.', ok ? 'ok' : 'err');
      }
    } catch { toast('Browser ini tidak mendukung notifikasi', 'err'); }
    setBusy(false);
  }
  async function disable() {
    setBusy(true); await disablePush(); setOn(false); setBusy(false);
    toast('Notifikasi HP dimatikan di HP ini', 'ok');
  }

  let status, body;
  if (perm === 'unsupported') {
    status = <span className="chip chip-idle">Tidak didukung</span>;
    body = ios
      ? <p className="hint" style={{ justifyContent: 'flex-start' }}>Di iPhone: buka SPKRT di Safari → tombol <b>Bagikan</b> → <b>Tambahkan ke Layar Utama</b>, lalu buka dari ikon tersebut.</p>
      : <p className="hint" style={{ justifyContent: 'flex-start' }}>Browser ini belum mendukung notifikasi. Gunakan Google Chrome.</p>;
  } else if (perm === 'denied') {
    status = <span className="chip chip-err">Diblokir</span>;
    body = <p className="hint" style={{ justifyContent: 'flex-start' }}>Izin notifikasi diblokir. Ketuk ikon di sebelah alamat situs → <b>Izin</b> / <b>Notifikasi</b> → <b>Izinkan</b>, lalu buka halaman ini lagi.</p>;
  } else if (perm === 'granted' && on) {
    status = <span className="chip chip-ok">Aktif</span>;
    body = <Button variant="ghost" busy={busy} onClick={disable}>Matikan di HP ini</Button>;
  } else {
    status = <span className="chip chip-warn">Belum aktif</span>;
    body = <Button icon="check" busy={busy} onClick={enable}>Aktifkan notifikasi HP</Button>;
  }
  return (
    <>
      <h2 className="sec">Notifikasi HP</h2>
      <Card className="pad">
        <div className="kv"><span>Status di HP ini</span>{status}</div>
        <p className="muted" style={{ margin: '10px 0' }}>Info berkas &amp; honor tetap masuk ke HP walau aplikasi ditutup.</p>
        {body}
      </Card>
    </>
  );
}

export default function Account() {
  const { profile, signOut, uid } = useAuth();
  const toast = useToast();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);

  async function changePw(e) {
    e.preventDefault();
    if (pw.length < 8) return toast('Kata sandi minimal 8 karakter', 'err');
    if (pw !== pw2) return toast('Konfirmasi kata sandi tidak sama', 'err');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) return toast(errMsg(error), 'err');
    setPw(''); setPw2('');
    toast('Kata sandi diganti', 'ok');
  }

  async function logout() {
    const q = await queuedFor(uid);
    if (q.length && !window.confirm(`${q.length} berkas belum terkirim dan tersimpan di HP ini. Tetap keluar? Foto akan dikirim saat Anda login lagi di HP ini.`)) return;
    signOut();
  }

  return (
    <Page title="Akun" subtitle={roleLabel(profile.role)}>
      <Card className="pad">
        <div className="kv"><span>Nama</span><b>{profile.full_name || '—'}</b></div>
        <div className="kv"><span>Username</span><b>{profile.username}</b></div>
        <div className="kv"><span>Peran</span><b>{roleLabel(profile.role)}</b></div>
        <div className="kv"><span>No. HP</span><b>{profile.phone || '—'}</b></div>
      </Card>

      {['ppl', 'pml', 'korlap'].includes(profile.role) && <PushCard />}

      {profile.role === 'admin' && <>
      <h2 className="sec">Ganti kata sandi</h2>
      <Card className="pad">
        <form onSubmit={changePw} className="form">
          <label>Kata sandi baru<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></label>
          <label>Ulangi kata sandi<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></label>
          <Button busy={busy} icon="key">Simpan kata sandi</Button>
        </form>
      </Card>
      </>}
      {profile.role !== 'admin' && <p className="hint">Lupa atau ingin ganti kata sandi? Hubungi admin SPKRT.</p>}

      <Button variant="ghost" icon="logout" className="mt" onClick={logout}>Keluar</Button>
      <p className="hint center"><Icon name="shield" size={14} /> {APP_NAME} · BPS Kabupaten Berau</p>
    </Page>
  );
}
