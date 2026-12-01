import crypto from 'node:crypto';
import { query } from './db.js';
import { getBoss } from './jobs.js';

// Block obviously internal targets so the webhook feature cannot be used to poke around our own network.
export function isSafeWebhookUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && u.protocol === 'http:')) return false;
    const h = u.hostname.toLowerCase();
    if (process.env.NODE_ENV === 'production') {
      if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
      if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === '::1' || h.startsWith('[')) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function fireWebhook(orgId, event, data) {
  const boss = getBoss();
  if (!boss) return;
  const { rows } = await query(
    `select id, url, secret from webhooks
     where org_id = $1 and is_active and (cardinality(events) = 0 or $2 = any(events))`,
    [orgId, event],
  );
  for (const hook of rows) {
    await boss.send(
      'webhook-delivery',
      { url: hook.url, secret: hook.secret, event, payload: { event, created_at: new Date().toISOString(), data } },
      { retryLimit: 5, retryDelay: 20, retryBackoff: true },
    );
  }
}

export async function deliverWebhook({ url, secret, event, payload }) {
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'SupportDesk-Webhooks/1.0',
      'X-SupportDesk-Event': event,
      'X-SupportDesk-Timestamp': timestamp,
      'X-SupportDesk-Signature': `sha256=${signature}`,
    },
    body,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Webhook responded with ${res.status}`);
}
