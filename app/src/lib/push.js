// Web Push: lets the phone receive notifications even when SPKRT is closed.
// Flow: the browser subscribes with our VAPID public key (served by /api/push), and the
// subscription is linked to the signed-in user in Supabase (save_push_subscription RPC).
// When a row in `notifications` is created/updated, a database trigger calls /api/push,
// which sends the push to that user's devices. The service worker (sw.js) shows it.
import { supabase } from './supabase';

const LS_KEY = 'spkrt-push-endpoint';
const OFF_KEY = 'spkrt-push-off';            // user switched notifications off on this phone (Akun page)
export const PUSH_ASKED_KEY = 'spkrt-push-asked';   // "Aktifkan notifikasi" popup already answered on this phone

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};

const b64urlToBytes = (b64) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

/** True when this browser can receive Web Push (Android Chrome; iPhone only as a Home Screen app). */
export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';

/** True when this device is already linked for push (so the in-app poller needn't show its own). */
export const pushActive = () => !!ls.get(LS_KEY);
export const pushSwitchedOff = () => !!ls.get(OFF_KEY);

/**
 * Subscribe this device (if needed) and link it to the signed-in user. Safe to call on every
 * app start: it re-links the device when a different user signs in on the same phone.
 * `force` = the user just asked for it (popup / Akun), which also clears a previous "off".
 * Returns true when the device is ready to receive push.
 */
export async function syncPush({ force = false } = {}) {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  if (force) ls.del(OFF_KEY); else if (pushSwitchedOff()) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return false;                          // dev server: no service worker
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const r = await fetch('/api/push', { cache: 'no-store' });
    const { publicKey } = r.ok ? await r.json().catch(() => ({})) : {};
    if (!publicKey) return false;                  // server not configured yet
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey) });
  }
  const j = sub.toJSON();
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth,
    p_user_agent: (navigator.userAgent || '').slice(0, 200),
  });
  if (error) return false;
  ls.set(LS_KEY, j.endpoint);
  return true;
}

/** Call BEFORE signing out, so this device stops receiving the previous user's alerts. */
export async function dropPush() {
  try {
    const reg = pushSupported() ? await navigator.serviceWorker.getRegistration() : null;
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const endpoint = sub?.endpoint || ls.get(LS_KEY);
    if (endpoint) await supabase.rpc('delete_push_subscription', { p_endpoint: endpoint });
  } catch { /* offline: the next user's syncPush() re-links the device anyway */ }
  ls.del(LS_KEY);
}

/** Akun page "Matikan": unlink and unsubscribe this phone, and stay off until switched on again. */
export async function disablePush() {
  await dropPush();
  try {
    const reg = pushSupported() ? await navigator.serviceWorker.getRegistration() : null;
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) await sub.unsubscribe();
  } catch { /* ignore */ }
  ls.set(OFF_KEY, '1');
}

// ---- keep "read" in sync between the phone's notification tray and the in-app banner ----
// sw.js records a notification as read when it is tapped or swiped away; failed in-app
// dismissals are queued in the same store and retried.
const READ_CACHE = 'spkrt-notif-read';
const readKey = (id) => `./__notif-read/${id}`;

export async function pendingReads() {
  if (typeof caches === 'undefined') return [];
  try {
    const keys = await (await caches.open(READ_CACHE)).keys();
    return keys.map((r) => Number(r.url.split('/').pop())).filter((n) => Number.isFinite(n) && n > 0);
  } catch { return []; }
}
export async function queueRead(id) {
  if (typeof caches === 'undefined' || !id) return;
  try { await (await caches.open(READ_CACHE)).put(readKey(id), new Response('1')); } catch { /* ignore */ }
}
export async function clearReads(ids) {
  if (typeof caches === 'undefined' || !ids.length) return;
  try { const c = await caches.open(READ_CACHE); await Promise.all(ids.map((id) => c.delete(readKey(id)))); } catch { /* ignore */ }
}
/** Remove the matching phone-tray notification once it was dismissed inside the app. */
export async function closeTray(id) {
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (!reg) return;
    (await reg.getNotifications()).forEach((n) => { if (n.data && n.data.id === id) n.close(); });
  } catch { /* unsupported */ }
}
