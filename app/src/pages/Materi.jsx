import { useEffect, useMemo, useState } from 'react';
import { supabase, errMsg } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { fmtSize } from '../lib/media';
import { Page, Card, Button, Icon, Loading, Modal, useToast } from '../components/ui';

// Pustaka Materi & Alat Bantu — dibaca semua petugas; dikelola admin/korlap (unggah berkas atau tautan).
const KAT = [['materi', 'Materi'], ['alat_bantu', 'Alat Bantu']];
const EMPTY = { kategori: 'materi', judul: '', keterangan: '', jenis: 'link', url: '' };

export default function Materi() {
  const toast = useToast();
  const { profile } = useAuth();
  const canManage = profile?.role === 'admin' || profile?.role === 'korlap';
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState(null);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const { data, error } = await supabase.from('materi').select('*').order('kategori').order('urutan').order('id');
    if (error) { toast(errMsg(error), 'err'); setRows([]); return; }
    setRows(data);
  }
  useEffect(() => { load(); }, []); // eslint-disable-line

  const groups = useMemo(() => {
    const g = { materi: [], alat_bantu: [] };
    (rows || []).forEach((r) => { (g[r.kategori] ||= []).push(r); });
    return g;
  }, [rows]);

  async function save() {
    if (!form.judul.trim()) return toast('Judul wajib diisi', 'err');
    setBusy(true);
    try {
      let url = form.url.trim(), ukuran = null;
      if (form.jenis === 'file') {
        if (!file) { setBusy(false); return toast('Pilih berkas dulu', 'err'); }
        if (file.size > 25 * 1048576) { setBusy(false); return toast('Berkas maksimal 25 MB — untuk yang besar gunakan Tautan', 'err'); }
        const ext = (file.name.split('.').pop() || 'bin').toLowerCase();
        const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const up = await supabase.storage.from('materi').upload(path, file, { contentType: file.type || undefined, upsert: false });
        if (up.error) { setBusy(false); return toast(errMsg(up.error), 'err'); }
        url = supabase.storage.from('materi').getPublicUrl(path).data.publicUrl;
        ukuran = file.size;
      }
      if (!url) { setBusy(false); return toast('Isi tautan atau pilih berkas', 'err'); }
      const payload = { kategori: form.kategori, judul: form.judul.trim(), keterangan: form.keterangan.trim() || null, jenis: form.jenis, url, ukuran };
      const { error } = form.id
        ? await supabase.from('materi').update(payload).eq('id', form.id)
        : await supabase.from('materi').insert(payload);
      if (error) { setBusy(false); return toast(errMsg(error), 'err'); }
      toast('Tersimpan', 'ok'); setForm(null); setFile(null); load();
    } catch (e) { toast(errMsg(e), 'err'); }
    setBusy(false);
  }
  async function del(r) {
    if (!window.confirm(`Hapus "${r.judul}"?`)) return;
    const { error } = await supabase.from('materi').delete().eq('id', r.id);
    if (error) return toast(errMsg(error), 'err');
    setRows((rs) => rs.filter((x) => x.id !== r.id)); toast('Dihapus', 'ok');
  }

  return (
    <Page title="Materi & Alat Bantu" subtitle="Pedoman, materi, dan alat bantu pengisian"
      actions={canManage && <Button icon="plus" onClick={() => { setForm({ ...EMPTY }); setFile(null); }}>Tambah</Button>}>
      {!rows ? <Loading /> : KAT.map(([k, label]) => (
        <div key={k}>
          <h2 className="sec">{label}</h2>
          {!groups[k].length ? <p className="hint">Belum ada {label.toLowerCase()}.</p> : (
            <Card className="list">
              {groups[k].map((r) => (
                <div key={r.id} className="row">
                  <span className="num"><Icon name={r.jenis === 'file' ? 'file' : 'send'} size={18} /></span>
                  <a className="row-main" href={r.url} target="_blank" rel="noreferrer">
                    <span className="row-tx"><b>{r.judul}</b><small>{r.keterangan || (r.jenis === 'file' ? 'Berkas' : 'Tautan')}{r.ukuran ? ` · ${fmtSize(r.ukuran)}` : ''}</small></span>
                    <Icon name="download" className="row-arw" />
                  </a>
                  {canManage && <button className="row-go" title="Hapus" onClick={() => del(r)}><Icon name="x" size={16} /></button>}
                </div>
              ))}
            </Card>
          )}
        </div>
      ))}

      <Modal open={!!form} title={form?.id ? 'Ubah materi' : 'Tambah materi'} onClose={() => !busy && setForm(null)}
        footer={<><Button variant="ghost" onClick={() => setForm(null)} disabled={busy}>Batal</Button><Button busy={busy} onClick={save}>Simpan</Button></>}>
        {form && (
          <div className="form">
            <label>Kategori
              <select value={form.kategori} onChange={(e) => setForm((f) => ({ ...f, kategori: e.target.value }))}>
                {KAT.map(([kk, l]) => <option key={kk} value={kk}>{l}</option>)}
              </select></label>
            <label>Judul<input value={form.judul} onChange={(e) => setForm((f) => ({ ...f, judul: e.target.value }))} /></label>
            <label>Keterangan (opsional)<input value={form.keterangan} onChange={(e) => setForm((f) => ({ ...f, keterangan: e.target.value }))} /></label>
            <label>Sumber
              <select value={form.jenis} onChange={(e) => setForm((f) => ({ ...f, jenis: e.target.value }))}>
                <option value="link">Tautan (link eksternal)</option>
                <option value="file">Unggah berkas (maks 25 MB)</option>
              </select></label>
            {form.jenis === 'link'
              ? <label>URL<input placeholder="https://…" value={form.url} onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))} /></label>
              : <label>Berkas<input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} />{file && <small className="muted">{file.name} · {fmtSize(file.size)}</small>}</label>}
          </div>
        )}
      </Modal>
    </Page>
  );
}
