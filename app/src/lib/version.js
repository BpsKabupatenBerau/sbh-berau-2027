// Notices a new deploy while the app is open, so phones never keep running stale code.
// Each build stamps __BUILD_ID__ into the bundle and writes /version.json with the same id;
// when they differ, a newer version is live. Shell then shows a banner and reloads at a
// safe moment (when the user changes page — page state is discarded then anyway — or taps it).
/* global __BUILD_ID__ */
const BUILD = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev';
const subs = new Set();
let ready = false;
let started = false;

export const updateReady = () => ready;
export function onUpdate(fn) { subs.add(fn); return () => subs.delete(fn); }

async function check() {
  if (ready || BUILD === 'dev' || !navigator.onLine) return;
  try {
    const r = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const { id } = await r.json();
    if (id && id !== BUILD) { ready = true; subs.forEach((f) => f()); }
  } catch { /* offline or not deployed yet: try later */ }
}

/** Start checking: now, every 3 minutes, and whenever the app comes back to the foreground. */
export function startUpdateWatch() {
  if (started || BUILD === 'dev') return;
  started = true;
  check();
  setInterval(check, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  window.addEventListener('online', check);
}

// ---- chunk recovery ----
// After a deploy, an open tab may request a code file that no longer exists. Reload once to
// pick up the new version instead of showing a broken page. The flag stops reload loops.
const RELOAD_KEY = 'spkrt-chunk-reload';
export function reloadOnceForChunk(err) {
  let tried = false;
  try { tried = !!sessionStorage.getItem(RELOAD_KEY); sessionStorage.setItem(RELOAD_KEY, '1'); } catch { /* private mode */ }
  if (!tried) { window.location.reload(); return new Promise(() => {}); }   // never resolves: page is reloading
  throw err;
}
/** Call once the app has rendered fine, so a later deploy can use the one-time reload again. */
export function clearChunkReload() { try { sessionStorage.removeItem(RELOAD_KEY); } catch { /* private mode */ } }
