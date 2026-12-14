// Monthly phase gate (shared): which stage(s) are active this month for PPL/PML.
//  pemutakhiran_on -> Pemutakhiran (view + route) visible
//  pendataan_on    -> Pendataan / Pengawasan / BL / HR visible (data collection)
// Admin sets these per month on the "Fase Bulan" page (app_phase table).
// One network read per month, cached module-wide so Shell and the home pages share it.
import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export const DEFAULT_PHASE = { pemutakhiran_on: false, pendataan_on: true };

let cache = null;      // { key, data }
let inflight = null;

export async function fetchPhase(d = new Date()) {
  const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
  if (cache && cache.key === key) return cache.data;
  if (inflight) return inflight;
  inflight = (async () => {
    const { data } = await supabase.from('app_phase')
      .select('pemutakhiran_on, pendataan_on')
      .eq('tahun', d.getFullYear()).eq('bulan', d.getMonth() + 1).maybeSingle();
    const val = data || DEFAULT_PHASE;
    cache = { key, data: val };
    inflight = null;
    return val;
  })();
  return inflight;
}

/** Returns the active phase for the current month, or null while loading. */
export function usePhase() {
  const [phase, setPhase] = useState(cache?.data || null);
  useEffect(() => {
    let live = true;
    fetchPhase().then((p) => { if (live) setPhase(p); });
    return () => { live = false; };
  }, []);
  return phase;
}
