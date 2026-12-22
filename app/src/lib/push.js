// Web Push: lets the phone receive notifications even when SPKRT is closed.
// Flow: the browser subscribes with our VAPID public key (served by /api/push), and the
// subscription is linked to the signed-in user in Supabase (save_push_subscription RPC).
// When a row in `notifications` is created/updated, a database trigger calls /api/push,
// which sends the push to that user's devices. The service worker (sw.js) shows it.
import { supabase } from './supabase';

const LS_KEY = 'spkrt-push-endpoint';

const b64urlToBytes = (b64) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

/** True when this browser can receive Web Push (Android Chrome; iPhone only as a Home Screen app). */
export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';

/** True when this device is already linked for push (so the in-app poller needn't show its own). */
export const pushActive = () => { try { return !!localStorage.getItem(LS_KEY); } catch { return false; } };

/**
 * Subscribe this device (if needed) and link it to the signed-in user. Safe to call on every
 * app start: it re-links the device when a different user signs in on the same phone.
 * Returns true when the device is ready to receive push.
 */
export async function syncPush() {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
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
  try { localStorage.setItem(LS_KEY, j.endpoint); } catch { /* private mode */ }
  return true;
}

/** Call BEFORE signing out, so this device stops receiving the previous user's alerts. */
export async function dropPush() {
  try {
    const reg = pushSupported() ? await navigator.serviceWorker.getRegistration() : null;
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const endpoint = sub?.endpoint || localStorage.getItem(LS_KEY);
    if (endpoint) await supabase.rpc('delete_push_subscription', { p_endpoint: endpoint });
  } catch { /* offline: the next user's syncPush() re-links the device anyway */ }
  try { localStorage.removeItem(LS_KEY); } catch { /* private mode */ }
}
