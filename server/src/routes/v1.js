import { Router } from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { pool, query } from '../db.js';
import { HttpError, forbidden, notFound } from '../errors.js';
import { CATEGORIES, PRIORITIES, STATUSES, TICKET_COLS, TICKET_FROM, addComment, customerTicket, getOrg } from '../services/tickets.js';
import { intakeTicket } from '../services/intake.js';

// Public REST API. Authenticate with  X-API-Key: pk_live_...  (create tickets from a website form)
// or  sk_live_...  (server-to-server: also read tickets and add replies).
const router = Router();

// Browsers call this from other people's websites, so CORS is open here. The key's allowed-origins list is the real gate.
router.use(cors({ origin: true, allowedHeaders: ['Content-Type', 'X-API-Key'], maxAge: 86400 }));

const limiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Rate limit exceeded. Slow down and retry in a minute.' } });

async function apiKeyAuth(req, _res, next) {
  const key = req.get('x-api-key');
  if (!key) throw new HttpError(401, 'Missing X-API-Key header.');
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  const { rows } = await query('select * from api_keys where key_hash = $1 and revoked_at is null', [hash]);
  const row = rows[0];
  if (!row) throw new HttpError(401, 'That API key is not valid.');
  if (row.kind === 'publishable' && row.allowed_origins.length) {
    const origin = req.get('origin');
    if (!origin || !(row.allowed_origins.includes('*') || row.allowed_origins.includes(origin))) {
      throw forbidden('This website is not allowed to use that key.');
    }
  }
  req.apiKey = row;
  req.org = await getOrg(row.org_id);
  query('update api_keys set last_used_at = now() where id = $1', [row.id]).catch(() => {});
  next();
}
const secretOnly = (req, _res, next) => {
  if (req.apiKey.kind !== 'secret') throw forbidden('This endpoint needs a secret key (sk_live_...).');
  next();
};

router.use(apiKeyAuth);

router.post('/tickets', limiter, async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(80),
    email: z.string().trim().toLowerCase().email(),
    subject: z.string().trim().min(3).max(200),
    message: z.string().trim().min(3).max(10000),
    priority: z.enum(PRIORITIES).optional(),
    category: z.enum(CATEGORIES).optional(),
    metadata: z.record(z.string(), z.any()).optional(),
    website: z.string().optional(), // honeypot for hand-built HTML forms
  }).parse(req.body);
  if (body.website) return res.status(201).json({ id: 0, number: 0, status: 'open' });
  const meta = JSON.stringify(body.metadata || {}).length > 4000 ? {} : body.metadata || {};
  const ticket = await intakeTicket({
    org: req.org, ...body, metadata: meta, source: 'api', allowUrgent: req.apiKey.kind === 'secret',
  });
  res.status(201).json({ id: ticket.id, number: ticket.number, status: ticket.status, created_at: ticket.created_at });
});

router.get('/tickets', secretOnly, async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const params = [req.org.id];
  let where = 't.org_id = $1';
  if (STATUSES.includes(req.query.status)) { params.push(req.query.status); where += ` and t.status = $${params.length}`; }
  if (req.query.email) { params.push(String(req.query.email).toLowerCase()); where += ` and lower(r.email) = $${params.length}`; }
  const { rows } = await query(
    `select ${TICKET_COLS} ${TICKET_FROM} where ${where} order by t.created_at desc limit ${size} offset ${(page - 1) * size}`, params);
  res.json({ tickets: rows.map((t) => ({ ...customerTicket(t), priority: t.priority, requester_email: t.requester_email })), page });
});

router.get('/tickets/:number', secretOnly, async (req, res) => {
  const { rows } = await query(`select ${TICKET_COLS} ${TICKET_FROM} where t.org_id = $1 and t.number = $2`, [req.org.id, Number(req.params.number)]);
  if (!rows[0]) throw notFound('Ticket not found.');
  const comments = await pool.query(
    `select c.id, c.body, c.created_at, u.name as author_name, u.role as author_role from comments c
     left join users u on u.id = c.author_id where c.ticket_id = $1 and not c.is_internal order by c.created_at`, [rows[0].id]);
  res.json({ ticket: { ...customerTicket(rows[0]), priority: rows[0].priority, requester_email: rows[0].requester_email }, comments: comments.rows });
});

router.post('/tickets/:number/comments', secretOnly, limiter, async (req, res) => {
  const body = z.object({ body: z.string().trim().min(1).max(10000) }).parse(req.body);
  const { rows } = await query('select id, requester_id from tickets where org_id = $1 and number = $2', [req.org.id, Number(req.params.number)]);
  if (!rows[0]) throw notFound('Ticket not found.');
  const requester = (await query('select * from users where id = $1', [rows[0].requester_id])).rows[0];
  const result = await addComment({ org: req.org, ticketId: rows[0].id, author: requester, body: body.body, via: 'api' });
  res.status(201).json({ id: result.comment.id });
});

export default router;
