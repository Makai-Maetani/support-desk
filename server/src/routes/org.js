import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { query } from '../db.js';
import { adminOnly, staffOnly } from '../auth.js';
import { badRequest, notFound } from '../errors.js';
import { config, emailEnabled, inboundEnabled } from '../config.js';
import { getOrg, orgSettings, PRIORITIES } from '../services/tickets.js';
import { inboundStatus } from '../inbound.js';
import { isSafeWebhookUrl } from '../webhooks.js';
import { getBoss } from '../jobs.js';

const router = Router();

router.get('/', staffOnly, async (req, res) => {
  const org = await getOrg(req.user.org_id);
  const [local, domain] = config.imap.user.split('@');
  res.json({
    org: { id: org.id, name: org.name, slug: org.slug, settings: orgSettings(org) },
    email: {
      outgoing: emailEnabled(), incoming: inboundEnabled(),
      replyAddress: inboundEnabled() && domain ? `${local}+${org.slug}@${domain}` : null,
      lastPoll: inboundStatus.lastPoll, lastError: inboundStatus.lastError,
    },
    urls: { api: config.publicApiUrl, client: config.clientUrl },
  });
});

const slaItem = z.object({ first_response: z.number().int().min(1).max(60 * 24 * 30), resolution: z.number().int().min(1).max(60 * 24 * 90) });

router.patch('/', adminOnly, async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(60).optional(),
    settings: z.object({
      sla: z.object(Object.fromEntries(PRIORITIES.map((p) => [p, slaItem]))).partial().optional(),
      assignment: z.enum(['manual', 'round_robin', 'least_loaded', 'category']).optional(),
      auto_close_days: z.number().int().min(0).max(60).optional(),
      escalation: z.boolean().optional(),
    }).optional(),
  }).parse(req.body);

  const org = await getOrg(req.user.org_id);
  const merged = orgSettings(org);
  if (body.settings) {
    const { sla, ...rest } = body.settings;
    Object.assign(merged, rest);
    if (sla) for (const p of Object.keys(sla)) merged.sla[p] = sla[p];
  }
  await query('update organizations set name = coalesce($2, name), settings = $3 where id = $1', [org.id, body.name ?? null, merged]);
  res.json({ ok: true });
});

// ---- API keys ----
const hashKey = (k) => crypto.createHash('sha256').update(k).digest('hex');

router.get('/api-keys', adminOnly, async (req, res) => {
  const { rows } = await query(
    `select id, name, kind, key_prefix, key_plain, allowed_origins, created_at, last_used_at, revoked_at
     from api_keys where org_id = $1 order by created_at desc`, [req.user.org_id]);
  res.json({ keys: rows });
});

router.post('/api-keys', adminOnly, async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(60),
    kind: z.enum(['publishable', 'secret']),
    allowed_origins: z.array(z.string().trim().max(200)).max(20).default([]),
  }).parse(req.body);
  const key = (body.kind === 'publishable' ? 'pk_live_' : 'sk_live_') + crypto.randomBytes(24).toString('hex');
  const { rows } = await query(
    `insert into api_keys (org_id, name, kind, key_prefix, key_hash, key_plain, allowed_origins)
     values ($1,$2,$3,$4,$5,$6,$7) returning id, name, kind, key_prefix, key_plain, allowed_origins, created_at`,
    [req.user.org_id, body.name, body.kind, key.slice(0, 12), hashKey(key), body.kind === 'publishable' ? key : null, body.allowed_origins],
  );
  // Secret keys are shown exactly once; only the hash is stored.
  res.status(201).json({ key: rows[0], secret: body.kind === 'secret' ? key : undefined });
});

router.delete('/api-keys/:id', adminOnly, async (req, res) => {
  const { rowCount } = await query('update api_keys set revoked_at = now() where id = $1 and org_id = $2 and revoked_at is null', [Number(req.params.id), req.user.org_id]);
  if (!rowCount) throw notFound();
  res.json({ ok: true });
});

// ---- webhooks ----
const EVENTS = ['ticket.created', 'ticket.updated', 'ticket.resolved', 'comment.created'];

router.get('/webhooks', adminOnly, async (req, res) => {
  const { rows } = await query('select id, url, secret, events, is_active, created_at from webhooks where org_id = $1 order by id desc', [req.user.org_id]);
  res.json({ webhooks: rows, events: EVENTS });
});

router.post('/webhooks', adminOnly, async (req, res) => {
  const body = z.object({ url: z.string().url().max(300), events: z.array(z.enum(EVENTS)).default([]) }).parse(req.body);
  if (!isSafeWebhookUrl(body.url)) throw badRequest('Webhook URLs must be public https addresses.');
  const { rows } = await query(
    'insert into webhooks (org_id, url, secret, events) values ($1,$2,$3,$4) returning id, url, secret, events, is_active, created_at',
    [req.user.org_id, body.url, 'whsec_' + crypto.randomBytes(20).toString('hex'), body.events],
  );
  res.status(201).json({ webhook: rows[0] });
});

router.post('/webhooks/:id/test', adminOnly, async (req, res) => {
  const { rows } = await query('select url, secret from webhooks where id = $1 and org_id = $2', [Number(req.params.id), req.user.org_id]);
  if (!rows[0]) throw notFound();
  await getBoss()?.send('webhook-delivery', { ...rows[0], event: 'ping', payload: { event: 'ping', created_at: new Date().toISOString(), data: { message: 'Hello from Support Desk' } } }, { retryLimit: 1 });
  res.json({ ok: true });
});

router.delete('/webhooks/:id', adminOnly, async (req, res) => {
  const { rowCount } = await query('delete from webhooks where id = $1 and org_id = $2', [Number(req.params.id), req.user.org_id]);
  if (!rowCount) throw notFound();
  res.json({ ok: true });
});

export default router;
