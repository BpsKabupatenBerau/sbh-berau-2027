import { useEffect, useState } from 'react';
import { supabase, errMsg } from '../../lib/supabase';
import { monthLabel, ymNow, shiftYm, triwulanOf, TRIWULAN } from '../../lib/period';
import { Page, Card, Icon, Loading, useToast } from '../../components/ui';

// Admin/korlap: set which phase(s) are active each month. PPL/PML menus follow this.
export default function Fase() {
    const toast = useToast();
    const [ym, setYm] = useState(ymNow());
    const [row, setRow] = useState(null);
    const [busy, setBusy] = useState(false);

    async function load() {
        setRow(null);
        const { data } = await supabase.from('app_phase').select('*').eq('tahun', ym.year).eq('bulan', ym.month).maybeSingle();
        setRow(data || { tahun: ym.year, bulan: ym.month, pemutakhiran_on: false, pendataan_on: true });
    }
    useEffect(() => { load(); }, [ym.year, ym.month]); // eslint-disable-line

    async function toggle(key) {
        const next = { ...row, [key]: !row[key] };
        setRow(next); setBusy(true);
        const { error } = await supabase.from('app_phase').upsert(
            { tahun: ym.year, bulan: ym.month, pemutakhiran_on: !!next.pemutakhiran_on, pendataan_on: !!next.pendataan_on },
            { onConflict: 'tahun,bulan' });
        setBusy(false);
        if (error) { toast(errMsg(error), 'err'); load(); return; }
        toast('Fase disimpan', 'ok');
    }

    const isQuarterEnd = [3, 6, 9, 12].includes(ym.month);

    return (
        <Page title="Fase Bulan" subtitle="Atur fase aktif per bulan untuk PPL & PML">
            <div className="weekpick monthpick" style={{ marginBottom: 14 }}>
                <button className="icon-btn soft" onClick={() => setYm(shiftYm(ym, -1))} aria-label="Bulan sebelumnya"><Icon name="left" /></button>
                <div className="weekpick-mid"><b>{monthLabel(ym.year, ym.month)}</b><span>Triwulan {TRIWULAN[triwulanOf(ym.month) - 1]}</span></div>
                <button className="icon-btn soft" onClick={() => setYm(shiftYm(ym, 1))} aria-label="Bulan berikutnya"><Icon name="right" /></button>
            </div>
            {!row ? <Loading /> : (
                <Card className="list">
                    <label className="row">
                        <span className="num"><Icon name="nav" size={18} /></span>
                        <span className="row-tx"><b>Pemutakhiran</b><small>PPL/PML melihat menu Pemutakhiran bulan ini</small></span>
                        <input type="checkbox" checked={!!row.pemutakhiran_on} disabled={busy} onChange={() => toggle('pemutakhiran_on')} />
                    </label>
                    <label className="row">
                        <span className="num"><Icon name="check" size={18} /></span>
                        <span className="row-tx"><b>Pendataan</b><small>Menu Pendataan / Pengawasan / BL / HR</small></span>
                        <input type="checkbox" checked={!!row.pendataan_on} disabled={busy} onChange={() => toggle('pendataan_on')} />
                    </label>
                </Card>
            )}
            {isQuarterEnd && <p className="hint"><span>Bulan akhir triwulan — biasanya <b>kedua fase</b> dicentang (pemutakhiran lalu pendataan).</span></p>}
            <p className="hint"><span>Default bila belum diatur: <b>Pendataan aktif</b>, Pemutakhiran nonaktif.</span></p>
        </Page>
    );
}
