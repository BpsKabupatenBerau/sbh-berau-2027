// Vercel Function: Web Push for SPKRT 2027.
//   GET  /api/push  -> { publicKey }   (VAPID public key for the browser to subscribe with)
//   POST /api/push  <- called by the Supabase trigger on `notifications` (header x-push-secret)
//                      -> sends the notification to every device of that user.
// Required Vercel env vars (Settings -> Environment Variables), never in the repo:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PUSH_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY
//   SUPABASE_URL (or the existing VITE_SUPABASE_URL is reused), optional VAPID_SUBJECT
import crypto from 'node:crypto';
import * as webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

// Only real browser push services — never let a stored "endpoint" make us call arbitrary URLs.
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com', 'push.apple.com'];
export function allowedEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch { return false; }
}

const sameSecret = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Should this webhook event produce a push? (The SQL trigger pre-filters too; this is the backstop.)
export function shouldPush(evt) {
  const rec = evt?.record, old = evt?.old_record;
  if (evt?.table !== 'notifications' || !rec || rec.seen) return false;
  if (evt.type === 'UPDATE' && old && old.count === rec.count && old.message === rec.message && old.seen === rec.seen) return false;
  return true;
}

// Text of the phone notification, matching the in-app banner wording.
export function buildMessage(evt, role) {
  const rec = evt.record, old = evt.old_record || {};
  const isNew = evt.type === 'INSERT';
  const tag = `${rec.kind}-${rec.id}`;   // one coalesced row = one notification that updates in place
  const id = rec.id;                     // lets the phone report it as read when tapped / swiped away
  if (rec.kind === 'review_due') {
    return { title: 'SPKRT 2027 · Verifikasi', body: `${rec.count} berkas baru menunggu diverifikasi.`, url: './#/verifikasi', tag, id, renotify: isNew };
  }
  if (rec.kind === 'reviewed') {
    const moreRejected = (rec.rejected || 0) > (old.rejected || 0);
    return {
      title: 'SPKRT 2027 · Berkas diverifikasi',
      body: `${rec.count} berkas Anda telah diverifikasi${rec.rejected ? ` (${rec.rejected} ditolak)` : ''}.`,
      url: role === 'ppl' ? './#/status' : './#/', tag, id, renotify: isNew || moreRejected,
    };
  }
  return { title: 'SPKRT 2027 · Info Honor', body: rec.message || 'Honor Anda sedang dalam proses pencairan.', url: './#/', tag, id, renotify: true };
}

export default async function handler(req, res) {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;

  if (req.method === 'GET') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(publicKey ? 200 : 503).json({ publicKey: publicKey || null });
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'method not allowed' }); }

  if (!sameSecret(req.headers['x-push-secret'], process.env.PUSH_WEBHOOK_SECRET)) return res.status(401).json({ error: 'unauthorized' });
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!publicKey || !privateKey || !url || !serviceKey) return res.status(503).json({ error: 'push not configured' });

  let evt = req.body;
  if (typeof evt === 'string') { try { evt = JSON.parse(evt); } catch { return res.status(400).json({ error: 'bad json' }); } }
  if (!shouldPush(evt)) return res.status(200).json({ skipped: true });

  const sb = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const userId = evt.record.user_id;
  const [subsRes, profRes] = await Promise.all([
    sb.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId),
    sb.from('profiles').select('role').eq('id', userId).maybeSingle(),
  ]);
  if (subsRes.error) return res.status(500).json({ error: subsRes.error.message });
  const subs = (subsRes.data || []).filter((s) => allowedEndpoint(s.endpoint));
  if (!subs.length) return res.status(200).json({ sent: 0 });

  const subject = process.env.VAPID_SUBJECT || `https://${req.headers.host}`;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  const payload = JSON.stringify(buildMessage(evt, profRes.data?.role));

  let sent = 0;
  const dead = [];
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 24, urgency: 'high' });
      sent += 1;
    } catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.id);   // uninstalled / permission revoked
    }
  }));
  if (dead.length) await sb.from('push_subscriptions').delete().in('id', dead);
  return res.status(200).json({ sent, removed: dead.length });
}
